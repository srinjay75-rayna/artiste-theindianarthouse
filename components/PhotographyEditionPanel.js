'use client';

import LocalCurrencyEstimate from './LocalCurrencyEstimate';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Heart, ShoppingBag, ShieldCheck } from 'lucide-react';
import { fitPhotographWithinSizeCap, formatPrintDimensions } from '@/lib/photography-ratio';
import FrameVisualizer from '@/components/FrameVisualizer';
import ArtworkProtectionOverlay from '@/components/ArtworkProtectionOverlay';

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const DIMENSION = (value) => { const label = String(value || '').trim(); if (/^A4\b/i.test(label)) return { width:8.27, height:11.69 }; if (/^A3\b/i.test(label)) return { width:11.69, height:16.54 }; const match = label.match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/i); return match ? { width:Number(match[1]), height:Number(match[2]) } : { width:0, height:0 }; };

function ratioValue(value) {
  const match = String(value || '').trim().match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? width / height : null;
}

function findRatioRecommendation(ratioText, catalogue) {
  const ratio = ratioValue(ratioText);
  if (!ratio || !Array.isArray(catalogue)) return null;
  const matches = [];
  for (const group of catalogue) {
    for (const variant of group.variants || []) {
      const dimensions = DIMENSION(variant);
      if (!dimensions.width || !dimensions.height) continue;
      const candidate = dimensions.width / dimensions.height;
      const directDifference = Math.abs(Math.log(candidate / ratio));
      const rotatedDifference = Math.abs(Math.log((1 / candidate) / ratio));
      const difference = Math.min(directDifference, rotatedDifference);
      if (difference <= 0.025) {
        matches.push({ group, variant, rotated: rotatedDifference < directDifference, difference });
      }
    }
  }
  matches.sort((a, b) => a.difference - b.difference);
  return matches[0] || null;
}

