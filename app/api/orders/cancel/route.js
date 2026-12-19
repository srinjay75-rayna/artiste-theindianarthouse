import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { shiprocketRequest } from '@/lib/shiprocket';
import { syncPhotographyStockForOrder } from '@/lib/photography-inventory';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (value) => String(value ?? '').trim();
const allowedPrePacking = new Set(['awaiting_packing', 'in_preparation', 'in preparation']);
const terminalPacked = new Set(['pickup_scheduled', 'packed', 'shipped', 'delivered']);

function smtpTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SMTP is not configured for cancellation notices.');
  return nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, tls: { minVersion: 'TLSv1.2' }, auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
}

async function sendCancellationNotices(supabase, order, email) {
  if (order.cancellation_email_sent_at) return false;
  const hostEmail = clean(process.env.HOST_ALERT_EMAIL || process.env.SMTP_USER);
  const collectorEmail = clean(email || order.customer_email || order.buyer_email);
  if (!collectorEmail && !hostEmail) return false;
  const ref = clean(order.merchant_order_ref || order.id);
  const body = [
    'Artiste™ — THE INDIAN ART HOUSE',
    `Order ${ref} has been cancelled by the collector before packing began.`,
    '',
    'Collector cancellation confirmed. The full amount must be refunded to the original payment method within 5–7 business days.',
    'Host action: trigger the full Razorpay refund from Host Vault → Orders or the Razorpay Dashboard. No partial refund is intended for this valid pre-packing cancellation.',
    `Razorpay order: ${clean(order.razorpay_order_id || 'See Host Vault order record')}`,
    `Razorpay payment: ${clean(order.razorpay_payment_id || 'See Host Vault order record')}`,
    `Order total: ₹${Number(order.total_amount ?? Number(order.amount_paise || 0) / 100).toLocaleString('en-IN')}`,
  ].join('\n');
  const transport = smtpTransport();
  if (collectorEmail) {
    await transport.sendMail({ from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to: collectorEmail, subject: `Cancellation confirmed · ${ref}`, text: body });
  }
  if (hostEmail && hostEmail.toLowerCase() !== collectorEmail.toLowerCase()) {
    await transport.sendMail({ from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to: hostEmail, subject: `REFUND DUE · Collector cancelled ${ref}`, text: body });
  }
  const { error } = await supabase.from('orders').update({ cancellation_email_sent_at: new Date().toISOString() }).eq('id', order.id).is('cancellation_email_sent_at', null);
  if (error) console.warn('Cancellation notices were sent, but the sent marker could not be saved:', error.message);
  return true;
}

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'customer' });
    const body = await request.json();
    const orderId = clean(body.orderId);
    if (!orderId) return NextResponse.json({ error: 'Order ID is required.' }, { status: 400 });
    const supabase = requireServiceRole();
    const { data: order, error: orderError } = await supabase.from('orders').select('*').eq('id', orderId).maybeSingle();
    if (orderError) throw orderError;
    if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    const userEmail = clean(user.email).toLowerCase();
    const orderEmail = clean(order.customer_email || order.buyer_email).toLowerCase();
    const belongsToCollector = String(order.user_id || '') === String(user.id) || Boolean(userEmail && orderEmail && userEmail === orderEmail);
    if (!belongsToCollector) return NextResponse.json({ error: 'This order does not belong to your collector account.' }, { status: 403 });

    if (String(order.status || '').toLowerCase() === 'cancelled') {
      try { await sendCancellationNotices(supabase, order, user.email); } catch (emailError) { console.error('Cancellation reminder email failed:', emailError.message); }
      return NextResponse.json({ ok: true, alreadyCancelled: true, message: 'This order is already cancelled. The Host has been notified to complete the refund.' });
    }
    if (String(order.status || '').toLowerCase() !== 'paid') return NextResponse.json({ error: 'Only a paid order can be cancelled from My Orders.' }, { status: 409 });

    const { data: shipments, error: shipmentsError } = await supabase.from('order_shipments').select('*').eq('order_id', order.id).order('group_index', { ascending: true });
    if (shipmentsError) throw shipmentsError;
    const orderFulfillment = String(order.fulfillment_status || 'awaiting_packing').toLowerCase();
    const hasPackedShipment = (shipments || []).some((shipment) => {
      const status = String(shipment.fulfillment_status || 'awaiting_packing').toLowerCase();
      return Boolean(shipment.packed_at || shipment.pickup_requested_at)
        || !allowedPrePacking.has(status)
        || terminalPacked.has(status)
        || /pickup scheduled/i.test(String(shipment.shipment_status || ''));
    });
    if (order.packed_at || !allowedPrePacking.has(orderFulfillment) || terminalPacked.has(orderFulfillment) || hasPackedShipment) {
      return NextResponse.json({ error: 'This artwork has already been packed or scheduled for courier pickup and can no longer be cancelled under the gallery policy.' }, { status: 409 });
    }

    // Reserve the order under a database row lock before calling Shiprocket.
    // The same lock is taken by the pack-confirmation claim, preventing a pickup/cancel race.
    const { data: cancellationClaim, error: cancellationClaimError } = await supabase.rpc('claim_artiste_order_cancellation', { p_order_id: order.id });
    if (cancellationClaimError) throw new Error(`Could not safely reserve this cancellation: ${cancellationClaimError.message}`);
    if (cancellationClaim === 'blocked_packed') return NextResponse.json({ error: 'This artwork has already been packed or scheduled for courier pickup and can no longer be cancelled.' }, { status: 409 });
    if (cancellationClaim === 'not_paid') return NextResponse.json({ error: 'Only paid orders can be cancelled from My Orders.' }, { status: 409 });
    if (cancellationClaim === 'not_found') return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    if (cancellationClaim === 'dispatch_in_progress') return NextResponse.json({ error: 'Shiprocket is still registering this shipment. Please retry cancellation after the shipment draft is confirmed, or contact Artiste™ support if the status does not update.' }, { status: 409 });
    if (!['claimed', 'already_claimed'].includes(cancellationClaim)) throw new Error(`Unexpected cancellation claim result: ${cancellationClaim}`);

    // Cancel any Shiprocket draft before restoring inventory. Network uncertainty is never replayed automatically.
    for (const shipment of shipments || []) {
      const shiprocketOrderId = Number(shipment.shiprocket_order_id);
      if (!Number.isSafeInteger(shiprocketOrderId) || shiprocketOrderId <= 0) continue;
      const cancelState = String(shipment.shiprocket_cancel_status || 'pending').toLowerCase();
      if (cancelState === 'completed') continue;
      if (['submitting', 'uncertain'].includes(cancelState)) {
        return NextResponse.json({ error: 'Shiprocket cancellation is awaiting verification. Please contact Artiste™ support before retrying this cancellation.' }, { status: 409 });
      }
      const { data: claim, error: claimError } = await supabase.from('order_shipments')
        .update({ shiprocket_cancel_status: 'submitting', shiprocket_cancel_requested_at: new Date().toISOString() })
        .eq('id', shipment.id).in('shiprocket_cancel_status', ['pending', 'failed', ''])
        .select('id').maybeSingle();
      if (claimError) throw claimError;
      if (!claim) return NextResponse.json({ error: 'Another request is processing Shiprocket cancellation. Refresh My Orders before trying again.' }, { status: 409 });
      try {
        await shiprocketRequest('/orders/cancel', { method: 'POST', body: JSON.stringify({ ids: [shiprocketOrderId] }) });
        const { error: saveError } = await supabase.from('order_shipments').update({ shiprocket_cancel_status: 'completed' }).eq('id', shipment.id);
        if (saveError) throw saveError;
      } catch (shiprocketError) {
        await supabase.from('order_shipments').update({ shiprocket_cancel_status: 'uncertain', last_fulfillment_error: `Shiprocket draft cancellation requires verification: ${shiprocketError.message}`.slice(0, 1800) }).eq('id', shipment.id);
        return NextResponse.json({ error: 'Shiprocket did not confirm draft cancellation. The order has not been cancelled in Artiste™; Host verification is required before retrying.' }, { status: 502 });
      }
    }

    const { data: cancellationResult, error: cancelError } = await supabase.rpc('cancel_artiste_order_before_packing', { p_order_id: order.id });
    if (cancelError) throw new Error(`The cancellation could not be committed safely: ${cancelError.message}`);
    if (cancellationResult === 'blocked_packed') return NextResponse.json({ error: 'This artwork has already been packed or scheduled for courier pickup and can no longer be cancelled.' }, { status: 409 });
    if (cancellationResult === 'not_paid') return NextResponse.json({ error: 'Only paid orders can be cancelled from My Orders.' }, { status: 409 });
    if (cancellationResult === 'not_found') return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    if (!['cancelled', 'already_cancelled'].includes(cancellationResult)) throw new Error(`Unexpected cancellation result: ${cancellationResult}`);

    const { data: freshOrder } = await supabase.from('orders').select('*').eq('id', order.id).maybeSingle();
    try {
      await syncPhotographyStockForOrder(supabase, freshOrder || order, shipments || []);
    } catch (stockError) {
      console.error('Photography Grade I–IV stock projection needs repair after cancellation:', stockError?.message || stockError);
    }
    try { await sendCancellationNotices(supabase, freshOrder || order, user.email); }
    catch (emailError) { console.error('Cancellation completed but notification email failed:', emailError.message); }
    return NextResponse.json({ ok: true, message: 'Your order has been cancelled. A full refund to your original payment method will be processed within 5–7 business days.' });
  } catch (error) {
    console.error('Collector cancellation failed:', error?.message || error);
    return NextResponse.json({ error: error?.message || 'Could not cancel this order.' }, { status: 400 });
  }
}
