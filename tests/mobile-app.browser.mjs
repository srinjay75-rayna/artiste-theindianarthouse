import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const api = createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json');
  response.end('[]');
});
api.listen(0, '127.0.0.1');
await once(api, 'listening');
const host = 'http://127.0.0.1:39128';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '39128'], {
  windowsHide: true, stdio: 'pipe', env: { ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${api.address().port}`,
    SUPABASE_SERVICE_ROLE_KEY: 'fixture', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture',
    ART_O_ADDA_PASSCODE: 'fixture', ART_O_ADDA_SESSION_SECRET: 'fixture',
  },
});
let browser;
try {
  for (let attempt = 0; attempt < 60; attempt++) {
    try { await fetch(host + '/manifest.json'); break; }
    catch { await new Promise((resolve) => setTimeout(resolve, 250)); }
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 360, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Keep third-party fonts, analytics and checkout outside this layout check.
  await context.route('**/*', (route) => route.request().url().startsWith(host) ? route.continue() : route.abort());
  await context.route('**/api/public/announcement-banner', route => route.fulfill({
    json: { enabled: true, message: 'Christmas exhibition', scroll_duration_seconds: 14 },
  }));
  await page.goto(host);
  await page.getByLabel('Open navigation', { exact: true }).waitFor();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
  });
  const manifest = await (await page.request.get(host + '/manifest.json')).json();
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.id, '/');
  for (const icon of manifest.icons) assert.equal((await page.request.get(host + icon.src)).status(), 200);
  assert.equal(await page.locator('link[rel="apple-touch-icon"]').count(), 1);
  assert.match(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'), /apple-touch-icon/);
  assert.equal(await page.locator('.site-navbar .artiste-logo-mark').getAttribute('src'), '/artiste-mark.png');
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));

  for (const width of [320, 360, 390, 430, 640, 767, 844, 1023]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Home overflow at ${width}px`);
    assert.equal(await page.locator('.motion-toggle:visible').count(), 0);
    const brand = await page.locator('.site-navbar-inner > a').boundingBox();
    const menu = await page.getByLabel('Open navigation', { exact: true }).boundingBox();
    assert.ok(brand.x + brand.width <= menu.x, `Header overlap at ${width}px`);
    assert.ok(menu.width >= 44 && menu.height >= 44);
  }
  await page.setViewportSize({ width: 360, height: 800 });
  const drawerButton = page.getByLabel('Open navigation menu', { exact: true });
  await drawerButton.click();
  assert.equal(await drawerButton.getAttribute('aria-expanded'), 'true');
  await page.locator('#artiste-collector-drawer').getByLabel('Close navigation menu').click();
  assert.equal(await drawerButton.getAttribute('aria-expanded'), 'false');
  await page.screenshot({ path: join(tmpdir(), 'artiste-mobile-home.png') });
  assert.ok(await page.locator('.hero-note').isVisible(), 'Mobile retains the hero caption');
  const portrait = page.locator('.rayna-character canvas');
  await portrait.waitFor({ state: 'visible' });
  await portrait.evaluate(canvas => {
    const gl = canvas.getContext('webgl2');
    const extension = gl.getExtension('WEBGL_lose_context');
    if (!extension) throw new Error('Context loss test extension unavailable');
    extension.loseContext();
    setTimeout(() => extension.restoreContext(), 100);
  });
  await page.waitForTimeout(600);
  const portraitBefore = await portrait.screenshot();
  await page.waitForTimeout(350);
  assert.ok(!portraitBefore.equals(await portrait.screenshot()), 'Rayna animates after WebGL restoration');
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => { window.installPromptOpened = true; };
    event.userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(event);
  });
  await page.getByLabel('Open navigation', { exact: true }).tap();
  assert.equal(await page.getByRole('button', { name: /^(Play|Pause) animations$/ }).count(), 0);
  await page.getByRole('button', { name: 'Install Artiste', exact: true }).tap();
  assert.ok(await page.evaluate(() => window.installPromptOpened));
  await page.getByText('Add Artiste to Home Screen', { exact: true }).tap();
  await page.getByText(/In Chrome, open the three-dot menu/).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await page.getByText('Add Artiste to Home Screen', { exact: true }).waitFor({ state:'detached' });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => localStorage.setItem('artiste-motion', 'paused'));
  await page.reload();
  await page.waitForSelector('.site-navbar');
  assert.equal(await page.locator('.motion-toggle:visible').count(), 0);
  const background = page.locator('[data-art-stage="background"]');
  async function moving() {
    await page.waitForTimeout(150);
    const before = await background.evaluate(canvas => canvas.toDataURL());
    await page.waitForTimeout(350);
    assert.notEqual(await background.evaluate(canvas => canvas.toDataURL()), before, 'Stage must animate after resume');
  }
  await moving();
  for (const event of ['pageshow', 'focus', 'resume', 'visibilitychange']) {
    await page.evaluate(name => {
      (['resume', 'visibilitychange'].includes(name) ? document : window).dispatchEvent(new Event(name));
    }, event);
    await moving();
  }
  // Simulate a reclaimed 2D buffer, then restoration by the browser.
  await background.evaluate(canvas => {
    canvas.dispatchEvent(new Event('contextlost', { cancelable: true }));
    canvas.width = 0;
    canvas.dispatchEvent(new Event('contextrestored'));
  });
  await moving();
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const selector of ['.occasion-privilege-track', '.site-navbar .artiste-logo-orbit']) {
      const element = page.locator(selector);
      const sample = () => element.evaluate(el => el.getBoundingClientRect().x + ':' + getComputedStyle(el).rotate);
      const before = await sample();
      await page.waitForTimeout(250);
      assert.notEqual(await sample(), before, selector + ' must move at ' + width + 'px');
    }
  }
  await page.setViewportSize({ width: 360, height: 800 });

  for (const path of ['/collection?tab=all', '/photography', '/artists', '/journal', '/account']) {
    await page.goto(host + path);
    await page.locator('.site-navbar').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow on ${path}`);
  }
  await context.setOffline(true);
  await page.goto(host + '/collection?offline-check=1');
  await page.getByRole('heading', { name: 'A moment between visits.' }).waitFor();
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.locator('.site-navbar').waitFor();
  const cached = await page.evaluate(async () => {
    const names = await caches.keys();
    return Promise.all(names.filter((name) => name.startsWith('artiste-')).map(async (name) =>
      (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname)));
  });
  assert.deepEqual(cached.flat(), ['/offline.html']);

  const iphone = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' });
  await iphone.route('**/*', (route) => route.request().url().startsWith(host) ? route.continue() : route.abort());
  await iphone.goto(host);
  await iphone.getByLabel('Open navigation', { exact: true }).tap();
  await iphone.getByText('Add Artiste to Home Screen', { exact: true }).tap();
  await iphone.getByText(/On iPhone or iPad, tap Share/).waitFor();
  const studio = await browser.newPage({ viewport: { width: 900, height: 900 }, serviceWorkers: 'block' });
  const painting = { id: 'example', title: 'Landscape', category: 'Painting', medium: 'Oil',
    image_url: host + '/artiste-mark.png', price: 5000, artwork_width_in: 12, artwork_height_in: 8 };
  await studio.addInitScript(() => {
    const payload = { profileId: 'fixture', userId: 'fixture', email: 'fixture@example.test',
      accountType: 'artist', creatorRole: 'Painter', exp: Math.floor(Date.now()/1000) + 3600 };
    localStorage.setItem('artiste.portal.session.v1', JSON.stringify({ access_token: 'v1.' + btoa(JSON.stringify(payload)) + '.fixture' }));
    localStorage.setItem('artiste.portal.session.v1.last_activity', String(Date.now()));
  });
  let paidAmount = 0;
  await studio.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== host) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const responses = {
      '/api/artist/profile': {
        artist: { id:'fixture', artist_name:'Painter', creator_role:'Painter', is_founding_artist:true, organization_name:'Art O Adda' },
        application:{ status:'approved' },
        ledger: [{ id:'payout', order_id:'sale', gross_amount:5000, artist_payout:3500, platform_fee:1500,
          payout_paid_amount:paidAmount, painting_titles:['Sold landscape'] }],
      },
      '/api/artist/paintings': { paintings:[painting] },
      '/api/artist/paintings/example/master': { url:painting.image_url },
      '/api/artist/paintings/example': { painting },
    };
    return route.fulfill({ json: responses[url.pathname] || {} });
  });
  const collectiveLogin = await studio.request.post(host + '/api/art-o-adda/verify', { data:{ passcode:'fixture' } });
  assert.ok(collectiveLogin.ok());
  await studio.goto(host + '/art-o-adda/artist');
  await studio.getByRole('button', { name:'Upload a new painting' }).click();
  await studio.getByRole('heading', { name:'List an Artwork' }).waitFor();
  paidAmount = 3500;
  await studio.getByRole('button', { name:'Back to studio options' }).click();
  await studio.getByRole('button', { name:'Accounts & details' }).click();
  await studio.getByRole('heading', { name:'Your sales & net payout ledger' }).waitFor();
  await studio.getByText('Received / Paid', { exact:true }).waitFor();
  await studio.getByText('Sold landscape', { exact:true }).waitFor();
  await studio.locator('#earnings').getByText(/Mentor Sri Pranab Roy/).waitFor();
  await studio.getByRole('button', { name:'Back to studio options' }).click();
  await studio.getByRole('button', { name:'My paintings' }).click();
  await studio.getByRole('tab', { name:/Sold/ }).click();
  await studio.getByText('No sold works yet.').waitFor();
  await studio.getByRole('button', { name:'Back to inventory options' }).click();
  await studio.getByRole('tab', { name:/Listed/ }).click();
  await studio.getByRole('button', { name:/Landscape/ }).click();
  await studio.getByRole('button', { name:'Edit Details', exact:true }).first().click();
  await studio.getByRole('button', { name:'Resize', exact:true }).click();
  for (const [edge, dx, dy] of [['top',0,12], ['right',-12,0], ['bottom',0,-12], ['left',12,0]]) {
    const handle = studio.getByLabel('Drag ' + edge + ' edge');
    await handle.scrollIntoViewIfNeeded();
    const {x,y,width,height} = await handle.boundingBox();
    await studio.mouse.move(x + width/2, y + height/2);
    await studio.mouse.down();
    await studio.mouse.move(x + width/2 + dx, y + height/2 + dy);
    await studio.mouse.up();
  }
  await studio.getByRole('button', { name:'Apply resize' }).click();
  const saved = studio.waitForRequest(request => request.method() === 'PATCH');
  await studio.getByRole('button', { name:'Save Artwork', exact:true }).click();
  const payload = (await saved).postDataJSON();
  assert.equal(payload.resize_image_url, painting.image_url);
  assert.equal(payload.uploads.length, 0);
  assert.ok(payload.resize.every(point => point.x > 0 && point.x < 1 && point.y > 0 && point.y < 1));
  assert.deepEqual(errors, []);
  console.log('Mobile checks passed: eight viewport widths, resume events, canvas recovery, automatic logo and banner motion, installation, iPhone guidance, service worker and offline recovery.');
} finally {
  await browser?.close();
  server.kill();
  api.close();
}
