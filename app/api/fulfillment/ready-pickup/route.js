import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { requestShiprocketEarlyPickup } from '@/lib/shiprocket';
import { verifyReadyPickupToken } from '@/lib/packer-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function htmlResponse(message, status = 200) {
  const safe = String(message).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  return new NextResponse(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Artiste™ pickup coordination</title></head><body style="margin:0;background:#ECE2D0;color:#2F4239;font:16px/1.6 Arial,sans-serif"><main style="max-width:620px;margin:12vh auto;padding:32px;background:#fffdf8;border:1px solid #D5C5AA;border-radius:18px"><h1 style="font-family:Georgia,serif;font-weight:400">Artiste™ — THE INDIAN ART HOUSE</h1><p>${safe}</p><p style="font-size:12px;color:#73695d">This action is recorded against the order's Shiprocket pickup request.</p></main></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const orderId = String(searchParams.get('orderId') || '').trim();
  const shipmentId = String(searchParams.get('shipmentId') || '').trim();
  const token = String(searchParams.get('token') || '').trim();
  if (!orderId || !token) return htmlResponse('This pickup action link is incomplete. Please contact Artiste™ support.', 400);
  try {
    const supabase = requireServiceRole();
    const { data: order, error: orderError } = await supabase.from('orders').select('id,status,paid_at,created_at').eq('id', orderId).maybeSingle();
    if (orderError) throw orderError;
    if (!order || String(order.status || '').toLowerCase() !== 'paid' || !order.paid_at) return htmlResponse('This order is not in a confirmed paid state.', 409);
    if (Date.now() > new Date(order.paid_at).getTime() + 72 * 60 * 60 * 1000) return htmlResponse('The 72-hour packing ceiling has elapsed. Please contact Artiste™ for dispatch coordination.', 410);
    if (!verifyReadyPickupToken(orderId, shipmentId, order.paid_at, token)) return htmlResponse('This pickup action link could not be authenticated.', 401);
    let query = supabase.from('order_shipments').select('id,order_id,courier_id,items,shiprocket_order_id,shiprocket_shipment_id,awb_code,courier_name,early_pickup_requested_at,shipment_claimed_at').eq('order_id', orderId).gt('courier_id', 0).not('shiprocket_shipment_id', 'is', null).not('awb_code', 'is', null);
    if (shipmentId) query = query.eq('id', shipmentId);
    const { data: rows, error: rowsError } = await query;
    if (rowsError) throw rowsError;
    const eligible = (rows || []).filter((row) => Array.isArray(row.items) && row.items.some((item) => item?.category !== 'Photography' && item?.print_lab_managed !== true));
    if (!eligible.length) return htmlResponse('No eligible painting courier shipment with an assigned AWB was found for this pickup action.', 404);
    const results = await Promise.allSettled(eligible.map(async (row) => {
      if (row.early_pickup_requested_at) return { alreadyRequested: true, courier: row.courier_name, awb: row.awb_code };
      const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const { data: claim, error: claimError } = await supabase.from('order_shipments')
        .update({ shipment_claimed_at: new Date().toISOString(), shipment_status: 'Early pickup requested', updated_at: new Date().toISOString() })
        .eq('id', row.id).is('early_pickup_requested_at', null)
        .or(`shipment_claimed_at.is.null,shipment_claimed_at.lt.${staleBefore}`)
        .select('id').maybeSingle();
      if (claimError) throw claimError;
      if (!claim) return { alreadyRequested: true, courier: row.courier_name, awb: row.awb_code };
      try {
        const pickup = await requestShiprocketEarlyPickup(row.shiprocket_shipment_id, order.paid_at, row.shiprocket_order_id);
        const { error: updateError } = await supabase.from('order_shipments').update({
          early_pickup_requested_at: pickup.pickupRequestedAt,
          early_pickup_scheduled_date: pickup.pickupScheduledDate || null,
          edd: pickup.edd || null,
          shipment_status: 'Early pickup requested · awaiting courier confirmation',
          shipment_note: null,
          shipment_claimed_at: null,
          updated_at: new Date().toISOString(),
        }).eq('id', row.id);
        if (updateError) throw updateError;
        return { requested: true, courier: row.courier_name, awb: row.awb_code, date: pickup.pickupScheduledDate };
      } catch (error) {
        await supabase.from('order_shipments').update({ shipment_status: 'AWB assigned · early pickup retry required', shipment_note: error.message.slice(0, 1800), shipment_claimed_at: null, updated_at: new Date().toISOString() }).eq('id', row.id);
        throw error;
      }
    }));
    const requested = results.filter((result) => result.status === 'fulfilled' && result.value?.requested).length;
    const failures = results.filter((result) => result.status === 'rejected');
    if (failures.length) return htmlResponse(`${requested} pickup request(s) were submitted. ${failures.length} shipment(s) need Host review: ${failures.map((row) => row.reason?.message || 'Shiprocket error').join('; ')}`, 207);
    return htmlResponse(requested ? `Early pickup request submitted for ${requested} shipment(s). The selected courier will coordinate using the registered studio pickup details.` : 'Pickup was already requested for this shipment. No duplicate Shiprocket request was sent.');
  } catch (error) {
    console.error('Ready-pickup action failed:', error?.message || error);
    return htmlResponse(error.message || 'The early pickup request could not be completed.', 500);
  }
}
