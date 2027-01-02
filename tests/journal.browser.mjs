import sharp from 'sharp';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';

const host = 'http://127.0.0.1:39252';
const url = 'http://127.0.0.1:39251';
const author = { slug:'arundhati-basu', name:'Arundhati Basu' };
const files = new Map();
let bucket = null;
const api = createServer(async (req,res) => {
  res.setHeader('Content-Type','application/json');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  const path = req.url.split('?')[0].replace('/storage/v1/','');
  function missing() {
    res.statusCode = 400;
    res.end(JSON.stringify({ statusCode:'404',message:'Not found' }));
  }
  if (path.includes('consume_api_rate_limit')) return res.end('{"allowed":true}');
  if (path === 'bucket') {
    bucket = JSON.parse(raw);
    return res.end(JSON.stringify(bucket));
  }
  if (path.startsWith('bucket/')) return bucket ? res.end(JSON.stringify(bucket)) : missing();
  if (path.startsWith('object/list/')) {
    if (!bucket) return missing();
    const names = [...files.keys()].filter(key=>key.startsWith('entries/')).map(key=>({name:key.slice(8)}));
    return res.end(JSON.stringify(names));
  }
  if (path.startsWith('object/')) {
    const key = path.split('artiste-writer-journals/')[1];
    if (req.method === 'POST') {
      if (key.startsWith('portraits/')) {
        const fields = await new Response(raw,{ headers:{'content-type':req.headers['content-type']} }).formData();
        files.set(key,Buffer.from(await fields.get('').arrayBuffer()));
      } else files.set(key,raw);
      return res.end(JSON.stringify({Key:key}));
    }
    if (!files.has(key)) return missing();
    if (key.startsWith('portraits/')) res.setHeader('Content-Type','image/png');
    return res.end(files.get(key));
  }
  res.end('[]');
});
api.listen(39251,'127.0.0.1');
await once(api,'listening');
const server = spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','39252'], {
  windowsHide:true,stdio:'inherit',env:{...process.env,NEXT_PUBLIC_SUPABASE_URL:url,NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture',ARUNDHATI_BASU_PASSCODE:'test-code'}
});
let browser;
try {
  browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge',headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844}});
  await page.route('**/*',r => [host,url].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort());
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  for (let i=0;i<40;i++) {
    try { await fetch(host+'/journal/'+author.slug); break; } catch { await new Promise(r=>setTimeout(r,200)); }
  }
  await page.goto(host+'/journal/'+author.slug);
  await page.locator('header a.house-action[href="/journal"] > svg:last-child').waitFor();
  await page.locator('aside button.house-action > svg:last-child').waitFor();
  const nib = page.locator('g[filter="url(#penShadow)"]');
  const position = await nib.getAttribute('transform');
  await page.waitForFunction(initial => document.querySelector('g[filter="url(#penShadow)"]').getAttribute('transform') !== initial,position);
  const click = name => page.getByRole('button',{name,exact:true}).click();
  await click('Journal Super Admin');
  const passcode = page.locator('[name=passcode]');
  await passcode.fill('incorrect');
  await click('Sign in');
  await page.getByText('Incorrect journal passcode.').waitFor();
  assert.equal(bucket,null);
  await passcode.fill('test-code');
  await click('Sign in');
  await click('Change profile photo');
  await page.getByRole('dialog').getByRole('button',{name:'Cancel'}).click();
  await page.locator('aside button[aria-label="Change profile photo"]').evaluate(async button => {
    const canvas = document.createElement('canvas');
    const image = await new Promise(resolve => canvas.toBlob(resolve));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([image],'drop.png',{type:'image/png'}));
    button.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer}));
  });
  await page.getByAltText('Circular crop preview').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(files.size,0);
  await click('Edit profile');
  assert.equal(bucket.public,false);
  await click('Add photo');
  const png = await sharp({create:{width:3600,height:2400,channels:3,background:'#cc7744'}}).png().toBuffer();
  await page.locator('[name=portrait]').setInputFiles({name:'portrait.png',mimeType:'image/png',buffer:png});
  const crop = page.getByRole('group',{name:'Position photo with arrow keys'});
  await crop.waitFor();
  await page.getByRole('slider').fill('1.5');
  const box = await crop.boundingBox();
  const touch = await page.context().newCDPSession(page);
  const pinch = (type,distance) => touch.send('Input.dispatchTouchEvent',{type,
    touchPoints:distance ? [-1,1].map((side,id)=>({id,x:box.x+box.width/2+side*distance,y:box.y+box.height/2})) : []});
  await pinch('touchStart',35);
  await pinch('touchMove',70);
  await pinch('touchEnd',0);
  await page.waitForFunction(()=>Number(document.querySelector('dialog input[type=range]').value)>2);
  await page.getByRole('slider').fill('1.5');
  await page.mouse.move(box.x+70,box.y+90);
  await page.mouse.down();
  await page.mouse.move(box.x+115,box.y+120,{steps:5});
  await page.mouse.up();
  assert.ok(parseFloat(await crop.locator('img').evaluate(img=>img.style.left)) > -62.5);
  await click('Save photo');
  await page.getByText('Your profile photo has been updated.').waitFor();
  const portrait = [...files.entries()].find(([key])=>key.startsWith('portraits/'))[1];
  const metadata = await sharp(portrait).metadata();
  assert.deepEqual([metadata.width,metadata.height],[1600,1600]);
  await page.getByLabel('About me').fill('A writer in Kolkata');
  await click('Save profile');
  await page.getByText('A writer in Kolkata').waitFor();
  await click('Write a journal');
  await page.getByLabel('Title',{exact:true}).fill('First entry');
  await page.getByLabel('Journal text').fill('Morning light');
  await click('Post');
  await page.getByText('First entry').waitFor();
  await click('Edit');
  await page.getByLabel('Journal text').fill('Evening light');
  await click('Save changes');
  await page.getByText('Your changes are live.').waitFor();
  const posts = [...files.entries()].filter(([key])=>key.startsWith('entries/'));
  assert.equal(posts.length,1);
  assert.equal(JSON.parse(posts[0][1]).slug,author.slug);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await click('Sign out');
  await page.getByText('Journal Super Admin').waitFor();
  const unauthorized = await page.request.post(host+'/api/journal/writer?slug='+author.slug+'&action=publish',{headers:{'X-Journal':'writer'},data:{title:'test',body:'test'}});
  assert.equal(unauthorized.status(),401);
  await page.goto(host+'/journal');
  await page.getByText('First entry').click();
  await page.getByText('Evening light').waitFor();
  await page.getByAltText(author.name).waitFor();
  await page.getByText('A writer in Kolkata').waitFor();
  await page.goto(host+'/#journal');
  await page.locator('#journal').getByText('First entry').waitFor();
  assert.equal(await page.locator('#journal article').count(),6);
  assert.deepEqual(errors,[]);
  console.log('Journal writer and reader checks passed');
} finally {
  await browser?.close();
  server.kill();
  api.close();
}
