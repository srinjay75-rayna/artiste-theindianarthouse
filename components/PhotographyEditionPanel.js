"use client";
import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, BadgeCheck, ShieldCheck, X } from 'lucide-react';
import { PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';
import FrameVisualizer from '@/components/FrameVisualizer';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));

export default function PhotographyEditionPanel({ painting, onAdd, onBuy }) {
  const [selectedGrade, setSelectedGrade] = useState(1);
  const [editionCounts, setEditionCounts] = useState({});
  const [prices, setPrices] = useState({});
  const [loading, setLoading] = useState(true);
  const [conciergeOpen, setConciergeOpen] = useState(false);
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', inquiry: '' });
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([
      fetch(`/api/photography/editions?paintingId=${encodeURIComponent(painting.id)}`, { cache: 'no-store' })
        .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Edition availability is temporarily unavailable.'); return data; }),
      fetch(`/api/photography/prices?paintingId=${encodeURIComponent(painting.id)}`, { cache: 'no-store' })
        .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Edition prices are temporarily unavailable.'); return data; }),
    ]).then(([editionData, priceData]) => {
      if (!active) return;
      const nextCounts = Object.fromEntries((editionData.editions || []).map((row) => [Number(row.grade), { limit: Number(row.edition_limit), sold: Number(row.sold_count) }]));
      setEditionCounts(nextCounts);
      setPrices(Object.fromEntries((priceData.prices || []).map((row) => [Number(row.grade), { collector_price: Number(row.collector_price) }])));
    }).catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [painting.id]);

  const selected = PHOTOGRAPHY_GRADES.find((grade) => grade.grade === selectedGrade) || PHOTOGRAPHY_GRADES[0];
  const selectedPrice = prices[selectedGrade] || null;
  const remaining = (grade) => Math.max(0, Number(editionCounts[grade.grade]?.limit ?? grade.edition) - Number(editionCounts[grade.grade]?.sold || 0));
  const soldOut = remaining(selected) <= 0;

  const framingDossier = useMemo(() => {
    if (selected.grade === 1) return `${selected.framing} No frame, glazing or hanging hardware is supplied with this unframed sheet.`;
    if (selected.grade === 2) return `${selected.framing} Ready-to-hang hardware included.`;
    if (selected.grade === 3) return `${selected.framing} Ready-to-hang hardware included.`;
    if (selected.grade === 4) return `${selected.framing} Ready-to-hang hardware included.`;
    return `${selected.framing} Ready-to-hang hardware included.`;
  }, [selected]);

  async function submitConcierge(event) {
    event.preventDefault(); setSubmitting(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/photography/concierge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ painting_id: painting.id, ...form, inquiry: form.inquiry || 'I would like to discuss bespoke architectural dimensions or a custom presentation.' }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not submit your private inquiry.');
      setNotice(data.message || 'Your private concierge inquiry has been recorded.');
      setForm({ full_name: '', email: '', phone: '', inquiry: '' });
    } catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }

  const acquireItem = () => ({
    ...painting,
    price: selectedPrice?.collector_price ?? painting.price,
    category: 'Photography',
    edition_grade: selected.grade,
    edition_grade_name: selected.name,
    edition_size: selected.size,
    edition_limit: selected.edition,
    substrate_specs: selected.substrate,
    framing_specs: selected.framing,
    print_lab_managed: true,
  });

  return <section className="mt-5 space-y-4" aria-label="Fine-Art Photography edition selector">
    <div className="rounded-2xl border border-[#C7A46D] bg-[#FAF6F0] p-4 md:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-[9px] font-bold uppercase tracking-[.2em] text-[#9A6A3C]">The Artiste Collector Editions</p><h3 className="mt-1 font-display text-2xl">Choose Your Edition</h3></div>
        <span className="rounded-full border border-[#D8C29D] px-3 py-1 text-[9px] font-semibold uppercase tracking-wider text-[#72583D]">5 museum grades</span>
      </div>
      <FrameVisualizer image={painting.image_url} title={painting.title} grade={selectedGrade} />
      <div className="mt-4 grid gap-3">
        {PHOTOGRAPHY_GRADES.map((grade) => {
          const price = prices[grade.grade];
          const left = remaining(grade);
          const sold = left === 0;
          return <button key={grade.grade} type="button" aria-pressed={selectedGrade === grade.grade} onClick={() => setSelectedGrade(grade.grade)} className={`rounded-xl border p-3 text-left transition ${selectedGrade === grade.grade ? 'border-[#A97845] bg-[#efe3d0] shadow-sm' : 'border-[#e2d6c5] bg-white/70 hover:border-[#bd9a6b]'}`}>
            <div className="flex flex-wrap items-start justify-between gap-2"><span className="text-[9px] font-bold uppercase tracking-[.16em] text-[#9A6A3C]">{grade.label}</span><span className={`text-xs font-bold ${sold ? 'text-[#8a4d3d]' : 'text-ink'}`}>{sold ? 'Sold Out — Edition Complete' : `${left} / ${grade.edition} remaining`}</span></div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><span className="font-display text-xl">{grade.name}</span><span className="text-right"><small className="block text-[8px] font-bold uppercase tracking-wider text-muted">Edition Price</small><b className="text-lg text-clay">{price ? money(price.collector_price) : 'Price unavailable'}</b></span></div>
            <p className="mt-1 text-[10px] font-semibold tracking-wide text-muted">{grade.size} · EDITION OF {grade.edition}</p>
            <p className="mt-2 text-[11px] leading-5 text-muted">{grade.substrate}</p>
            <p className="mt-2 text-xs leading-5 text-[#65584B]">{grade.framing}</p>
            <p className="mt-2 text-xs leading-5 text-[#65584B]">{grade.permanence}</p>
          </button>;
        })}
        <button type="button" onClick={() => { setConciergeOpen(true); setError(''); setNotice(''); }} className="rounded-xl border border-dashed border-[#B88746] bg-[#f9f3ea] p-3 text-left transition hover:bg-[#f2e7d8]">
          <span className="text-[9px] font-bold uppercase tracking-[.16em] text-[#9A6A3C]">Bespoke Presentation</span>
          <span className="mt-1 block font-display text-xl">Request a Custom Size</span>
          <span className="mt-1 block text-[11px] leading-5 text-muted">Discuss custom architectural dimensions and a tailored presentation for your space.</span>
        </button>
      </div>

      {error && !conciergeOpen && <p role="status" className="mt-3 text-xs text-red-700">{error}</p>}
      {loading && <p className="mt-3 text-[10px] text-muted">Checking live edition availability and retail prices…</p>}

      <section className="mt-4 rounded-xl border border-[#D9C6A6] bg-white/75 p-4" aria-label="Selected edition luxury specification dossier">
        <div className="mb-3 flex items-center gap-2"><ShieldCheck size={17} className="text-clay"/><div><p className="text-[9px] font-bold uppercase tracking-[.17em] text-[#8b6847]">Selected edition dossier</p><h4 className="mt-0.5 font-display text-xl">{selected.name}</h4></div></div>
        <div className="grid gap-3">
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#eee5d9] pb-3"><span className="font-display text-xl text-[#B88746]">01</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Archival Substrate &amp; Print Permanence</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selected.substrate}. {selected.permanence}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#eee5d9] pb-3"><span className="font-display text-xl text-[#B88746]">02</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Bespoke Framing &amp; Glazing Craftsmanship</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{framingDossier}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#eee5d9] pb-3"><span className="font-display text-xl text-[#B88746]">03</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Provenance &amp; In-Box Luxury Dossier</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selected.provenance}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2"><span className="font-display text-xl text-[#B88746]">04</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Insured Doorstep Transit &amp; Guarantee</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selected.insurance}</p></div></div>
        </div>
      </section>

      <button type="button" disabled={loading || soldOut || !selectedPrice} onClick={() => onBuy(acquireItem())} className="btn-primary mt-4 inline-flex w-full items-center justify-center gap-2">Acquire Now · {selected.label} <ArrowUpRight size={15}/></button>
      <button type="button" onClick={() => onAdd(acquireItem())} disabled={loading || soldOut || !selectedPrice} className="btn-secondary mt-2 w-full">Add to Bag <span className="ml-1 text-[9px] text-muted">Reserve Edition</span></button>
    </div>

    <section className="rounded-xl border border-[#D9C6A6] bg-white/70 p-4"><p className="text-[9px] font-bold uppercase tracking-wider text-[#8b6847]">Delivery &amp; Framing Timeline</p><p className="mt-2 text-xs leading-5 text-muted">Archival production, bespoke framing and protective packing are coordinated for the selected grade. The dispatch window and live courier estimate are confirmed with your order.</p></section>

    {conciergeOpen && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setConciergeOpen(false); }}><section role="dialog" aria-modal="true" aria-labelledby="custom-size-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-[#C7A46D] bg-[#FAF6F0] p-6 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><p className="eyebrow">Private Patron Enquiry</p><h3 id="custom-size-title" className="mt-2 font-display text-3xl">Request a Custom Size</h3><p className="mt-2 text-xs leading-5 text-muted">A member of the Artiste Host team will contact you regarding bespoke architectural dimensions or presentation.</p></div><button type="button" onClick={() => setConciergeOpen(false)} aria-label="Close custom size inquiry" className="rounded-full p-2 hover:bg-[#eee3d4]"><X size={18}/></button></div>
      {notice ? <p role="status" className="mt-5 rounded-xl bg-green-50 p-4 text-sm text-green-800">{notice}</p> : <form onSubmit={submitConcierge} className="mt-5 grid gap-3"><label className="label">Full Name<input className="field mt-1" required maxLength={120} value={form.full_name} onChange={(e) => setForm((current) => ({ ...current, full_name: e.target.value }))}/></label><label className="label">Email<input type="email" className="field mt-1" required maxLength={180} value={form.email} onChange={(e) => setForm((current) => ({ ...current, email: e.target.value }))}/></label><label className="label">Phone / WhatsApp<input type="tel" className="field mt-1" maxLength={30} value={form.phone} onChange={(e) => setForm((current) => ({ ...current, phone: e.target.value }))}/></label><label className="label">Your preferred dimensions / presentation<textarea className="field mt-1 min-h-24" maxLength={2500} value={form.inquiry} onChange={(e) => setForm((current) => ({ ...current, inquiry: e.target.value }))} placeholder="Share your preferred dimensions, framing, space or commission idea."/></label>{error && <p role="alert" className="text-xs text-red-700">{error}</p>}<button disabled={submitting} className="btn-primary">{submitting ? 'Sending enquiry…' : 'Send Private Enquiry'}</button></form>}
    </section></div>}
  </section>;
}
