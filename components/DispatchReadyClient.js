'use client';

import { useEffect, useMemo, useState } from 'react';

function pickupDateChoices() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const fields = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const base = Date.UTC(Number(fields.year), Number(fields.month) - 1, Number(fields.day));
  return ['Today', 'Tomorrow', 'Day After'].map((label, index) => {
    const value = new Date(base + index * 86400000).toISOString().slice(0, 10);
    const dateLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00Z`));
    return { value, label: `${label} — ${dateLabel}` };
  });
}

function defaultPickupDate(choices) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const hour = Number(parts.find((part) => part.type === 'hour')?.value || 0);
  return choices[hour >= 14 ? 1 : 0]?.value || choices[0]?.value || '';
}

export default function DispatchReadyClient({ orderId, shipmentId, token }) {
  const choices = useMemo(() => pickupDateChoices(), []);
  const [pickupDate, setPickupDate] = useState(() => defaultPickupDate(pickupDateChoices()));
  const [details, setDetails] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const query = new URLSearchParams({ orderId, shipmentId, token });
        const response = await fetch(`/api/shipping/schedule-pickup?${query.toString()}`, { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'This dispatch link could not be verified.');
        if (active) {
          setDetails(data);
          if (data.pickup_scheduled_date) setPickupDate(data.pickup_scheduled_date);
          if (data.awb_code) setResult(data);
        }
      } catch (loadError) {
        if (active) setError(loadError.message || 'Could not load dispatch details.');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [orderId, shipmentId, token]);

  async function confirmPacked() {
    if (busy || !orderId || !shipmentId || !token) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/shipping/schedule-pickup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ orderId, shipmentId, token, pickup_date: pickupDate }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not schedule the courier pickup.');
      setResult(data);
      setDetails((current) => ({ ...(current || {}), ...data, fulfillment_status: data.fulfillment_status || 'pickup_scheduled' }));
    } catch (confirmError) {
      setError(confirmError.message || 'Could not confirm packed status.');
    } finally {
      setBusy(false);
    }
  }

  const shipmentScheduled = ['pickup_scheduled', 'shipped', 'in_transit', 'delivered'].includes(String(details?.fulfillment_status || '').toLowerCase());
  const labelUrl = result?.shipping_label_url || details?.shipping_label_url;
  const awb = result?.awb_code || details?.awb_code;

  return (
    <main className="min-h-screen bg-[#ECE2D0] px-4 py-10 text-[#2F4239]">
      <div className="mx-auto max-w-2xl rounded-3xl border border-[#D5C5AA] bg-[#FFFCF6] p-6 shadow-xl sm:p-9">
        <p className="text-[10px] font-semibold uppercase tracking-[.24em] text-[#9A784F]">Artiste™ · THE INDIAN ART HOUSE</p>
        <h1 className="mt-3 font-serif text-3xl">Production dispatch confirmation</h1>
        <p className="mt-2 text-sm leading-6 text-[#6C5947]">Confirm that the parcel has been packed and is ready for the collector-selected courier pickup.</p>

        {loading ? <p className="mt-7 rounded-xl bg-[#F5EFE5] p-4 text-sm">Verifying this secure dispatch link…</p> : null}
        {!loading && details && (
          <div className="mt-7 grid gap-3 rounded-2xl border border-[#E5D9C7] bg-[#F9F4EA] p-4 text-sm sm:grid-cols-2">
            <p><span className="block text-[10px] uppercase tracking-wider text-[#8B7965]">Order</span><b>{details.order_ref || details.order_id}</b></p>
            <p><span className="block text-[10px] uppercase tracking-wider text-[#8B7965]">Selected courier</span><b>{details.courier_name || 'Selected Shiprocket Courier'}</b></p>
            <p className="sm:col-span-2"><span className="block text-[10px] uppercase tracking-wider text-[#8B7965]">Artwork / photograph</span><b>{details.artwork_title}</b></p>
            <p className="sm:col-span-2"><span className="block text-[10px] uppercase tracking-wider text-[#8B7965]">Print / frame size</span><b>{details.artwork_size}</b></p>
          </div>
        )}

        {!loading && details && !shipmentScheduled && !result && (
          <div className="mt-6 rounded-2xl border border-[#D5C5AA] p-4">
            <label className="block text-xs font-bold uppercase tracking-wider text-[#6C5947]">Preferred Pickup Date
              <select className="mt-2 w-full rounded-xl border border-[#CDBB9F] bg-white px-3 py-3 text-sm" value={pickupDate} onChange={(event) => setPickupDate(event.target.value)}>
                {choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
              </select>
            </label>
            <button type="button" onClick={confirmPacked} disabled={busy} className="mt-4 w-full rounded-full bg-[#2F4239] px-5 py-4 text-xs font-bold uppercase tracking-wider text-white disabled:opacity-60">
              {busy ? 'Scheduling courier pickup…' : 'Confirm Packed & Schedule Courier Pickup'}
            </button>
          </div>
        )}

        {!loading && details && (shipmentScheduled || result) && (
          <div className="mt-6 rounded-2xl border border-[#B8CBBE] bg-[#F1F7F1] p-4">
            <p className="font-semibold text-[#2F4239]">{result ? 'Pickup request confirmed.' : 'This shipment already has an active pickup.'}</p>
            <p className="mt-2 text-sm">Courier: <b>{result?.courier_name || details.courier_name || 'Shiprocket Courier'}</b></p>
            <p className="mt-1 text-sm">AWB: <b className="break-all">{awb || 'Awaiting AWB confirmation'}</b></p>
            <p className="mt-1 text-sm">Pickup date: <b>{result?.pickup_scheduled_date || details.pickup_scheduled_date || 'As recorded by Shiprocket'}</b></p>
            {labelUrl && <a href={labelUrl} target="_blank" rel="noreferrer" className="mt-4 inline-flex w-full items-center justify-center rounded-full border border-[#B88746] bg-white px-5 py-3 text-xs font-bold uppercase tracking-wider text-[#2F4239]">Download / Print Shipping Label (PDF)</a>}
          </div>
        )}
        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <p className="mt-7 text-[10px] leading-5 text-[#8B7965]">This secure link is tied to this paid order and shipment. Do not forward it outside the responsible production team.</p>
      </div>
    </main>
  );
}
