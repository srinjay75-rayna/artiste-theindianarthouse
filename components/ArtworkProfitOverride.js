'use client';

import { useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

export default function ArtworkProfitOverride({ artworkId, title, currentValue = null }) {
  const [editing, setEditing] = useState(false);
  const [savedValue, setSavedValue] = useState(currentValue === null || currentValue === undefined ? null : Number(currentValue));
  const [draft, setDraft] = useState(currentValue === null || currentValue === undefined ? '' : String(currentValue));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function save() {
    if (busy) return;
    const value = draft.trim() === '' ? null : Number(draft);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 300)) {
      setError('Enter a Host Profit percentage from 0 to 300, or leave blank to use the standard setting.');
      return;
    }
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await hostFetch('/api/owner/commerce-settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'profit_markup', painting_id: artworkId, host_profit_markup_pct: value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save the artwork Host Profit override.');
      setSavedValue(value);
      setEditing(false);
      setMessage('Saved & locked');
      window.dispatchEvent(new CustomEvent('artiste:host-profit-updated', { detail: { artworkId, value } }));
    } catch (saveError) { setError(saveError.message || 'Could not save the Host Profit override.'); }
    finally { setBusy(false); }
  }

  return <div className="mt-3 rounded-xl border border-[#D5C5AA] bg-[#F4EBDD] p-3">
    {!editing ? <div className="flex flex-wrap items-center justify-between gap-2">
      <div><p className="text-[9px] font-bold uppercase tracking-[.12em] text-[#6B604F]">Host Profit (%)</p><p className="mt-1 text-xs font-semibold text-[#24332C]">{savedValue === null || savedValue === undefined ? 'Standard grade / Painter pricing' : `${Number(savedValue)}% individual override`}</p>{message && <p role="status" className="mt-1 text-[10px] text-emerald-800">{message}</p>}</div>
      <div className="flex items-center gap-2"><span className="rounded-full bg-[#24332C] px-2 py-1 text-[8px] font-bold tracking-wider text-[#FAF5EB]">LOCKED</span><button type="button" className="action-btn" onClick={() => { setDraft(savedValue === null || savedValue === undefined ? '' : String(savedValue)); setEditing(true); setMessage(''); setError(''); }}>Edit Profit %</button></div>
    </div> : <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
      <label className="label">Host Profit (%)<input className="field mt-1" type="number" min="0" max="300" step="0.5" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Blank = standard pricing"/><span className="mt-1 block text-[9px] normal-case tracking-normal text-muted">Only the retail margin changes. Artist payout is not modified.</span></label>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
      <button type="button" className="btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save & Lock'}</button>
    </div>}
    {error && <p role="alert" className="mt-2 text-[10px] text-red-700">{error}</p>}
  </div>;
}
