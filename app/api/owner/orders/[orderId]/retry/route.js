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
    const notifications = Array.isArray(result.notifications) ? result.notifications : [];
    const printLabDispatch = result.printLabDispatch || notifications[3] || null;
    const failed = notifications.filter((entry) => entry?.sent === false && !entry?.alreadySent);
    const printLabFailed = printLabDispatch?.sent === false;
    const totalFailures = failed.length + (printLabFailed && !failed.includes(printLabDispatch) ? 1 : 0);
    const photoSummary = printLabDispatch
      ? ` PhotoStop production email: ${Number(printLabDispatch.sentCount || 0)} sent, ${Number(printLabDispatch.failedCount || 0)} failed.`
      : ' PhotoStop production email status was not returned.';
    const message = `Retry completed. AWB / pickup: ${result.shipment?.message || 'Checked'}. Notification jobs: ${notifications.length - failed.length} sent or already processed; ${totalFailures} need attention.${photoSummary}`;
    return NextResponse.json({ ok: totalFailures === 0, ...result, printLabDispatch, message }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not retry paid-order automation.' }, { status: 500 });
  }
}
