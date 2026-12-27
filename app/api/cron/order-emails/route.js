import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { recoverOrderEmails } from '@/lib/order-processing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Daily safety net, called by Vercel Cron with CRON_SECRET. */
export async function GET(request) {
  const secret = String(process.env.CRON_SECRET || '');
  const supplied = Buffer.from(String(request.headers.get('authorization') || ''));
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 401 });
  }
  try {
    const results = await recoverOrderEmails({ limit: 20 });
    return NextResponse.json({ ok: true, results }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Order email recovery failed:', error?.message || error);
    return NextResponse.json({ error: 'Order email recovery failed.' }, { status: 500 });
  }
}
