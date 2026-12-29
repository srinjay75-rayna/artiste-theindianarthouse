import 'server-only';

const paise = (value) => Math.round(Number(value) * 100);

export async function verifyInclusiveOrderSnapshot(supabase, order) {
  if (order.shipping_included !== true) return null;
  const { data: snapshot, error } = await supabase.from('inclusive_order_snapshots').select('*').eq('order_id', order.id).maybeSingle();
  if (error) throw error;
  if (!snapshot) throw new Error('The inclusive order has no frozen pricing snapshot. Payment needs Host review.');
  const captured = Number(order.amount_paise);
  const items = Array.isArray(order.items) ? order.items : [];
  const shipments = Array.isArray(snapshot.shipment_allocation) ? snapshot.shipment_allocation : [];
  const itemCaptured = items.reduce((sum, item) => sum + paise(item.price), 0);
  const shipmentCaptured = shipments.reduce((sum, shipment) => sum + paise(shipment.customer_allocation_rupees), 0);
  if (!Number.isSafeInteger(captured) || captured <= 0
    || captured !== paise(order.total_amount)
    || captured !== paise(snapshot.customer_total_rupees)
    || captured !== itemCaptured || captured !== shipmentCaptured
    || paise(order.shipping_amount || 0) !== 0
    || paise(order.shipping_price || 0) !== 0) {
    throw new Error('Inclusive payment, item, shipment and captured totals do not reconcile to the paisa.');
  }
  return snapshot;
}
