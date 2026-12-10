import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { retryPaidOrderAutomation } from '@/lib/order-processing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const resolvedParams = await params;
    const orderId = String(resolvedParams?.orderId || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(orderId)) return NextResponse.json({ error: 'Choose a valid paid order.' }, { status: 400 });
    const result = await retryPaidOrderAutomation(orderId);
    const failed = result.notifications.filter((entry) => entry?.sent === false && !entry?.alreadySent);
    const message = `Retry completed. AWB / pickup: ${result.shipment?.message || 'Checked'}. Notification jobs: ${result.notifications.length - failed.length} sent or already processed; ${failed.length} need attention.`;
    return NextResponse.json({ ok: failed.length === 0, ...result, message }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not retry paid-order automation.' }, { status: 500 });
  }
}
