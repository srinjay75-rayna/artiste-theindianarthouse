'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, LogOut, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));
const dateLabel = (value) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export default function PranabRoyMentorClient() {
  const [passcode, setPasscode] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [utrById, setUtrById] = useState({});

  const loadDashboard = useCallback(async () => {
    const response = await fetch('/api/art-o-adda/mentor', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      setDashboard(null);
      return false;
    }
    if (!response.ok) throw new Error(data.error || 'Could not load the mentor portal.');
    setDashboard(data);
    return true;
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadDashboard().catch((loadError) => { if (active) setError(loadError.message || 'Could not load mentor portal.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadDashboard]);

  async function submitLogin(event) {
    event.preventDefault();
    setBusyKey('login'); setError(''); setNotice('');
    try {
      const response = await fetch('/api/art-o-adda/mentor', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', passcode }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Mentor login failed.');
      setPasscode('');
      await loadDashboard();
      setNotice('Welcome to the Art O Adda Mentor Portal.');
    } catch (loginError) { setError(loginError.message || 'Mentor login failed.'); }
    finally { setBusyKey(''); }
  }

  async function performAction(action, payload, key, confirmText = '') {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusyKey(key); setError(''); setNotice('');
    try {
      const response = await fetch('/api/art-o-adda/mentor', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'The mentor action could not be completed.');
      setNotice(data.message || 'Saved.');
      await loadDashboard();
    } catch (actionError) { setError(actionError.message || 'The mentor action could not be completed.'); }
    finally { setBusyKey(''); }
  }

  async function logout() {
    setBusyKey('logout');
    try {
      await fetch('/api/art-o-adda/mentor', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' }),
      });
      setDashboard(null);
      setNotice('You have been logged out.');
    } finally { setBusyKey(''); }
  }

  return (
    <main className="paper-grain min-h-screen px-4 py-8 sm:px-7 md:py-12">
      <div className="mx-auto max-w-7xl">
        <Link href="/art-o-adda" className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.18em] text-clay"><ArrowLeft size={13}/> Art O Adda Collective</Link>
        <header className="mx-auto max-w-3xl py-10 text-center md:py-14">
          <p className="eyebrow">Private leadership access · Kolkata</p>
          <h1 className="mt-3 font-display text-4xl leading-tight md:text-6xl">Mentor <em className="text-clay">Portal</em></h1>
          <p className="mt-3 text-sm text-muted">Sri Pranab Roy · Founder &amp; Mentor, Art O Adda</p>
          <div className="mx-auto mt-6 h-px w-24 bg-[#B88746]" />
        </header>

        {error && <p role="alert" className="mx-auto mb-4 max-w-3xl rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="mx-auto mb-4 max-w-3xl rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

        {loading ? <p className="mx-auto max-w-md rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 text-center text-sm text-muted">Loading secure mentor portal…</p> : !dashboard ? (
          <form onSubmit={submitLogin} className="mx-auto max-w-md rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-7 shadow-soft">
            <div className="flex items-center gap-2 text-[#80613A]"><ShieldCheck size={17}/><p className="eyebrow">Art O Adda Mentor Login</p></div>
            <h2 className="mt-2 font-display text-3xl">Welcome, Sri Pranab Roy</h2>
            <label className="label mt-6 block">Mentor passcode<input className="field mt-2" type="password" autoComplete="current-password" value={passcode} onChange={(event) => setPasscode(event.target.value)} required /></label>
            <button className="btn-primary mt-5 w-full" disabled={busyKey === 'login'}>{busyKey === 'login' ? 'Verifying…' : 'Unlock Mentor Portal'}</button>
            <p className="mt-4 text-center text-[10px] leading-5 text-muted">This private dashboard is separate from the Art O Adda artist-members portal.</p>
          </form>
        ) : (
          <div className="space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4">
              <div><p className="eyebrow">Secure mentor session</p><p className="mt-1 text-sm font-semibold">Art O Adda · Sri Pranab Roy</p></div>
              <div className="flex gap-2"><button type="button" onClick={() => loadDashboard().catch((e) => setError(e.message))} className="btn-secondary inline-flex items-center gap-2"><RefreshCw size={13}/> Refresh</button><button type="button" onClick={logout} disabled={busyKey === 'logout'} className="btn-secondary inline-flex items-center gap-2"><LogOut size={13}/> Log Out</button></div>
            </div>

            <section>
              <div className="mb-4"><p className="eyebrow">Mentor 15% share · settlement tracker</p><h2 className="mt-1 font-display text-3xl">Mentor Share &amp; Payouts</h2><p className="mt-1 text-xs text-muted">Order-by-order mentor share recorded from completed Art O Adda painting sales.</p></div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><p className="eyebrow">Total receivable</p><p className="mt-2 font-display text-3xl">{money(dashboard.totals?.receivable)}</p></div>
                <div className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><p className="eyebrow">Received</p><p className="mt-2 font-display text-3xl text-green-800">{money(dashboard.totals?.received)}</p></div>
                <div className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><p className="eyebrow">Pending balance</p><p className="mt-2 font-display text-3xl text-[#93652E]">{money(dashboard.totals?.pending)}</p></div>
              </div>
              <div className="mt-4 overflow-x-auto rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA]"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-[#f0e9df] text-[10px] uppercase tracking-wider"><tr>{['Order','Contributing artist','Sale value','Mentor 15% share','Payout status','UTR / note','Action'].map((label) => <th className="p-3" key={label}>{label}</th>)}</tr></thead><tbody>{(dashboard.payouts || []).map((row) => {
                const isPaid = String(row.organization_payout_status || '').toLowerCase() === 'paid';
                return <tr key={row.id} className="border-t border-[#e9dfd1] align-top"><td className="p-3"><b>{row.order_ref || row.order_id}</b><small className="mt-1 block text-muted">{dateLabel(row.created_at)}</small></td><td className="p-3">{row.artist_name}</td><td className="p-3">{money(row.gross_amount)}</td><td className="p-3 font-semibold text-clay">{money(row.organization_fee)}</td><td className="p-3"><span className={`rounded-full px-2.5 py-1 font-semibold ${isPaid ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>{isPaid ? 'Paid' : 'Pending'}</span><small className="mt-2 block text-muted">Received {money(row.organization_paid_amount)}</small>{row.organization_paid_at && <small className="block text-muted">{dateLabel(row.organization_paid_at)}</small>}</td><td className="p-3"><input className="field min-w-40" maxLength={200} value={utrById[row.id] ?? row.organization_utr ?? ''} disabled={isPaid} onChange={(event) => setUtrById((current) => ({ ...current, [row.id]: event.target.value }))} placeholder="Optional UTR / note" /></td><td className="p-3">{isPaid ? <span className="inline-flex items-center gap-1 text-green-800"><CheckCircle2 size={14}/> Received</span> : <button type="button" disabled={Boolean(busyKey)} onClick={() => performAction('mark_payout_received', { payoutId: row.id, utr: utrById[row.id] ?? row.organization_utr ?? '' }, `payout-${row.id}`, `Mark ${money(row.organization_fee)} mentor share for order ${row.order_ref || row.order_id} as received?`)} className="action-btn whitespace-nowrap">{busyKey === `payout-${row.id}` ? 'Saving…' : 'Mark Payout Received'}</button>}</td></tr>;
              })}</tbody></table>{!dashboard.payouts?.length && <p className="p-6 text-center text-sm text-muted">No Art O Adda mentor share entries have been recorded yet.</p>}</div>
            </section>

            <section>
              <div className="mb-4"><p className="eyebrow">Collective catalogue · original works</p><h2 className="mt-1 font-display text-3xl">All Art O Adda Paintings</h2><p className="mt-1 text-xs text-muted">Review contributing artists, listing status and original artwork details. Sold works remain visible for records.</p></div>
              <div className="grid gap-3 lg:grid-cols-2">
                {(dashboard.paintings || []).map((painting) => {
                  const sold = painting.status === 'Sold';
                  const live = painting.status === 'Live';
                  return <article key={painting.id} className="flex flex-col gap-4 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4 sm:flex-row">
                    <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-2xl">{painting.title}</h3><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold uppercase ${sold ? 'bg-slate-200 text-slate-700' : live ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>{painting.status}</span></div><p className="mt-2 text-xs text-muted">Contributing artist: <b className="text-ink">{painting.artist_name}</b></p><p className="mt-1 text-xs text-muted">Dimensions: {painting.dimensions_display} · Price: <b className="text-ink">{money(painting.price)}</b></p></div>
                    <div className="flex shrink-0 flex-wrap items-start gap-2"><button type="button" disabled={sold || Boolean(busyKey)} onClick={() => performAction('set_painting_status', { paintingId: painting.id, is_approved: !live }, `painting-${painting.id}`)} className="action-btn">{busyKey === `painting-${painting.id}` ? 'Saving…' : live ? 'Delist' : 'Relist'}</button>{!sold && <button type="button" disabled={Boolean(busyKey)} onClick={() => performAction('delete_painting', { paintingId: painting.id }, `delete-${painting.id}`, `Permanently delete the unsold painting “${painting.title}”?`)} className="action-btn danger inline-flex items-center gap-1"><Trash2 size={13}/>{busyKey === `delete-${painting.id}` ? 'Deleting…' : 'Delete'}</button>}</div>
                  </article>;
                })}
              </div>
              {!dashboard.paintings?.length && <p className="rounded-2xl border border-dashed border-[#D5C5AA] p-8 text-center text-sm text-muted">No Art O Adda original paintings are currently listed.</p>}
            </section>
            <p className="text-center text-[9px] uppercase tracking-[.18em] text-muted">Private mentor workspace · Artiste™ — The Indian Art House</p>
          </div>
        )}
      </div>
    </main>
  );
}
