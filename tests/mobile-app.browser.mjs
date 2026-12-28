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
  await page.getByRole('button', { name: 'Pause animations', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Install Artiste', exact: true }).tap();
  assert.ok(await page.evaluate(() => window.installPromptOpened));
  await page.getByText('Add Artiste to Home Screen', { exact: true }).tap();
  await page.getByText(/In Chrome, open the three-dot menu/).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  assert.equal(await page.getByText('Add Artiste to Home Screen', { exact: true }).count(), 0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => localStorage.setItem('artiste-motion', 'playing'));
  await page.reload();
  await page.waitForSelector('.site-navbar[data-paused="false"][data-play-reduced="true"]');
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
  await page.getByLabel('Open navigation', { exact: true }).tap();
  await page.getByRole('button', { name: 'Pause animations', exact: true }).tap();
  await page.reload();
  await page.waitForSelector('.site-navbar[data-paused="true"]');
  await page.waitForTimeout(200);
  const still = await background.evaluate(canvas => canvas.toDataURL());
  await page.waitForTimeout(350);
  assert.equal(await background.evaluate(canvas => canvas.toDataURL()), still);
  await page.getByLabel('Open navigation', { exact: true }).tap();
  await page.getByRole('button', { name: 'Play animations', exact: true }).tap();
  await moving();
  await page.reload();
  await page.waitForSelector('.site-navbar[data-play-reduced="true"]');
  await moving();
  await page.evaluate(() => localStorage.removeItem('artiste-motion'));
  await page.reload();
  await page.waitForSelector('.site-navbar[data-paused="true"]');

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
  assert.deepEqual(errors, []);
  console.log('Mobile checks passed: eight viewport widths, resume events, canvas recovery, persistent motion choices, installation, iPhone guidance, service worker and offline recovery.');
} finally {
  await browser?.close();
  server.kill();
  api.close();
}
