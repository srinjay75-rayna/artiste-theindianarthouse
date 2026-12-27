// After a production build, run with playwright-core and Chrome installed.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const artist = { id: 'a', artist_name: 'Test painter', creator_role: 'Painter', is_approved: true };
const painting = { id: 'p', artist_id: 'a', artist_name: artist.artist_name, title: 'Fixture Painting', category: 'Painting',
  medium: 'Oil on canvas', artwork_width_in: 24, artwork_height_in: 12, price: 10000, is_approved: true,
  image_url: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="blue"/></svg>') };
const api = createServer((req,res) => {
  const path = req.url.split('?')[0].split('/').pop();
  const fixtures = { paintings: [painting], artists: [artist], consume_api_rate_limit: {allowed:true}, orders: [{status:'Paid'}],
    certificates: [{issued_at:'2026-01-01',order_id:'internal',artwork_title:painting.title,artist_name:artist.artist_name,edition_total:1}] };
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify(fixtures[path] || []));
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
  browser = await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']});
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  page.on('console',msg => { if(msg.text().includes('3D Painting')) console.log(msg.text()); });
  page.setDefaultTimeout(6500);
  await page.route('**/*',route => route.request().url().startsWith(host) ? route.continue() : route.abort());
  for (let attempt=0;attempt<40;attempt++) {
    try { await fetch(host+'/verify'); break; } catch { await new Promise(r=>setTimeout(r,200)); }
  }
  for (const [path, passcode] of [['verify','fixture-collective'],['mentor','fixture-mentor']]) {
    const endpoint = host+'/api/art-o-adda/'+path;
    const login = passcode => page.request.post(endpoint,{data:{action:'login',passcode}});
    assert.equal((await login('wrong')).status(),401);
    assert.equal((await login(passcode)).status(),200);
    await page.context().clearCookies();
  }
  for (const path of ['/artist','/studio-vault-owner','/art-o-adda/artist','/art-o-adda/pranab-roy','/verify?serial=ART-PTG-2026-001','/']) {
    const response = await page.goto(host+path,{waitUntil:'domcontentloaded'});
    console.log(path,response.status());
    assert.ok(response.ok());
    if(path.startsWith('/verify')) await page.getByText(/Archive match/).waitFor();
  }
  await page.locator('.portrait-card').first().waitFor();
  assert.ok(await page.evaluate(()=>Boolean(document.querySelector('.portrait-card').compareDocumentPosition(document.querySelector('#journal')) & Node.DOCUMENT_POSITION_FOLLOWING)));
  assert.equal(await page.getByText(/Weekly Artiste.*No. 1/i).count(),0);
  assert.equal(await page.locator('#journal').count(),1);
  for(const width of [390,1280]) {
    await page.setViewportSize({width,height:850});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1), 'overflow '+width);
  }
  await page.goto(host+'/collection?tab=paintings');
  await page.locator('.art-card-media button').first().click();
  await page.getByText('Preview gold-sealed certificate').click();
  await page.locator('.seal-preview').waitFor();
  await page.locator('.modal-backdrop canvas').first().waitFor();
  const studio = page.locator('.modal-backdrop [data-studio3d="ready"]');
  await studio.waitFor();
  await studio.press('ArrowRight');
  await studio.press('Home');
  await page.getByText('True Size',{exact:true}).click();
  await page.locator('.scale-room').waitFor();
  await page.getByText('Quiet Study',{exact:true}).click();
  await page.locator('.scale-room[data-mood="study"]').waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.getByText(/View on Your Wall/).first().click();
  await page.getByText('Upload Wall Photo',{exact:true}).waitFor();
  const source = await readFile('lib/artwork-straighten.js','utf8');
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
    if(file.type!=='image/png'||ctx.getImageData(2,2,1,1).data[0]!==255||ctx.getImageData(2,77,1,1).data[2]!==255) throw Error('Crop orientation');
  },source.replace(/^import .*$/m,''));
  assert.deepEqual(errors,[]);
  console.log('Browser checks passed');
} finally {
  await browser?.close();
  server.kill();
  api.close();
}
