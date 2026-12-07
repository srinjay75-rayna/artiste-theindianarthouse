'use client';

import { useCallback, useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

export default function HostCollectionActions() {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await hostFetch('/api/admin/overview', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load studio collections.');
      const paid = (data.orders || []).filter((order) => String(order.status || '').toLowerCase() === 'paid');
      const collections = paid.flatMap((order) => (order.shipments || [])
        .filter((shipment) => Number(shipment.courier_id) === -102 || ['Studio pickup selected', 'Studio collection completed'].includes(shipment.shipment_status))
        .map((shipment) => ({ order, shipment })));
      setRows(collections);
      setError('');
    } catch (loadError) { setError(loadError.message || 'Could not load studio collections.'); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function confirm(order, shipment) {
    const key = String(shipment.id);
    if (!key || busy) return;
    setBusy(key); setError(''); setNotice('');
    try {
      const response = await hostFetch(`/api/orders/${encodeURIComponent(order.id)}/collection`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'handed_over', shipmentId: shipment.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save the Host handover confirmation.');
      setNotice(data.message || 'Host handover confirmation saved.');
      await load();
    } catch (confirmError) { setError(confirmError.message || 'Could not save handover confirmation.'); }
    finally { setBusy(''); }
  }

  return <section className="mb-5 rounded-2xl border border-[#D5C5AA] bg-[#ECE2D0] p-5 md:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="eyebrow">Collector collection register</p><h2 className="mt-1 font-display text-2xl">Studio / Center Handover Confirmations</h2><p className="mt-1 text-xs text-muted">Mark a work as handed over when the Collector receives it. The order is complete when both sides have confirmed collection.</p></div><button type="button" onClick={load} className="btn-secondary">Refresh</button></div>
    {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-800" role="alert">{error}</p>}
    {notice && <p className="mt-3 rounded-xl bg-white/70 p-3 text-xs text-[#2F4239]" role="status">{notice}</p>}
    {!rows.length ? <p className="mt-4 rounded-xl border border-[#D5C5AA] bg-white/60 p-4 text-xs text-muted">No paid Studio / Center Collection orders are awaiting confirmation.</p> : <div className="mt-4 grid gap-3 md:grid-cols-2">{rows.map(({ order, shipment }) => <article key={shipment.id} className="rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-4 text-xs leading-5"><div className="flex items-start justify-between gap-2"><div><p className="font-semibold">{order.merchant_order_ref || order.id}</p><p className="text-muted">{shipment.artist_name || 'Artist Studio'} · {order.customer_name || order.buyer_name || 'Collector'}</p></div><span className="rounded-full border border-[#D5C5AA] px-2 py-1 text-[9px] uppercase tracking-wider">{shipment.shipment_status || 'Studio pickup selected'}</span></div><p className="mt-2">{(shipment.items || []).map((item) => item.title).filter(Boolean).join(' · ') || order.painting_title}</p><p className="mt-2 text-muted">{[shipment.pickup_address, shipment.pickup_city, shipment.pickup_state, shipment.pickup_pincode].filter(Boolean).join(', ')}</p><p className="mt-1">Artist contact: {shipment.pickup_contact_name || shipment.artist_name || 'Artist'} · {shipment.pickup_phone || 'Not supplied'}</p><p className="mt-1 text-muted">Private collection instructions: {shipment.pickup_instructions || 'Contact the Artist / studio to agree a collection appointment.'}</p><div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E4D8C7] pt-3"><span className="text-muted">Collector: {shipment.customer_picked_up_at ? 'Confirmed' : 'Awaiting'} · Host: {shipment.host_handed_over_at ? 'Confirmed' : 'Awaiting'}</span>{!shipment.host_handed_over_at ? <button type="button" onClick={() => confirm(order, shipment)} disabled={Boolean(busy)} className="rounded-full bg-[#2F4239] px-4 py-2 text-[9px] font-bold uppercase tracking-wider text-[#ECE2D0] disabled:opacity-50">{busy === String(shipment.id) ? 'Saving…' : 'Mark as Handed Over'}</button> : <b className="text-[#2F4239]">Handover recorded</b>}</div></article>)}</div>}
  </section>;
}
