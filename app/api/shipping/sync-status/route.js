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
    if (!orderId) return NextResponse.json({ error: 'Order ID is required.' }, { status: 400 });

    const supabase = requireServiceRole();
    const { data: order, error: orderError } = await supabase.from('orders')
      .select('id,status,user_id,customer_email,buyer_email,shiprocket_order_id,awb_code,shiprocket_awb_code,tracking_history,fulfillment_status,courier_name,pickup_scheduled_date,delivery_executive_name,delivery_executive_phone,shipping_label_url,packed_at,shipment_status,dispatch_note,latest_scan_location,latest_scan_at,delivered_at')
      .eq('id', orderId)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order) return NextResponse.json({ error: 'The order could not be found.' }, { status: 404 });

    let shipmentQuery = supabase.from('order_shipments').select('*').eq('order_id', orderId);
    if (shipmentId) shipmentQuery = shipmentQuery.eq('id', shipmentId);
    else shipmentQuery = shipmentQuery.order('created_at', { ascending: false }).limit(1);
    const { data: shipmentRecord, error: shipmentError } = await shipmentQuery.maybeSingle();
    if (shipmentError) throw shipmentError;
    const shipment = shipmentRecord || (!shipmentId ? {
      ...order,
      id: null,
      order_id: order.id,
      shiprocket_order_id: order.shiprocket_order_id || null,
    } : null);
    if (!shipment) return NextResponse.json({ error: 'A shipment record for this order could not be found.' }, { status: 404 });

    const isHost = await isAdminRequest(request);
    if (!isHost) {
      const artistUser = await getUserFromRequest(request, { accountType: 'artist', optional: true });
      const isAssignedArtist = Boolean(artistUser?.profileId && String(artistUser.profileId) === String(shipment.artist_id));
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

    const awb = clean(shipment.awb_code || order.awb_code || order.shiprocket_awb_code);
    const shiprocketOrderId = clean(shipment.shiprocket_order_id || order.shiprocket_order_id);
    if (!awb && !shiprocketOrderId) {
      return NextResponse.json({ error: 'Shiprocket tracking will be available once an AWB or Shiprocket order ID has been assigned.' }, { status: 409 });
    }
    const tracking = await getShiprocketTrackingByAwb(awb, { shipment, shiprocketOrderId });
    const result = await applyShiprocketTrackingUpdate(supabase, shipment, tracking);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('Manual Shiprocket status sync failed:', error?.message || error);
    return NextResponse.json({ error: error?.message || 'Could not sync live Shiprocket status.' }, { status: 500 });
  }
}
