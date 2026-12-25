"use client";
import { useState } from 'react';
import { clearPortalSession, portalFetch } from '@/lib/client-auth';

export default function AccountSettings({ accountType = 'customer', stayOnCurrentPath = false }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirmDelete() {
    setBusy(true); setError('');
    try {
      const response = await portalFetch('/api/account/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account_type: accountType, feedback }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not deactivate account.');
      clearPortalSession();
      window.location.assign(stayOnCurrentPath ? '/art-o-adda' : '/');
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return <section id="settings" className="scroll-mt-28 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft md:p-8">
    <p className="eyebrow">Account settings</p><h2 className="mt-2 font-display text-3xl">Your Artiste™ settings</h2><p className="mt-2 max-w-2xl text-xs leading-6 text-muted">Manage your account preferences. Account deactivation preserves existing order, ledger and Certificate of Authenticity audit records.</p>
    <button type="button" onClick={() => { setOpen(true); setError(''); }} className="mt-5 rounded-full border border-[#b98470] px-5 py-2.5 text-xs font-semibold text-[#92533e] transition hover:bg-[#f4e3db]">Delete Account</button>
    {open && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setOpen(false); }}><section role="dialog" aria-modal="true" aria-labelledby="delete-account-title" className="w-full max-w-lg rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-2xl md:p-8"><p className="eyebrow">Before you go</p><h3 id="delete-account-title" className="mt-2 font-display text-3xl">Why are you leaving, pls don’t</h3><p className="mt-3 text-sm leading-6 text-muted">Your sign-in access will be deactivated. Existing orders, payment records, creator ledger entries and issued COAs will remain available for audit and customer service purposes.</p><label className="mt-5 block text-xs font-semibold">Would you like to tell us why? <span className="font-normal text-muted">(optional)</span><textarea className="field mt-2 min-h-24 w-full" maxLength={1500} value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="Share any feedback that could help us improve Artiste™." /></label>{error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}<div className="mt-6 grid gap-2 sm:grid-cols-2"><button type="button" disabled={busy} onClick={() => setOpen(false)} className="btn-secondary">Stay With Artiste™</button><button type="button" disabled={busy} aria-busy={busy} onClick={confirmDelete} className="rounded-full bg-[#854f43] px-5 py-3 text-xs font-semibold text-white transition-colors duration-200 hover:bg-[#713f35] disabled:opacity-50">{busy ? <><span className="inline-spinner"/> Deactivating…</> : 'Confirm Delete Account'}</button></div></section></div>}
  </section>;
}
