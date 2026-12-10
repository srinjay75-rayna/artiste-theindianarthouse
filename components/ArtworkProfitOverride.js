'use client';

import { useEffect, useMemo, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';
import { calculateMasterGradationPrice } from '@/lib/photography-master-gradation';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const PHOTO_FORMATS = [
  { key: 'only_print', label: 'Only Print' },
  { key: 'print_1_frame', label: 'Print + 1\" Frame' },
  { key: 'margin_2_frame', label: '2\" Margin + 1\" Frame' },
  { key: 'gallery_wrap', label: 'Gallery Wrap' },
  { key: 'gallery_wrap_floating_frame', label: 'Gallery Wrap + Floating Frame', canvasOnly: true },
];

function calculate(context, selection, markup) {
  if (context?.type === 'photography') {
    try {
      const quote = calculateMasterGradationPrice({
        matrix: context.matrix || [],
        profit: context.profitEngine || {},
        artistBaseFee: Number(context.artistBaseFee || 1000),
        substrateKey: selection.substrateKey,
        sizeKey: selection.sizeKey,
        formatKey: selection.formatKey,
        discountPercent: 0,
        experienceYears15Plus: Boolean(context.experienceYears15Plus),
        hostProfitMarkupPercent: markup,
      });
      const substrate = (context.matrix || []).find((row) => row.key === selection.substrateKey);
      const size = substrate?.sizes?.find((row) => row.key === selection.sizeKey);
      return { vendorCost: quote.vendor_cost, artistPayout: quote.artist_payout, selling: quote.base_sp, profit: quote.host_profit_before_discount, markup: quote.markup_percent, substrateLabel: substrate?.label, sizeLabel: size?.label };
    } catch {
      return null;
    }
  }
  const base = Number(context?.baseArtistPrice || 0);
  const artistPayout = Number(context?.artistPayout ?? base);
  const vendorCost = Number(context?.vendorCost || 0);
  if (!Number.isFinite(base) || base < 0 || !Number.isFinite(artistPayout) || !Number.isFinite(vendorCost)) return null;
  const selling = Math.round(base * (1 + Number(markup || 0) / 100));
  return { vendorCost, artistPayout, selling, profit: selling - vendorCost - artistPayout, markup: Number(markup || 0) };
}

export default function ArtworkProfitOverride({ artworkId, title, currentValue = null, creatorRole = 'Painter', pricingContext = {} }) {
  const [editing, setEditing] = useState(false);
  const [savedValue, setSavedValue] = useState(currentValue === null || currentValue === undefined ? null : Number(currentValue));
  const [draft, setDraft] = useState(currentValue === null || currentValue === undefined ? '' : String(currentValue));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const isPhotography = creatorRole === 'Photographer' || pricingContext?.type === 'photography';
  const matrix = pricingContext?.matrix || [];
  const [substrateKey, setSubstrateKey] = useState(matrix.find((row) => row.key === 'grade_1')?.key || matrix[0]?.key || 'grade_1');
  const selectedSubstrate = matrix.find((row) => row.key === substrateKey) || matrix[0] || null;
  const [sizeKey, setSizeKey] = useState(selectedSubstrate?.sizes?.[0]?.key || '8x12');
  const selectedSize = selectedSubstrate?.sizes?.find((row) => row.key === sizeKey) || selectedSubstrate?.sizes?.[0] || null;
  const availablePhotoFormats = selectedSubstrate?.key === 'grade_2_canvas'
    ? PHOTO_FORMATS
    : PHOTO_FORMATS.filter((row) => !row.canvasOnly && row.key !== 'gallery_wrap_floating_frame');
  const [formatKey, setFormatKey] = useState('only_print');
  const standardMarkup = isPhotography
    ? Number(pricingContext?.profitEngine?.markups?.[substrateKey] ?? 25)
    : Number(pricingContext?.standardMarkup ?? 0);
  const currentMarkup = savedValue === null || savedValue === undefined ? standardMarkup : Number(savedValue);
  const proposedMarkup = draft.trim() === '' ? standardMarkup : Number(draft);
  const currentQuote = useMemo(() => calculate(pricingContext, { substrateKey, sizeKey, formatKey }, currentMarkup), [pricingContext, substrateKey, sizeKey, formatKey, currentMarkup]);
  const proposedQuote = useMemo(() => calculate(pricingContext, { substrateKey, sizeKey, formatKey }, proposedMarkup), [pricingContext, substrateKey, sizeKey, formatKey, proposedMarkup]);
  const standardQuote = useMemo(() => calculate(pricingContext, { substrateKey, sizeKey, formatKey }, standardMarkup), [pricingContext, substrateKey, sizeKey, formatKey, standardMarkup]);
  const roleLabel = isPhotography ? 'Standard photography grade pricing' : 'Standard painter pricing';

  useEffect(() => {
    if (selectedSubstrate && !selectedSubstrate.sizes?.some((row) => row.key === sizeKey)) setSizeKey(selectedSubstrate.sizes?.[0]?.key || '');
  }, [selectedSubstrate, sizeKey]);

  async function save() {
    if (busy) return;
    const value = draft.trim() === '' ? null : Number(draft);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 300)) {
      setError('Enter a Host Profit percentage from 0 to 300, or reset to standard pricing.');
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
      setSavedValue(value); setDraft(value === null ? '' : String(value)); setEditing(false); setMessage('Saved & locked');
      window.dispatchEvent(new CustomEvent('artiste:host-profit-updated', { detail: { artworkId, value } }));
    } catch (saveError) { setError(saveError.message || 'Could not save the Host Profit override.'); }
    finally { setBusy(false); }
  }

  const isValidDraft = draft.trim() === '' || (Number.isFinite(Number(draft)) && Number(draft) >= 0 && Number(draft) <= 300);
  const currentMarginPercent = currentQuote?.selling > 0 ? (currentQuote.profit / currentQuote.selling) * 100 : 0;
  const proposedMarginPercent = proposedQuote?.selling > 0 ? (proposedQuote.profit / proposedQuote.selling) * 100 : 0;

  return <section className="mt-3 rounded-xl border border-[#CFC0A8] bg-[#F4EBDD] p-3" aria-label={`Private Host profit controls for ${title || 'artwork'}`}>
    {!editing ? <div className="flex flex-wrap items-center justify-between gap-2">
      <div><p className="text-[9px] font-bold uppercase tracking-[.12em] text-[#6B604F]">Host Profit (%)</p><p className="mt-1 text-xs font-semibold text-[#24332C]">{savedValue === null || savedValue === undefined ? roleLabel : `${Number(savedValue)}% individual override`}</p>{currentQuote && <p className="mt-1 text-[10px] text-[#51483F]">Current selling {money(currentQuote.selling)} · Host profit {money(currentQuote.profit)} ({currentMarginPercent.toFixed(1)}%)</p>}{message && <p role="status" className="mt-1 text-[10px] text-emerald-800">{message}</p>}</div>
      <div className="flex items-center gap-2"><span className="rounded-full bg-[#24332C] px-2 py-1 text-[8px] font-bold tracking-wider text-[#FAF5EB]">LOCKED</span><button type="button" className="action-btn" onClick={() => { setDraft(savedValue === null || savedValue === undefined ? '' : String(savedValue)); setEditing(true); setMessage(''); setError(''); }}>EDIT PROFIT %</button></div>
    </div> : <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#24332C]">Cost &amp; Profit Bifurcation</p><p className="mt-1 text-[10px] text-muted">Private Host view · Artist / Photographer payout is strictly read-only.</p></div><span className="rounded-full bg-[#24332C] px-2 py-1 text-[8px] font-bold tracking-wider text-[#FAF5EB]">EDITING</span></div>
      {isPhotography && <div className="grid gap-2 sm:grid-cols-3"><label className="label">Grade / Substrate<select className="field mt-1" value={selectedSubstrate?.key || ''} onChange={(event) => { setSubstrateKey(event.target.value); const next = matrix.find((row) => row.key === event.target.value); setSizeKey(next?.sizes?.[0]?.key || ''); setFormatKey('only_print'); }}><option value="">Choose grade</option>{matrix.map((row) => <option key={row.key} value={row.key}>{row.label} · {row.name}</option>)}</select></label><label className="label">Size<select className="field mt-1" value={selectedSize?.key || ''} onChange={(event) => setSizeKey(event.target.value)}>{(selectedSubstrate?.sizes || []).map((row) => <option key={row.key} value={row.key}>{row.label}</option>)}</select></label><label className="label">Presentation<select className="field mt-1" value={formatKey} onChange={(event) => setFormatKey(event.target.value)}>{availablePhotoFormats.map((row) => <option key={row.key} value={row.key}>{row.label}</option>)}</select></label></div>}
      <div className="grid gap-2 sm:grid-cols-2"><div className="rounded-lg bg-white/75 p-3"><p className="text-[9px] uppercase tracking-wider text-muted">Artist / Photographer Base Payout · Locked</p><p className="mt-1 font-display text-xl">{money(currentQuote?.artistPayout)}</p></div><div className="rounded-lg bg-white/75 p-3"><p className="text-[9px] uppercase tracking-wider text-muted">Print &amp; Frame Vendor Cost</p><p className="mt-1 font-display text-xl">{money(currentQuote?.vendorCost)}</p></div><div className="rounded-lg bg-white/75 p-3"><p className="text-[9px] uppercase tracking-wider text-muted">Current Selling Price</p><p className="mt-1 font-display text-xl">{money(currentQuote?.selling)}</p></div><div className="rounded-lg bg-white/75 p-3"><p className="text-[9px] uppercase tracking-wider text-muted">Current Host Profit</p><p className="mt-1 font-display text-xl">{money(currentQuote?.profit)} <span className="text-xs">({currentMarginPercent.toFixed(1)}%)</span></p></div></div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end"><label className="label">Editable Host Profit (%)<input className="field mt-1" type="number" min="0" max="300" step="0.5" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={`Standard pricing · ${standardMarkup}%`}/><span className="mt-1 block text-[9px] normal-case tracking-normal text-muted">Leave blank or use Reset to Standard Pricing to remove this artwork override.</span></label><button type="button" className="btn-secondary" onClick={() => setDraft('')} disabled={busy}>RESET TO STANDARD PRICING</button></div>
      <div className="rounded-lg border border-[#B88746]/45 bg-[#FDF7EC] p-3"><p className="text-[9px] font-bold uppercase tracking-wider text-[#8A672E]">Live preview before saving</p>{proposedQuote ? <div className="mt-2 grid gap-2 sm:grid-cols-2"><p className="text-xs">New Customer Selling Price <b className="block font-display text-2xl text-[#24332C]">{money(proposedQuote.selling)}</b></p><p className="text-xs">New Net Host Profit <b className="block font-display text-2xl text-[#24332C]">{money(proposedQuote.profit)} <span className="text-xs">({proposedMarginPercent.toFixed(1)}%)</span></b></p></div> : <p className="mt-2 text-xs text-red-700">This grade / size / presentation has no available vendor cost. Choose an offered format.</p>}</div>
      {!isValidDraft && <p className="text-[10px] text-red-700">Enter a percentage from 0 to 300.</p>}
      <div className="flex justify-end gap-2"><button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditing(false)}>CANCEL</button><button type="button" className="btn-primary" disabled={busy || !isValidDraft || !proposedQuote} onClick={save}>{busy ? 'Saving…' : 'SAVE & LOCK'}</button></div>
    </div>}
    {error && <p role="alert" className="mt-2 text-[10px] text-red-700">{error}</p>}
  </section>;
}
