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
      supabase.from('orders').select('id,status,user_id,customer_email,buyer_email,shiprocket_order_id').eq('id', orderId).maybeSingle(),
      supabase.from('order_shipments').select('*').eq('id', shipmentId).eq('order_id', orderId).maybeSingle(),
    ]);
    if (orderError) throw orderError;
    if (shipmentError) throw shipmentError;
    if (!order || !shipment) return NextResponse.json({ error: 'The order or shipment could not be found.' }, { status: 404 });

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

    const awb = clean(shipment.awb_code);
    const shiprocketOrderId = clean(shipment.shiprocket_order_id || order.shiprocket_order_id);
    if (!awb && !shiprocketOrderId) {
      return NextResponse.json({ error: 'This shipment does not currently have an active AWB or Shiprocket order ID to sync.' }, { status: 409 });
    }
    const tracking = await getShiprocketTrackingByAwb(awb, { shiprocketOrderId, shipment });
    const result = await applyShiprocketTrackingUpdate(supabase, shipment, tracking);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('Manual Shiprocket status sync failed:', error?.message || error);
    return NextResponse.json({ error: error?.message || 'Could not sync live Shiprocket status.' }, { status: 500 });
  }
}
