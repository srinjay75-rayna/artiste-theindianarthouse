// After a production build, run with playwright-core and Chrome installed.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const artist = { id: 'a', artist_name: 'Test painter', creator_role: 'Painter', is_approved: true };
const painting = { id: 'p', stock_quantity: 4, artist_id: 'a', artist_name: artist.artist_name, title: 'Fixture Painting', category: 'Painting',
  clean_crop_box: { version:2, displayVersion:1, manual:true, xmin:100, ymin:200, xmax:900, ymax:800 },
  medium: 'Oil on canvas', artwork_width_in: 24, artwork_height_in: 12, price: 10000, is_approved: true,
  image_url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="white"/><rect x="32" y="32" width="256" height="136" fill="black"/><rect x="40" y="40" width="240" height="120" fill="blue"/></svg>') };
const photographer={...artist,id:'b',creator_role:'Photographer',artist_name:'Test photographer'};
const photograph={...painting,id:'f0000000-1111-2222-3333-444444444444',artist_id:'b',artist_name:photographer.artist_name,
  title:'Fixture photograph',category:'Photography',medium:'Photography',stock_quantity:65,photo_aspect_ratio:'3:2'};
const api = createServer((req,res) => {
  const path = req.url.split('?')[0].split('/').pop();
  const fixtures = { paintings: [painting,{...painting,id:'gift',title:'Eligible bonus'}], artists: [artist,photographer],
    photography_editions:[30,20,10,5].map((edition_limit,i)=>({painting_id:photograph.id,grade:i+1,edition_limit,sold_count:0})), consume_api_rate_limit: {allowed:true}, orders: [{status:'Paid'}],
    certificates: [{issued_at:'2026-01-01',order_id:'internal',artwork_title:painting.title,artist_name:artist.artist_name,edition_total:1}] };
  res.setHeader('Content-Type','application/json');
  let rows=fixtures[path] || [];
  const id=new URL(req.url,'http://localhost').searchParams.get('id');
  if (['paintings','artists'].includes(path) && id?.startsWith('eq.') && Array.isArray(rows)) rows=rows.filter(row=>row.id===id.slice(3));
  res.end(JSON.stringify(rows));
});
api.listen(0,'127.0.0.1');
await once(api,'listening');
const host = 'http://127.0.0.1:39127';
const server = spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','39127'], {
  windowsHide:true, stdio:'inherit', env:{...process.env,NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:'+api.address().port,
    PRANAB_ROY_PASSCODE:'fixture-mentor',ART_O_ADDA_PASSCODE:'fixture-collective',SUPABASE_SERVICE_ROLE_KEY:'fixture',NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture',GEMINI_API_KEY:''}
});
let browser;
try {
  browser = await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const page = await browser.newPage({deviceScaleFactor:2.5,permissions:['camera']});
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  page.on('console',msg => { if(msg.text().includes('3D Painting')) console.log(msg.text()); });
  page.setDefaultTimeout(6500);
  await page.route('**/*',route => route.request().url().startsWith(host) ? route.continue() : route.abort());
  for (let attempt=0;attempt<40;attempt++) {
    try { await fetch(host+'/verify'); break; } catch { await new Promise(r=>setTimeout(r,200)); }
  }
  const makeSession = suffix => {
    const payload = {profileId:'fixture-profile',userId:'fixture-customer',email:'fixture@example.test',accountType:'customer',exp:Math.floor(Date.now()/1000)+3600};
    return {access_token:`v1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${suffix}`,user:{id:payload.userId,email:payload.email,user_metadata:{full_name:'Fixture Collector'}}};
  };

  const offer={id:'demo',name:'Sample event',offer_type:'buy_x_get_y',buy_quantity:2,reward_quantity:1,qualifying_artwork_ids:['p'],reward_artwork_ids:['gift']};
  const quoted=[],checked=[];
  await page.route('**/api/customer/saved-items',route=>route.fulfill({json:{has_saved_record:true,cart_items:[painting],wishlist_items:[]}}));
  await page.route('**/api/account/profile',route=>route.fulfill({json:{userId:'fixture-customer',profile:{full_name:'Buyer',phone:'9999999999',address:'Test',city:'Delhi',state:'Delhi',pincode:'110001'}}}));
  await page.route('**/api/artwork-prices*',route=>route.fulfill({json:{collector_price:9999,original_price:9999,shipping_included:true}}));
  await page.route('**/api/cart-bundle-pricing',route=>{
    if(route.request().method()==='GET')return route.fulfill({json:{offers:[],hostOffers:[offer],shipping_included:true}});
    const body=route.request().postDataJSON();quoted.push(body);
    return route.fulfill({json:{items:Object.fromEntries(body.items.map(item=>[item.paintingId,{price:9999}])),subtotal:19998,shipping_included:true}});
  });
  await page.route('**/api/shipping-rates',route=>{checked.push(route.request().postDataJSON());return route.fulfill({json:{shipping_included:true,customer_total:19998,token:'fixture'}})});
  await page.addInitScript(session=>{localStorage.setItem('artiste.portal.session.v1',JSON.stringify(session));sessionStorage.setItem('artiste:open-cart','1')},makeSession('first'));
  await page.goto(host+'/collection');
  try{
    await page.getByText('Select eligible products',{exact:true}).click();
    assert.equal(await page.getByText(/recalculate delivery rates/i).count(),0);
    await page.getByRole('button',{name:/Eligible bonus.*Reward/i}).click();
    await page.getByRole('button',{name:'Add to Cart',exact:true}).last().click();
    await page.getByText(/Purchases 1.2 .*Rewards 1.1/).waitFor();
    assert(!quoted.some(b=>b.offerId));
    await page.getByLabel('Quantity').first().selectOption('2');
    await page.getByText(/Applied to 1 reward/).waitFor();
    await page.waitForTimeout(400);
    assert(quoted.some(b=>b.offerId==='demo'&&b.items.length===2&&b.items[0].quantity===2));
    assert(checked.some(b=>b.offerId==='demo'));
    await page.getByText('Remove offer',{exact:true}).click();
    await page.waitForTimeout(400);
    assert(!checked.at(-1).offerId);
    assert.deepEqual(errors,[]);
    console.log('PASS browser offer flow');
  }catch(error){console.log((await page.locator('body').innerText()).slice(-2300,-900), errors, quoted.length, checked.length);throw error}
}finally{await browser?.close();server.kill();api.close()}
