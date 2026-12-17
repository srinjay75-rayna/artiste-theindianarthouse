import { requireServiceRole } from '@/lib/supabase';
import { verifyReadyPickupToken } from '@/lib/packer-dispatch';
import DispatchReadyClient from '@/components/DispatchReadyClient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const metadata = {
  title: 'Confirm Packed Dispatch | Artiste™',
  robots: { index: false, follow: false },
};

export default async function DispatchReadyPage({ searchParams }) {
  const params = await searchParams;
  const orderId = String(params?.orderId || '').trim();
  const shipmentId = String(params?.shipmentId || '').trim();
  const token = String(params?.token || '').trim();
  let order = null;
  let shipment = null;
  let valid = false;
  if (orderId && shipmentId && token) {
    const supabase = requireServiceRole();
    const [{ data: orderRow }, { data: shipmentRow }] = await Promise.all([
      supabase.from('orders').select('id,merchant_order_ref,status,paid_at,painting_title,fulfillment_status,cancellation_claimed_at').eq('id', orderId).maybeSingle(),
      supabase.from('order_shipments').select('id,order_id,items,courier_name,courier_id,fulfillment_status,packed_at').eq('id', shipmentId).eq('order_id', orderId).maybeSingle(),
    ]);
    order = orderRow;
    shipment = shipmentRow;
    valid = Boolean(order && shipment && String(order.status || '').toLowerCase() === 'paid'
      && String(order.fulfillment_status || '').toLowerCase() !== 'cancelled'
      && !order.cancellation_claimed_at
      && verifyReadyPickupToken(order.id, shipment.id, order.paid_at, token));
  }
  if (!valid) {
    return (
      <main className="paper-grain min-h-screen px-5 py-16">
        <section className="mx-auto max-w-xl rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-8 text-center">
          <p className="eyebrow">Artiste™ · Secure dispatch confirmation</p>
          <h1 className="mt-3 font-display text-3xl">This dispatch link is invalid or has expired.</h1>
          <p className="mt-3 text-sm leading-6 text-muted">Please contact Artiste™ using the production email thread for a fresh dispatch confirmation link.</p>
        </section>
      </main>
    );
  }
  const items = Array.isArray(shipment.items) ? shipment.items : [];
  const artworkTitle = items.map((item) => item.title).filter(Boolean).join(' · ') || order.painting_title || 'Artiste™ artwork';
  const size = items.map((item) => item.size_label || item.print_size || item.dimensions || item.selected_size).filter(Boolean).join(' · ') || 'As specified on the production order';
  return (
    <main className="paper-grain min-h-screen px-5 py-12 md:px-10 md:py-16">
      <section className="mx-auto max-w-2xl rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-xl md:p-10">
        <p className="eyebrow">Artiste™ · THE INDIAN ART HOUSE</p>
        <h1 className="mt-3 font-display text-3xl md:text-4xl">Confirm packed &amp; ready for dispatch</h1>
        <p className="mt-2 text-sm leading-6 text-muted">Verify the order details below. The courier pickup will be requested only after you confirm that the parcel is fully packed and ready for handover.</p>
        <dl className="mt-7 grid gap-4 border-y border-[#D5C5AA] py-5 text-sm sm:grid-cols-2">
          <div><dt className="text-[10px] font-bold uppercase tracking-wider text-muted">Order ID</dt><dd className="mt-1 font-semibold">{order.merchant_order_ref || order.id}</dd></div>
          <div><dt className="text-[10px] font-bold uppercase tracking-wider text-muted">Artwork</dt><dd className="mt-1 font-semibold">{artworkTitle}</dd></div>
          <div><dt className="text-[10px] font-bold uppercase tracking-wider text-muted">Print / frame size</dt><dd className="mt-1 font-semibold">{size}</dd></div>
          <div><dt className="text-[10px] font-bold uppercase tracking-wider text-muted">Customer-selected courier</dt><dd className="mt-1 font-semibold">{shipment.courier_name || 'Selected courier at checkout'}</dd></div>
        </dl>
        <DispatchReadyClient orderId={order.id} shipmentId={shipment.id} token={token} initialStatus={shipment.fulfillment_status} />
      </section>
    </main>
  );
}
