'use client';

import { useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

const zones = ['A', 'B', 'C', 'D', 'E', 'remote'];
const blankQuote = () => ({ destination_pincode: '', service_id: '', rate_rupees: '', maximum_insured_value_rupees: '', insured: true, quoted_at: '' });
const blank = () => ({ pickup_pincode: '', presentation_key: '', package_tier: '', maximum_chargeable_kg: '', maximum_length_cm: '', maximum_breadth_cm: '', maximum_height_cm: '', allowance_rupees: '', evidence: { quotes: Object.fromEntries(zones.map((zone) => [zone, blankQuote()])), insurance_rupees: 0, remote_fee_rupees: 0, parcel_discrepancy_rupees: 0 } });

export default function HostAllowancePanel() {
  const [rows, setRows] = useState([]);
  const [draft, setDraft] = useState(blank);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const response = await hostFetch('/api/owner/domestic-allowances', { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Could not load private allowances.');
    setRows(body.allowances || []);
  };
  useEffect(() => { load().catch((error) => setMessage(error.message)); }, []);
  const patch = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const patchEvidence = (key, value) => setDraft((current) => ({ ...current, evidence: { ...current.evidence, [key]: value } }));
  const patchQuote = (zone, key, value) => setDraft((current) => ({ ...current, evidence: { ...current.evidence, quotes: { ...current.evidence.quotes, [zone]: { ...current.evidence.quotes[zone], [key]: value } } } }));
  const save = async (action, approve = false) => {
    setBusy(true);
    setMessage('');
    try {
      const response = await hostFetch('/api/owner/domestic-allowances', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, action, approve }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not save the private allowance.');
      setDraft(blank());
      await load();
      setMessage(action === 'disable' ? 'Allowance disabled.' : approve ? 'Allowance approved for this exact tier.' : 'Allowance saved OFF.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const field = (key, label, type = 'text') => <label className="text-xs" key={key}>{label}<input className="input mt-1 w-full" type={type} min={type === 'number' ? 0 : undefined} step={type === 'number' ? '0.01' : undefined} value={draft[key]} onChange={(event) => patch(key, event.target.value)}/></label>;
  return <section className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
    <h2 className="font-display text-xl">Private India delivery allowances</h2>
    <p className="mt-1 text-xs text-muted">Approve one origin, exact presentation, and measured chargeable-weight tier from insured Zone A–E and remote-PIN quotes. These costs never appear to collectors.</p>
    {message && <p role="status" className="mt-3 rounded-lg bg-white p-3 text-xs">{message}</p>}
    <div className="mt-4 grid gap-3 md:grid-cols-4">{field('pickup_pincode', 'Pickup PIN')}{field('presentation_key', 'Exact presentation key')}{field('package_tier', 'Parcel tier')}{field('allowance_rupees', 'National allowance ₹', 'number')}{field('maximum_chargeable_kg', 'Max chargeable kg', 'number')}{field('maximum_length_cm', 'Max length cm', 'number')}{field('maximum_breadth_cm', 'Max breadth cm', 'number')}{field('maximum_height_cm', 'Max height cm', 'number')}</div>
    <div className="mt-4 grid gap-3 md:grid-cols-3">{[['insurance_rupees', 'Insurance provision ₹'], ['remote_fee_rupees', 'Remote fee provision ₹'], ['parcel_discrepancy_rupees', 'Measured discrepancy provision ₹']].map(([key, label]) => <label className="text-xs" key={key}>{label}<input className="input mt-1 w-full" type="number" min="0" step="0.01" value={draft.evidence[key]} onChange={(event) => patchEvidence(key, event.target.value)}/></label>)}</div>
    <div className="mt-4 space-y-2">{zones.map((zone) => <div key={zone} className="grid gap-2 rounded-lg border bg-white p-3 text-xs md:grid-cols-6"><strong>Zone {zone}</strong>{[['destination_pincode', 'Destination PIN', 'text'], ['service_id', 'Insured service ID', 'number'], ['rate_rupees', 'Base quote ₹', 'number'], ['maximum_insured_value_rupees', 'Insured limit ₹', 'number'], ['quoted_at', 'Quote time', 'datetime-local']].map(([key, label, type]) => <label key={key}>{label}<input className="input mt-1 w-full" type={type} min={type === 'number' ? 0 : undefined} value={draft.evidence.quotes[zone][key]} onChange={(event) => patchQuote(zone, key, event.target.value)}/></label>)}</div>)}</div>
    <div className="mt-4 flex flex-wrap gap-2"><button className="btn-secondary" type="button" disabled={busy} onClick={() => save('save')}>Save OFF tier</button><button className="btn-primary" type="button" disabled={busy} onClick={() => save('save', true)}>Approve verified tier</button>{draft.id && <button className="btn-secondary" type="button" disabled={busy} onClick={() => save('disable')}>Disable tier</button>}</div>
    <div className="mt-5 space-y-2">{rows.map((row) => <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-3 text-xs" key={row.id}><span>{row.pickup_pincode} · {row.presentation_key} · {row.package_tier} · ₹{row.allowance_rupees} · {row.enabled ? 'Approved' : 'OFF'}</span><button className="underline" type="button" onClick={() => setDraft({ ...blank(), ...row, evidence: { ...blank().evidence, ...row.evidence, quotes: { ...blank().evidence.quotes, ...row.evidence?.quotes } } })}>Edit</button></div>)}</div>
  </section>;
}
