import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isAdminRequest } from '@/lib/admin-auth';
import { applyShiprocketTrackingUpdate, getShiprocketTrackingByAwb } from '@/lib/shiprocket';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (value) => String(value ?? '').trim();

export async function POST(request) {
  try {
    const body = await request.json();
    const orderId = clean(body.orderId || body.order_id);
    const shipmentId = clean(body.shipmentId || body.shipment_id);
    if (!orderId || !shipmentId) return NextResponse.json({ error: 'Order ID and shipment ID are required.' }, { status: 400 });

    const supabase = requireServiceRole();
    const [{ data: order, error: orderError }, { data: shipment, error: shipmentError }] = await Promise.all([
      supabase.from('orders').select('id,status,user_id,customer_email,buyer_email,shiprocket_order_id,awb_code,shiprocket_awb_code,courier_name,fulfillment_status').eq('id', orderId).maybeSingle(),
      supabase.from('order_shipments').select('*').eq('id', shipmentId).eq('order_id', orderId).maybeSingle(),
    ]);
    if (orderError) throw orderError;
    if (shipmentError) throw shipmentError;
    if (!order) return NextResponse.json({ error: 'The order could not be found.' }, { status: 404 });
    const matchedShipment = shipment || (String(shipmentId) === String(order.id) ? {
      id: null,
      order_id: order.id,
      shiprocket_order_id: order.shiprocket_order_id,
      awb_code: order.awb_code || order.shiprocket_awb_code || null,
      courier_name: order.courier_name || '',
      fulfillment_status: order.fulfillment_status || 'awaiting_packing',
      tracking_history: [],
    } : null);
    if (!matchedShipment) return NextResponse.json({ error: 'The shipment could not be found.' }, { status: 404 });

    const isHost = await isAdminRequest(request);
    if (!isHost) {
      const artistUser = await getUserFromRequest(request, { accountType: 'artist', optional: true });
      const isAssignedArtist = Boolean(artistUser?.profileId && String(artistUser.profileId) === String(matchedShipment.artist_id));
      if (!isAssignedArtist) {
        const customerUser = await getUserFromRequest(request, { accountType: 'customer', optional: true });
        const customerEmail = String(customerUser?.email || '').trim().toLowerCase();
        const orderEmails = [order.customer_email, order.buyer_email].map((value) => String(value || '').trim().toLowerCase()).filter(Boolean);
        const isOrderCustomer = Boolean(customerUser && (
          String(order.user_id || '') === String(customerUser.id || '')
          || (customerEmail && orderEmails.includes(customerEmail))
        ));
        if (!isOrderCustomer) {
          return NextResponse.json({ error: 'You do not have permission to sync this shipment.' }, { status: 403 });
        }
      }
    }

    const awb = clean(matchedShipment.awb_code || order.awb_code || order.shiprocket_awb_code);
    const shiprocketOrderId = clean(matchedShipment.shiprocket_order_id || order.shiprocket_order_id);
    if (!awb && !shiprocketOrderId) return NextResponse.json({ error: 'Shiprocket has not assigned an AWB or returned a parent order ID for this shipment yet.' }, { status: 409 });
    const shipmentForSync = {
      ...matchedShipment,
      awb_code: matchedShipment.awb_code || order.awb_code || order.shiprocket_awb_code || null,
      shiprocket_order_id: matchedShipment.shiprocket_order_id || order.shiprocket_order_id || null,
    };
    const tracking = await getShiprocketTrackingByAwb(awb, { shiprocketOrderId, shipment: shipmentForSync, order });
    const result = await applyShiprocketTrackingUpdate(supabase, shipmentForSync, tracking);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('Manual Shiprocket status sync failed:', error?.message || error);
    return NextResponse.json({ error: error?.message || 'Could not sync live Shiprocket status.' }, { status: 500 });
  }
}
