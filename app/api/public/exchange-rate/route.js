import { NextResponse } from 'next/server';
import { INTERNATIONAL_USD_INR_RATE } from '@/lib/art-o-adda';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Daily rupee / dollar reference rate from the European Central Bank feed.
 * Used only for the "about $…" guide. Orders are always charged in rupees.
 */
export async function GET() {
  let rate = INTERNATIONAL_USD_INR_RATE;
  let live = false;
  try {
    const response = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR', { next: { revalidate: 43200 }, signal: AbortSignal.timeout(4000) });
    const value = Number(response.ok ? (await response.json())?.rates?.INR : 0);
    if (value > 50 && value < 200) { rate = value; live = true; }
  } catch (error) { console.warn('Exchange rate feed unavailable; using the saved rate:', error?.message || error); }
  return NextResponse.json({ usd_inr: rate, live }, { headers: { 'Cache-Control': `public, s-maxage=${live ? 43200 : 900}, stale-while-revalidate=86400` } });
}
