import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isAdminRequest } from '@/lib/admin-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, { params }) {
  try {
    const { orderId } = await params;
    if (!/^[0-9a-f-]{20,40}$/i.test(String(orderId || ''))) return NextResponse.json({ error: 'A valid order reference is required.' }, { status: 400 });
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || '').trim();
    if (!['picked_up', 'handed_over'].includes(action)) return NextResponse.json({ error: 'Choose a valid collection confirmation.' }, { status: 400 });
    let user = null;
    if (action === 'picked_up') user = await getUserFromRequest(request, { accountType: 'customer' });
    else if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401 });

    const supabase = requireServiceRole();
    const { data: order, error: orderError } = await supabase.from('orders').select('id,user_id,customer_email,buyer_email,status').eq('id', orderId).eq('status', 'Paid').maybeSingle();
    if (orderError) throw orderError;
    if (!order) return NextResponse.json({ error: 'Paid order not found for this account.' }, { status: 404 });
    if (user) {
      const userEmail = String(user.email || '').trim().toLowerCase();
      const ownsOrder = String(order.user_id || '') === String(user.id)
        || (userEmail && [order.customer_email, order.buyer_email].some((email) => String(email || '').trim().toLowerCase() === userEmail));
      if (!ownsOrder) return NextResponse.json({ error: 'This order does not belong to your account.' }, { status: 403 });
    }
    const shipmentId = String(body.shipmentId || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(shipmentId)) return NextResponse.json({ error: 'Choose a valid Studio / Center Collection shipment.' }, { status: 400 });
    const { data: shipment, error: shipmentError } = await supabase.from('order_shipments')
      .select('id,order_id,courier_id,shipment_status,customer_picked_up_at,host_handed_over_at')
      .eq('id', shipmentId).eq('order_id', order.id).eq('courier_id', -102).maybeSingle();
    if (shipmentError) throw shipmentError;
    if (!shipment) return NextResponse.json({ error: 'This order has no matching Studio / Center Collection shipment.' }, { status: 409 });

    const timestamp = new Date().toISOString();
    const patch = action === 'picked_up'
      ? { customer_picked_up_at: shipment.customer_picked_up_at || timestamp }
      : { host_handed_over_at: shipment.host_handed_over_at || timestamp };
    const { error: updateShipmentError } = await supabase.from('order_shipments')
      .update(patch).eq('id', shipment.id).eq('order_id', order.id);
    if (updateShipmentError) throw updateShipmentError;

    // Re-read the committed values. This handles a collector and Host confirming
    // simultaneously without either request overwriting the other's timestamp.
    const { data: committedShipment, error: committedReadError } = await supabase.from('order_shipments')
      .select('id,shipment_status,customer_picked_up_at,host_handed_over_at')
      .eq('id', shipment.id).eq('order_id', order.id).single();
    if (committedReadError) throw committedReadError;
    let updatedShipment = committedShipment;
    if (committedShipment.customer_picked_up_at && committedShipment.host_handed_over_at
      && committedShipment.shipment_status !== 'Studio collection completed') {
      const { data: completedShipment, error: completeError } = await supabase.from('order_shipments')
        .update({ shipment_status: 'Studio collection completed', shipment_note: 'Studio collection confirmed by both the Collector and Host.' })
        .eq('id', shipment.id).eq('order_id', order.id)
        .select('id,shipment_status,customer_picked_up_at,host_handed_over_at').single();
      if (completeError) throw completeError;
      updatedShipment = completedShipment;
    }
    const updates = [updatedShipment];

    const { data: allShipments, error: allError } = await supabase.from('order_shipments').select('courier_id,shipment_status,shiprocket_shipment_id,shiprocket_order_id').eq('order_id', order.id);
    if (allError) throw allError;
    const complete = (allShipments || []).length > 0 && allShipments.every((row) => Number(row.courier_id) === -102
      ? row.shipment_status === 'Studio collection completed'
      : /delivered|delivery completed|studio collection completed/i.test(String(row.shipment_status || '')));
    if (complete) {
      const { error: orderUpdateError } = await supabase.from('orders').update({ shipment_status: 'Studio collection completed' }).eq('id', order.id).eq('status', 'Paid');
      if (orderUpdateError) throw orderUpdateError;
    }
    return NextResponse.json({ ok: true, shipments: updates, orderCollectionComplete: complete, message: action === 'picked_up' ? 'Your collection confirmation has been saved.' : 'Host handover confirmation has been saved.' });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not update the collection confirmation.' }, { status: 400 });
  }
}
