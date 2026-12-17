'use client';

import { useState } from 'react';

export default function DispatchReadyClient({ orderId, shipmentId, token, initialStatus }) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const alreadyScheduled = ['pickup_scheduled', 'shipped', 'delivered'].includes(String(initialStatus || '').toLowerCase());

  async function confirmPacked() {
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/shipping/schedule-pickup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ orderId, shipmentId, token }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not schedule courier pickup.');
      setResult(data);
    } catch (dispatchError) {
      setError(dispatchError.message || 'Could not schedule courier pickup.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-7">
      {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {result ? (
        <div className="rounded-2xl border border-[#B9C8B7] bg-white/80 p-5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#2F4239]">Pickup scheduled</p>
          <p className="mt-3 text-sm">Selected courier: <b>{result.courier_name || 'Courier confirmed'}</b></p>
          <p className="mt-1 text-sm">AWB tracking code: <b className="break-all">{result.awb_code || 'Assigned'}</b></p>
          <p className="mt-1 text-sm">Scheduled pickup: <b>{result.pickup_scheduled_date || 'Recorded by Shiprocket'}</b></p>
          {result.shipping_label_url ? <a className="btn-primary mt-5 inline-flex w-full items-center justify-center" href={result.shipping_label_url} target="_blank" rel="noreferrer">Download / Print Shipping Label (PDF)</a> : <button type="button" onClick={confirmPacked} disabled={loading} className="btn-primary mt-5 inline-flex w-full items-center justify-center gap-2 disabled:opacity-60">{loading ? 'Retrieving label…' : 'Retrieve Shipping Label'}</button>}
        </div>
      ) : (
        <button type="button" onClick={confirmPacked} disabled={loading} className="btn-primary flex min-h-12 w-full items-center justify-center gap-3 disabled:opacity-60">
          {loading && <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}
          {loading ? 'Confirming & scheduling pickup…' : alreadyScheduled ? 'Retrieve Pickup Details & Shipping Label' : 'Confirm Packed & Schedule Courier Pickup'}
        </button>
      )}
      <p className="mt-4 text-center text-[10px] leading-5 text-muted">This secure link is unique to this shipment. Do not use the button until the parcel is fully packed and ready for the assigned courier rider.</p>
    </div>
  );
}
