import { chromium } from 'playwright-core';

const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--no-sandbox', '--disable-gpu'] });
try {
  const page = await browser.newPage();
  const errors = [];
  const pricingResponses = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', async response => {
    if (response.url().includes('/api/artwork-prices')) {
      pricingResponses.push({ status: response.status(), body: (await response.text().catch(() => '')).slice(0, 180) });
    }
  });
  await page.goto('https://artiste-theindianarthouse.vercel.app/collection', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(12000);
  const result = await page.evaluate(() => ({
    bannerCount: [...document.querySelectorAll('*')].filter(el => el.children.length === 0 && el.textContent?.trim() === 'Free Insured Shipping Across India').length,
    strayQuestion: document.body.innerText.includes('Free delivery across India ?'),
    fontFamily: getComputedStyle(document.querySelector('h1')).fontFamily,
    fontWeight: getComputedStyle(document.querySelector('h1')).fontWeight,
    cards: [...document.querySelectorAll('.art-card-price')].slice(0, 8).map(card => ({
      label: card.querySelector('span')?.textContent?.trim(),
      price: card.querySelector('b')?.textContent?.trim(),
    })),
  }));
  console.log(JSON.stringify({ result, pricingResponses: pricingResponses.slice(0, 10), errors: errors.slice(0, 5) }));
} finally { await browser.close(); }
