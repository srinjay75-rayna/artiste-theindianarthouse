// After a production build, run with playwright-core and Chrome installed.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const artist = { id: 'a', artist_name: 'Test painter', creator_role: 'Painter', is_approved: true };
const painting = { id: 'p', artist_id: 'a', artist_name: artist.artist_name, title: 'Fixture Painting', category: 'Painting',
  clean_crop_box: { version:2, displayVersion:1, manual:true, xmin:100, ymin:200, xmax:900, ymax:800 },
  medium: 'Oil on canvas', artwork_width_in: 24, artwork_height_in: 12, price: 10000, is_approved: true,
  image_url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="white"/><rect x="32" y="32" width="256" height="136" fill="black"/><rect x="40" y="40" width="240" height="120" fill="blue"/></svg>') };
const photographer={...artist,id:'b',creator_role:'Photographer',artist_name:'Test photographer'};
const photograph={...painting,id:'f0000000-1111-2222-3333-444444444444',artist_id:'b',artist_name:photographer.artist_name,
  title:'Fixture photograph',category:'Photography',medium:'Photography',stock_quantity:65,photo_aspect_ratio:'3:2'};
const api = createServer((req,res) => {
  const path = req.url.split('?')[0].split('/').pop();
  const fixtures = { paintings: [painting,photograph], artists: [artist,photographer],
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
  await page.route('**/api/public/announcement-banner', route => route.fulfill({json:{enabled:true,message:'Christmas collector offer',scroll_duration_seconds:14}}));
  for (const [path, passcode] of [['verify','fixture-collective'],['mentor','fixture-mentor']]) {
    const endpoint = host+'/api/art-o-adda/'+path;
    const login = passcode => page.request.post(endpoint,{data:{action:'login',passcode}});
    assert.equal((await login('wrong')).status(),401);
    assert.equal((await login(passcode)).status(),200);
    await page.context().clearCookies();
  }
  await page.route('**/api/art-o-adda/mentor', route => route.fulfill({json:{artist_names:['Fixture Painter']}}));
  await page.route('**/api/auth/send-otp', route => {
    assert.equal(route.request().postDataJSON().purpose, 'mentor_upload');
    return route.fulfill({json:{ok:true}});
  });
  await page.goto(host+'/art-o-adda/pranab-roy');
  await page.getByRole('button',{name:'Upload a painting',exact:true}).click();
  const uploadForm = page.locator('form').filter({has:page.getByLabel('Exact artist name')});
  await uploadForm.getByLabel('Exact artist name').fill('Fixture Painter');
  await uploadForm.getByLabel('Artist email').fill('painter@example.test');
  const publish = uploadForm.getByRole('button',{name:/publish artwork/i});
  assert.ok(await publish.isDisabled());
  await uploadForm.getByRole('button',{name:'Send upload code to artist'}).click();
  await uploadForm.getByLabel('Artist upload approval code').fill('123456');
  assert.ok(await publish.isEnabled());
  assert.ok(await uploadForm.locator('#artist-painting-photo').evaluate(input => input.multiple));
  await uploadForm.getByLabel('Artist email').fill('another@example.test');
  assert.ok(await publish.isDisabled());
  await page.unroute('**/api/auth/send-otp');
  await page.unroute('**/api/art-o-adda/mentor');
  async function verifyMotion(locator) {
    await locator.waitFor();
    await locator.scrollIntoViewIfNeeded();
    const sample = () => locator.evaluate(canvas => {
      if (!canvas.width || !canvas.height) return null;
      const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let hash=0;
      for(let i=0;i<pixels.length;i+=28) hash=(hash*31+pixels[i])|0;
      return hash;
    });
    let first = null;
    const deadline = Date.now() + 6500;
    while (Date.now() < deadline) {
      const current = await sample();
      if (current !== null) {
        if (first !== null && current !== first) return;
        first = current;
      }
      await locator.page().waitForTimeout(100);
    }
    assert.fail('Expected two distinct rendered frames for '+locator);

  }
  if(process.env.WALL_ONLY) await page.goto(host+'/collection');
  else {
  const mobile = await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:360,height:800}});
  mobile.setDefaultTimeout(6500);
  await mobile.route('**/*',route => route.request().url().startsWith(host) ? route.continue() : route.abort());
  await mobile.goto(host+'/');
  const houseMenu = mobile.getByRole('button',{name:'Open navigation menu',exact:true});
  await houseMenu.tap();
  await mobile.getByRole('dialog',{name:'A considered art house.'}).getByLabel('Close navigation menu').tap();
  await verifyMotion(mobile.locator('[data-art-stage=hero]'));
  const dots=mobile.locator('[data-art-stage=background]');
  await verifyMotion(dots);
  const privateDoc=await mobile.request.get(host+'/api/order-documents/00000000-1111-2222-3333-444444444444');
  assert.equal(privateDoc.status(),401);
  await mobile.evaluate(()=>{
    const event = new Event('beforeinstallprompt',{cancelable:true});
    event.prompt = () => { window.promptOpened = true; };
    window.dispatchEvent(event);
  });
  await mobile.getByLabel('Open navigation',{exact:true}).tap();
  await mobile.getByText('Install Artiste',{exact:true}).tap();
  assert.ok(await mobile.evaluate(()=>window.promptOpened));
  assert.equal(await mobile.locator('.motion-toggle:visible').count(),0);
  assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await mobile.locator('nav[aria-label="Mobile navigation"] a').first().tap();
  assert.ok(await mobile.locator('.link-dots').evaluate(el=>el.getAnimations().length));
  for(const [width,path] of [[320,'/account'],[390,'/artist'],[430,'/art-o-adda/pranab-roy']]){
    await mobile.setViewportSize({width,height:800});
    await mobile.goto(host+path);
    await mobile.locator('.atelier-space').scrollIntoViewIfNeeded();
    for(const kind of ['wing-left','atelier','wing-right','rail-left','rail-right']){
      await verifyMotion(mobile.locator('[data-art-stage='+kind+']'));
    }
    assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await mobile.emulateMedia({reducedMotion:'reduce'});
  await mobile.evaluate(()=>localStorage.removeItem('artiste-motion'));
  await mobile.reload();
  await mobile.waitForSelector('.site-navbar');
  assert.equal(await mobile.locator('.motion-toggle:visible').count(),0);
  await mobile.getByLabel('Open navigation',{exact:true}).tap();
  await mobile.getByText('Add Artiste to Home Screen').tap();
  await mobile.getByText(/In Chrome, open/).waitFor();
  await verifyMotion(dots);
  await mobile.close();
  const iphone=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'});
  await iphone.route('**/*',r=>r.request().url().startsWith(host)?r.continue():r.abort());
  await iphone.goto(host+'/');
  await iphone.getByLabel('Open navigation',{exact:true}).tap();
  await iphone.getByText('Add Artiste to Home Screen').tap();
  await iphone.getByText(/On iPhone or iPad, tap Share/).waitFor();
  await iphone.close();
  for (const path of ['/account','/artist','/studio-vault-owner','/art-o-adda/artist','/art-o-adda/pranab-roy','/verify?serial=ART-PTG-2026-001','/invoice/fixture','/certificate/fixture','/journal','/']) {
    const response = await page.goto(host+path,{waitUntil:'domcontentloaded'});
    console.log(path,response.status());
    assert.ok(response.ok());
    await page.locator(".rayna-launcher-row canvas:not([hidden])").waitFor();
    if(path==='/artist'||path==='/invoice/fixture'){
      const rayna=page.locator('.rayna-launcher-row canvas');
      const still=await rayna.screenshot();
      await page.waitForTimeout(350);
      assert.ok(!still.equals(await rayna.screenshot()));
    }
    if(path==='/art-o-adda/artist') await page.waitForURL('**/art-o-adda');
    await verifyMotion(page.locator('[data-art-stage=rail-left]'));
    if(['/account','/artist','/art-o-adda/artist','/art-o-adda/pranab-roy'].includes(path)){
      const stage=page.locator('[data-art-stage=atelier]').first();
      await stage.scrollIntoViewIfNeeded();
      await verifyMotion(stage);
      for(const side of ['left','right']){
        const wing=page.locator('[data-art-stage=wing-'+side+']');
        assert.equal(await wing.getAttribute('data-motif'),await stage.getAttribute('data-motif'));
        await verifyMotion(wing);
      }
      assert.equal(await stage.getAttribute('data-motif'),path.startsWith('/art-o-adda')?'painting':'mixed');
    }
    if(path==='/studio-vault-owner'){
      const studio=page.locator('[data-art-stage=atelier]');
      await verifyMotion(studio);
      await page.locator('input[type=password]').first().fill('local-demo');
      await page.waitForTimeout(180);
    }
    if(path.startsWith('/verify')) await page.getByText(/Archive match/).waitFor();
  }
  await page.locator('.portrait-card').first().waitFor();
  assert.ok(await page.evaluate(()=>Boolean(document.querySelector('.portrait-card').compareDocumentPosition(document.querySelector('#journal')) & Node.DOCUMENT_POSITION_FOLLOWING)));
  assert.equal(await page.getByText(/Weekly Artiste.*No. 1/i).count(),0);
  assert.equal(await page.locator('#journal').count(),1);
  for(const width of [390,1280]) {
    await page.setViewportSize({width,height:850});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1), 'overflow '+width);
    assert.ok(await page.locator('.house-action').evaluateAll(actions =>
      actions.every(action => action.scrollWidth <= action.clientWidth + 1)), 'button overflow '+width);
  }
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.setViewportSize({width:390,height:850});
  const banner = page.locator('.occasion-privilege-track');
  await banner.waitFor();
  assert.equal(await page.getByText('Original works · Carefully packed · Free shipping across India').count(),1);
  assert.ok(await banner.evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=11));
  assert.equal(await page.locator('main > p').filter({hasText:'Free Insured Shipping Across India'}).count(),0);
  const firstBannerPosition = await banner.evaluate(el=>getComputedStyle(el).transform);
  await page.waitForTimeout(300);
  assert.notEqual(await banner.evaluate(el=>getComputedStyle(el).transform),firstBannerPosition);
  await page.setViewportSize({width:1280,height:850});
  const hero = page.locator('[data-art-stage=hero]');
  await verifyMotion(hero);
  const framePose=()=>page.locator('.hero-frame').evaluate(el=>el.style.transform);
  const pose=await framePose();
  assert.match(pose,/perspective/);
  await page.mouse.move(1000,340);
  await page.waitForTimeout(250);
  assert.notEqual(await framePose(),pose);
  await page.getByRole('button',{name:'Open navigation menu'}).click();
  await page.waitForFunction(()=>document.querySelector('#artiste-collector-drawer').getBoundingClientRect().left===0);
  await page.locator('#artiste-collector-drawer canvas').scrollIntoViewIfNeeded();
  await verifyMotion(page.locator('#artiste-collector-drawer canvas'));
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:390,height:850});
  await page.evaluate(()=>window.dispatchEvent(new Event('artiste:mentor-sign-in')));
  const welcome = page.locator('.studio-welcome');
  await page.locator('.studio-welcome[data-phase=peek]').waitFor();
  const peek = await welcome.boundingBox();
  await page.getByText('Hello, Pranab Roy!',{exact:true}).waitFor();
  await welcome.locator('canvas').waitFor();
  await page.waitForTimeout(750);
  const greetingBox = await welcome.boundingBox();
  assert.ok(greetingBox.x > peek.x+40);
  const launcherBox = await page.locator('.rayna-launcher-row').boundingBox();
  assert.ok(greetingBox.y + greetingBox.height <= launcherBox.y,'Welcome covers Rayna');
  const figure = welcome.locator('canvas');
  const firstWave = await figure.screenshot();
  await page.waitForTimeout(280);
  assert.ok(!(await figure.screenshot()).equals(firstWave),'3D figure should move');
  await page.getByRole('button',{name:'Dismiss welcome'}).click();
  await welcome.waitFor({state:'detached'});
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('artiste:host-login',{detail:'Test Host'})));
  await page.getByText('Hello, Test Host!',{exact:true}).waitFor();
  await page.locator('.studio-welcome[data-phase=exit]').waitFor();
  await welcome.waitFor({state:'detached',timeout:8500});
  const makeSession = suffix => {
    const payload = {profileId:'fixture-profile',userId:'fixture-customer',email:'fixture@example.test',accountType:'customer',exp:Math.floor(Date.now()/1000)+3600};
    return {access_token:`v1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${suffix}`,user:{id:payload.userId,email:payload.email,user_metadata:{full_name:'Fixture Collector'}}};
  };
  await page.evaluate(session => {
    localStorage.setItem('artiste.portal.session.v1',JSON.stringify(session));
    dispatchEvent(new Event('artiste:portal-session-change'));
  },makeSession('first'));
  await page.getByText('Hello, Fixture Collector!',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Dismiss welcome'}).click();
  await page.reload();
  assert.equal(await page.locator('.studio-welcome').count(),0,'greeting must stay dismissed across navigation');
  await page.evaluate(() => {
    localStorage.removeItem('artiste.portal.session.v1');
    localStorage.removeItem('artiste:greeted-session');
    dispatchEvent(new Event('artiste:portal-session-change'));
  });
  await page.evaluate(session => {
    localStorage.setItem('artiste.portal.session.v1',JSON.stringify(session));
    dispatchEvent(new Event('artiste:portal-session-change'));
  },makeSession('second'));
  await page.getByText('Hello, Fixture Collector!',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Dismiss welcome'}).click();
  await page.setViewportSize({width:1280,height:850});
  const frameAnimation = () => page.locator('.hero-frame').evaluate(el => getComputedStyle(el).animationName);
  assert.equal(await frameAnimation(),'frame-sway');
  const sunPosition = () => page.locator('.hero-sun').evaluate(el => getComputedStyle(el).transform);
  const start = await sunPosition();
  await page.waitForTimeout(450);
  assert.notEqual(await sunPosition(), start);
  assert.equal(await page.getByRole('button',{name:/^(Play|Pause) animations$/}).count(),0);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await frameAnimation(),'frame-sway');
  await page.locator('.passing-gallery button').first().press('Enter');
  assert.equal(await page.locator('.seal-preview').count(),0);
  await page.getByRole('dialog',{name:/collection viewing room/i}).getByText('Fixture Painting',{exact:true}).first().waitFor();
  await page.getByLabel('Close details').click();
  await page.getByRole('button',{name:/surprise me/i}).click();
  await page.getByRole('dialog',{name:/collection viewing room/i}).waitFor();
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.goto(host+'/collection?tab=paintings');
  const collective = page.getByRole('button',{name:'Art O Adda',exact:true});
  await collective.click();
  await page.getByText('No works match these filters.').waitFor();
  await page.getByRole('button',{name:'Clear all filters'}).click();
  assert.equal(await collective.getAttribute('aria-pressed'),'false');
  }
  const originalFace = page.locator('.art-card--painting .hung-piece[data-ready=true] .hung-face').first();
  await originalFace.waitFor();
  assert.deepEqual(await originalFace.evaluate(face => [face.style.width, face.style.height, face.style.transform]), ['100%', '100%', '']);
  assert.equal(await originalFace.evaluate(face => Number(face.closest('.hung-piece').style.getPropertyValue('--ratio'))), 320 / 200);
  const cardStage=page.locator('.art-card-media [data-art-stage=card]').first();
  await cardStage.scrollIntoViewIfNeeded();
  await verifyMotion(cardStage);
  await page.locator('.art-card-media button').first().click();
  await page.locator('.modal-backdrop canvas').first().waitFor();
  const studio = page.locator('.modal-backdrop [data-studio3d="ready"]');
  await studio.waitFor();
  await page.waitForFunction(()=>{const c=document.querySelector('[data-studio3d] canvas');return c?.width===Math.round(c?.parentElement.clientWidth*2.5);});
  assert.equal(await page.getByText('Expand Full Stage').count(),0);
  await page.getByLabel('Add a slim profile',{exact:false}).check();
  await page.getByText('Matte black',{exact:true}).click();
  await studio.waitFor();
  for(let i=0;i<4;i++) await page.getByLabel('Zoom in',{exact:true}).click();
  await page.getByText('1.6\u00d7',{exact:true}).waitFor();
  await studio.press('ArrowRight');
  await studio.press('Home');
  assert.equal(await page.getByText('True Size',{exact:true}).count(),0);
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.getByText(/View on Your Wall|Show full photo/).count(),0);
  for(const width of [1280,360,430]){
    await page.setViewportSize({width,height:844});
    const wall=page.getByText('Place on Wall in 3D').first();
    await wall.click();
    const face=page.locator('.mounted-piece .hung-piece[data-ready=true]');
    await face.waitFor();
    const box=await face.boundingBox();
    assert.ok(box.width>40 && box.height>10);
    await page.locator('[data-wall-preview]').getByLabel(/Orbit/).press('ArrowRight');
    await page.getByText('Orbit 1\u00b0',{exact:true}).waitFor();
    const stage=page.locator('[data-wall-preview] .touch-none');
    await stage.scrollIntoViewIfNeeded();
    const before=await face.boundingBox();
    await page.mouse.move(before.x+10,before.y+10);
    await page.mouse.down();
    await page.mouse.move(before.x+30,before.y+10,{steps:3});
    await page.mouse.up();
    assert.ok((await face.boundingBox()).x>before.x+10);
    if(width===360) await page.evaluate(()=>{
      navigator.mediaDevices.getUserMedia=async()=>{
        const camera=document.createElement('canvas');
        camera.width=640; camera.height=480;
        camera.getContext('2d').fillRect(0,0,640,480);
        return window.testCamera=camera.captureStream(24);
      };
    });
    await page.getByText('Live Camera',{exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-wall-preview] video')?.videoWidth>0,null,{timeout:12000}).catch(async err=>{
      console.log(width,await page.locator('[data-wall-preview]').allTextContents(),await page.evaluate(()=>document.querySelector('[data-wall-preview] video')?.srcObject?.active));
      throw err;
    });
    await page.getByLabel(/Visible wall width/).fill('72');
    await page.waitForFunction(()=>{
      const face=document.querySelector('.mounted-piece .hung-piece');
      return Math.abs(face.offsetWidth*3-document.querySelector('[data-wall-preview] .touch-none').clientWidth)<3;
    });
    await page.getByText('3D Studio',{exact:true}).click();
    if(width<500) await page.waitForFunction(()=>!window.testCamera.active);
    await page.getByText('Close Preview',{exact:true}).click();
  }
  await studio.waitFor();
  await page.locator('.modal-backdrop .cursor-zoom-in').first().click();
  await page.getByLabel('Close full-screen artwork').waitFor();
  await page.keyboard.press('Escape');
  await page.getByLabel('Close full-screen artwork').waitFor({state:'detached'});
  await page.getByLabel('Close details').waitFor();
  await page.mouse.click(2,2);
  await page.getByLabel('Close details').waitFor({state:'detached'});
  await page.goto(host+'/collection?tab=photography');
  await page.locator('.art-card--photography .art-card-media button').first().click();
  assert.equal(await page.locator('.seal-preview').count(),0);
  assert.equal(await page.getByText(/Preview gold-sealed certificate/i).count(),0);
  await page.getByText('Build Your Photography Edition').waitFor();
  const pricing=await page.request.get(host+'/api/photography/prices?paintingId='+photograph.id);
  assert.equal(pricing.status(),200);
  const editions=await page.request.get(host+'/api/photography/editions?paintingId='+photograph.id);
  assert.equal(editions.status(),200);
  assert.deepEqual((await editions.json()).editions.slice(0,4).map(row=>row.edition_limit),[30,20,10,5]);
  await page.getByText('Place on Wall in 3D').first().click();
  await page.locator('[data-wall-preview]').waitFor();
  await page.mouse.click(2,2);
  await page.locator('[data-wall-preview]').waitFor({state:'detached'});
  await page.keyboard.press('Escape');
  await page.locator('.modal-backdrop').waitFor({state:'detached'});
  const upload = await readFile('lib/artwork-direct-upload.js','utf8');
  await page.evaluate(async code => {
    const {makeWebPreview} = await import(URL.createObjectURL(new Blob([code], {type:'text/javascript'})));
    const canvas=document.createElement('canvas');
    canvas.width=3200; canvas.height=1800;
    const file=await new Promise(resolve=>canvas.toBlob(resolve));
    const preview=await makeWebPreview(file,true);
    const image=await createImageBitmap(preview);
    if(image.width!==3200 || image.height!==1800 || preview!==file) throw Error('Preview lost native resolution or was re-encoded');
    image.close();
    canvas.width=1800;
    canvas.height=1500;
    const ctx=canvas.getContext('2d');
    const noise=ctx.createImageData(canvas.width,canvas.height);
    let seed=17;
    for(let i=0;i<noise.data.length;i+=4) {
      seed=(1664525*seed+1013904223)>>>0;
      noise.data[i]=seed>>>24;
      noise.data[i+1]=(seed>>>16)&255;
      noise.data[i+2]=(seed>>>8)&255;
      noise.data[i+3]=255;
    }
    ctx.putImageData(noise,0,0);
    const oversized=await new Promise(resolve=>canvas.toBlob(resolve));
    if(oversized.size<=5*1024*1024) throw Error('Expected a lossless preview over the storage limit');
    const smaller=await makeWebPreview(oversized,true);
    if(smaller.type!=='image/png' || smaller.size>5*1024*1024) throw Error('Fallback preview must remain lossless');
  },upload.split('function directStorageEndpoint')[0].replace(/^import .*$/gm,'')+'\nexport {makeWebPreview}');
  await page.evaluate(async code => {
    const mod = await import(URL.createObjectURL(new Blob([code], {type:'text/javascript'})));
    const canvas=document.createElement('canvas');
    canvas.width=2101; canvas.height=2962;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#392538'; ctx.fillRect(0,0,2101,2962);
    ctx.fillStyle='#ff0000'; ctx.fillRect(2100,2961,1,1);
    const file=await new Promise(resolve=>canvas.toBlob(resolve));
    const strips=await mod.splitSurface(file);
    const src='/work/preview-native-'+strips.length+'.png';
    const paths=mod.stripPaths(src);
    const original=window.fetch;
    try {
      window.fetch=async url=>new Response(strips[paths.indexOf(url)]);
      const decoded=await createImageBitmap(await mod.nativeSurface(src));
      ctx.clearRect(0,0,2101,2962);
      ctx.drawImage(decoded,0,0);
      if(decoded.width!==2101 || decoded.height!==2962 || ctx.getImageData(2100,2961,1,1).data[0]!==255)
        throw Error('Lost native painting detail');
      decoded.close();
    } finally { window.fetch=original; }
  },await readFile('lib/painting-surface.js','utf8'));
  const moduleUrl = async path => 'data:text/javascript;base64,' + (await readFile(path)).toString('base64');
  const source = (await readFile('lib/artwork-straighten.js','utf8'))
    .replace('@/lib/artwork-edges', await moduleUrl('lib/artwork-edges.js'))
    .replace('./painting-light.mjs', await moduleUrl('lib/painting-light.mjs'));
  await page.evaluate(async code => {
    const mod = await import(URL.createObjectURL(new Blob([code], {type:'text/javascript'})));
    const canvas = document.createElement('canvas');
    canvas.width=120; canvas.height=80;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#f00'; ctx.fillRect(0,0,120,40);
    ctx.fillStyle='#00f'; ctx.fillRect(0,40,120,40);
    const corners={topLeft:{x:0,y:0},topRight:{x:1,y:0},bottomRight:{x:1,y:1},bottomLeft:{x:0,y:1}};
    const rotated = mod.rotateBitmapClockwise(canvas,1);
    if(rotated.width!==80 || rotated.height!==120 || rotated.getContext('2d').getImageData(2,2,1,1).data[2]!==255) throw Error('Quarter turn');
    const {file} = await mod.straightenArtwork({source:canvas,corners,widthIn:24,heightIn:16});
    ctx.drawImage(await createImageBitmap(file),0,0);
    if(ctx.getImageData(2,2,1,1).data[0]!==255||ctx.getImageData(2,77,1,1).data[2]!==255) throw Error('Crop orientation');
    canvas.width=2101; canvas.height=2962;
    ctx.fillStyle='#f00'; ctx.fillRect(0,0,2101,2962);
    ctx.fillStyle='#00f'; ctx.fillRect(0,40,120,40);
    ctx.fillRect(2100,2961,1,1);
    const full = await mod.straightenArtwork({source:canvas,corners,widthIn:2101,heightIn:2962});
    const native = await createImageBitmap(full.file);
    ctx.clearRect(0,0,2101,2962);
    ctx.drawImage(native,0,0);
    if(native.width!==2101 || native.height!==2962 || ctx.getImageData(2100,2961,1,1).data[2]!==255) throw Error('Native warp failed');
    native.close();
    URL.revokeObjectURL(full.previewUrl);
    if(file.type!=='image/png'||ctx.getImageData(2,2,1,1).data[0]!==255||ctx.getImageData(2,77,1,1).data[2]!==255) throw Error('Crop orientation');
    canvas.width=256; canvas.height=256;
    const gradient=ctx.createLinearGradient(0,0,256,0);
    gradient.addColorStop(0,'#aaa'); gradient.addColorStop(1,'#eee');
    ctx.fillStyle=gradient; ctx.fillRect(0,0,256,256);
    const balanced=await mod.straightenArtwork({source:canvas,corners,correctLight:true});
    if(!balanced.lightAdjusted || ctx.getImageData(0,0,1,1).data[0]>175) throw Error('Original changed or gradient missed');
    ctx.drawImage(await createImageBitmap(balanced.file),0,0);
    if(ctx.getImageData(5,5,1,1).data[0]<215) throw Error('Shadow remained');
    URL.revokeObjectURL(balanced.previewUrl);
  },source);
  assert.deepEqual(errors,[]);
  console.log('Browser checks passed');
} finally {
  await browser?.close();
  server.kill();
  api.close();
}
