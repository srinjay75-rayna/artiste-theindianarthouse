import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { recoverOrderEmails } from '@/lib/order-processing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store, max-age=0' };
const missingTable = (error) => /42P01|PGRST205/.test(String(error?.code || ''));

async function deliveryStatus(supabase) {
  const [orders, notifications, log] = await Promise.all([
    supabase.from('orders').select('id,merchant_order_ref,paid_at,created_at,status,is_test_order,items').eq('status', 'Paid').order('created_at', { ascending: false }).limit(12),
    supabase.from('order_customer_notifications').select('order_id,email_status,last_error,artist_email_status,artist_email_last_error').order('created_at', { ascending: false }).limit(60),
    supabase.from('order_email_log').select('order_id,email_kind,recipient_key,status,last_error').order('created_at', { ascending: false }).limit(200),
  ]);
  if (orders.error) throw orders.error;
  if (notifications.error) throw notifications.error;
  if (log.error && !missingTable(log.error)) throw log.error;
  const notificationByOrder = new Map((notifications.data || []).map((row) => [String(row.order_id), row]));
  return {
    log_ready: !log.error,
    smtp_ready: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
    orders: (orders.data || []).filter((order) => order.is_test_order !== true).map((order) => {
      const saved = notificationByOrder.get(String(order.id)) || {};
      const mentorOwed = (Array.isArray(order.items) ? order.items : []).some((item) => item?.organization_name === 'Art O Adda' && item?.category !== 'Photography');
      const mentor = (log.data || []).find((row) => String(row.order_id) === String(order.id) && row.email_kind === 'mentor_order' && row.recipient_key === 'pranab_roy');
      const certificate = (log.data || []).find((row) => String(row.order_id) === String(order.id) && row.email_kind === 'mentor_certificate' && row.status !== 'sent');
      return {
        id: order.id,
        order_ref: order.merchant_order_ref || order.id,
        paid_at: order.paid_at || order.created_at,
        collector: { status: saved.email_status || 'unknown', error: saved.last_error || '' },
        artist: mentorOwed && order.items.every(item => item.organization_name === 'Art O Adda' && item.category !== 'Photography') ? { status: 'mentor only', error: '' } : { status: saved.artist_email_status || 'unknown', error: saved.artist_email_last_error || '' },
        mentor: mentorOwed ? { status: mentor?.status || 'unknown', error: mentor?.last_error || certificate?.last_error || '' } : null,
      };
    }),
  };
}

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401, headers });
  try {
    return NextResponse.json(await deliveryStatus(requireServiceRole()), { headers });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Email status is unavailable.' }, { status: 500, headers });
  }
}

/** Sends anything still owed. Emails already delivered are never repeated. */
export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401, headers });
  try {
    const results = await recoverOrderEmails({ limit: 4 });
    return NextResponse.json({ ok: true, results, ...(await deliveryStatus(requireServiceRole())) }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'Unsent emails could not be retried.' }, { status: 500, headers });
  }
}
