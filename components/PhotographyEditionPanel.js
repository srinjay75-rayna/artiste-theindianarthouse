"use client";
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShieldCheck, ShoppingBag } from 'lucide-react';
import { GRADE_II_FRAME_FINISHES, GRADE_IV_FRAME_FINISHES, PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';
import FrameVisualizer from '@/components/FrameVisualizer';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const DEFAULT_GRADE_ORDER = [2, 4, 5, 1, 3];

export default function PhotographyEditionPanel({ painting, onAdd, onBuy, showPurchaseActions = true }) {
  const [selectedGrade, setSelectedGrade] = useState(2);
  const [grade5Size, setGrade5Size] = useState('smaller');
  const [sizePrices, setSizePrices] = useState({});
  const [selectedSizeKeys, setSelectedSizeKeys] = useState({ 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' });
  const [frameFinishIds, setFrameFinishIds] = useState({ 2: GRADE_II_FRAME_FINISHES[0].id, 4: GRADE_IV_FRAME_FINISHES[0].id });
  const [hostGrade5Finishes, setHostGrade5Finishes] = useState([]);
  const [editionCounts, setEditionCounts] = useState({});
  const [prices, setPrices] = useState({});
  const [sourceImageUrl, setSourceImageUrl] = useState('');
  const [allowedGrades, setAllowedGrades] = useState([1, 2, 3, 4]);
  const [gradeCatalogue, setGradeCatalogue] = useState([]);
  const [grade5Unlocked, setGrade5Unlocked] = useState(false);
  const [releaseLoaded, setReleaseLoaded] = useState(false);
  const [releaseNote, setReleaseNote] = useState('');
  const [loading, setLoading] = useState(true);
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
      if (priceData.grade5_prices) nextPrices[5] = { sizes: priceData.grade5_prices, material_note: priceData.grade5_material_note || '', published: Boolean(priceData.grade5_prices_published) };
      setSourceImageUrl(priceData.original_image_url || painting.image_url || '');
      setEditionCounts(nextCounts);
      setPrices(nextPrices);
      setSizePrices(nextSizePrices);
      setHostGrade5Finishes(Array.isArray(priceData.grade5_frame_finishes) ? priceData.grade5_frame_finishes : []);
      setAllowedGrades(nextAllowed);
      setGradeCatalogue(Array.isArray(priceData.grade_config?.grades) ? priceData.grade_config.grades : []);
      setGrade5Unlocked(Boolean(priceData.grade5_unlocked));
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

  const selected = useMemo(() => {
    const base = PHOTOGRAPHY_GRADES.find((grade) => grade.grade === selectedGrade) || PHOTOGRAPHY_GRADES[1];
    const configured = gradeCatalogue.find((grade) => Number(grade.grade) === selectedGrade) || {};
    return { ...base, ...configured, grade: selectedGrade };
  }, [selectedGrade, gradeCatalogue]);
  const publicGradeCatalogue = useMemo(() => PHOTOGRAPHY_GRADES.map((base) => ({
    ...base,
    ...(gradeCatalogue.find((grade) => Number(grade.grade) === base.grade) || {}),
  })), [gradeCatalogue]);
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
    frame_finish_inner_lip: selectedFinish?.innerLip || '',
    frame_finish_profile: selectedFinish?.profile || '',
    print_lab_managed: true,
  });

  const stockLabel = (grade, sold) => grade.grade === 5
    ? (sold ? 'SOLD OUT — SINGLE EDITION 1 OF 1 ACQUIRED' : 'SINGLE EDITION · ONE SHARED 1 OF 1 POOL')
    : (sold ? 'Sold Out — Edition Complete' : `${remaining(grade)} left out of ${grade.edition}`);

  return <section className="mt-5 space-y-4" aria-label="Fine-Art Photography edition selector">
    <div className="rounded-2xl border border-[#C69249] bg-[#ECE2D0] p-4 md:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-[9px] font-bold uppercase tracking-[.2em] text-[#8B6847]">The Artiste™ Collector Editions</p><h3 className="mt-1 font-display text-2xl">Choose Your Edition</h3></div>
        <span className="rounded-full border border-[#D8C29D] px-3 py-1 text-[9px] font-semibold uppercase tracking-wider text-[#72583D]">{allowedGrades.length === 5 ? '5 museum grades' : `${allowedGrades.length} curated grades released`}</span>
      </div>
      {releaseLoaded ? <FrameVisualizer image={sourceImageUrl || painting.image_url} title={painting.title} grade={selectedGrade} frameFinish={selectedFinish} grade5Size={grade5Size} customWidth={requestedWidth} customHeight={requestedHeight} /> : <div className="mt-5 flex min-h-[310px] items-center justify-center rounded-xl border border-[#D5C5AA] bg-[#EEE5D9] text-xs text-muted">Preparing the gallery presentation…</div>}

      {visibleFinishes.length > 0 && (
        <div className="mt-3 rounded-xl border border-[#E0D2BD] bg-white/80 p-3">
          <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">{selectedGrade === 4 ? 'Choose your floating-frame finish' : 'Choose your gallery-frame finish'}</p>
          <div className="mt-2 flex flex-wrap gap-3" role="group" aria-label="Choose frame colour">
            {visibleFinishes.map((finish) => (
              <button key={finish.id} type="button" onClick={() => setFrameFinishIds((current) => ({ ...current, [selectedGrade]: finish.id }))} aria-pressed={selectedFinish?.id === finish.id} title={finish.name} className={`group flex min-w-[92px] flex-col items-center gap-1 rounded-lg border px-2 py-2 transition-colors duration-200 ${selectedFinish?.id === finish.id ? 'border-[#C69249] bg-[#F3E9DA] ring-1 ring-[#C69249]' : 'border-transparent hover:border-[#E0D2BD] hover:bg-[#F7F1E8]'}`}>
                <span className="h-9 w-12 rounded-md border border-black/15 shadow-inner" style={{ background: finish.profile === 'metal' ? `linear-gradient(115deg, rgba(255,255,255,.62), transparent 35%, rgba(0,0,0,.22) 70%), ${finish.color}` : finish.profile === 'ornate' ? `repeating-linear-gradient(135deg, rgba(255,255,255,.28) 0 2px, transparent 2px 5px), ${finish.color}` : finish.profile === 'wood' ? `repeating-linear-gradient(8deg, rgba(255,255,255,.14) 0 1px, transparent 1px 5px), ${finish.color}` : `linear-gradient(135deg, rgba(255,255,255,.4), transparent 48%, rgba(0,0,0,.12)), ${finish.color}` }} />
                <span className="max-w-[104px] text-center text-[8px] leading-3 text-[#5E5144]">{finish.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {selectedGrade >= 1 && selectedGrade <= 4 && (
        <div className="mt-3 rounded-xl border border-[#D5C5AA] bg-white/80 p-3">
          <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">Choose your print size · Grades I–IV</p>
          <p className="mt-1 text-[10px] leading-5 text-muted">Your selected size does not change the edition count. Every available copy may be produced in the same size or in different sizes.</p>
          <label className="label mt-2 block">Available print sizes<select className="field mt-1" value={selectedSizeKey} onChange={(event) => setSelectedSizeKeys((current) => ({ ...current, [selectedGrade]: event.target.value }))}>{(sizePrices[selectedGrade] || []).map((size) => <option key={size.key} value={size.key}>{size.size} · {money(size.collector_price)}</option>)}</select></label>
          <p className="mt-2 text-[10px] text-[#72583D]">Your edition price: <strong>{money(selectedPrice?.collector_price)}</strong> <span className="text-muted">· one unit deducted from this grade's shared edition stock</span></p>
        </div>
      )}

      {selectedGrade === 5 && (
        <div className="mt-3 rounded-xl border border-[#D5C5AA] bg-white/80 p-3">
          <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">Sovereign edition size</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {selected.sizes.map((size) => {
              const selectedSize = grade5Size === size.key;
              return <button key={size.key} type="button" aria-pressed={selectedSize} onClick={() => setGrade5Size(size.key)} className={`rounded-lg border p-3 text-left transition-colors duration-200 ${selectedSize ? 'border-[#C69249] bg-[#F4EBDD]' : 'border-[#E4D8C8] bg-white hover:border-[#C69249]'}`}>
                <span className="block text-[8px] font-bold uppercase tracking-wider text-[#8B6847]">{size.label}</span>
                <span className="mt-1 block font-display text-lg">{size.size}</span>
                <span className="mt-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8B6847]">{prices[5]?.published && prices[5]?.sizes?.[size.key]?.collector_price ? money(prices[5].sizes[size.key].collector_price) : 'BESPOKE EDITION · PRICE YET TO BE ANNOUNCED'}</span>
              </button>;
            })}
          </div>
          <p className="mt-2 text-[10px] leading-5 text-muted">Both sizes share the same single worldwide 1-of-1 edition. Acquiring either size closes both options permanently.</p>
        </div>
      )}

      {releaseNote && allowedGrades.length < 5 && <aside className="mt-4 rounded-xl border border-[#C69249] bg-[#ECE2D0] px-4 py-3 text-center"><p className="font-sans text-[9px] font-bold uppercase tracking-[.2em] text-[#8B6847]">Curatorial Release Note</p><p className="mt-1 font-display text-lg italic text-[#5E4B37]">{releaseNote}</p></aside>}

      <div className="mt-4 grid gap-3">
        {releaseLoaded ? publicGradeCatalogue.filter((grade) => allowedGrades.includes(grade.grade)).map((grade) => {
          const rowPrice = grade.grade === 5 ? prices[5]?.sizes?.[grade5Size] : prices[grade.grade];
          const isSold = remaining(grade) === 0;
          return <button key={grade.grade} type="button" aria-pressed={selectedGrade === grade.grade} onClick={() => setSelectedGrade(grade.grade)} className={`rounded-xl border p-3 text-left transition-colors duration-200 ${selectedGrade === grade.grade ? 'border-[#C69249] bg-[#F0E6D8] shadow-sm' : 'border-[#E2D6C5] bg-white/70 hover:border-[#C69249]'}`}>
            <div className="flex flex-wrap items-start justify-between gap-2"><span className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">{grade.label}</span><span className={`text-xs font-bold ${isSold ? 'text-[#8A4D3D]' : 'text-[#231F1E]'}`}>{stockLabel(grade, isSold)}</span></div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><span className="font-display text-xl">{grade.name}</span><span className="text-right"><small className="block text-[8px] font-bold uppercase tracking-wider text-muted">Edition Price</small><span className="flex flex-wrap items-baseline justify-end gap-2">{rowPrice?.discount_active && <del className="text-xs text-muted">{money(rowPrice.original_price)}</del>}<b className="text-lg text-[#8B6847]">{grade.grade === 5 && !prices[5]?.published ? 'BESPOKE EDITION · PRICE YET TO BE ANNOUNCED' : rowPrice ? money(rowPrice.collector_price) : 'Price unavailable'}</b></span></span></div>
            {grade.grade === 5 && <span className="mt-2 inline-flex rounded-full border border-[#C69249] bg-[#18221D] px-3 py-1 text-[8px] font-bold uppercase tracking-[.16em] text-[#F9F4EA]">FLAGSHIP RARE EDITION · 1 OF 1</span>}
            {rowPrice?.discount_active && <span className="discount-pill mt-2">{Math.round(rowPrice.discount_percent)}% DISCOUNT</span>}
            <p className="mt-1 text-[10px] font-semibold tracking-wide text-muted">{grade.size} · {grade.grade === 5 ? 'SINGLE EDITION 1 OF 1 · TWO SIZE CHOICES · ONE SHARED LOCK' : `EDITION OF ${grade.edition}`}</p>
            <p className="mt-2 text-[11px] leading-5 text-muted">{grade.substrate}</p>
            <p className="mt-2 text-xs leading-5 text-[#65584B]">{grade.framing}</p>
            {(grade.description || grade.copy) && <p className="mt-2 text-[11px] leading-5 text-[#65584B]">{grade.description || grade.copy}</p>}
          </button>;
        }) : <p className="rounded-xl border border-dashed border-[#D5C5AA] p-4 text-xs text-muted">Loading released photography editions…</p>}
        {releaseLoaded && !grade5Unlocked && <aside className="rounded-xl border border-[#C69249] bg-[#ECE2D0] p-4 text-center" aria-label="Grade V coming soon">
          <p className="text-[9px] font-bold uppercase tracking-[.2em] text-[#8B6847]">Grade V · Bespoke / Sovereign Edition</p>
          <h4 className="mt-1 font-display text-2xl">Coming Soon</h4>
          <p className="mx-auto mt-2 max-w-xl text-xs leading-5 text-[#65584B]">The Sovereign Edition is being held for its private curatorial release. It is not available to purchase until the Host unlocks this grade.</p>
        </aside>}
      </div>

      {error && <p role="status" className="mt-3 text-xs text-red-700">{error}</p>}
      {loading && <p className="mt-3 text-[10px] text-muted">Checking live edition availability and retail prices…</p>}

      <section className="mt-4 rounded-xl border border-[#D5C5AA] bg-white/75 p-4" aria-label="Selected edition luxury specification dossier">
        <div className="mb-3 flex items-center gap-2"><ShieldCheck size={17} className="text-[#C69249]"/><div><p className="text-[9px] font-bold uppercase tracking-[.17em] text-[#8B6847]">SELECTED EDITION DOSSIER</p><h4 className="mt-0.5 font-display text-xl">{selected.name}</h4></div></div>
        <div className="grid gap-3">
          {(selected.description || selected.copy) && <p className="text-xs leading-5 text-[#65584B]">{selected.description || selected.copy}</p>}
          <div className="rounded-lg border border-[#D5C5AA] bg-[#F9F4EA] px-3 py-2"><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Selected edition size · price</p><p className="mt-1 text-xs font-semibold text-[#18221D]">{selectedGrade === 5 ? selected.sizes.find((size) => size.key === grade5Size)?.size : `${requestedWidth} × ${requestedHeight} Inches`}</p><p className="mt-1 text-sm font-semibold text-[#18221D]">{selectedGrade === 5 && !prices[5]?.published ? 'BESPOKE EDITION · PRICE YET TO BE ANNOUNCED' : selectedPrice ? money(selectedPrice.collector_price) : 'Price unavailable'}</p></div>
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#EEE5D9] pb-3"><span className="font-display text-xl text-[#C69249]">01</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Archival Substrate &amp; Print Permanence</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selectedGrade === 5 && prices[5]?.material_note ? prices[5].material_note : selected.substrate}. {selected.permanence}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#EEE5D9] pb-3"><span className="font-display text-xl text-[#C69249]">02</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Presentation &amp; Framing Construction</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{framingDossier}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2 border-b border-[#EEE5D9] pb-3"><span className="font-display text-xl text-[#C69249]">03</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Provenance &amp; In-Box Luxury Dossier</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selected.provenance}</p></div></div>
          <div className="grid grid-cols-[32px_1fr] gap-2"><span className="font-display text-xl text-[#C69249]">04</span><div><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Insured Doorstep Transit &amp; Guarantee</p><p className="mt-1 text-xs leading-5 text-[#65584B]">{selected.insurance}</p></div></div>
        </div>
      </section>

      {showPurchaseActions && <button type="button" disabled={loading || !allowedGrades.includes(selectedGrade) || soldOut || !selectedPrice} onClick={() => onAdd(acquireItem())} className="btn-primary mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full"><ShoppingBag size={16}/> ARTISTE<sup className="text-[8px]">™</sup> CART</button>}
      {selectedGrade === 5 && !prices[5]?.published && <p className="mt-2 text-center text-[9px] font-bold uppercase tracking-[.14em] text-[#8B6847]">BESPOKE EDITION · PRICE YET TO BE ANNOUNCED</p>}
    </div>

    <section className="rounded-xl border border-[#D5C5AA] bg-white/70 p-4"><p className="text-[9px] font-bold uppercase tracking-wider text-[#8B6847]">Delivery &amp; Framing Timeline</p><p className="mt-2 text-xs leading-5 text-muted">Archival production, presentation and protective packing are coordinated for the selected grade. The dispatch window and live courier estimate are confirmed with your order.</p></section>

  </section>;
}
