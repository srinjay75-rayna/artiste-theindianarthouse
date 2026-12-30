'use client';

import { useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

const blank = () => ({ market: 'domestic', destination_group: 'IN', artwork_kind: 'painting_unframed', tier_code: '',
  maximum_longest_side_cm: '', maximum_chargeable_kg: '', volumetric_safety_percent: 25,
  packing_buffer_rupees: 0, courier_buffer_rupees: '', export_handling_buffer_rupees: 0,
  gateway_fee_percent: 2.36, enabled: false });
const numericFields = [
  ['maximum_longest_side_cm', 'Max longest side (cm)'], ['maximum_chargeable_kg', 'Max chargeable weight (kg)'],
  ['volumetric_safety_percent', 'Volumetric safety (%)'], ['packing_buffer_rupees', 'Painting packing buffer (₹)'],
  ['courier_buffer_rupees', 'Insured courier buffer (₹)'], ['export_handling_buffer_rupees', 'Export handling (₹)'],
  ['gateway_fee_percent', 'Gateway fee (%)'],
];

export default function HostPricingSlabsPanel() {
  const [slabs, setSlabs] = useState([]);
  const [draft, setDraft] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const load = async () => {
    const response = await hostFetch('/api/owner/inclusive-pricing-slabs', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load the pricing schedule.');
    setSlabs(data.slabs || []);
  };
  useEffect(() => { load().catch((error) => setMessage(error.message)); }, []);
  const patch = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const save = async () => {
    setBusy(true);
    setMessage('');
    try {
      const response = await hostFetch('/api/owner/inclusive-pricing-slabs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save the pricing tier.');
      setDraft(blank());
      await load();
      setMessage('Pricing tier saved. Existing price records remain unchanged.');
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  return <section className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
    <h2 className="font-display text-xl">Inclusive pricing slabs</h2>
    <p className="mt-1 text-xs text-muted">Private Host schedule. INR buffers stay separate from the artist payout. These draft slabs are not connected to checkout yet.</p>
    {message && <p role="status" className="mt-3 rounded-lg bg-white p-3 text-xs">{message}</p>}
    <div className="mt-4 space-y-2">{slabs.map((slab) => <div key={slab.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-3 text-xs">
      <span>{slab.market === 'domestic' ? 'India' : slab.destination_group} · {slab.artwork_kind.replaceAll('_', ' ')} · {slab.tier_code} · up to {slab.maximum_chargeable_kg} kg / {slab.maximum_longest_side_cm} cm · courier ₹{slab.courier_buffer_rupees} · {slab.enabled ? 'ON' : 'OFF'}</span>
      <button className="underline" type="button" onClick={() => setDraft({ ...slab })}>Edit</button>
    </div>)}</div>
    <div className="mt-5 grid gap-3 md:grid-cols-4">
      <label className="text-xs">Market<select className="input mt-1 w-full" value={draft.market} disabled={Boolean(draft.id)} onChange={(event) => setDraft((current) => ({ ...current, market: event.target.value, destination_group: event.target.value === 'domestic' ? 'IN' : 'GLOBAL', export_handling_buffer_rupees: event.target.value === 'domestic' ? 0 : current.export_handling_buffer_rupees }))}><option value="domestic">India</option><option value="international">International</option></select></label>
      <label className="text-xs">Destination group<input className="input mt-1 w-full" value={draft.destination_group} disabled={Boolean(draft.id)} onChange={(event) => patch('destination_group', event.target.value.toUpperCase())}/></label>
      <label className="text-xs">Artwork kind<select className="input mt-1 w-full" value={draft.artwork_kind} disabled={Boolean(draft.id)} onChange={(event) => setDraft((current) => ({ ...current, artwork_kind: event.target.value, packing_buffer_rupees: event.target.value === 'photography' ? 0 : current.packing_buffer_rupees }))}><option value="painting_unframed">Unframed painting</option><option value="painting_framed">Framed painting</option><option value="photography">Photography</option></select></label>
      <label className="text-xs">Tier code<input className="input mt-1 w-full" value={draft.tier_code} disabled={Boolean(draft.id)} onChange={(event) => patch('tier_code', event.target.value.toLowerCase())}/></label>
      {numericFields.map(([key, label]) => <label key={key} className="text-xs">{label}<input className="input mt-1 w-full" type="number" min="0" step={key === 'maximum_chargeable_kg' ? '0.001' : '0.01'} value={draft[key]} disabled={(key === 'packing_buffer_rupees' && draft.artwork_kind === 'photography') || (key === 'export_handling_buffer_rupees' && draft.market === 'domestic')} onChange={(event) => patch(key, event.target.value)}/></label>)}
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-3 text-xs"><label><input type="checkbox" checked={draft.enabled === true} disabled={!draft.id} onChange={(event) => patch('enabled', event.target.checked)}/> Enabled after Host review</label><button type="button" className="btn-primary" disabled={busy} onClick={save}>{draft.id ? 'Save tier' : 'Add OFF tier'}</button>{draft.id && <button type="button" className="btn-secondary" onClick={() => setDraft(blank())}>New tier</button>}</div>
  </section>;
}
