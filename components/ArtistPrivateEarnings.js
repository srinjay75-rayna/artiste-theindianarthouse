'use client';

import { payoutEligibleAt } from '@/lib/payout-hold';
import { portalFetch } from '@/lib/client-auth';
import { ART_O_ADDA_OWNER } from '@/lib/art-o-adda';
import { useEffect, useState } from 'react';
import { Package, Wallet } from 'lucide-react';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
const isPaidStatus = (value) => ['paid'].includes(String(value || '').toLowerCase());
const paidAmountForRow = (row) => Number(row.payout_paid_amount || 0) || (isPaidStatus(row.payout_status) ? Number(row.artist_payout || 0) : 0);
const dateLabel = (value) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';

export default function ArtistPrivateEarnings({ ledger = [], isFoundingArtist = false, isArtOAdda = false, creatorRole = 'Painter', showLedger = true }) {
  const [liveLedger, setLiveLedger] = useState(ledger);
  const isPhotographer = creatorRole === 'Photographer';
  const fallbackCommission = isArtOAdda ? 0.30 : isFoundingArtist && !isPhotographer ? 0.20 : 0.25;

  useEffect(() => {
    setLiveLedger(Array.isArray(ledger) ? ledger : []);
  }, [ledger]);

  useEffect(() => {
    let active = true;
    const refreshLedger = async () => {
      try {
        const response = await portalFetch('/api/artist/profile', { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (active && response.ok && Array.isArray(data.ledger)) setLiveLedger(data.ledger);
      } catch {}
    };
    refreshLedger();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      refreshLedger();
    }, 15000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  const gross = liveLedger.reduce((sum, row) => sum + Number(row.gross_amount || 0), 0);
  const totalFee = isPhotographer ? 0 : liveLedger.reduce((sum, row) => sum + Number(row.platform_fee ?? (Number(row.gross_amount || 0) * Number(row.commission_rate ?? fallbackCommission))), 0);
  const earnings = liveLedger.reduce((sum, row) => sum + Number(row.artist_payout ?? (isPhotographer ? 0 : Number(row.gross_amount || 0) * (1 - Number(row.commission_rate ?? fallbackCommission)))), 0);
  const paid = liveLedger.reduce((sum, row) => sum + paidAmountForRow(row), 0);
  const pending = Math.max(0, earnings - paid);

  return showLedger ? <section id="earnings" className="mt-8">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="eyebrow flex items-center gap-2"><Wallet size={13}/> Private Creator earnings &amp; payouts</p><h2 className="mt-2 font-display text-3xl">Your sales &amp; net payout ledger</h2></div>{isPhotographer ? <span className="pill">Photographer 75% / Artiste 25% excluding packing</span> : <span className="pill">{isArtOAdda ? 'Artist 70% / Mentor 15% / Artiste 15%' : `Artist share ${isFoundingArtist ? 80 : 75}% · Platform share ${isFoundingArtist ? 20 : 25}%`}</span>}</div>
    {isArtOAdda && <p className="mt-2 text-sm text-muted">Art O Adda · Mentor {ART_O_ADDA_OWNER}</p>}
    <div className={`mt-4 grid gap-3 ${isPhotographer ? 'sm:grid-cols-2 lg:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-4'}`}>
      <div className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><p className="eyebrow">Gross artwork sales</p><p className="mt-2 font-display text-3xl">{money(gross)}</p></div>
      {!isPhotographer && <div className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><p className="eyebrow">{isArtOAdda ? 'Platform & collective share' : 'Platform share'}</p><p className="mt-2 font-display text-3xl">{money(totalFee)}</p></div>}
      <div className="rounded-2xl border border-[#d9c6ae] bg-[#f4e8d9] p-5"><p className="eyebrow">{isPhotographer ? 'Your photography payout' : 'Artist net payout'}</p><p className="mt-2 font-display text-3xl">{money(earnings)}</p></div>
      <div className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><p className="eyebrow">Pending payout</p><p className="mt-2 font-display text-3xl">{money(pending)}</p><small className="text-muted">Settled: {money(paid)}</small></div>
    </div>
    <div className="mt-4 overflow-x-auto rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA]"><table className={`w-full min-w-[${isPhotographer ? '850' : '980'}px] text-left text-sm`}><thead className="bg-[#f0e9df] text-[10px] uppercase tracking-wider"><tr>{(isPhotographer ? ['Order','Sale value','Your payout','Payout status','Payout availability','Date','Packing slip'] : ['Order','Sale value',isArtOAdda ? 'Platform & collective share' : 'Platform share','Net receivable','Payout status','Payout availability','Date','Packing slip']).map((col) => <th className="p-4" key={col}>{col}</th>)}</tr></thead><tbody>{liveLedger.map((row) => {
      const rowPaid = paidAmountForRow(row);
      const rowOwed = Number(row.artist_payout || 0);
      const rowPending = Math.max(0, rowOwed - rowPaid);
      const fullyPaid = rowOwed > 0 && rowPending <= 0;
      const partiallyPaid = rowPaid > 0 && rowPending > 0;
      return <tr key={row.id} className="border-t border-[#eee6db]">
        <td className="p-4">{row.order_ref || row.order_id}{row.painting_titles?.length > 0 && <small className="mt-1 block text-muted">{row.painting_titles.join(', ')}</small>}</td>
        <td className="p-4">{money(row.gross_amount)}</td>
        {!isPhotographer && <td className="p-4">{money(row.platform_fee ?? (Number(row.gross_amount || 0) * Number(row.commission_rate ?? fallbackCommission)))}</td>}
        <td className="p-4 font-semibold text-clay">{money(row.artist_payout ?? (isPhotographer ? 0 : Number(row.gross_amount || 0) * (1 - Number(row.commission_rate ?? fallbackCommission))))}</td>
        <td className="p-4">
          <span className={fullyPaid ? 'rounded-full bg-green-100 px-2 py-1 font-semibold text-green-800' : partiallyPaid ? 'rounded-full bg-amber-100 px-2 py-1 font-semibold text-amber-900' : 'rounded-full bg-[#eee6db] px-2 py-1'}>{fullyPaid ? 'Received / Paid' : partiallyPaid ? `Part-Paid · ${money(rowPending)} Pending` : 'Pending'}</span>
          {rowPaid > 0 && <small className="mt-2 block text-[10px] text-muted">Received: {money(rowPaid)}</small>}
          {row.payout_utr && <small className="block break-all text-[10px] text-muted">UTR: {row.payout_utr}</small>}
          {row.payout_paid_at && <small className="block text-[10px] text-muted">Paid on: {dateLabel(row.payout_paid_at)}</small>}
          {row.payout_proof_signed_url && <a className="mt-1 inline-block text-xs font-semibold text-clay underline" href={row.payout_proof_signed_url} target="_blank" rel="noreferrer">View Payment Proof</a>}
        </td>
        <td className="p-4">{Number.isFinite(payoutEligibleAt(row)) ? new Date(payoutEligibleAt(row)).toLocaleString('en-IN') : 'After Delivered + 72 hours'}</td>
        <td className="p-4">{row.created_at ? new Date(row.created_at).toLocaleDateString('en-IN') : '—'}</td>
        <td className="p-4"><a className="action-btn inline-flex items-center gap-1" href={`/packing-slip/${row.order_id}`} target="_blank" rel="noreferrer"><Package size={12}/> Packing slip</a></td>
      </tr>;
    })}</tbody></table>{!liveLedger.length && <p className="p-8 text-center text-sm text-muted">Your paid artwork sales will appear here. Add verified bank / UPI details in Studio Profile before requesting settlement.</p>}</div>
    <p className="mt-3 text-[10px] leading-5 text-muted">Payout eligibility begins 72 hours after the courier marks the shipment Delivered. Bank transfers are processed manually after eligibility and verified payout details are available.</p>
  </section> : null;
}