export default function PhotographyEditionPanel({ painting, onAdd, onBuy, onWishlist, showPurchaseActions = true }) {
  const [catalogue, setCatalogue] = useState([]);
  const [frames, setFrames] = useState({ standard:[], floating_canvas:[] });
  const [editionCounts, setEditionCounts] = useState({});
  const [selectedSubstrate, setSelectedSubstrate] = useState('grade_2');
  const [selectedSizeKey, setSelectedSizeKey] = useState('16x24_20x20');
  const [selectedVariant, setSelectedVariant] = useState('16 × 24 in');
  const [selectedFormat, setSelectedFormat] = useState('only_print');
  const [selectedFrameId, setSelectedFrameId] = useState('');
  const [sourceImageUrl, setSourceImageUrl] = useState('');
  const [photoAspectRatio, setPhotoAspectRatio] = useState(String(painting.photo_aspect_ratio || ''));
  const recommendationAppliedForRef = useRef('');
  const [grade5Unlocked, setGrade5Unlocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const [priceResponse, editionResponse] = await Promise.all([
        fetch(`/api/photography/prices?paintingId=${encodeURIComponent(painting.id)}`, { cache:'no-store' }),
        fetch(`/api/photography/editions?paintingId=${encodeURIComponent(painting.id)}`, { cache:'no-store' }),
      ]);
      const priceData = await priceResponse.json().catch(() => ({}));
      const editionData = await editionResponse.json().catch(() => ({}));
      if (!priceResponse.ok) throw new Error(priceData.error || 'Photography prices are temporarily unavailable.');
      if (!editionResponse.ok) throw new Error(editionData.error || 'Edition availability is temporarily unavailable.');
      const nextCatalogue = Array.isArray(priceData.master_matrix) ? priceData.master_matrix.filter((row) => row && ['grade_1','grade_2','grade_2_canvas','grade_3','grade_4'].includes(row.key)) : [];
      setCatalogue(nextCatalogue);
      setFrames(priceData.frame_catalogue || { standard:[], floating_canvas:[] });
      setGrade5Unlocked(Boolean(priceData.grade5_unlocked && priceData.grade5_prices_published));
      setEditionCounts(Object.fromEntries((editionData.editions || []).map((row) => [Number(row.grade), { limit:Number(row.edition_limit), sold:Number(row.sold_count) }])));
      setSourceImageUrl(priceData.original_image_url || painting.image_url || '');
      setPhotoAspectRatio(String(priceData.photo_aspect_ratio || painting.photo_aspect_ratio || ''));
      setSelectedSubstrate((current) => nextCatalogue.some((row) => row.key === current) ? current : (nextCatalogue.find((row) => row.key === 'grade_2')?.key || nextCatalogue[0]?.key || ''));
      setError('');
    } catch (loadError) {
      setCatalogue([]);
      setError(loadError.message || 'Could not load the current photography portfolio.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [painting.id, painting.image_url]);

  useEffect(() => {
    refresh(true);
    const timer = window.setInterval(() => refresh(false), 20000);
    const handlePayment = () => refresh(false);
    window.addEventListener('artiste:payment-confirmed', handlePayment);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('artiste:payment-confirmed', handlePayment);
    };
  }, [refresh]);

  const substrate = catalogue.find((row) => row.key === selectedSubstrate) || null;
  const size = substrate?.sizes?.find((row) => row.key === selectedSizeKey) || null;
  const formats = size?.formats || [];
  const format = formats.find((row) => row.key === selectedFormat && row.available) || formats.find((row) => row.available) || null;
  const effectiveVariant = size?.variants?.includes(selectedVariant) ? selectedVariant : '';
  const effectiveFormat = format?.key || '';
  const selectionReady = Boolean(substrate && size && effectiveVariant && format?.available);
  const dimension = DIMENSION(effectiveVariant);
  const fittedPrint = fitPhotographWithinSizeCap(photoAspectRatio, dimension.width, dimension.height);
  const actualPrintSize = fittedPrint || (dimension.width && dimension.height ? { width:dimension.width, height:dimension.height, label:formatPrintDimensions(dimension.width, dimension.height) } : null);
  const isCanvasFloatingPresentation = selectedSubstrate === 'grade_2_canvas' && effectiveFormat === 'gallery_wrap_floating_frame';
  const needsFrame = ['print_1_frame','margin_2_frame'].includes(effectiveFormat) || isCanvasFloatingPresentation;
  const frameCategory = isCanvasFloatingPresentation ? 'floating_canvas' : 'standard';
  const visibleFrames = needsFrame ? (frames[frameCategory] || []) : [];
  const selectedFrame = visibleFrames.find((row) => row.id === selectedFrameId) || null;
  const delivered = format?.delivered_prices;
  const [selectedDelivery, setSelectedDelivery] = useState(null);
  const requestSelection = selectionReady && delivered && delivered[effectiveVariant] == null
    ? JSON.stringify({ paintingId: painting.id, edition_grade: substrate.grade, edition_size_option: size.key,
      edition_size: effectiveVariant, photography_substrate_key: substrate.key, photography_presentation_format: effectiveFormat }) : '';
  useEffect(() => {
    if (!requestSelection) return;
    const controller = new AbortController();
    fetch('/api/cart-bundle-pricing', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: controller.signal, body: JSON.stringify({ items: [JSON.parse(requestSelection)] }) })
      .then(async response => response.ok ? response.json() : null)
      .then(data => {
        const price = data?.items?.[painting.id]?.price;
        if (!controller.signal.aborted) setSelectedDelivery({ selection: requestSelection, price: price > 0 ? price : null });
      }).catch(() => {
        if (!controller.signal.aborted) setSelectedDelivery({ selection: requestSelection, price: null });
      });
    return () => controller.abort();
  }, [requestSelection, painting.id]);
  const deliveredPrice = delivered?.[effectiveVariant] ?? (requestSelection && selectedDelivery?.selection === requestSelection ? selectedDelivery.price : null);
  const onRequest = selectionReady && delivered && deliveredPrice == null;
  const currentPrice = selectionReady && !onRequest ? (delivered ? { ...format, collector_price: deliveredPrice, discount_active: false } : format) : null;
  const edition = editionCounts[Number(substrate?.grade)] || {};
  const editionLimit = Number(edition.limit || 0);
  const soldCount = Number(edition.sold || 0);
  const remaining = editionLimit > 0 ? Math.max(0, editionLimit - soldCount) : (substrate ? 0 : null);
  const gradeLabel = substrate?.label || '';
  const ratioRecommendation = useMemo(() => findRatioRecommendation(photoAspectRatio, catalogue), [photoAspectRatio, catalogue]);

  useEffect(() => {
    const recommendationKey = `${painting.id}:${photoAspectRatio}`;
    if (!photoAspectRatio || !catalogue.length || !ratioRecommendation || recommendationAppliedForRef.current === recommendationKey) return;
    setSelectedSizeKey(ratioRecommendation.group.key);
    setSelectedVariant(ratioRecommendation.variant);
    recommendationAppliedForRef.current = recommendationKey;
  }, [painting.id, photoAspectRatio, catalogue, ratioRecommendation]);

  useEffect(() => {
    if (!substrate) return;
    const nextSize = substrate.sizes?.some((row) => row.key === selectedSizeKey) ? selectedSizeKey : substrate.sizes?.[0]?.key;
    if (nextSize && nextSize !== selectedSizeKey) setSelectedSizeKey(nextSize);
  }, [substrate, selectedSizeKey]);

  useEffect(() => {
    const variants = size?.variants || [];
    if (variants.length && !variants.includes(selectedVariant)) setSelectedVariant(variants[0]);
  }, [size, selectedVariant]);

  useEffect(() => {
    if (!formats.some((row) => row.key === selectedFormat && row.available)) {
      setSelectedFormat(formats.find((row) => row.available)?.key || 'only_print');
    }
  }, [formats, selectedFormat]);

  useEffect(() => {
    setSelectedFrameId('');
  }, [selectedSubstrate, selectedSizeKey, selectedFormat]);

  const frameRequired = needsFrame;
  const frameReady = !frameRequired || Boolean(selectedFrame);
  const soldOut = remaining === 0;
  const selectedPrice = requestSelection && selectedDelivery?.selection !== requestSelection ? 'Checking delivered price?' : onRequest ? 'Delivered price on request' : currentPrice ? money(currentPrice.collector_price) : 'Price unavailable';

  const framingText = useMemo(() => {
    if (!substrate) return '';
    if (effectiveFormat === 'only_print') return 'Archival print supplied unframed, with the original artwork proportions preserved.';
    if (effectiveFormat === 'gallery_wrap') return 'Gallery Wrap — the canvas edges are finished for display; no separate frame finish is selected.';
    if (effectiveFormat === 'gallery_wrap_floating_frame') return 'Gallery Wrap + Floating Frame — the 400 GSM canvas is gallery-wrapped and paired with the selected canvas floating-frame finish.';
    return substrate.framing_specs || 'Host-approved standard frame finish with the selected archival presentation format.';
  }, [substrate, effectiveFormat]);

  const selectedFormatLabel = format?.label || 'Select a format';
  const deliveryFormat = ({
    only_print: 'Archival Fine-Art Print (Unframed)',
    print_1_frame: 'Archival Fine-Art Print with 1-inch Standard Frame',
    margin_2_frame: 'Archival Fine-Art Print with 2-inch Margin and 1-inch Standard Frame',
    gallery_wrap: 'Hahnemühle Daguerre Canvas · Gallery-Wrapped, Unframed',
    gallery_wrap_floating_frame: 'Hahnemühle Daguerre Canvas · Gallery Wrap with Floating Frame',
  })[effectiveFormat] || selectedFormatLabel;

  const acquireItem = () => {
    if (!selectionReady || !currentPrice || (needsFrame && !selectedFrame)) throw new Error('Complete the exact photography size, presentation and frame selection before adding it to your basket.');
    return ({
    ...painting,
    price:currentPrice.collector_price,
    category:'Photography',
    creator_role:'Photographer',
    print_lab_managed:true,
    edition_grade:Number(substrate.grade),
    edition_grade_name:substrate.label,
    edition_size:effectiveVariant,
    edition_size_option:size.key,
    edition_width_inches:actualPrintSize?.width || dimension.width,
    edition_height_inches:actualPrintSize?.height || dimension.height,
    edition_size_cap:effectiveVariant,
    edition_actual_size:actualPrintSize?.label || effectiveVariant,
    edition_actual_width_inches:actualPrintSize?.width || dimension.width,
    edition_actual_height_inches:actualPrintSize?.height || dimension.height,
    edition_limit:editionLimit || undefined,
    photo_aspect_ratio:photoAspectRatio,
    substrate_specs:substrate.specs,
    framing_specs:framingText,
    delivery_format:deliveryFormat,
    delivery_format_other:'',
    framed_status:needsFrame ? 'Framed' : 'Unframed',
    presentation_key:effectiveFormat,
    presentation_label:selectedFormatLabel,
    photography_material_label:substrate.name,
    photography_substrate_key:substrate.key,
    photography_presentation_format:effectiveFormat,
    frame_finish_id:selectedFrame?.id || '',
    frame_catalogue_category:selectedFrame?.category || (isCanvasFloatingPresentation ? 'floating_canvas' : ''),
    frame_finish_image_url:selectedFrame?.image_url || '',
    frame_finish_name:selectedFrame?.name || '',
    frame_finish_color:selectedFrame?.color || '',
    photography_discount_percent:currentPrice.discount_percent || 0,
  });
  };

  return (
    <section className="mt-5 space-y-4" aria-label="Fine-Art Photography portfolio selector">
      <div className="rounded-2xl border border-[#D5C5AA] bg-[#ECE2D0] p-4 md:p-5">

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[9px] font-bold uppercase tracking-[.2em] text-[#8B6847]">
              The Artiste™ Collector Editions
            </p>
            <h3 className="mt-1 font-display text-2xl">Build Your Photography Edition</h3>
          </div>
          <span className="pill">Five archival substrates · seven size groups</span>
        </div>

        {sourceImageUrl && (
          <div className="mt-4 overflow-hidden rounded-xl bg-[#F7F1E8] p-3">
            <div className="flex min-h-[220px] max-h-[440px] items-center justify-center rounded-lg bg-[#E8DDCA] p-3 sm:min-h-[280px]">
              <ArtworkProtectionOverlay className="max-h-[400px] max-w-full">
                <img
                  src={sourceImageUrl}
                  alt={`${painting.title} — original photograph selected for this edition`}
                  className="block max-h-[400px] max-w-full object-contain select-none"
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  onContextMenu={(event) => event.preventDefault()}
                  style={{ WebkitTouchCallout: 'none' }}
                />
              </ArtworkProtectionOverlay>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#80643F]">
                Your original photograph · unchanged
              </p>
              {photoAspectRatio && (
                <span className="rounded-full bg-white/80 px-3 py-1 text-[10px] font-semibold text-[#2F4239]">
                  Original ratio {photoAspectRatio}
                </span>
              )}
            </div>
          </div>
        )}

        {sourceImageUrl && (
          <FrameVisualizer
            image={sourceImageUrl}
            title={painting.title}
            grade={substrate?.grade || 2}
            frameFinish={selectedFrame || null}
            presentationFormat={effectiveFormat || 'only_print'}
            substrateLabel={substrate?.label || 'Fine-Art Photography'}
            sizeLabel={actualPrintSize?.label || effectiveVariant || ''}
            customWidth={actualPrintSize?.width || dimension.width || null}
            customHeight={actualPrintSize?.height || dimension.height || null}
          />
        )}

        <div className="mt-3 rounded-xl border border-[#B88746]/45 bg-[#FBF7EF] p-3" role="note" aria-label="Photograph aspect ratio and final print dimensions">
          <p className="text-[9px] font-bold uppercase tracking-[.17em] text-[#8B6847]">
            A note on photograph proportions &amp; print dimensions
          </p>
          <p className="mt-1 text-[10px] leading-5 text-muted">
            Photographs may be captured in 4:5, 5:4, 4:3, 3:4, 9:16 or 16:9 proportions. Your selected catalogue size is the maximum print envelope, not a requirement to stretch the image to fill it. Artiste™ calculates the largest print that fits within your chosen dimensions while preserving the original photograph ratio. The image is never stretched or cropped to force a different ratio.
          </p>
          {photoAspectRatio && actualPrintSize ? (
            <>
              <p className="mt-2 text-sm font-semibold text-[#24332C]">
                This photograph is captured at {photoAspectRatio}. Your selected size limit is {selectedVariant}; the photograph will be supplied at {actualPrintSize.label}.
              </p>
              <p className="mt-1 text-[10px] leading-5 text-muted">
                This is the nearest full-image fit within the selected size limit. Your selected catalogue size and its displayed price remain unchanged.
              </p>
            </>
          ) : (
            <p className="mt-2 text-[10px] leading-5 text-muted">
              The original capture ratio for this photograph is not available in the listing. Its final dimensions must be confirmed from the original file before printing; the image will not be stretched or cropped to force a different ratio.
            </p>
          )}
        </div>

        {loading && (
          <p className="mt-3 text-xs text-muted">
            Loading the current Host-approved portfolio and prices…
          </p>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-xs text-red-800">
            {error}
          </p>
        )}

        <div className="mt-5">
          <p className="eyebrow">01 · Select archival substrate</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {catalogue.map((entry) => (
              <button
                key={entry.key}
                type="button"
                aria-pressed={selectedSubstrate === entry.key}
                onClick={() => {
                  const firstSize = entry.sizes?.[0] || null;
                  const firstFormat = firstSize?.formats?.find((row) => row.available) || null;
                  setSelectedSubstrate(entry.key);
                  setSelectedSizeKey(firstSize?.key || '');
                  setSelectedVariant(firstSize?.variants?.[0] || '');
                  setSelectedFormat(firstFormat?.key || '');
                  setSelectedFrameId('');
                }}
                className={`rounded-xl p-3 text-left transition-colors ${selectedSubstrate === entry.key ? 'bg-[#F7F1E8] shadow-[inset_0_0_0_1px_#B88746]' : 'bg-white/60 hover:bg-white'}`}
              >
                <span className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">
                  {entry.label}
                </span>
                <span className="mt-1 block font-display text-lg text-[#231F1E]">
                  {entry.name}
                </span>
                <span className="mt-1 block text-[10px] leading-4 text-muted">
                  {entry.specs}
                </span>
              </button>
            ))}

            {!grade5Unlocked && (
              <div role="status" aria-disabled="true" className="relative rounded-xl border border-[#B88746]/60 bg-[#F1E7D6] p-3 text-left opacity-90">
                <span className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8B6847]">
                  Grade V · Sovereign Museum Edition
                </span>
                <span className="mt-1 block font-display text-lg text-[#231F1E]">
                  Sovereign Museum Edition
                </span>
                <span className="mt-1 block text-[10px] leading-4 text-muted">
                  A singular archival presentation reserved for a future museum collection release.
                </span>
                <span className="mt-3 inline-flex rounded-full bg-[#24332C] px-3 py-1 text-[9px] font-bold uppercase tracking-[.16em] text-[#FAF5EB]">
                  Coming Soon
                </span>
              </div>
            )}
          </div>
        </div>

        {substrate && (
          <>
            <div className="mt-5">
              <p className="eyebrow">02 · Select size</p>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {(substrate.sizes || []).map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    aria-pressed={selectedSizeKey === entry.key}
                    onClick={() => {
                      const firstFormat = entry.formats?.find((row) => row.available) || null;
                      setSelectedSizeKey(entry.key);
                      setSelectedVariant(entry.variants?.[0] || '');
                      setSelectedFormat(firstFormat?.key || '');
                      setSelectedFrameId('');
                    }}
                    className={`rounded-lg px-3 py-3 text-left transition-colors ${selectedSizeKey === entry.key ? 'bg-[#F7F1E8] shadow-[inset_0_0_0_1px_#B88746]' : 'bg-white/60 hover:bg-white'}`}
                  >
                    <span className="block font-display text-base">{entry.label}</span>
                    <span className="mt-1 block text-[9px] text-muted">
                      {entry.variants?.length > 1 ? 'Choose exact dimensions below' : 'Exact print dimensions'}
                    </span>
                  </button>
                ))}
              </div>

              {(size?.variants || []).length > 1 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {size.variants.map((variant) => (
                    <button
                      key={variant}
                      type="button"
                      aria-pressed={effectiveVariant === variant}
                      onClick={() => setSelectedVariant(variant)}
                      className={`rounded-full px-4 py-2 text-[10px] font-semibold ${effectiveVariant === variant ? 'bg-[#2F4239] text-[#F9F4EA]' : 'bg-white/75 text-[#2F4239]'}`}
                    >
                      {variant}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-5">
              <p className="eyebrow">03 · CHOOSE PRESENTATION FORMAT</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {formats.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    disabled={!entry.available}
                    aria-pressed={effectiveFormat === entry.key}
                    onClick={() => setSelectedFormat(entry.key)}
                    className={`rounded-lg px-3 py-3 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${effectiveFormat === entry.key ? 'bg-[#F7F1E8] shadow-[inset_0_0_0_1px_#B88746]' : 'bg-white/65 hover:bg-white'}`}
                  >
                    <span className="block font-semibold">{entry.label}</span>
                    <span className="mt-1 block text-[10px] text-muted">
                      {entry.available
                        ? (entry.discount_active ? `${Math.round(entry.discount_percent)}% collector discount applied` : 'Available')
                        : 'Not offered for this substrate / size'}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {frameRequired && (
              <div className="mt-5">
                <p className="eyebrow">04 · SELECT THE EXACT FRAME FINISH</p>
                <p className="mt-1 text-[10px] leading-5 text-muted">
                  Compare the Host-uploaded frame reference photographs below. Images are shown at a larger viewing size without changing the original reference files. Your chosen finish is recorded on your order and production instructions.
                </p>

                {visibleFrames.length ? (
                  <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {visibleFrames.map((frame) => (
                      <button
                        key={frame.id}
                        type="button"
                        aria-pressed={selectedFrameId === frame.id}
                        onClick={() => setSelectedFrameId(frame.id)}
                        className={`group overflow-hidden rounded-2xl border text-left transition-all duration-200 ${selectedFrameId === frame.id ? 'border-[#B88746] bg-[#F7F1E8] shadow-[0_0_0_2px_rgba(184,135,70,.18),0_12px_26px_rgba(47,38,29,.12)]' : 'border-[#D5C5AA] bg-white/80 hover:border-[#8B6847] hover:bg-white hover:shadow-[0_9px_22px_rgba(47,38,29,.10)]'}`}
                      >
                        <div className="flex h-[250px] items-center justify-center bg-[#E8DDCA] p-2 sm:h-[280px] sm:p-3">
                          {frame.image_url ? (
                            <img
                              src={frame.image_url}
                              alt={`${frame.name} frame finish reference`}
                              className="block h-full w-full object-contain object-center transition-transform duration-200 group-hover:scale-[1.025]"
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <span className="flex h-full w-full items-center justify-center rounded-lg border border-dashed border-[#B88746] bg-[#F7F1E8] px-3 text-center text-xs text-muted">
                              Reference photo not uploaded
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-3 p-3 sm:p-4">
                          <div className="min-w-0">
                            <span className="block text-sm font-semibold text-[#24332C]">
                              {frame.name}
                            </span>
                            <span className="mt-1 block text-[10px] text-muted">
                              {isCanvasFloatingPresentation ? 'Canvas floating-frame finish' : 'Standard frame finish'}
                            </span>
                          </div>
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${selectedFrameId === frame.id ? 'border-[#2F4239] bg-[#2F4239] text-white' : 'border-[#B8AA96] bg-white text-transparent'}`}
                            aria-hidden="true"
                          >
                            ✓
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 rounded-lg bg-white/70 p-3 text-xs text-muted">
                    Frame selections will appear here once the Host publishes reference photographs in the Frame Gallery.
                  </p>
                )}
              </div>
            )}

            <section className="mt-5 rounded-xl bg-[#F9F4EA] p-4" aria-label="Selected edition price summary">
              <div className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-[#B88746"/>
                <p className="eyebrow">Your selected edition</p>
              </div>

              <h4 className="mt-2 font-display text-xl">{substrate.name}</h4>
              <p className="mt-1 text-xs text-muted">
                Selected size limit: {effectiveVariant || 'Confirm exact size'} · {selectedFormatLabel}
              </p>
              {photoAspectRatio && actualPrintSize && (
                <p className="mt-1 text-xs font-semibold text-[#2F4239]">
                  Final photograph dimensions: {actualPrintSize.label} · original ratio {photoAspectRatio}
                </p>
              )}
              <p className="mt-1 text-xs leading-5 text-muted">
                {substrate.description || substrate.specs}
              </p>

              {selectedFrame && (
                <p className="mt-2 text-xs text-[#2F4239]">
                  Frame selected: <b>{selectedFrame.name}</b>
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-end justify-between gap-2 border-t border-[#E6D9C7] pt-3">
                <div>
                  <span className="text-[9px] font-bold uppercase tracking-wider text-muted">
                    {delivered ? 'Free Insured Shipping Included' : 'Collector price'}
                  </span>
                  {currentPrice?.discount_active && (
                    <del className="ml-2 text-xs text-muted">
                      {money(currentPrice.original_price)}
                    </del>
                  )}
                  <p className="font-display text-3xl text-[#231F1E]">
                    {selectedPrice}
                  </p>
                  <LocalCurrencyEstimate rupees={currentPrice?.collector_price} />
                  {currentPrice?.discount_active && (
                    <span className="discount-pill">
                      {Math.round(currentPrice.discount_percent)}% DISCOUNT
                    </span>
                  )}
                </div>
                <span className="text-right text-[9px] text-muted">
                  {remaining === null ? 'Limited edition' : `${remaining} remaining in this grade`}
                </span>
              </div>

              <p className="mt-3 text-[10px] leading-5 text-muted">
                {framingText} All substrates receive Artiste™'s center gold-sealed Certificate of Authenticity and white cotton art-handling gloves. {delivered ? (onRequest ? 'Request a delivered quote for this presentation.' : 'Insured shipping is included.') : 'Shipping is quoted separately.'}
              </p>
            </section>

            {soldOut && (
              <p className="mt-2 text-xs text-red-700">
                This edition allocation is currently sold out.
              </p>
            )}

            {showPurchaseActions && (
              <>
                <button
                  type="button"
                  disabled={loading || !selectionReady || !currentPrice || soldOut || !frameReady || !dimension.width || !dimension.height}
                  onClick={() => { try { onAdd(acquireItem()); } catch (selectionError) { setError(selectionError.message); } }}
                  className="btn-primary mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full"
                >
                  <ShoppingBag size={16}/>
                  ADD SELECTED EDITION TO CART
                </button>
                {onWishlist && (
                  <button
                    type="button"
                    disabled={loading || !selectionReady || !currentPrice || soldOut || !frameReady || !dimension.width || !dimension.height}
                    onClick={() => { try { onWishlist(acquireItem()); } catch (selectionError) { setError(selectionError.message); } }}
                    className="btn-secondary mt-2 inline-flex w-full items-center justify-center gap-2 rounded-full"
                  >
                    <Heart size={15}/>
                    SAVE SELECTED EDITION TO WISHLIST
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>

      <section className="rounded-xl border border-[#D5C5AA] bg-white/70 p-4">
        <p className="text-[9px] font-bold uppercase tracking-wider text-[#8B6847]">
          Production &amp; delivery
        </p>
        <p className="mt-2 text-xs leading-5 text-muted">
          Archival printing, presentation, protective packing, the centre gold-sealed Artiste™ Certificate of Authenticity and white cotton handling gloves are coordinated for the selected edition. Live courier charges are confirmed separately.
        </p>
      </section>
    </section>
  );
}
