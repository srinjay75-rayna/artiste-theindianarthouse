"use client";
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ShieldCheck, X } from 'lucide-react';
import { GRADE_II_FRAME_FINISHES, GRADE_IV_FRAME_FINISHES, PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';
import FrameVisualizer from '@/components/FrameVisualizer';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const DEFAULT_GRADE_ORDER = [2, 4, 5, 1, 3];

export default function PhotographyEditionPanel({ painting, onAdd, onBuy }) {
  const [selectedGrade, setSelectedGrade] = useState(2);
  const [grade5Size, setGrade5Size] = useState('smaller');
  const [sizePrices, setSizePrices] = useState({});
  const [selectedSizeKeys, setSelectedSizeKeys] = useState({ 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' });
  const [frameFinishIds, setFrameFinishIds] = useState({ 2: GRADE_II_FRAME_FINISHES[0].id, 4: GRADE_IV_FRAME_FINISHES[0].id });
  const [hostGrade5Finishes, setHostGrade5Finishes] = useState([]);
  const [editionCounts, setEditionCounts] = useState({});
  const [prices, setPrices] = useState({});
  const [allowedGrades, setAllowedGrades] = useState([1, 2, 3, 4, 5]);
  const [releaseLoaded, setReleaseLoaded] = useState(false);
  const [releaseNote, setReleaseNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [conciergeOpen, setConciergeOpen] = useState(false);
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', inquiry: '' });
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const refreshAvailability = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const [editionResponse, priceResponse] = await Promise.all([
        fetch(`/api/photography/editions?paintingId=${encodeURIComponent(painting.id)}`, { cache: 'no-store' }),
        fetch(`/api/photography/prices?paintingId=${encodeURIComponent(painting.id)}`, { cache: 'no-store' }),
      ]);
      const [editionData, priceData] = await Promise.all([editionResponse.json(), priceResponse.json()]);
      if (!editionResponse.ok) throw new Error(editionData.error || 'Edition availability is temporarily unavailable.');
      if (!priceResponse.ok) throw new Error(priceData.error || 'Edition prices are temporarily unavailable.');
      const nextCounts = Object.fromEntries((editionData.editions || []).map((row) => [Number(row.grade), { limit: Number(row.edition_limit), sold: Number(row.sold_count) }]));
      const nextAllowed = Array.isArray(priceData.allowed_grades)
        ? priceData.allowed_grades.map(Number).filter((grade) => grade >= 1 && grade <= 5)
        : [1, 2, 3, 4, 5];
      const nextPrices = Object.fromEntries((priceData.prices || []).map((row) => [Number(row.grade), row]));
      const nextSizePrices = Object.fromEntries((priceData.size_prices || []).map((row) => [Number(row.grade), Array.isArray(row.sizes) ? row.sizes : []]));
      if (priceData.grade5_prices) nextPrices[5] = { sizes: priceData.grade5_prices, material_note: priceData.grade5_material_note || '' };
      setEditionCounts(nextCounts);
      setPrices(nextPrices);
      setSizePrices(nextSizePrices);
      setHostGrade5Finishes(Array.isArray(priceData.grade5_frame_finishes) ? priceData.grade5_frame_finishes : []);
      setAllowedGrades(nextAllowed);
      setReleaseNote(String(priceData.edition_release_note || ''));
      setReleaseLoaded(true);
      setSelectedGrade((current) => {
        if (nextAllowed.includes(current)) return current;
        return DEFAULT_GRADE_ORDER.find((grade) => nextAllowed.includes(grade)) || nextAllowed[0] || 2;
      });
      setError('');
    } catch (err) {
      setAllowedGrades([]);
      setPrices({});
      setReleaseLoaded(true);
      setError(err.message || 'Could not refresh edition availability.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [painting.id]);

  useEffect(() => {
    refreshAvailability(true);
    const timer = window.setInterval(() => refreshAvailability(false), 15000);
    const handlePaymentConfirmed = () => refreshAvailability(false);
    window.addEventListener('artiste:payment-confirmed', handlePaymentConfirmed);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('artiste:payment-confirmed', handlePaymentConfirmed);
    };
  }, [refreshAvailability]);

  const selected = PHOTOGRAPHY_GRADES.find((grade) => grade.grade === selectedGrade) || PHOTOGRAPHY_GRADES[1];
  const basePrice = selectedGrade === 5 ? (prices[5]?.sizes?.[grade5Size] || null) : (prices[selectedGrade] || null);
  const selectedSizeKey = selectedSizeKeys[selectedGrade] || ({ 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' })[selectedGrade];
  const selectedSize = selectedGrade <= 4 ? (sizePrices[selectedGrade] || []).find((item) => item.key === selectedSizeKey) || null : null;
  const requestedWidth = Number(selectedSize?.width_inches || selected.width_inches);
  const requestedHeight = Number(selectedSize?.height_inches || selected.height_inches);
  const selectedPrice = selectedGrade === 5 ? basePrice : selectedSize;
  const remaining = (grade) => Math.max(0, Number(editionCounts[grade.grade]?.limit ?? grade.edition) - Number(editionCounts[grade.grade]?.sold || 0));
  const selectedFinish = useMemo(() => {
    if (selectedGrade === 2) return GRADE_II_FRAME_FINISHES.find((finish) => finish.id === frameFinishIds[2]) || GRADE_II_FRAME_FINISHES[0];
    if (selectedGrade === 4) return GRADE_IV_FRAME_FINISHES.find((finish) => finish.id === frameFinishIds[4]) || GRADE_IV_FRAME_FINISHES[0];
    if (selectedGrade === 5) return hostGrade5Finishes.find((finish) => finish.id === frameFinishIds[5]) || hostGrade5Finishes[0] || null;
    return null;
  }, [selectedGrade, frameFinishIds, hostGrade5Finishes]);
  const validCustomSize = selectedGrade === 5 || Boolean(selectedSize);
  const soldOut = remaining(selected) <= 0 || !validCustomSize || !selectedPrice || ([2, 4, 5].includes(selectedGrade) && !selectedFinish);
  const visibleFinishes = selectedGrade === 2 ? GRADE_II_FRAME_FINISHES : selectedGrade === 4 ? GRADE_IV_FRAME_FINISHES : selectedGrade === 5 ? hostGrade5Finishes : [];

  const framingDossier = useMemo(() => {
    if (selected.grade === 1) return `${selected.framing} The sheet is supplied unframed. No glazing or hanging hardware is included.`;
    if (selected.grade === 3) return `${selected.framing} The wrapped canvas is presented without an external frame.`;
    if (selected.grade === 2) return `${selected.framing} A deep, woodgrain-finished gallery moulding with a stepped bevel, conservation mount and subtle glazing reflection.`;
    if (selected.grade === 4) return `${selected.framing} A deep L-profile floating frame with a clear, even shadow gap around the print; the selected finish changes the frame profile, not the source artwork.`;
    return selected.framing;
  }, [selected]);

  async function submitConcierge(event) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true); setError(''); setNotice('');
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
    edition_size: selectedGrade === 5 ? selected.sizes.find((item) => item.key === grade5Size)?.size : `${requestedWidth} × ${requestedHeight} Inches`,
    edition_size_option: selectedGrade === 5 ? grade5Size : selectedSizeKey,
    edition_width_inches: selectedGrade === 5 ? undefined : requestedWidth,
    edition_height_inches: selectedGrade === 5 ? undefined : requestedHeight,
    edition_limit: selected.edition,
    substrate_specs: selectedGrade === 5 && prices[5]?.material_note ? prices[5].material_note : selected.substrate,
    framing_specs: selected.framing,
    frame_finish_name: selectedFinish?.name || '',
    frame_finish_color: selectedFinish?.color || '',
    print_lab_managed: true,
  });

  const stockLabel = (grade, sold) => grade.grade === 5
    ? (sold ? 'SOLD OUT — SINGLE EDITION (1 OF 1) ACQUIRED' : 'SINGLE EDITION · ONE SHARED 1 OF 1 POOL')
    : (sold ? 'Sold Out — Edition Complete' : `${remaining(grade)} left out of ${grade.edition}`);

  return <section className="mt-5 space-y-4" aria-label="Fine-Art Photography edition selector">
    <div className="rounded-2xl border border-[#B88746] bg-[#FAF7F0] p-4 md:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-[9px] font-bold uppercase tracking-[.2em] text-[#8B6847]">The Artiste Collector Editions</p><h3 className="mt-1 font-display text-2xl">Choose Your Edition</h3></div>
        <span className="rounded-full border border-[#D8C29D] px-3 py-1 text-[9px] font-semibold uppercase tracking-wider text-[#72583D]">{allowedGrades.length === 5 ? '5 museum grades' : `${allowedGrades.length} curated grades released`}</span>
      </div>
      {releaseLoaded ? <FrameVisualizer image={painting.image_url} title={painting.title} grade={selectedGrade} frameFinish={selectedFinish} grade5Size={grade5Size} customWidth={requestedWidth} customHeight={requestedHeight} /> : <div className="mt-5 flex min-h-[310px] items-center justify-center rounded-xl border border-[#D9C6A6] bg-[#EEE5D9] text-xs text-muted">Preparing the gallery presentation…</div>}

      {visibleFinishes.length > 0 && (
        <div className="mt-3 rounded-xl border border-[#E0D2BD] bg-white/80 p-3">
          <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">{selectedGrade === 4 ? 'Choose your floating-frame finish' : 'Choose your gallery-frame finish'}</p>
          <div className="mt-2 flex flex-wrap gap-3" role="group" aria-label="Choose frame colour">
            {visibleFinishes.map((finish) => (
              <button key={finish.id} type="button" onClick={() => setFrameFinishIds((current) => ({ ...current, [selectedGrade]: finish.id }))} aria-pressed={selectedFinish?.id === finish.id} title={finish.name} className={`group flex min-w-[92px] flex-col items-center gap-1 rounded-lg border px-2 py-2 transition-colors duration-200 ${selectedFinish?.id === finish.id ? 'border-[#B88746] bg-[#F3E9DA] ring-1 ring-[#B88746]' : 'border-transparent hover:border-[#E0D2BD] hover:bg-[#F7F1E8]'}`}>
                <span className="h-9 w-12 rounded-md border border-black/15 shadow-inner" style={{ background: finish.profile === 'metal' ? `linear-gradient(115deg, rgba(255,255,255,.62), transparent 35%, rgba(0,0,0,.22) 70%), ${finish.color}` : finish.profile === 'ornate' ? `repeating-linear-gradient(135deg, rgba(255,255,255,.28) 0 2px, transparent 2px 5px), ${finish.color}` : finish.profile === 'wood' ? `repeating-linear-gradient(8deg, rgba(255,255,255,.14) 0 1px, transparent 1px 5px), ${finish.color}` : `linear-gradient(135deg, rgba(255,255,255,.4), transparent 48%, rgba(0,0,0,.12)), ${finish.color}` }} />
                <span className="max-w-[104px] text-center text-[8px] leading-3 text-[#5E5144]">{finish.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {selectedGrade >= 1 && selectedGrade <= 4 && (
        <div className="mt-3 rounded-xl border border-[#D9C6A6] bg-white/80 p-3">
          <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">Choose your print size · Grades I–IV</p>
          <p className="mt-1 text-[10px] leading-5 text-muted">Your selected size does not change the edition count. Every available copy may be produced in the same size or in different sizes.</p>
          <label className="label mt-2 block">Available print sizes<select className="field mt-1" value={selectedSizeKey} onChange={(event) => setSelectedSizeKeys((current) => ({ ...current, [selectedGrade]: event.target.value }))}>{(sizePrices[selectedGrade] || []).map((size) => <option key={size.key} value={size.key}>{size.size} · {money(size.collector_price)}</option>)}</select></label>
          <p className="mt-2 text-[10px] text-[#72583D]">Your edition price: <strong>{money(selectedPrice?.collector_price)}</strong> <span className="text-muted">· one unit deducted from this grade's shared edition stock</span></p>
        </div>
      )}

      {selectedGrade === 5 && (
        <div className="mt-3 rounded-xl border border-[#D9C6A6] bg-white/80 p-3">
          <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">Sovereign edition size</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {selected.sizes.map((size) => {
              const selectedSize = grade5Size === size.key;
              const sizePrice = prices[5]?.sizes?.[size.key];
              return <button key={size.key} type="button" aria-pressed={selectedSize} onClick={() => setGrade5Size(size.key)} className={`rounded-lg border p-3 text-left transition-colors duration-200 ${selectedSize ? 'border-[#B88746] bg-[#F4EBDD]' : 'border-[#E4D8C8] bg-white hover:border-[#B88746]'}`}>
                <span className="block text-[8px] font-bold uppercase tracking-wider text-[#8B6847]">{size.label}</span>
                <span className="mt-1 block font-display text-lg">{size.size}</span>
                <span className="mt-1 block text-sm font-semibold text-[#8B6847]">{sizePrice ? money(sizePrice.collector_price) : 'Price to be configured'}</span>
              </button>;
            })}
          </div>
          <p className="mt-2 text-[10px] leading-5 text-muted">Both sizes share the same single worldwide 1-of-1 edition. Acquiring either size closes both options permanently.</p>
        </div>
      )}

      {releaseNote && allowedGrades.length < 5 && <aside className="mt-4 rounded-xl border border-[#B88746] bg-[#FAF7F0] px-4 py-3 text-center"><p className="font-sans text-[9px] font-bold uppercase tracking-[.2em] text-[#8B6847]">Curatorial Release Note</p><p className="mt-1 font-display text-lg italic text-[#5E4B37]">{releaseNote}</p></aside>}

      <div className="mt-4 grid gap-3">
        {releaseLoaded ? PHOTOGRAPHY_GRADES.filter((grade) => allowedGrades.includes(grade.grade)).map((grade) => {
          const rowPrice = grade.grade === 5 ? prices[5]?.sizes?.smaller : prices[grade.grade];
          const isSold = remaining(grade) === 0;
          return <button key={grade.grade} type="button" aria-pressed={selectedGrade === grade.grade} onClick={() => setSelectedGrade(grade.grade)} className={`rounded-xl border p-3 text-left transition-colors duration-200 ${selectedGrade === grade.grade ? 'border-[#B88746] bg-[#F0E6D8] shadow-sm' : 'border-[#E2D6C5] bg-white/70 hover:border-[#B88746]'}`}>
            <div className="flex flex-wrap items-start justify-between gap-2"><span className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">{grade.label}</span><span className={`text-xs font-bold ${isSold ? 'text-[#8A4D3D]' : 'text-[#231F1E]'}`}>{stockLabel(grade, isSold)}</span></div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><span className="font-display text-xl">{grade.name}</span><span className="text-right"><small className="block text-[8px] font-bold uppercase tracking-wider text-muted">Edition Price</small><span className="flex flex-wrap items-baseline justify-end gap-2">{rowPrice?.discount_active && <del className="text-xs text-muted">{money(rowPrice.original_price)}</del>}<b className="text-lg text-[#8B6847]">{rowPrice ? money(rowPrice.collector_price) : grade.grade === 5 ? 'Host quote pending' : 'Price unavailable'}</b></span></span></div>
            {rowPrice?.discount_active && <span className="discount-pill mt-2">{Math.round(rowPrice.discount_percent)}% Collector Privilege</span>}
            <p className="mt-1 text-[10px] font-semibold tracking-wide text-muted">{grade.size} · {grade.grade === 5 ? 'SHARED SINGLE EDITION · 1 OF 1' : `EDITION OF ${grade.edition}`}</p>
            <p className="mt-2 text-[11px] leading-5 text-muted">{grade.substrate}</p>
            <p className="mt-2 text-xs leading-5 text-[#65584B]">{grade.framing}</p>
          </button>;
        }) : <p className="rounded-xl border border-dashed border-[#D9C6A6] p-4 text-xs text-muted">Loading released photography editions…</p>}
        <button type="button" onClick={() => { setConciergeOpen(true); setError(''); setNotice(''); }} className="rounded-xl border border-dashed border-[#B88746] bg-[#F9F3EA] p-3 text-left transition-colors duration-200 hover:bg-[#F2E7D8]">
          <span className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">Bespoke Presentation</span>
          <span className="mt-1 block font-display text-xl">Request a Custom Size</span>
          <span className="mt-1 block text-[11px] leading-5 text-muted">Discuss custom architectural dimensions and a tailored presentation for your space.</span>
        </button>
      </div>

      {error && !conciergeOpen && <p role="status" className="mt-3 text-xs text-red-700">{error}</p>}
      {loading && <p className="mt-3 text-[10px] text-muted">Checking live edition availability and retail prices…</p>}

      <section className="mt-4 rounded-xl border border-[#D9C6A6] bg-white/75 p-4" aria-label="Selected edition luxury specification dossier">
        <div className="mb-3 flex items-center gap-2"><ShieldCheck size={17} className="text-[#B88746]"/><div><p className="text-[9px] font-bold uppercase tracking-[.17em] text-[#8B6847]">Selected edition dossier</p><h4 className="mt-0.5 font-display text-xl">{selected.name}</h4></div></div>
        <div className="grid gap-3">
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#EEE5D9] pb-3"><span className="font-display text-xl text-[#B88746]">01</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Archival Substrate &amp; Print Permanence</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selectedGrade === 5 && prices[5]?.material_note ? prices[5].material_note : selected.substrate}. {selected.permanence}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#EEE5D9] pb-3"><span className="font-display text-xl text-[#B88746]">02</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Presentation &amp; Framing Construction</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{framingDossier}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#EEE5D9] pb-3"><span className="font-display text-xl text-[#B88746]">03</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Provenance &amp; In-Box Luxury Dossier</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selected.provenance}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2"><span className="font-display text-xl text-[#B88746]">04</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Insured Doorstep Transit &amp; Guarantee</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selected.insurance}</p></div></div>
        </div>
      </section>

      <button type="button" disabled={loading || !allowedGrades.includes(selectedGrade) || soldOut || !selectedPrice} onClick={() => onBuy(acquireItem())} className="btn-primary mt-4 inline-flex w-full items-center justify-center gap-2">Acquire Now · {selected.label} <ArrowUpRight size={15}/></button>
      <button type="button" onClick={() => onAdd(acquireItem())} disabled={loading || !allowedGrades.includes(selectedGrade) || soldOut || !selectedPrice} className="btn-secondary mt-2 w-full">Add to Bag <span className="ml-1 text-[9px] text-muted">Reserve Edition</span></button>
    </div>

    <section className="rounded-xl border border-[#D9C6A6] bg-white/70 p-4"><p className="text-[9px] font-bold uppercase tracking-wider text-[#8B6847]">Delivery &amp; Framing Timeline</p><p className="mt-2 text-xs leading-5 text-muted">Archival production, presentation and protective packing are coordinated for the selected grade. The dispatch window and live courier estimate are confirmed with your order.</p></section>

    {conciergeOpen && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setConciergeOpen(false); }}><section role="dialog" aria-modal="true" aria-labelledby="custom-size-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-[#C7A46D] bg-[#FAF7F0] p-6 shadow-2xl"><div className="flex items-start justify-between gap-4"><div><p className="eyebrow">Private Patron Enquiry</p><h3 id="custom-size-title" className="mt-2 font-display text-3xl">Request a Custom Size</h3><p className="mt-2 text-xs leading-5 text-muted">A member of the Artiste Host team will contact you regarding bespoke architectural dimensions or presentation.</p></div><button type="button" onClick={() => setConciergeOpen(false)} aria-label="Close custom size inquiry" className="rounded-full p-2 hover:bg-[#EEE3D4]"><X size={18}/></button></div>
      {notice ? <p role="status" className="mt-5 rounded-xl bg-green-50 p-4 text-sm text-green-800">{notice}</p> : <form onSubmit={submitConcierge} className="mt-5 grid gap-3"><label className="label">Full Name<input className="field mt-1" required maxLength={120} value={form.full_name} onChange={(e) => setForm((current) => ({ ...current, full_name: e.target.value }))}/></label><label className="label">Email<input type="email" className="field mt-1" required maxLength={180} value={form.email} onChange={(e) => setForm((current) => ({ ...current, email: e.target.value }))}/></label><label className="label">Phone / WhatsApp<input type="tel" className="field mt-1" maxLength={30} value={form.phone} onChange={(e) => setForm((current) => ({ ...current, phone: e.target.value }))}/></label><label className="label">Your preferred dimensions / presentation<textarea className="field mt-1 min-h-24" maxLength={2500} value={form.inquiry} onChange={(e) => setForm((current) => ({ ...current, inquiry: e.target.value }))} placeholder="Share your preferred dimensions, framing, space or commission idea."/></label>{error && <p role="alert" className="text-xs text-red-700">{error}</p>}<button disabled={submitting} className="btn-primary" aria-busy={submitting}>{submitting ? <><span className="inline-spinner"/> Sending enquiry…</> : 'Send Private Enquiry'}</button></form>}
    </section></div>}
  </section>;
}
