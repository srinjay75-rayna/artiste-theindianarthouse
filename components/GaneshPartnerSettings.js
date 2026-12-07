"use client";

import { useCallback, useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';
import { formatIndianPhone, lookupIndianPincode, normaliseIndianPhone } from '@/lib/india-address';

const blank = { businessName: 'Ganesh Packers and Movers', contactName: '', phone: '', whatsapp: '', email: '', address: '', landmark: '', locality: '', city: '', state: '', pincode: '', instructions: '' };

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
      const partner = { ...blank, ...(data.partner || {}), phone: normaliseIndianPhone(data.partner?.phone || ''), whatsapp: normaliseIndianPhone(data.partner?.whatsapp || '') };
      setValues(partner);
      setSaved(Boolean(partner.contactName || partner.phone || partner.whatsapp || partner.email || partner.address || partner.city || partner.pincode || partner.instructions));
      setEditing(false);
    } catch (loadError) { setError(loadError.message || 'Could not load partner details.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  useEffect(() => {
    const pin = String(values.pincode || '');
    if (!/^\d{6}$/.test(pin)) return undefined;
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const location = await lookupIndianPincode(pin, { signal: controller.signal });
        if (active) setValues((current) => current.pincode === pin ? { ...current, locality: location.locality || current.locality, city: location.district || current.city, state: location.state || current.state } : current);
      } catch { /* Saved and manual address entry remain available during PIN API outages. */ }
    }, 350);
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [values.pincode]);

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
      const partner = { ...blank, ...(data.partner || {}), phone: normaliseIndianPhone(data.partner?.phone || ''), whatsapp: normaliseIndianPhone(data.partner?.whatsapp || '') };
      setValues(partner);
      setSaved(Boolean(partner.contactName || partner.phone || partner.whatsapp || partner.email || partner.address || partner.city || partner.pincode || partner.instructions));
      setEditing(false);
      setNotice(data.message || 'Ganesh partner details saved in the Host Vault. New painting dispatches will use these details automatically.');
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
        <div><p className="eyebrow">Existing partner · ledger code 2020</p><h3 className="mt-1 font-display text-2xl">{values.businessName || 'Ganesh Packers and Movers'}</h3><p className="mt-1 text-xs text-muted">All contact, WhatsApp, email, address and pickup notes are saved on the existing ledger code 2020 entry. New Shiprocket pickup registrations and painting dispatch emails / WhatsApp messages read this record automatically; no separate recipient edits are required.</p></div>
        {loading && <span className="text-xs text-muted">Loading saved details…</span>}
      </div>
      {saved && !editing ? <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-4"><div className="min-w-0"><p className="inline-flex items-center gap-2 text-xs font-semibold text-[#8A672E]"><span aria-hidden="true">✓</span> Saved Successfully</p><p className="mt-2 text-xs">Business: {values.businessName || 'Ganesh Packers and Movers'} · Contact: {values.contactName || 'Not supplied'} · Phone: {values.phone ? formatIndianPhone(values.phone) : 'Not supplied'} · WhatsApp: {values.whatsapp ? formatIndianPhone(values.whatsapp) : 'Not supplied'}</p><p className="mt-1 break-all text-xs text-muted">Email: {values.email || 'Not supplied'}</p><p className="mt-1 text-xs text-muted">Dispatch address: {[values.address, values.landmark, values.locality, values.city, values.state, values.pincode].filter(Boolean).join(', ') || 'Not supplied'}</p><p className="mt-1 text-xs text-muted">Pickup notes: {values.instructions || 'No additional notes'}</p></div><button type="button" className="btn-secondary" onClick={() => { setEditing(true); setNotice(''); }}>Edit</button></div> : <div className="mt-4 grid gap-3 md:grid-cols-3">
        <label className="label">Partner / Company Display Name<input className="field mt-1" maxLength={100} value={values.businessName} onChange={(event) => setValues((current) => ({ ...current, businessName: event.target.value }))} placeholder="Ganesh Packers and Movers" disabled={loading || Boolean(busy)} /></label>
        <label className="label">Primary Contact Person<input className="field mt-1" maxLength={120} value={values.contactName} onChange={(event) => setValues((current) => ({ ...current, contactName: event.target.value }))} placeholder="Name of the person coordinating packing" disabled={loading || Boolean(busy)} /></label>
        <label className="label">Primary Phone Number<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={18} value={values.phone} onChange={(event) => setValues((current) => ({ ...current, phone: normaliseIndianPhone(event.target.value) }))} placeholder="10-digit mobile number" disabled={loading || Boolean(busy)} /></div></label>
        <label className="label">WhatsApp Number<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={18} value={values.whatsapp} onChange={(event) => setValues((current) => ({ ...current, whatsapp: normaliseIndianPhone(event.target.value) }))} placeholder="10-digit WhatsApp number" disabled={loading || Boolean(busy)} /></div></label>
        <label className="label">Email ID<input className="field mt-1" type="email" maxLength={254} value={values.email} onChange={(event) => setValues((current) => ({ ...current, email: event.target.value }))} placeholder="Partner email" disabled={loading || Boolean(busy)} /></label>
        <label className="label md:col-span-3">Partner Office / Dispatch Address<textarea className="field mt-1 min-h-20" maxLength={1200} value={values.address} onChange={(event) => setValues((current) => ({ ...current, address: event.target.value }))} placeholder="Full packing partner office address" disabled={loading || Boolean(busy)} /></label>
        <label className="label">Landmark<input className="field mt-1" maxLength={120} value={values.landmark} onChange={(event) => setValues((current) => ({ ...current, landmark: event.target.value }))} placeholder="Nearby landmark" disabled={loading || Boolean(busy)} /></label>
        <label className="label">Locality<input className="field mt-1" maxLength={120} value={values.locality} onChange={(event) => setValues((current) => ({ ...current, locality: event.target.value }))} placeholder="Area / locality" disabled={loading || Boolean(busy)} /></label>
        <label className="label">City / District<input className="field mt-1" maxLength={100} value={values.city} onChange={(event) => setValues((current) => ({ ...current, city: event.target.value }))} disabled={loading || Boolean(busy)} /></label>
        <label className="label">State<input className="field mt-1" maxLength={100} value={values.state} onChange={(event) => setValues((current) => ({ ...current, state: event.target.value }))} disabled={loading || Boolean(busy)} /></label>
        <label className="label">PIN Code<input className="field mt-1" inputMode="numeric" maxLength={6} value={values.pincode} onChange={(event) => setValues((current) => ({ ...current, pincode: event.target.value.replace(/\D/g, '').slice(0, 6) }))} disabled={loading || Boolean(busy)} /></label>
        <label className="label md:col-span-3">Packing & Courier Coordination Instructions<textarea className="field mt-1 min-h-20" maxLength={1500} value={values.instructions} onChange={(event) => setValues((current) => ({ ...current, instructions: event.target.value }))} placeholder="Preferred contact hours, entry instructions, packing coordination, etc." disabled={loading || Boolean(busy)} /></label>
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
