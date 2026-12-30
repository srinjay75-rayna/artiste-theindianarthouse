import { NextResponse } from 'next/server';

const currencies = {
  US: 'USD', CA: 'CAD', GB: 'GBP', AU: 'AUD', NZ: 'NZD', JP: 'JPY', SG: 'SGD',
  CH: 'CHF', CN: 'CNY', HK: 'HKD', KR: 'KRW', MX: 'MXN', BR: 'BRL', ZA: 'ZAR',
  SE: 'SEK', DK: 'DKK', NO: 'NOK', PL: 'PLN', CZ: 'CZK', MY: 'MYR', ID: 'IDR',
  TH: 'THB', PH: 'PHP', TR: 'TRY', IL: 'ILS', IS: 'ISK', HU: 'HUF', RO: 'RON',
};
for (const code of 'AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' ')) currencies[code] = 'EUR';

export async function GET(request) {
  const url = new URL(request.url);
  const country = (url.searchParams.get('country') || request.headers.get('x-vercel-ip-country')
    || request.headers.get('cf-ipcountry') || '').toUpperCase();
  const currency = currencies[country];
  const response = data => NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  if (!currency) return response({ country, currency: 'INR', rate: 1 });
  try {
    const feed = await fetch('https://api.frankfurter.dev/v1/latest?base=INR', {
      next: { revalidate: 3600 }, signal: AbortSignal.timeout(4000),
    });
    if (feed.ok) {
      const { rates, date } = await feed.json();
      if (Number(rates?.[currency]) > 0) return response({ country, currency, rate: rates[currency], date });
    }
  } catch {}
  return response({ country, currency: 'INR', rate: 1 });
}
