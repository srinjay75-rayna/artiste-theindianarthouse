"use client";

import { useCallback, useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

const blank = { phone: '', whatsapp: '', email: '', address: '' };

export default function GaneshPartnerSettings({ refreshKey = 0 }) {
  const [values, setValues] = useState(blank);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await hostFetch('/api/owner/packer-dispatch', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load the existing Ganesh partner record.');
      const partner = { ...blank, ...(data.partner || {}) };
      setValues(partner);
      setSaved(Boolean(partner.phone || partner.whatsapp || partner.email || partner.address));
      setEditing(false);
    } catch (loadError) { setError(loadError.message || 'Could not load partner details.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  async function save() {
    if (busy) return;
    setBusy('save'); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/packer-dispatch', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save partner contact details.');
      const partner = { ...blank, ...(data.partner || {}) };
      setValues(partner);
      setSaved(Boolean(partner.phone || partner.whatsapp || partner.email || partner.address));
      setEditing(false);
      setNotice(data.message || 'Ganesh partner details saved.');
    } catch (saveError) { setError(saveError.message || 'Could not save partner details.'); }
    finally { setBusy(''); }
  }

  async function sendTest() {
    if (busy) return;
    setBusy('test'); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/packer-dispatch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'The test dispatch could not be sent.');
      setNotice(data.message || 'Test dispatch sent.');
    } catch (testError) { setError(testError.message || 'Could not send test dispatch.'); }
    finally { setBusy(''); }
  }

  return (
    <section className="mb-5 rounded-2xl border border-[#D5C5AA] bg-[#ECE2D0] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="eyebrow">Existing partner · ledger code 2020</p><h3 className="mt-1 font-display text-2xl">Ganesh Packers and Movers</h3><p className="mt-1 text-xs text-muted">Contact details are saved directly on the existing partner ledger entry. No partner record is created or duplicated.</p></div>
        {loading && <span className="text-xs text-muted">Loading saved details…</span>}
      </div>
      {saved && !editing ? <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-4"><div className="min-w-0"><p className="inline-flex items-center gap-2 text-xs font-semibold text-[#8A672E]"><span aria-hidden="true">✓</span> Saved Successfully</p><p className="mt-2 text-xs">Phone: {values.phone || 'Not supplied'} · WhatsApp: {values.whatsapp || 'Not supplied'}</p><p className="mt-1 break-all text-xs text-muted">Email: {values.email || 'Not supplied'}</p><p className="mt-1 text-xs text-muted">Dispatch address: {values.address || 'Not supplied'}</p></div><button type="button" className="btn-secondary" onClick={() => { setEditing(true); setNotice(''); }}>Edit</button></div> : <div className="mt-4 grid gap-3 md:grid-cols-3">
        <label className="label">Phone Number<input className="field mt-1" type="tel" maxLength={32} value={values.phone} onChange={(event) => setValues((current) => ({ ...current, phone: event.target.value }))} placeholder="Partner phone" disabled={loading || Boolean(busy)} /></label>
        <label className="label">WhatsApp Number<input className="field mt-1" type="tel" maxLength={32} value={values.whatsapp} onChange={(event) => setValues((current) => ({ ...current, whatsapp: event.target.value }))} placeholder="10-digit Indian mobile or +91…" disabled={loading || Boolean(busy)} /></label>
        <label className="label">Email ID<input className="field mt-1" type="email" maxLength={254} value={values.email} onChange={(event) => setValues((current) => ({ ...current, email: event.target.value }))} placeholder="Partner email" disabled={loading || Boolean(busy)} /></label>
        <label className="label md:col-span-3">Partner Dispatch / Office Address<textarea className="field mt-1 min-h-20" maxLength={1200} value={values.address} onChange={(event) => setValues((current) => ({ ...current, address: event.target.value }))} placeholder="Saved packing partner dispatch address" disabled={loading || Boolean(busy)} /></label>
      </div>}
      {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-800" role="alert">{error}</p>}
      {notice && <p className="mt-3 rounded-xl bg-green-50 p-3 text-xs text-green-800" role="status">{notice}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-secondary" disabled={loading || Boolean(busy)} onClick={sendTest} aria-busy={busy === 'test'}>{busy === 'test' ? <><span className="inline-spinner"/> Sending test…</> : 'Send Test Dispatch'}</button>
        {(!saved || editing) && <button type="button" className="btn-primary" disabled={loading || Boolean(busy)} onClick={save} aria-busy={busy === 'save'}>{busy === 'save' ? <><span className="inline-spinner"/> Saving…</> : 'Save Ganesh Details'}</button>}
      </div>
    </section>
  );
}
