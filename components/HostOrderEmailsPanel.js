'use client';

import { useCallback, useEffect, useState } from 'react';
import { MailCheck, RefreshCw } from 'lucide-react';
import { hostFetch } from '@/lib/host-fetch';

const LABELS = { sent: 'Sent', sending: 'Sending', failed: 'Will retry', pending: 'Waiting', skipped: 'Not needed', unknown: 'Not recorded' };
const RETRY_EVERY = 5 * 60 * 1000;

function Status({ name, item }) {
  if (!item) return null;
  const status = String(item.status || 'pending').toLowerCase();
  const tone = status === 'sent' ? 'bg-green-50 text-green-900' : status === 'failed' ? 'bg-red-50 text-red-900' : 'bg-[#EFE7D9] text-[#51483F]';
  return (
    <li className={`rounded-lg px-3 py-2 text-[13px] ${tone}`}>
      <span className="font-semibold">{name}</span> · {LABELS[status] || status}
      {item.error && status !== 'sent' && <span className="mt-0.5 block break-words text-[13px] leading-5">{item.error}</span>}
    </li>
  );
}

/** Shows whether each sale's emails arrived, and quietly retries any that did not. */
export default function HostOrderEmailsPanel({ refreshKey = 0 }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (retry) => {
    setBusy(true);
    try {
      const response = await hostFetch('/api/owner/order-emails', { method: retry ? 'POST' : 'GET', cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Email status is unavailable.');
      setData(body);
      setError('');
    } catch (loadError) { setError(loadError.message); } finally { setBusy(false); }
  }, []);

  useEffect(() => {
    load(false).then(() => load(true));
    const timer = setInterval(() => { if (!document.hidden) load(true); }, RETRY_EVERY);
    return () => clearInterval(timer);
  }, [load, refreshKey]);

  return (
    <section className="mb-5 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-3xl"><MailCheck size={22} aria-hidden="true" /> Order emails</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">Collector, artist and mentor emails send themselves after payment. Anything that fails is retried automatically.</p>
        </div>
        <button type="button" className="studio-pill" disabled={busy} onClick={() => load(true)}><RefreshCw size={14} className={busy ? 'animate-spin' : ''} aria-hidden="true" /> {busy ? 'Checking…' : 'Send anything waiting'}</button>
      </div>
      {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {data && !data.smtp_ready && <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-900">No emails can be sent until SMTP_HOST, SMTP_USER and SMTP_PASS are set in Vercel.</p>}
      {data && !data.log_ready && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm leading-6 text-amber-900">Run <b>schema-v62-order-email-log.sql</b> once in the Supabase SQL editor to track each email.</p>}
      {data && !data.orders?.length && <p className="mt-4 text-sm text-muted">Paid orders will appear here.</p>}
      {data?.orders?.length > 0 && (
        <details className="listing-more mt-4" open={data.orders.some((order) => [order.collector, order.artist, order.mentor].some((item) => item?.status === 'failed')) || undefined}>
          <summary>Latest {data.orders.length} paid {data.orders.length === 1 ? 'order' : 'orders'}</summary>
          <ul className="grid gap-3 pt-2">
            {data.orders.map((order) => (
              <li key={order.id} className="border-t border-[#E7DCCB] pt-3">
                <p className="text-sm font-semibold">{order.order_ref} <span className="font-normal text-muted">{order.paid_at ? new Date(order.paid_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</span></p>
                <ul className="mt-2 grid gap-2 sm:grid-cols-3"><Status name="Collector" item={order.collector} /><Status name="Artist" item={order.artist} /><Status name="Pranab Roy" item={order.mentor} /></ul>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
