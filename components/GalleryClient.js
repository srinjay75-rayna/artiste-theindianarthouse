
"use client";
import { paintingPriceForCard, photographyStartingPrice } from '@/lib/storefront-prices';
import LocalCurrencyEstimate from './LocalCurrencyEstimate';
import ArtHouse3DStage from '@/components/ArtHouse3DStage';
import { useEffect, useMemo, useRef, useState } from 'react';
import CartOffers from '@/components/CartOffers';
import { offerProgress } from '@/lib/offer-progress.mjs';
import { ArrowUpRight, CheckCircle2, Heart, IndianRupee, Palette, ShoppingBag, ShieldCheck, Sparkles, UserRound, X } from 'lucide-react';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import { hasEmailOtpSession, getPortalSession, portalFetch, subscribePortalSession } from '@/lib/client-auth';
import EmailOtpAuth from '@/components/EmailOtpAuth';
import IndianAddressForm from '@/components/IndianAddressForm';
import CulturalFeed from '@/components/CulturalFeed';
import PhotographyEditionPanel from '@/components/PhotographyEditionPanel';
import ArtworkPresentationPreview from '@/components/ArtworkPresentationPreview';
import CleanPaintingImage from '@/components/CleanPaintingImage';
import ArtworkProtectionOverlay from '@/components/ArtworkProtectionOverlay';
import AchievementShowcase from '@/components/AchievementShowcase';
import ArtworkReviews from '@/components/ArtworkReviews';
import ArtworkShareButtons from '@/components/ArtworkShareButtons';
import InlineArrow from '@/components/InlineArrow';
import InternationalPrice from '@/components/InternationalPrice';
import SegmentedToggle from '@/components/SegmentedToggle';
import { PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';
import { approximatePaperSizeLabel } from '@/lib/standard-paper-size';
import { ART_O_ADDA_NAME, ART_O_ADDA_PRESENTATIONS, INTERNATIONAL_DESTINATIONS, artOAddaOptionPrice, artOAddaSizeKey, expandArtOAddaDimensions } from '@/lib/art-o-adda';

const transitEstimate = days => days ? `Estimated ${days} day${days === 1 ? '' : 's'} after dispatch` : '';
const deliveryMoney = amount => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount);
const inr = (v) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(v || 0));
const cmToInchesLabel = (value) => { const number = Number(value); return Number.isFinite(number) && number > 0 ? String(Number((number / 2.54).toFixed(2))) : ''; };
// Explicit close controls can ease out. Escape and backdrop clicks always
// dismiss synchronously, even during the animation.
function closeWithMotion(event, dismiss) {
  const panel = event.currentTarget.closest('section,aside');
  if (!panel?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    dismiss();
    return;
  }
  const to = panel.matches('aside') ? 'translateX(36px)' : 'translateY(10px)';
  const exit = panel.animate([{opacity:1},{opacity:0,transform:to}],{duration:140,easing:'ease-in',fill:'forwards'});
  exit.onfinish = () => {
    exit.cancel();
    if (panel.isConnected) dismiss();
  };
}

function tiltPortrait(event) {
  if (event.pointerType !== 'mouse') return;
  const card = event.currentTarget;
  const rect = card.getBoundingClientRect();
  card.style.setProperty('--glint', (event.clientX-rect.left)/rect.width*100+'%');
  card.style.setProperty('--turn', ((event.clientX - rect.left) / rect.width - .5) * 10 + 'deg');
  card.style.setProperty('--lift', (.5 - (event.clientY - rect.top) / rect.height) * 9 + 'deg');
}

function resetPortrait(event) {
  event.currentTarget.style.removeProperty('--turn');
  event.currentTarget.style.removeProperty('--lift');
}

const dimensionLabel = (artwork) => {
  const storedDimensions = String(artwork?.dimensions || '');
  if (artwork?.category === 'Photography' && (
    storedDimensions === 'Grade I · 12 × 18 Inches · Edition of 30' ||
    storedDimensions.includes('12 × 18')
  )) return 'Grades I–IV · Limited Editions (30 / 20 / 10 / 5)';
  const widthIn = Number(artwork?.width_in ?? artwork?.artwork_width_in ?? (artwork?.artwork_width_cm != null ? Number(artwork.artwork_width_cm) / 2.54 : 0));
  const heightIn = Number(artwork?.height_in ?? artwork?.artwork_height_in ?? (artwork?.artwork_height_cm != null ? Number(artwork.artwork_height_cm) / 2.54 : 0));
  if (Number.isFinite(widthIn) && widthIn > 0 && Number.isFinite(heightIn) && heightIn > 0) {
    const format = (value) => String(Number(value.toFixed(2)));
    const exact = `${format(widthIn)} × ${format(heightIn)} in`;
    const paperSize = approximatePaperSizeLabel(widthIn, heightIn);
    return paperSize ? `${exact} · approx. ${paperSize}` : exact;
  }
  return String(artwork?.dimensions || '');
};
function stableArtworkRank(value) {
  const input = String(value || 'artiste');
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function bundleArtworkMatches(painting, offer) {
  if (!painting || !offer) return false;
  const categoryMatches = offer.category === 'Photography'
    ? painting.category === 'Photography'
    : painting.category !== 'Photography';
  if (!categoryMatches) return false;
  const selectedIds = Array.isArray(offer.artwork_ids) ? offer.artwork_ids.map(String) : [];
  return selectedIds.length === 0 || selectedIds.includes(String(painting.id));
}

function formatBundleValidity(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
}


function replaceCartSelection(items, nextPainting) {
  const source = Array.isArray(items) ? items : [];
  const targetId = String(nextPainting?.id || '');
  if (!targetId) return source;
  const existingIndex = source.findIndex((item) => String(item?.id || '') === targetId);
  if (existingIndex < 0) return [...source, nextPainting];
  return source.map((item, index) => index === existingIndex ? nextPainting : item);
}

function photographySelectionFingerprint(items, couponCode = '') {
  const selections = (Array.isArray(items) ? items : []).map((item) => ({
    id: String(item?.id || ''), quantity: Number(item?.quantity || 1),
    edition_grade: Number(item?.edition_grade || 1),
    edition_size_option: String(item?.edition_size_option || ''),
    edition_size: String(item?.edition_size || ''),
    photography_substrate_key: String(item?.photography_substrate_key || ''),
    photography_presentation_format: String(item?.photography_presentation_format || ''),
    presentation_key: String(item?.presentation_key || ''),
    frame_finish_id: String(item?.frame_finish_id || ''),
    frame_catalogue_category: String(item?.frame_catalogue_category || ''),
    art_o_adda_presentation_key: String(item?.art_o_adda_presentation_key || ''),
    art_o_adda_frame_id: String(item?.art_o_adda_frame_id || ''),
  })).sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify({ coupon: String(couponCode || '').trim().toUpperCase(), items: selections });
}

function deliveryQuoteFingerprint(items, profile, addressVersion, destinationCountry = 'IN', internationalAddress = {}) {
  return JSON.stringify({
    selection: photographySelectionFingerprint(items, ''),
    destinationCountry: String(destinationCountry || 'IN'),
    pincode: String(destinationCountry === 'IN' ? (profile?.pincode || '') : (internationalAddress?.postalCode || '')),
    country: String(internationalAddress?.country || ''), city: String(destinationCountry === 'IN' ? (profile?.city || '') : (internationalAddress?.city || '')),
    state: String(destinationCountry === 'IN' ? (profile?.state || '') : (internationalAddress?.state || '')),
    addressVersion: Number(addressVersion || 0),
  });
}

const paintingSurfaceKind = (painting) => (/paper|water\s?colou?r|gouache|pastel|charcoal/i.test(`${painting?.medium || ''} ${/paper/i.test(painting?.delivery_format || '') ? 'paper' : ''}`) && !/canvas|board|panel/i.test(painting?.medium || '') ? 'paper' : /board|panel/i.test(painting?.delivery_format || '') ? 'board' : 'canvas');

const emptyProfile = { full_name: '', phone: '', address: '', landmark: '', locality: '', city: '', state: '', pincode: '' };
function ArtImage({ painting, src, title, surface = 'canvas', isPainting = false }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return src && !bad ? (
    <ArtworkProtectionOverlay className={`flex h-full w-full items-center justify-center ${isPainting ? '!overflow-visible' : ''}`}>
      {isPainting ? (
        <CleanPaintingImage cropBox={painting.clean_crop_box} widthIn={painting.artwork_width_in} heightIn={painting.artwork_height_in} src={src} alt={title} onError={() => setBad(true)} fit="box" interactive surface={surface} />
      ) : (
        <img src={src} alt={title} className="art-card-image h-full w-full object-contain select-none" loading="lazy" decoding="async" draggable={false} onContextMenu={(event) => event.preventDefault()} onError={() => setBad(true)} style={{ WebkitTouchCallout: 'none' }} />
      )}
    </ArtworkProtectionOverlay>
  ) : <div className="flex h-full min-h-[280px] items-center justify-center bg-gradient-to-br from-[#E7DCC7] via-[#EFE6D5] to-[#D8CBB8]"><div className="border border-[#B88746]/40 px-7 py-10 text-center text-[#625746]"><b className="font-display text-5xl">A</b><p className="mt-2 text-[9px] uppercase tracking-[.2em]">Artiste™ original</p><p className="mt-2 text-sm">{title}</p></div></div>;
}
function ArtCard({ revision, painting, onDetails, onAdd, onBuy, onWishlist, isWishlisted = false, onArtistFilter, showCommerceActions = true, bundleEligible = false }) {
  const [photographyPrice, setPhotographyPrice] = useState(null);
  const [paintingPrice, setPaintingPrice] = useState(null);
  const [paintingPriceFailed, setPaintingPriceFailed] = useState(false);
  useEffect(() => {
    let active = true;
    if (painting.category === 'Photography' && painting.creator_role === 'Photographer') {
      fetch(`/api/photography/prices?paintingId=${encodeURIComponent(painting.id)}`, { cache: 'no-store' })
        .then(async (response) => response.ok ? response.json() : null)
        .then((data) => {
          if (!active || !data) return;
          const masterRates = (data.master_matrix || []).flatMap((substrate) => (substrate.sizes || []).flatMap((size) => (size.formats || []).filter((format) => format.available).map((format) => ({ ...format, substrate }))));
          if (data.shipping_included) {
            const amount = photographyStartingPrice(data);
            setPhotographyPrice({ collector_price: amount, delivered_price_on_request: !amount, shipping_included: true });
            return;
          }
          masterRates.sort((a, b) => Number(a.collector_price) - Number(b.collector_price));
          const firstMaster = masterRates[0];
          if (firstMaster) {
            setPhotographyPrice({
              grade: firstMaster.substrate.grade,
              collector_price: firstMaster.collector_price,
              original_price: firstMaster.original_price,
              discount_percent: firstMaster.discount_percent,
              discount_active: firstMaster.discount_active,
              gradeSpec: { name:firstMaster.substrate.name, label:firstMaster.substrate.label },
            });
            return;
          }
          if (!data.prices?.length) return;
          const allowed = Array.isArray(data.allowed_grades) ? data.allowed_grades.map(Number) : [1, 2, 3, 4];
          const firstGrade = allowed.find((grade) => grade >= 1 && grade <= 5);
          const first = data.prices.find((row) => Number(row.grade) === firstGrade);
          const configuredGrade = data.grade_config?.grades?.find((grade) => Number(grade.grade) === firstGrade);
          const gradeSpec = configuredGrade || PHOTOGRAPHY_GRADES.find((grade) => grade.grade === firstGrade);
          const configuredSizeRate = firstGrade === 5 ? data.grade5_prices?.smaller : data.size_prices?.find((row) => Number(row.grade) === firstGrade)?.sizes?.[0];
          if (first && gradeSpec) setPhotographyPrice({ ...first, ...(configuredSizeRate || {}), gradeSpec });
        }).catch(() => {});
    } else if (painting.category !== 'Photography') {
      setPaintingPriceFailed(false);
      paintingPriceForCard(painting.id)
        .then((data) => { if (!active) return; if (data?.collector_price != null || data?.delivered_price_on_request) setPaintingPrice(data); else setPaintingPriceFailed(true); })
        .catch(() => { if (active) setPaintingPriceFailed(true); });
    }
    return () => { active = false; };
  }, [painting.id, painting.category, painting.creator_role, revision]);
  const activePrice = painting.category === 'Photography' ? photographyPrice : paintingPrice;
  const showDiscount = Boolean(activePrice?.discount_active && Number(activePrice.discount_percent) > 0);
  const publicPrice = activePrice && (activePrice.collector_price != null || activePrice.delivered_price_on_request) ? {
    ...activePrice,
    collector_price: Number(activePrice.collector_price),
    original_price: Number(activePrice.original_price ?? activePrice.collector_price),
    artwork_collector_price: activePrice.artwork_collector_price == null ? null : Number(activePrice.artwork_collector_price),
    self_packing_cost: Number(activePrice.self_packing_cost ?? 0),
    discount_active: Boolean(activePrice.discount_active),
    discount_percent: Number(activePrice.discount_percent || 0),
  } : painting.public_price;
  const detailItem = { ...painting, ...(publicPrice ? { public_price: publicPrice } : {}) };
  const paintingActionItem = paintingPrice ? {
    ...detailItem,
    price: Number(paintingPrice.collector_price),
    original_price: Number(paintingPrice.original_price),
    discount_amount: Number(paintingPrice.discount_amount || 0),
  } : detailItem;
  const handleQuickAdd = () => painting.category === 'Photography'
    ? onDetails(detailItem)
    : (paintingPrice ? onAdd(paintingActionItem) : onDetails(detailItem));
  const handleQuickBuy = () => painting.category === 'Photography'
    ? onDetails(detailItem)
    : (paintingPrice ? onBuy(paintingActionItem) : onDetails(detailItem));
  return <article onPointerMove={tiltPortrait} onPointerLeave={resetPortrait} className={`art-card ${painting.category === 'Photography' ? 'art-card--photography' : 'art-card--painting'} group flex h-full min-w-0 flex-col overflow-hidden rounded-[22px] bg-[#FCFBF7]`}>
    <div className="art-card-media relative">
      <button className="block w-full overflow-hidden bg-transparent text-left" onClick={() => onDetails(detailItem)} aria-label={`View ${painting.title}`}><div className="art-card-image-stage aspect-[4/4.7] overflow-hidden p-4"><ArtHouse3DStage kind="card" /><ArtImage painting={painting} src={painting.image_url} title={painting.title} isPainting={painting.category !== 'Photography' && painting.creator_role !== 'Photographer'} surface={paintingSurfaceKind(painting)} /></div></button>
    </div>
    <div className="art-card-details flex flex-1 flex-col p-5">
      <div className="mb-3 flex min-h-9 items-center justify-between gap-3">
        <p className="min-w-0 flex-1 truncate text-[.56rem] font-bold uppercase tracking-[.18em] text-clay">{painting.medium}</p>
        <div className="flex shrink-0 items-center gap-2"><ArtworkShareButtons artworkId={painting.id} title={painting.title} artistName={painting.artist_name} price={painting.category === 'Photography' ? (photographyPrice?.collector_price ?? painting.price) : (paintingPrice?.collector_price ?? painting.price)} className="shrink-0"/>{onWishlist && <button type="button" onClick={() => onWishlist(detailItem)} aria-label={isWishlisted ? `Remove ${painting.title} from Wishlist` : `Add ${painting.title} to Wishlist`} title={isWishlisted ? 'Saved to Wishlist' : 'Add to Wishlist'} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#D5C5AA] bg-[#FCFBF7] text-[#2F4239] transition hover:border-[#B88746] hover:text-[#A6722E]" aria-pressed={isWishlisted}><Heart size={16} fill={isWishlisted ? 'currentColor' : 'none'} /></button>}</div>
      </div>
      <button onClick={() => onDetails(detailItem)} className="text-left font-display text-2xl leading-tight hover:text-clay">{painting.title}</button>
      <p className="mt-2 text-xs text-muted">{dimensionLabel(painting)}</p>
      {painting.category !== 'Photography' && Number(painting.stock_quantity) > 1 && <p className="mt-1 text-[9px] font-semibold tracking-wide text-[#806746]">{Number(painting.stock_quantity)} available</p>}
      {showDiscount && <span className="discount-pill mt-2">{Math.round(Number(activePrice.discount_percent))}% DISCOUNT</span>}
      {bundleEligible && <span className="mt-2 inline-flex w-fit items-center rounded-full border border-[#B88746]/55 bg-[#F5EBD9] px-2.5 py-1 text-[8px] font-bold uppercase tracking-[.16em] text-[#815D2D]">Bundle Eligible</span>}
      {painting.category === 'Photography' && (painting.edition_details || painting.print_details) && <p className="mt-1 text-[10px] leading-4 text-muted">{[painting.edition_details, painting.print_details].filter(Boolean).join(' · ')}</p>}
      <div className="mt-3.5 mb-3 flex items-center gap-2 text-xs text-muted"><span className="inline-flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#B88746]/45 bg-[#F3E9DD]">{painting.avatar_url ? <img src={painting.avatar_url} alt={`${painting.artist_name || (painting.creator_role === 'Photographer' ? 'Photographer' : 'Artist')} profile`} className="h-full w-full object-cover" loading="lazy"/> : <UserRound size={13} className="text-clay"/>}</span><span>{painting.creator_role === 'Photographer' ? 'Photographed by' : 'Created by'} <button onClick={() => onArtistFilter(painting.artist_name || (painting.creator_role === 'Photographer' ? 'Photography Studio' : 'Artist Studio'))} className="font-semibold text-clay underline-offset-4 hover:underline">{painting.artist_name || (painting.creator_role === 'Photographer' ? 'Photography Studio' : 'Artist Studio')}</button>{String(painting.organization_name || '') === 'Art O Adda' && <span className="ml-1 text-[10px] italic text-[#9A7B56]">· Presented by Art O Adda, Kolkata</span>}</span></div>
      <div className="art-card-price mt-auto flex items-center justify-between gap-3 rounded-xl px-3 py-3"><div className="min-w-0"><span className="block text-[.56rem] font-bold uppercase tracking-wider text-muted">{painting.category === 'Photography' ? (photographyPrice?.shipping_included ? 'Editions from · Free Insured Shipping Across India' : 'Editions from') : paintingPrice?.shipping_included ? 'Free Insured Shipping Across India' : 'Total MRP · packing included'}</span><div className="flex flex-wrap items-baseline gap-2">{showDiscount && <del className="text-xs text-muted">{inr(activePrice.original_price)}</del>}<b className="font-display text-2xl">{painting.category === 'Photography' ? (photographyPrice?.delivered_price_on_request ? 'Delivered price on request' : photographyPrice ? inr(photographyPrice.collector_price) : 'Checking edition price…') : (paintingPrice?.delivered_price_on_request ? 'Delivered price on request' : paintingPrice ? inr(paintingPrice.collector_price) : paintingPriceFailed ? 'Price temporarily unavailable' : 'Checking retail price…')}</b></div></div><span className="pill shrink-0">{painting.category === 'Photography' ? 'Fine-Art Photography' : 'Original Painting'}</span></div>
      {painting.category !== 'Photography' && paintingPrice && !paintingPrice.shipping_included && !paintingPrice.delivered_price_on_request && <p className="mt-1 px-1 text-[9px] leading-4 text-muted">Artwork {inr(paintingPrice.artwork_collector_price ?? (paintingPrice.collector_price - Number(paintingPrice.self_packing_cost || 0)))} · Artist protective packaging {Number(paintingPrice.self_packing_cost || 0) > 0 ? inr(paintingPrice.self_packing_cost) : 'Included'}</p>}
      {showCommerceActions && (painting.category === 'Photography' ? (
        <button disabled={paintingPrice?.delivered_price_on_request} onClick={handleQuickAdd} className="btn-primary mt-3 inline-flex w-full items-center justify-center gap-2 !px-3 !py-3 text-[.56rem]"><ShoppingBag size={14}/> CHOOSE EDITION</button>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={paintingPrice?.delivered_price_on_request} onClick={handleQuickAdd} className="btn-secondary inline-flex items-center justify-center gap-1 !px-2 !py-3 text-[.56rem]"><ShoppingBag size={13}/> Add to Cart</button><button disabled={paintingPrice?.delivered_price_on_request} onClick={handleQuickBuy} className="btn-primary inline-flex items-center justify-center gap-1 !px-2 !py-3 text-[.56rem]">Buy Now <ArrowUpRight size={13}/></button></div>
      ))}
    </div>
  </article>;
}

export default function GalleryClient({ paintings = [], artists = [], galleryError = '', pageMode = 'home', initialCategory = 'All Works', collectionArtistName = '' }) {
  const [cart, setCart] = useState([]);
  const [wishlist, setWishlist] = useState([]);
  const [wishlistMode, setWishlistMode] = useState(false);
  const [savedItemsHydrated, setSavedItemsHydrated] = useState(false);
  const savedItemsRequestRef = useRef(0);
  const savedItemsHydratedRef = useRef(false);
  const savedItemsLoadPromiseRef = useRef(null);
  const savedItemsSaveRevisionRef = useRef(0);
  const savedItemsSaveQueueRef = useRef(Promise.resolve());
  const moveWishlistIdRef = useRef('');
  const [commerceReady, setCommerceReady] = useState(false);
  const [commerceRestricted, setCommerceRestricted] = useState(false);
  const [bundleQuote, setBundleQuote] = useState(null);
  const [bundleQuoteFingerprint, setBundleQuoteFingerprint] = useState('');
  const [internationalRequest, setInternationalRequest] = useState(false);
  const [inclusiveQuote, setInclusiveQuote] = useState(null);
  const [bundlePricingBusy, setBundlePricingBusy] = useState(false);
  const [bundlePricingError, setBundlePricingError] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCouponCode, setAppliedCouponCode] = useState('');
  const [couponFeedback, setCouponFeedback] = useState({ status:'', message:'' });
  const [hostOffers, setHostOffers] = useState([]);
  const [selectedOfferId, setOfferId] = useState('');
  const [priceRefresh, setPriceRefresh] = useState(0);
  const [activeBundleOffers, setActiveBundleOffers] = useState([]);
  const [bundleFilterId, setBundleFilterId] = useState('');
  const [cartUserId, setCartUserId] = useState('');
  const cartOwnerRef = useRef('');
  const [drawer, setDrawer] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailImageIndex, setDetailImageIndex] = useState(0);
  const [presentationChoice, setPresentationChoice] = useState('');
  const [artOAddaPresentationChoice, setArtOAddaPresentationChoice] = useState('unframed');
  const [artOAddaFrameChoice, setArtOAddaFrameChoice] = useState('');
  const [artOAddaFrames, setArtOAddaFrames] = useState([]);
  const [artOAddaRates, setArtOAddaRates] = useState({});
  const [destinationCountry, setDestinationCountry] = useState('IN');
  const [internationalAddress, setInternationalAddress] = useState({ fullName: '', phone: '', address: '', locality: '', city: '', state: '', postalCode: '', country: '' });
  const [zoomedArtwork, setZoomedArtwork] = useState(null);
  const artworkOpen = Boolean(detail);
  useEffect(() => {
    // Keeps the chat launcher from covering the artwork window.
    document.body.classList.toggle('artwork-open', artworkOpen);
    return () => document.body.classList.remove('artwork-open');
  }, [artworkOpen]);
  const [protectedZoom, setProtectedZoom] = useState(false);
  useEffect(() => {
    if (!zoomedArtwork) { setProtectedZoom(false); return undefined; }
    const protect = () => setProtectedZoom(true);
    const reveal = () => setProtectedZoom(false);
    const onKeyDown = (event) => { if (event.key === 'PrintScreen' || event.code === 'PrintScreen') protect(); };
    window.addEventListener('blur', protect);
    window.addEventListener('focus', reveal);
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('blur', protect); window.removeEventListener('focus', reveal); window.removeEventListener('keydown', onKeyDown); };
  }, [zoomedArtwork]);
  const [artOAddaOnly, setArtOAddaOnly] = useState(false);
  const [selectedArtist, setSelectedArtist] = useState('All');
  const [collectionSearch, setCollectionSearch] = useState('');
  const [collectionMinPrice, setCollectionMinPrice] = useState('');
  const [collectionMaxPrice, setCollectionMaxPrice] = useState('');
  const [collectionPricePreset, setCollectionPricePreset] = useState('all');
  const [collectionSort, setCollectionSort] = useState('shuffle');
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(emptyProfile);
  const [gateStep, setGateStep] = useState('');
  const [pendingIntent, setPendingIntent] = useState(null);
  const [rates, setRates] = useState([]);
  const [ratesQuoteFingerprint, setRatesQuoteFingerprint] = useState('');
  const [chosen, setChosen] = useState({});
  const [busy, setBusy] = useState(false);
  const checkoutInFlightRef = useRef(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [detailsFeedback, setDetailsFeedback] = useState({ status: '', message: '' });
  const [ratesFeedback, setRatesFeedback] = useState({ status: '', message: '' });
  const [checkoutFeedback, setCheckoutFeedback] = useState({ status: '', message: '' });
  const [success, setSuccess] = useState(false);
  const [pickupConfirmationDetails, setPickupConfirmationDetails] = useState([]);
  const [loadingSavedAddress, setLoadingSavedAddress] = useState(false);
  const [customerEmail, setCustomerEmail] = useState('');
  const [copyrightConsentAccepted, setCopyrightConsentAccepted] = useState(false);
  const [ratesBusy, setRatesBusy] = useState(false);
  const [addressRefreshVersion, setAddressRefreshVersion] = useState(0);
  const profileRequestRef = useRef(0);

  const canShop = commerceReady && !commerceRestricted;
  useEffect(() => {
    let active = true;
    fetch('/api/public/art-o-adda-frames', { cache: 'no-store' }).then((response) => response.ok ? response.json() : null).then((data) => {
      if (!active || !data) return;
      setArtOAddaFrames(Array.isArray(data.frames) ? data.frames : []);
      setArtOAddaRates(data.rates && typeof data.rates === 'object' ? data.rates : {});
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const availableCart = useMemo(() => cart.filter((item) => item?.is_unavailable !== true), [cart]);
  const selectedHostOffer = hostOffers.find(offer => offer.id === selectedOfferId &&
    availableCart.some(item => offer.qualifying_artwork_ids.includes(item.id)));
  const pendingOffer = selectedHostOffer?.offer_type === 'buy_x_get_y' && !offerProgress(selectedHostOffer, availableCart).cycles;
  const offerId = pendingOffer ? '' : selectedHostOffer?.id || '';
  useEffect(() => {
    if (savedItemsHydrated && !selectedHostOffer) setOfferId('');
  }, [selectedHostOffer, savedItemsHydrated]);

  function openArtworkDetails(item) {
    const options = Array.isArray(item?.presentation_options?.options) ? item.presentation_options.options : [];
    setPresentationChoice(item?.presentation_options?.default_key || options[0]?.key || '');
    setArtOAddaPresentationChoice('unframed');
    setArtOAddaFrameChoice('');
    setDetail(item);
    setDetailImageIndex(0);
    setZoomedArtwork(null);
  }

  useEffect(() => {
    let active = true;
    let requestRevision = 0;

    const refreshCommerceAccess = async () => {
      const revision = ++requestRevision;
      const storedSession = getPortalSession();
      const isArtist = storedSession?.accountType === 'artist'
        || storedSession?.user?.user_metadata?.account_type === 'artist';
      let isHost = false;
      try {
        const response = await fetch('/api/admin/session', { cache: 'no-store', credentials: 'include' });
        const result = await response.json().catch(() => ({}));
        isHost = Boolean(response.ok && result.authenticated);
      } catch {
        isHost = false;
      }
      if (!active || revision !== requestRevision) return;
      const restricted = Boolean(isArtist || isHost);
      setCommerceRestricted(restricted);
      setCommerceReady(true);
      if (restricted) setDrawer(false);
    };

    refreshCommerceAccess();
    const unsubscribe = subscribePortalSession(refreshCommerceAccess);
    window.addEventListener('artiste:admin-session', refreshCommerceAccess);
    window.addEventListener('focus', refreshCommerceAccess);
    return () => {
      active = false;
      requestRevision += 1;
      unsubscribe();
      window.removeEventListener('artiste:admin-session', refreshCommerceAccess);
      window.removeEventListener('focus', refreshCommerceAccess);
    };
  }, []);

  // Public, no-store offer feed powers the homepage intimation, Viewing Room
  // privilege cards and eligible-work badges. Offers are filtered server-side
  // for their ON state and current IST/UTC-safe date window.
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    fetch('/api/cart-bundle-pricing', { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Current curatorial offers are unavailable.');
        return data;
      })
      .then((data) => {
        if (active) setHostOffers(data.hostOffers || []);
        if (active) setActiveBundleOffers(Array.isArray(data.offers) ? data.offers : []);
      })
      .catch(() => { if (active) setActiveBundleOffers([]); });
    return () => { active = false; controller.abort(); };
  }, [priceRefresh]);
  useEffect(() => {
    let last = Date.now();
    function refresh(event) {
      if (event.type === 'storage' && event.key !== 'artiste:prices') return;
      if ((document.hidden && event.type !== 'storage') || (event.type === 'focus' && Date.now() - last < 15000)) return;
      last = Date.now();
      lastAutoRateKeyRef.current = '';
      setPriceRefresh(value => value + 1);
    }
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // Curatorial privilege links carry an offer ID. Wait for the public offer
  // feed before activating the eligible-work filter so the first render does
  // not lose the incoming query parameter.
  useEffect(() => {
    if (pageMode !== 'viewing-room' || typeof window === 'undefined') return;
    const requestedOfferId = new URLSearchParams(window.location.search).get('bundle');
    if (!requestedOfferId) {
      setBundleFilterId('');
      return;
    }
    if (!activeBundleOffers.length) return;
    const requestedOffer = activeBundleOffers.find((offer) => String(offer.id) === String(requestedOfferId));
    if (requestedOffer) {
      setBundleFilterId(String(requestedOffer.id));
      setSelectedArtist('All');
    } else {
      setBundleFilterId('');
    }
  }, [pageMode, activeBundleOffers]);

  const rateRequestRef = useRef(0);
  const lastAutoRateKeyRef = useRef('');
  const sharedArtworkHandledRef = useRef(false);

  useEffect(() => {
    if (sharedArtworkHandledRef.current || typeof window === 'undefined') return;
    const sharedId = new URLSearchParams(window.location.search).get('artwork');
    if (!sharedId) return;
    const match = paintings.find((item) => String(item.id) === String(sharedId));
    if (!match) return;
    sharedArtworkHandledRef.current = true;
    openArtworkDetails(match);
  }, [paintings]);

  function readLocalSavedItems(userId) {
    if (!userId || typeof window === 'undefined') return { cartItems: [], wishlistItems: [] };
    try {
      const savedCart = JSON.parse(window.localStorage.getItem(`artiste_cart_${userId}`) || '[]');
      const savedWishlist = JSON.parse(window.localStorage.getItem(`artiste_wishlist_${userId}`) || '[]');
      return {
        cartItems: Array.isArray(savedCart) ? savedCart : [],
        wishlistItems: Array.isArray(savedWishlist) ? savedWishlist : [],
      };
    } catch {
      return { cartItems: [], wishlistItems: [] };
    }
  }

  function setSavedItemsHydratedState(value) {
    const hydrated = Boolean(value);
    savedItemsHydratedRef.current = hydrated;
    setSavedItemsHydrated(hydrated);
  }

  function syncCartOwner(nextUserId) {
    const userId = String(nextUserId || '').trim();
    const ownerChanged = cartOwnerRef.current !== userId;

    if (!userId) {
      if (ownerChanged) {
        cartOwnerRef.current = '';
        savedItemsRequestRef.current += 1;
        savedItemsSaveRevisionRef.current += 1;
        savedItemsLoadPromiseRef.current = null;
        setCartUserId('');
        setCart([]);
        setWishlist([]);
        setWishlistMode(false);
        setRates([]);
        setRatesQuoteFingerprint('');
        setChosen({});
        setCopyrightConsentAccepted(false);
        setRatesBusy(false);
        lastAutoRateKeyRef.current = '';
      }
      setSavedItemsHydratedState(false);
      return Promise.resolve();
    }

    if (!ownerChanged && savedItemsHydratedRef.current) return Promise.resolve();
    if (!ownerChanged && savedItemsLoadPromiseRef.current) return savedItemsLoadPromiseRef.current;

    cartOwnerRef.current = userId;
    const requestId = ++savedItemsRequestRef.current;
    savedItemsSaveRevisionRef.current += 1;
    savedItemsLoadPromiseRef.current = null;
    setCartUserId(userId);
    setSavedItemsHydratedState(false);
    setRates([]);
    setRatesQuoteFingerprint('');
    setChosen({});
    setCopyrightConsentAccepted(false);
    setRatesBusy(false);
    lastAutoRateKeyRef.current = '';

    const localSaved = readLocalSavedItems(userId);
    setCart(localSaved.cartItems);
    setWishlist(localSaved.wishlistItems);

    const loading = (async () => {
      try {
        const response = await portalFetch('/api/customer/saved-items', { method: 'GET', credentials: 'include', cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Could not load your saved cart and wishlist.');
        if (requestId !== savedItemsRequestRef.current || cartOwnerRef.current !== userId) return;
        const nextCart = data.has_saved_record ? (Array.isArray(data.cart_items) ? data.cart_items : []) : localSaved.cartItems;
        const nextWishlist = data.has_saved_record ? (Array.isArray(data.wishlist_items) ? data.wishlist_items : []) : localSaved.wishlistItems;
        setCart(nextCart);
        setWishlist(nextWishlist);
        try {
          window.localStorage.setItem(`artiste_cart_${userId}`, JSON.stringify(nextCart));
          window.localStorage.setItem(`artiste_wishlist_${userId}`, JSON.stringify(nextWishlist));
        } catch {}
        setSavedItemsHydratedState(true);
      } catch (loadError) {
        if (requestId === savedItemsRequestRef.current && cartOwnerRef.current === userId) {
          setSavedItemsHydratedState(false);
          setError(loadError.message || 'Could not load your saved cart and wishlist.');
        }
      } finally {
        if (requestId === savedItemsRequestRef.current && cartOwnerRef.current === userId) {
          savedItemsLoadPromiseRef.current = null;
        }
      }
    })();
    savedItemsLoadPromiseRef.current = loading;
    return loading;
  }


  useEffect(() => {
    try {
      const supabase = getBrowserSupabase();
      const acceptSession = (value) => {
        if (value?.accountType === 'customer') {
          setSession(value);
          syncCartOwner(value.user?.id);
          return;
        }
        if (value && (!hasEmailOtpSession(value) || value.user?.user_metadata?.account_type === 'artist')) {
          setSession(null);
          syncCartOwner('');
          setTimeout(() => supabase.auth.signOut(), 0);
          return;
        }
        const customerSession = value?.user?.user_metadata?.account_type === 'customer' ? value : null;
        setSession(customerSession);
        syncCartOwner(customerSession?.user?.id || '');
      };
      acceptSession(getPortalSession('customer'));
      supabase.auth.getSession().then(({ data }) => { if (!getPortalSession('customer')) acceptSession(data.session || null); });
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => { if (!getPortalSession('customer')) acceptSession(nextSession); });
      const unsubscribePortal = subscribePortalSession((value) => acceptSession(value?.accountType === 'customer' ? value : null));
      return () => { subscription.unsubscribe(); unsubscribePortal(); };
    } catch (err) { setError(err.message); }
  }, []);

  useEffect(() => {
    if (!canShop) return undefined;
    const openCart = () => {
      setWishlistMode(false);
      setDrawer(true);
      setGateStep('cart');
      refreshSavedItems();
    };
    const openWishlist = () => {
      setWishlistMode(true);
      setDrawer(true);
      setGateStep(cartOwnerRef.current ? 'cart' : 'auth');
      refreshSavedItems();
    };
    window.addEventListener('artiste:open-cart', openCart);
    window.addEventListener('artiste:open-wishlist', openWishlist);
    try {
      if (window.sessionStorage.getItem('artiste:open-cart') === '1') {
        window.sessionStorage.removeItem('artiste:open-cart');
        openCart();
      }
      if (window.sessionStorage.getItem('artiste:open-wishlist') === '1') {
        window.sessionStorage.removeItem('artiste:open-wishlist');
        openWishlist();
      }
    } catch {}
    return () => {
      window.removeEventListener('artiste:open-cart', openCart);
      window.removeEventListener('artiste:open-wishlist', openWishlist);
    };
  }, [canShop]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    async function resumePending() {
      await syncCartOwner(session.user?.id || getPortalSession('customer')?.user?.id);
      let pending;
      try { pending = JSON.parse(localStorage.getItem('artiste_pending_cart') || 'null'); } catch { pending = null; }
      if (!pending?.painting?.id) {
        // syncCartOwner above has already hydrated the signed-in customer's
        // server Cart and Wishlist. Do not issue a second GET here: this effect
        // can run concurrently with an Add-to-Cart click after setSession(),
        // and a stale empty response could overwrite the item just added.
        setGateStep('cart');
        return;
      }
      try {
        if (pending.type === 'wishlist') {
          if (cancelled) return;
          await addPendingArtwork({ painting: pending.painting, type: 'wishlist' });
          return;
        }
        const customerProfile = await fetchCustomerProfile();
        const isComplete = customerProfile.full_name && customerProfile.phone && customerProfile.address && customerProfile.locality && customerProfile.city && customerProfile.state && /^\d{6}$/.test(String(customerProfile.pincode || ''));
        if (cancelled) return;
        if (!isComplete) { window.location.assign('/account/onboarding'); return; }
        await addPendingArtwork({ painting: pending.painting, type: pending.type || 'add' });
      } catch (err) { if (!cancelled) setError(err.message); }
    }
    resumePending();
    return () => { cancelled = true; };
  }, [session]);

  // Load the saved address whenever the basket opens or a Customer session is
  // established/changed. The API accepts the signed portal cookie as well as
  // the Bearer token, so this also works when the HTTP-only cookie is the
  // available credential.
  useEffect(() => {
    if (!drawer && session?.accountType !== 'customer') return;
    fetchCustomerProfile().catch(() => {});
  }, [drawer, session?.access_token]);

  // Browser Back/Forward from My Details can restore this page without a full
  // remount. Refresh the saved profile on return so the basket never relies on
  // stale contact or PIN details.
  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState === 'hidden') return;
      if (drawer || getPortalSession('customer')) {
        fetchCustomerProfile().catch(() => {});
      }
    };
    window.addEventListener('focus', refreshOnReturn);
    window.addEventListener('pageshow', refreshOnReturn);
    window.addEventListener('popstate', refreshOnReturn);
    window.addEventListener('artiste:customer-profile-updated', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => {
      window.removeEventListener('focus', refreshOnReturn);
      window.removeEventListener('pageshow', refreshOnReturn);
      window.removeEventListener('popstate', refreshOnReturn);
      window.removeEventListener('artiste:customer-profile-updated', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [drawer]);

  const creatorRoleById = useMemo(() => new Map(artists.map((creator) => [String(creator.id), creator.creator_role === 'Photographer' ? 'Photographer' : 'Painter'])), [artists]);
  const creatorRoleByName = useMemo(() => new Map(artists.map((creator) => [String(creator.artist_name || '').trim().toLocaleLowerCase(), creator.creator_role === 'Photographer' ? 'Photographer' : 'Painter'])), [artists]);
  const collectionDepartment = pageMode === 'viewing-room'
    ? (['paintings', 'photography', 'all'].includes(String(initialCategory).toLowerCase()) ? String(initialCategory).toLowerCase() : 'all')
    : '';
  const getCreatorRole = (painting) => painting.creator_role || creatorRoleById.get(String(painting.artist_id || '')) ||
    creatorRoleByName.get(String(painting.artist_name || '').trim().toLocaleLowerCase()) ||
    (painting.category === 'Photography' ? 'Photographer' : 'Painter');
  const selectedBundleOffer = activeBundleOffers.find((offer) => String(offer.id) === String(bundleFilterId)) || null;
  const bundleEligibleArtworkIds = useMemo(() => new Set(
    paintings.filter((painting) => activeBundleOffers.some((offer) => bundleArtworkMatches(painting, offer))).map((painting) => String(painting.id)),
  ), [paintings, activeBundleOffers]);
  const categoryFiltered = useMemo(() => {
    if (pageMode === 'photography' || (pageMode === 'viewing-room' && collectionDepartment === 'photography')) {
      return paintings.filter((painting) => painting.category === 'Photography' && getCreatorRole(painting) === 'Photographer');
    }
    if (pageMode === 'viewing-room' && collectionDepartment === 'paintings') {
      return paintings.filter((painting) => painting.category !== 'Photography' && getCreatorRole(painting) !== 'Photographer');
    }
    return paintings;
  }, [paintings, pageMode, collectionDepartment, creatorRoleById, creatorRoleByName]);
  const artistGroups = useMemo(() => {
    const painters = new Set();
    const photographers = new Set();
    categoryFiltered.forEach((painting) => {
      const name = painting.artist_name || (getCreatorRole(painting) === 'Photographer' ? 'Photography Studio' : 'Artist Studio');
      if (getCreatorRole(painting) === 'Photographer') photographers.add(name);
      else painters.add(name);
    });
    return {
      painters: [...painters].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0),
      photographers: [...photographers].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0),
    };
  }, [categoryFiltered, creatorRoleById, creatorRoleByName]);
  const artistOptions = useMemo(() => [
    'All',
    ...Array.from(new Set(categoryFiltered.map((painting) => painting.artist_name || (getCreatorRole(painting) === 'Photographer' ? 'Photography Studio' : 'Artist Studio'))))
      .sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0),
  ], [categoryFiltered, creatorRoleById, creatorRoleByName]);
  const activeArtist = artistOptions.includes(selectedArtist) ? selectedArtist : 'All';
  const visible = useMemo(() => activeArtist === 'All'
    ? categoryFiltered
    : categoryFiltered.filter((painting) => (painting.artist_name || (getCreatorRole(painting) === 'Photographer' ? 'Photography Studio' : 'Artist Studio')) === activeArtist),
  [categoryFiltered, activeArtist, creatorRoleById, creatorRoleByName]);
  const viewingRoomWorks = useMemo(() => {
    if (pageMode !== 'viewing-room') return visible;
    const query = collectionSearch.trim().toLocaleLowerCase();
    const minimum = collectionMinPrice === '' ? null : Number(collectionMinPrice);
    const maximum = collectionMaxPrice === '' ? null : Number(collectionMaxPrice);
    const filtered = visible.filter((painting) => {
      if (artOAddaOnly && String(painting.organization_name || '').trim() !== ART_O_ADDA_NAME) return false;
      if (bundleFilterId && (!selectedBundleOffer || !bundleArtworkMatches(painting, selectedBundleOffer))) return false;
      if (query) {
        const searchText = [painting.title, painting.artist_name, painting.medium, painting.capture_location, painting.series_collection, painting.description, painting.city, painting.state]
          .filter(Boolean).join(' ').toLocaleLowerCase();
        if (!searchText.includes(query)) return false;
      }
      const price = Number(painting.price || 0);
      if (minimum !== null && Number.isFinite(minimum) && price < minimum) return false;
      if (maximum !== null && Number.isFinite(maximum) && price > maximum) return false;
      return true;
    });
    if (collectionSort === 'price-low') filtered.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
    else if (collectionSort === 'price-high') filtered.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
    else if (collectionSort === 'newest') filtered.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    else filtered.sort((a, b) => stableArtworkRank(a.id) - stableArtworkRank(b.id));
    return filtered;
  }, [pageMode, visible, artOAddaOnly, collectionSearch, collectionMinPrice, collectionMaxPrice, collectionSort, bundleFilterId, selectedBundleOffer]);
  const detailPhotos = detail ? [...new Set([detail.image_url, ...(Array.isArray(detail.gallery_images) ? detail.gallery_images : [])].filter(Boolean))] : [];
  useEffect(() => {
    if (!detail || detail.category === 'Photography') return;
    const options = detail.presentation_options?.options || [];
    setPresentationChoice(detail.presentation_options?.default_key || options[0]?.key || '');
  }, [detail?.id]);
  const detailPresentationOptions = Array.isArray(detail?.presentation_options?.options) ? detail.presentation_options.options : [];
  const isArtOAddaDetail = Boolean(detail && detail.category !== 'Photography' && String(detail.organization_name || '') === ART_O_ADDA_NAME);
  const selectedArtOAddaOption = ART_O_ADDA_PRESENTATIONS.find((option) => option.key === artOAddaPresentationChoice) || ART_O_ADDA_PRESENTATIONS[0];
  const selectedArtOAddaFrame = artOAddaFrames.find((frame) => String(frame.id) === String(artOAddaFrameChoice)) || null;
  const selectedArtOAddaAddOn = isArtOAddaDetail ? artOAddaOptionPrice(artOAddaRates, artOAddaSizeKey(detail), selectedArtOAddaOption.key) : 0;
  const selectedPresentation = isArtOAddaDetail ? null : (detailPresentationOptions.find((option) => option.key === presentationChoice)
    || detailPresentationOptions.find((option) => option.key === detail?.presentation_options?.default_key)
    || detailPresentationOptions[0]
    || null);
  const selectedPresentationQuote = (!selectedPresentation || detail?.public_price?.presentation_key === selectedPresentation.key) && detail?.public_price
    ? detail.public_price
    : null;
  const inclusiveDetail = detail?.public_price?.shipping_included || detail?.public_price?.delivered_price_on_request;
  const waitingForSelection = inclusiveDetail && (!selectedPresentationQuote ||
    (isArtOAddaDetail && selectedPresentationQuote.art_o_adda_presentation_key !== selectedArtOAddaOption.key));
  const selectedPresentationPacking = Number(selectedPresentationQuote?.self_packing_cost ?? detail?.presentation_options?.self_packing_cost ?? 0);
  const selectedPresentationArtworkPrice = Number(selectedPresentationQuote?.artwork_collector_price ?? selectedPresentation?.price ?? detail?.public_price?.collector_price ?? detail?.price ?? 0) + (selectedPresentationQuote?.art_o_adda_presentation_key ? 0 : selectedArtOAddaAddOn);
  const selectedPresentationPrice = selectedPresentationQuote?.shipping_included ? selectedPresentationQuote.collector_price : isArtOAddaDetail ? selectedPresentationArtworkPrice + selectedPresentationPacking : Number(selectedPresentationQuote?.collector_price ?? (selectedPresentationArtworkPrice + selectedPresentationPacking));
  const selectedPainterItem = isArtOAddaDetail && detail ? {
    ...detail,
    presentation_key: selectedArtOAddaOption.framed ? 'framed' : 'unframed',
    presentation_label: selectedArtOAddaOption.label,
    art_o_adda_presentation_key: selectedArtOAddaOption.key,
    art_o_adda_presentation_label: selectedArtOAddaOption.label,
    art_o_adda_frame_id: selectedArtOAddaFrame?.id || '',
    art_o_adda_frame_name: selectedArtOAddaFrame?.name || '',
    art_o_adda_frame_finish: selectedArtOAddaFrame?.finish || '',
    art_o_adda_frame_color: selectedArtOAddaFrame?.color || '',
    art_o_adda_frame_image_url: selectedArtOAddaFrame?.image_url || '',
    framed_status: selectedArtOAddaOption.framed ? 'Framed' : 'Unframed',
    delivery_format: selectedArtOAddaOption.framed ? 'Framed Artwork (Canvas or Paper, Ready to Hang)' : 'Rolled / Unframed Original Artwork',
    artwork_price: selectedPresentationArtworkPrice, self_packing_cost: selectedPresentationPacking, price: selectedPresentationPrice,
  } : (detail && selectedPresentation ? {
    ...detail, presentation_key: selectedPresentation.key, presentation_label: selectedPresentation.label, framed_status: selectedPresentation.framed_status,
    delivery_format: selectedPresentation.delivery_format, delivery_format_other: selectedPresentation.delivery_format_other || '',
    artwork_price: selectedPresentationArtworkPrice, self_packing_cost: selectedPresentationPacking, price: selectedPresentationPrice,
  } : detail);
  useEffect(() => {
    if (!detail || detail.category === 'Photography' || (isArtOAddaDetail && !(detail.public_price?.shipping_included || detail.public_price?.delivered_price_on_request))) return undefined;
    let active = true;
    const key = presentationChoice || detail.presentation_options?.default_key || '';
    const query = new URLSearchParams({ paintingId: String(detail.id) });
    if (isArtOAddaDetail) query.set('collectivePresentation', selectedArtOAddaOption.key);
    if (key) query.set('presentationKey', key);
    fetch(`/api/artwork-prices?${query.toString()}`, { cache: 'no-store' })
      .then(async (response) => response.ok ? response.json() : null)
      .then((data) => { if (active && (data?.collector_price != null || data?.delivered_price_on_request)) setDetail((current) => current?.id === detail.id ? { ...current, public_price: data } : current); })
      .catch(() => {});
    return () => { active = false; };
  }, [detail?.id, detail?.category, presentationChoice, artOAddaPresentationChoice, isArtOAddaDetail, priceRefresh]);
  useEffect(() => {
    if (!savedItemsHydrated || !availableCart.length) {
      setBundleQuote(null);
      setBundleQuoteFingerprint('');
      setBundlePricingError('');
      setBundlePricingBusy(false);
      return undefined;
    }
    const controller = new AbortController();
    const requestFingerprint = photographySelectionFingerprint(availableCart, appliedCouponCode) + offerId;
    setBundlePricingError('');
    setBundlePricingBusy(true);
    fetch('/api/cart-bundle-pricing', {
      method: 'POST', cache: 'no-store', signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ offerId, coupon_code: appliedCouponCode, destinationCountry, items: availableCart.map((item) => ({ paintingId: item.id, quantity: Number(item.quantity || 1), edition_grade: Number(item.edition_grade || 1), edition_size_option: item.edition_size_option || '', edition_size: item.edition_size || '', photography_substrate_key: item.photography_substrate_key || '', photography_presentation_format: item.photography_presentation_format || '', presentation_key: item.presentation_key || '', art_o_adda_presentation_key: item.art_o_adda_presentation_key || '' })) }),
    }).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!controller.signal.aborted) setInternationalRequest(Boolean(data.quoteRequired));
      if (!response.ok) throw new Error(data.error || 'Current cart offers are temporarily unavailable.');
      if (!controller.signal.aborted) {
        setBundleQuote(data);
        setBundleQuoteFingerprint(requestFingerprint);
        setCouponFeedback(data.coupon ? { status:'success', message:`${data.coupon.code} applied to ${data.coupon.eligible_count} eligible item(s). Savings ${inr(data.coupon.discount_amount)}.` } : { status:'', message:'' });
      }
    }).catch((quoteError) => {
      if (!controller.signal.aborted) {
        setBundleQuote(null);
        setBundleQuoteFingerprint('');
        setBundlePricingError(quoteError.message || 'Current cart offers are temporarily unavailable.');
        if (appliedCouponCode) setCouponFeedback({ status:'error', message:quoteError.message || 'Coupon could not be applied.' });
      }
    }).finally(() => { if (!controller.signal.aborted) setBundlePricingBusy(false); });
    return () => controller.abort();
  }, [availableCart, appliedCouponCode, offerId, savedItemsHydrated, destinationCountry, priceRefresh]);
  const rawBundleQuoteItems = bundleQuote?.items || {};
  const currentCartPricingFingerprint = photographySelectionFingerprint(availableCart, appliedCouponCode) + offerId;
  const cartPricingReady = savedItemsHydrated && availableCart.length > 0 && Boolean(bundleQuote && bundleQuoteFingerprint === currentCartPricingFingerprint && !bundlePricingBusy && !bundlePricingError && availableCart.every((item) => rawBundleQuoteItems[String(item.id)]));
  const bundleQuoteItems = cartPricingReady ? rawBundleQuoteItems : {};
  const bundleProgress = cartPricingReady && Array.isArray(bundleQuote?.bundle_progress) ? bundleQuote.bundle_progress : [];
  const bundleUnlockProgress = bundleProgress
    .filter((offer) => Number(offer.remaining_quantity) > 0 && Number(offer.current_quantity) > 0)
    .sort((a, b) => Number(a.remaining_quantity) - Number(b.remaining_quantity))[0] || null;
  const bundleAppliedOffer = bundleProgress.find((offer) => offer.applied && Object.values(bundleQuoteItems).some((item) => item.bundle_discount_offer_id === offer.id && Number(item.bundle_discount_amount || 0) > 0)) || null;
  const currentDeliveryQuoteFingerprint = deliveryQuoteFingerprint(availableCart, profile, addressRefreshVersion, destinationCountry, internationalAddress) + appliedCouponCode + offerId;
  const ratesReady = (Boolean(inclusiveQuote) || rates.length > 0) && ratesQuoteFingerprint === currentDeliveryQuoteFingerprint && !ratesBusy && rates.every((group) => chosen[group.groupKey]);
  const subtotal = cartPricingReady ? Number(bundleQuote.subtotal) : null;
  const shippingTotal = ratesReady ? rates.reduce((sum, group) => sum + Number(chosen[group.groupKey]?.rate || 0), 0) : null;
  // Painting MRP includes the Artist's protective packaging. Photography
  // MRP continues to include print preparation and packaging. Only live
  // courier shipping is added separately at checkout.
  const packingTotal = 0;
  const hasPhotographyItems = availableCart.some((item) => item.category === 'Photography' || item.creator_role === 'Photographer' || item.print_lab_managed === true);
  const hasPaintingItems = availableCart.some((item) => item.category !== 'Photography' && item.creator_role !== 'Photographer' && item.print_lab_managed !== true);
  const paintingArtworkSubtotal = cartPricingReady ? availableCart.reduce((sum, item) => {
    const quoted = bundleQuoteItems[String(item.id)];
    return sum + (hasPaintingItems && item.category !== 'Photography' && item.creator_role !== 'Photographer' && item.print_lab_managed !== true ? Number(quoted?.artwork_price || 0) : 0);
  }, 0) : null;
  const paintingPackingSubtotal = cartPricingReady ? availableCart.reduce((sum, item) => {
    const quoted = bundleQuoteItems[String(item.id)];
    return sum + (hasPaintingItems && item.category !== 'Photography' && item.creator_role !== 'Photographer' && item.print_lab_managed !== true ? Number(quoted?.packing_charge || 0) : 0);
  }, 0) : null;
  const photographyMrpSubtotal = cartPricingReady ? availableCart.reduce((sum, item) => {
    const quoted = bundleQuoteItems[String(item.id)];
    return sum + (item.category === 'Photography' || item.creator_role === 'Photographer' || item.print_lab_managed === true ? Number(quoted?.total_mrp ?? quoted?.price ?? 0) : 0);
  }, 0) : null;
  const locationExtra = ratesReady ? Number(inclusiveQuote?.location_extra || 0) : 0;
  const fasterSelected = ratesReady && inclusiveQuote?.faster_selected === true;
  const verifiedLocationTotal = locationExtra === 0 || Math.round(inclusiveQuote.customer_total * 100) ===
    Math.round(subtotal * 100) + Math.round(locationExtra * 100);
  const total = verifiedLocationTotal && subtotal !== null && shippingTotal !== null
    ? (fasterSelected || locationExtra > 0 ? inclusiveQuote.customer_total : subtotal + shippingTotal) : null;
  useEffect(() => {
    if (!cartUserId || cartOwnerRef.current !== cartUserId || !savedItemsHydrated) return;
    const savedCart = cart;
    const savedWishlist = wishlist;
    try {
      window.localStorage.setItem(`artiste_cart_${cartUserId}`, JSON.stringify(savedCart));
      window.localStorage.setItem(`artiste_wishlist_${cartUserId}`, JSON.stringify(savedWishlist));
    } catch {}
    window.dispatchEvent(new CustomEvent('artiste:cart-count', {
      detail: { count: savedCart.length, userId: cartUserId },
    }));
    window.dispatchEvent(new CustomEvent('artiste:saved-items-count', {
      detail: { cartCount: savedCart.length, wishlistCount: savedWishlist.length, userId: cartUserId },
    }));

    const saveRevision = ++savedItemsSaveRevisionRef.current;
    const payload = JSON.stringify({ cart_items: savedCart, wishlist_items: savedWishlist });
    savedItemsSaveQueueRef.current = savedItemsSaveQueueRef.current
      .catch(() => {})
      .then(async () => {
        if (saveRevision !== savedItemsSaveRevisionRef.current || cartOwnerRef.current !== cartUserId) return;
        const response = await portalFetch('/api/customer/saved-items', {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Could not synchronize your cart and wishlist.');
        if (saveRevision !== savedItemsSaveRevisionRef.current || cartOwnerRef.current !== cartUserId) return;
        const mergeAvailability = (current, refreshed) => {
          const byId = new Map((Array.isArray(refreshed) ? refreshed : []).map((item) => [String(item.id), item]));
          let changed = false;
          const next = current.map((item) => {
            const latest = byId.get(String(item.id));
            if (!latest) return item;
            const isUnavailable = Boolean(latest.is_unavailable);
            const messageText = latest.availability_message || '';
            const reason = latest.availability_reason || '';
            if (item.is_unavailable === isUnavailable && (item.availability_message || '') === messageText && (item.availability_reason || '') === reason) return item;
            changed = true;
            return { ...item, is_unavailable: isUnavailable, availability_message: messageText, availability_reason: reason };
          });
          return changed ? next : current;
        };
        setCart((current) => mergeAvailability(current, data.cart_items));
        setWishlist((current) => mergeAvailability(current, data.wishlist_items));
      })
      .catch((saveError) => {
        if (saveRevision === savedItemsSaveRevisionRef.current && cartOwnerRef.current === cartUserId) {
          setError(saveError.message || 'Could not save your cart and wishlist.');
        }
      });
  }, [cart, wishlist, cartUserId, savedItemsHydrated]);

  async function refreshSavedItems() {
    const userId = String(cartOwnerRef.current || '').trim();
    if (!userId) return;
    setSavedItemsHydratedState(false);
    await savedItemsSaveQueueRef.current.catch(() => {});
    const requestId = ++savedItemsRequestRef.current;
    try {
      const response = await portalFetch('/api/customer/saved-items', { method: 'GET', credentials: 'include', cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not refresh live Cart / Wishlist availability.');
      if (requestId !== savedItemsRequestRef.current || cartOwnerRef.current !== userId) return;
      const localSaved = readLocalSavedItems(userId);
      const freshCart = data.has_saved_record ? (Array.isArray(data.cart_items) ? data.cart_items : []) : localSaved.cartItems;
      const freshWishlist = data.has_saved_record ? (Array.isArray(data.wishlist_items) ? data.wishlist_items : []) : localSaved.wishlistItems;
      setCart(freshCart);
      setWishlist(freshWishlist);
      setSavedItemsHydratedState(true);
      try {
        window.localStorage.setItem(`artiste_cart_${userId}`, JSON.stringify(freshCart));
        window.localStorage.setItem(`artiste_wishlist_${userId}`, JSON.stringify(freshWishlist));
      } catch {}
    } catch (refreshError) {
      if (requestId === savedItemsRequestRef.current && cartOwnerRef.current === userId) {
        setSavedItemsHydratedState(false);
        setError(refreshError.message || 'Could not refresh saved items.');
      }
    }
  }


  async function fetchCustomerProfile() {
    const requestId = ++profileRequestRef.current;
    setLoadingSavedAddress(true);
    try {
      const response = await portalFetch('/api/account/profile', {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load Customer details.');
      const verifiedUserId = String(data.userId || data.user?.id || '');
      if (verifiedUserId) await syncCartOwner(verifiedUserId);
      const source = data.profile && typeof data.profile === 'object' ? data.profile : data;
      const next = {
        full_name: String(source.full_name ?? data.full_name ?? ''),
        phone: String(source.phone ?? data.phone ?? ''),
        address: String(source.address ?? data.address ?? ''),
        landmark: String(source.landmark ?? data.landmark ?? ''),
        locality: String(source.locality ?? data.locality ?? ''),
        city: String(source.city ?? data.city ?? ''),
        state: String(source.state ?? data.state ?? ''),
        pincode: String(source.pincode ?? data.pincode ?? '').replace(/\D/g, '').slice(0, 6),
      };
      if (requestId === profileRequestRef.current) {
        setProfile(next);
        setCustomerEmail(String(data.email || data.user?.email || ''));
        setAddressRefreshVersion((value) => value + 1);
      }
      return next;
    } finally {
      if (requestId === profileRequestRef.current) setLoadingSavedAddress(false);
    }
  }

  async function refreshSavedAddress() {
  }

  async function addPendingArtwork(intent) {
    if (!intent?.painting || intent.painting.is_unavailable === true) return;
    if (intent.type !== 'wishlist' && (intent.painting.public_price?.shipping_included || intent.painting.public_price?.delivered_price_on_request)) {
      const response = await fetch('/api/cart-bundle-pricing', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ ...intent.painting, paintingId: intent.painting.id }] }) });
      const quote = await response.json();
      if (!response.ok || !quote.items?.[intent.painting.id]) { setError(quote.error || 'Delivered price on request'); return; }
    }
    const currentSession = getPortalSession('customer') || session;
    const ownerId = String(currentSession?.user?.id || cartOwnerRef.current || '').trim();
    if (!ownerId) { setError('Sign in as a Customer to save your Cart and Wishlist.'); return; }
    await syncCartOwner(ownerId);
    if (!savedItemsHydratedRef.current || cartOwnerRef.current !== ownerId) { setError('Your saved Cart and Wishlist could not be refreshed. Please try again.'); return; }
    try { localStorage.removeItem('artiste_pending_cart'); } catch {}
    if (intent.type === 'wishlist') {
      setWishlist((current) => replaceCartSelection(current, intent.painting));
      setWishlistMode(true);
    } else {
      setWishlistMode(false);
      if (intent.type === 'buy') setCart([intent.painting]);
      else setCart((current) => replaceCartSelection(current, intent.painting));
      if (moveWishlistIdRef.current && moveWishlistIdRef.current === String(intent.painting.id)) {
        setWishlist((current) => current.filter((item) => String(item.id) !== moveWishlistIdRef.current));
        moveWishlistIdRef.current = '';
      }
    }
    lastAutoRateKeyRef.current = '';
    rateRequestRef.current += 1;
    setRates([]); setRatesQuoteFingerprint(''); setRatesBusy(false); setChosen({}); setCopyrightConsentAccepted(false); setSuccess(false); setMessage(''); setDrawer(true); setGateStep('cart'); setPendingIntent(null);
  }

  function toggleWishlist(painting) {
    if (!painting?.id || painting.is_unavailable === true) return;
    const alreadySaved = wishlist.some((item) => String(item.id) === String(painting.id));
    if (alreadySaved) {
      removeFromWishlist(painting.id);
      return;
    }
    startWishlistIntent(painting).catch((intentError) => setError(intentError.message || 'Could not save this work to your Wishlist.'));
  }

  async function startWishlistIntent(painting) {
    if (!painting?.id || painting.is_unavailable === true) return;
    const wishlistItem = {
      ...painting,
      ...(painting.category === 'Photography' || painting.creator_role === 'Photographer'
        ? (painting.edition_grade ? { edition_grade: Number(painting.edition_grade) } : {})
        : {}),
    };
    setDrawer(true);
    setWishlistMode(true);
    setGateStep('auth');
    setError('');
    setMessage('');
    setPendingIntent({ painting: wishlistItem, type: 'wishlist' });

    const currentSession = getPortalSession('customer') || session;
    if (currentSession?.accountType === 'customer' && currentSession.user?.id) {
      setSession(currentSession);
      await syncCartOwner(currentSession.user.id);
      await addPendingArtwork({ painting: wishlistItem, type: 'wishlist' });
      return;
    }

    try {
      // This also recognizes a valid signed portal cookie on another tab/device.
      await fetchCustomerProfile();
      if (cartOwnerRef.current) {
        await addPendingArtwork({ painting: wishlistItem, type: 'wishlist' });
        return;
      }
    } catch {
      // Continue to the Customer verification screen.
    }
    try { localStorage.setItem('artiste_pending_cart', JSON.stringify({ painting: wishlistItem, type: 'wishlist' })); } catch {}
    setGateStep('auth');
  }

  async function startCartIntent(painting, type) {
    if (!painting?.id || painting.is_unavailable === true) return;
    setDrawer(true); setError(''); setMessage(''); setRates([]); setChosen({}); setSuccess(false);
    setPendingIntent({ painting, type });
    let currentSession = getPortalSession('customer') || session;
    if (currentSession?.accountType === 'customer') {
      setSession(currentSession);
      await syncCartOwner(currentSession.user?.id);
      await addPendingArtwork({ painting, type });
      return;
    }
    if (currentSession && currentSession.accountType !== 'customer' && !hasEmailOtpSession(currentSession)) {
      await getBrowserSupabase().auth.signOut();
      currentSession = null;
      setSession(null);
    }
    if (!currentSession) currentSession = getPortalSession('customer');
    if (!currentSession) {
      try {
        const { data } = await getBrowserSupabase().auth.getSession();
        currentSession = data.session && hasEmailOtpSession(data.session) ? data.session : null;
        if (data.session && !currentSession) await getBrowserSupabase().auth.signOut();
        if (currentSession) setSession(currentSession);
      } catch { currentSession = null; }
    }
    if (!currentSession) {
      // A signed HTTP-only portal cookie is also a valid Customer session,
      // even when this tab no longer has the matching local session object.
      try {
        const cookieProfile = await fetchCustomerProfile();
        const isComplete = cookieProfile.full_name && cookieProfile.phone && cookieProfile.address && cookieProfile.locality && cookieProfile.city && cookieProfile.state && /^\d{6}$/.test(String(cookieProfile.pincode || ''));
        if (isComplete) {
          await addPendingArtwork({ painting, type });
          return;
        }
        setProfile(cookieProfile);
        setGateStep('details');
        return;
      } catch {
        // No authenticated Customer cookie: retain the normal OTP gate.
      }
      try { localStorage.setItem('artiste_pending_cart', JSON.stringify({ painting, type })); } catch {}
      setGateStep('auth'); return;
    }
    try {
      const customerProfile = await fetchCustomerProfile();
      const isComplete = customerProfile.full_name && customerProfile.phone && customerProfile.address && customerProfile.locality && customerProfile.city && customerProfile.state && /^\d{6}$/.test(String(customerProfile.pincode || ''));
      if (isComplete) await addPendingArtwork({ painting, type });
      else { try { localStorage.setItem('artiste_pending_cart', JSON.stringify({ painting, type })); } catch {} window.location.assign('/account/onboarding'); }
    } catch (err) { setError(err.message); setGateStep('details'); }
  }

  async function onCustomerVerified(newSession) {
    setSession(newSession);
    await syncCartOwner(newSession?.user?.id);
    if (!pendingIntent) {
      setGateStep('cart');
      return;
    }
    if (pendingIntent.type === 'wishlist') {
      await addPendingArtwork(pendingIntent);
      return;
    }
    try {
      const customerProfile = await fetchCustomerProfile();
      const isComplete = customerProfile.full_name && customerProfile.phone && customerProfile.address && customerProfile.locality && customerProfile.city && customerProfile.state && /^\d{6}$/.test(String(customerProfile.pincode || ''));
      if (isComplete) await addPendingArtwork(pendingIntent);
      else setGateStep('details');
    } catch (err) { setError(err.message); setGateStep('details'); }
  }

  async function saveCustomerDetails(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage(''); setDetailsFeedback({ status: 'loading', message: 'Saving customer details…' });
    try {
      const response = await fetch('/api/account', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(profile) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save shipping details.');
      setProfile({ ...emptyProfile, ...data.profile });
      setMessage('Shipping details saved. Your basket is ready.');
      setDetailsFeedback({ status: 'success', message: 'Shipping details saved successfully.' });
      await addPendingArtwork(pendingIntent);
    } catch (err) { setError(err.message); setDetailsFeedback({ status: 'error', message: err.message || 'Could not save shipping details.' }); }
    finally { setBusy(false); }
  }

  function updateProfile(patch) {
    const normalizedPatch = patch.pincode !== undefined
      ? { ...patch, pincode: String(patch.pincode || '').replace(/\D/g, '').slice(0, 6) }
      : patch;
    setProfile((current) => ({ ...current, ...normalizedPatch }));
    if (patch.pincode !== undefined || patch.city !== undefined || patch.state !== undefined) {
      lastAutoRateKeyRef.current = '';
      rateRequestRef.current += 1;
      setRates([]);
      setRatesQuoteFingerprint('');
      setChosen({});
      setRatesBusy(false);
    }
  }
  function removeFromWishlist(id) {
    setWishlist((current) => current.filter((item) => String(item.id) !== String(id)));
  }

  function moveWishlistToCart(item) {
    if (!item?.id || item.is_unavailable === true) return;
    const isPhotography = item.category === 'Photography' || item.creator_role === 'Photographer';
    const hasSelectedEdition = Boolean(item.edition_size || item.edition_size_option || item.photography_substrate_key || item.photography_presentation_format);
    if (isPhotography && !hasSelectedEdition) {
      moveWishlistIdRef.current = String(item.id);
      setDrawer(false);
      openArtworkDetails(paintings.find((painting) => String(painting.id) === String(item.id)) || item);
      return;
    }
    setWishlistMode(false);
    setGateStep('cart');
    setDrawer(true);
    setCart((current) => replaceCartSelection(current, item));
    removeFromWishlist(item.id);
    setCopyrightConsentAccepted(false);
    lastAutoRateKeyRef.current = '';
    rateRequestRef.current += 1;
    setRates([]);
    setRatesQuoteFingerprint('');
    setChosen({});
    setRatesBusy(false);
  }

  function removeItem(id) {
    lastAutoRateKeyRef.current = '';
    rateRequestRef.current += 1;
    setCart((current) => current.filter((p) => String(p.id) !== String(id)));
    setCopyrightConsentAccepted(false);
    setRates([]);
    setRatesQuoteFingerprint('');
    setChosen({});
    setRatesBusy(false);
  }

  async function fetchRates(event, faster = false) {
    event?.preventDefault();
    const deliveryPincode = String(profile.pincode || '').trim();
    if (destinationCountry === 'IN' && !/^\d{6}$/.test(deliveryPincode)) {
      setRatesFeedback({ status: 'error', message: 'Enter a valid 6-digit delivery PIN code.' });
      setRates([]); setRatesQuoteFingerprint(''); setChosen({}); setError('Enter a valid 6-digit delivery PIN code.'); return;
    }
    if (destinationCountry !== 'IN' && (!internationalAddress.country.trim() || !internationalAddress.address.trim() || !internationalAddress.city.trim() || !internationalAddress.postalCode.trim() || !internationalAddress.phone.trim())) {
      setRatesFeedback({ status: 'error', message: 'Complete the international delivery address before calculating export rates.' });
      setRates([]); setRatesQuoteFingerprint(''); setChosen({}); return;
    }
    if (!savedItemsHydrated || !availableCart.length) {
      setRates([]);
      setRatesQuoteFingerprint('');
      setChosen({});
      return;
    }
    const requestId = ++rateRequestRef.current;
    const requestQuoteFingerprint = deliveryQuoteFingerprint(availableCart, profile, addressRefreshVersion, destinationCountry, internationalAddress) + appliedCouponCode + offerId;
    const requestedItems = availableCart.map((p) => ({ paintingId: p.id, quantity: Number(p.quantity || 1), archival_print_requested: false, edition_grade: Number(p.edition_grade || 1), edition_size_option: p.edition_size_option || '', edition_size: p.edition_size || '', photography_substrate_key: p.photography_substrate_key || '', photography_presentation_format: p.photography_presentation_format || '', presentation_key: p.presentation_key || '', frame_finish_id: p.frame_finish_id || '', frame_catalogue_category: p.frame_catalogue_category || '', frame_finish_image_url: p.frame_finish_image_url || '', frame_finish_name: p.frame_finish_name || '', frame_finish_color: p.frame_finish_color || '', art_o_adda_presentation_key: p.art_o_adda_presentation_key || '', art_o_adda_frame_id: p.art_o_adda_frame_id || '', art_o_adda_frame_name: p.art_o_adda_frame_name || '', art_o_adda_frame_image_url: p.art_o_adda_frame_image_url || '' }));
    setError('');
    setMessage('');
    // Never leave an older quote selectable while a fresh PIN/package quote is loading.
    setRates([]);
    setRatesQuoteFingerprint('');
    setChosen({});
    setInclusiveQuote(null);
    setRatesFeedback({ status: 'loading', message: 'Checking delivery availability…' });
    setRatesBusy(true);
    try {
      const response = await portalFetch(faster ? '/api/faster-delivery' : '/api/shipping-rates', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(faster ? { action: 'inclusive_quote' } : {}), items: requestedItems, offerId, coupon_code: appliedCouponCode, deliveryPincode, deliveryCity: profile.city, deliveryState: profile.state, destinationCountry, internationalAddress }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not fetch courier rates.');
      if (data.shipping_included && data.token) {
        if (requestId !== rateRequestRef.current) return;
        setRates([]);
        setChosen({});
        if (faster && (!data.faster_selected || Math.round(data.customer_total * 100) !==
            Math.round(subtotal * 100) + Math.round(data.faster_extra * 100))) {
          throw new Error('The price changed. Please refresh your basket.');
        }
        setInclusiveQuote(data);
        setRatesQuoteFingerprint(requestQuoteFingerprint);
        setRatesFeedback({ status: 'success', message: data.location_extra || data.express_only ? '' : faster ? 'Express delivery selected' : destinationCountry === 'IN' ? 'Free Insured Shipping Across India' : 'Insured international delivery is included in the displayed price.' });
        return;
      }
      if (!data.groups?.length || data.groups.some((group) => !group.couriers?.length)) throw new Error('No courier service is available for one or more Artist pickup locations.');
      if (requestId !== rateRequestRef.current) return;
      setRates(data.groups);
      setRatesQuoteFingerprint(requestQuoteFingerprint);
      setChosen(Object.fromEntries(data.groups.map((group) => [group.groupKey, group.couriers[0] || null])));
      const rateMessage = data.international ? `International export rate is ready. Flat zone courier rate · DDU customs.` : `Live delivery options are ready for ${data.groups.length} dispatch location(s). The lowest-priced available courier is selected automatically.`;
      setMessage(rateMessage);
      setRatesFeedback({ status: 'success', message: rateMessage });
    } catch (err) {
      if (faster && requestId === rateRequestRef.current) {
        setInclusiveQuote(inclusiveQuote);
        setRatesQuoteFingerprint(requestQuoteFingerprint);
        setError(err.message);
        setRatesFeedback({ status: 'error', message: 'Standard delivery remains selected.' });
        return;
      }
      if (requestId === rateRequestRef.current) { lastAutoRateKeyRef.current = ''; setError(err.message); setRatesFeedback({ status: 'error', message: err.message || 'Could not fetch courier rates.' }); }
    } finally {
      if (requestId === rateRequestRef.current) setRatesBusy(false);
    }
  }

  // Quote as soon as a saved or manually entered PIN becomes valid. The key
  // prevents rerenders from sending duplicate Shiprocket requests.
  useEffect(() => {
    if (!drawer || gateStep !== 'cart' || wishlistMode || !savedItemsHydrated || !availableCart.length) return;
    if (destinationCountry === 'IN' && !/^\d{6}$/.test(String(profile.pincode || ''))) return;
    if (destinationCountry !== 'IN' && (!internationalAddress.country.trim() || !internationalAddress.address.trim() || !internationalAddress.city.trim() || !internationalAddress.postalCode.trim() || !internationalAddress.phone.trim())) return;
    const quoteKey = deliveryQuoteFingerprint(availableCart, profile, addressRefreshVersion, destinationCountry, internationalAddress) + appliedCouponCode + offerId;
    if (lastAutoRateKeyRef.current === quoteKey) return;
    lastAutoRateKeyRef.current = quoteKey;
    fetchRates();
  }, [drawer, gateStep, wishlistMode, savedItemsHydrated, availableCart, offerId, appliedCouponCode, profile.pincode, profile.city, profile.state, addressRefreshVersion, destinationCountry, internationalAddress, priceRefresh]);

  async function checkout() {
    if (checkoutInFlightRef.current) return;
    setError('');
    setCheckoutFeedback({ status: 'loading', message: 'Preparing secure Razorpay checkout…' });
    if (!copyrightConsentAccepted) {
      setError('Please accept the Collector Copyright & Personal Acquisition Consent before proceeding to Razorpay.');
      setCheckoutFeedback({ status: 'error', message: 'Please accept the Collector Copyright & Personal Acquisition Consent before proceeding to Razorpay.' });
      return;
    }
    setBusy(true);
    checkoutInFlightRef.current = true;
    try {
      if (!savedItemsHydrated || !availableCart.length) throw new Error('Your Cart has no available works to purchase. Remove sold or unavailable works before proceeding to payment.');
      if (!cartPricingReady || bundlePricingBusy || bundlePricingError || !Number.isFinite(Number(subtotal))) throw new Error('The current artwork prices have not finished verifying. Please refresh the cart total before paying.');
      if (destinationCountry !== 'IN' && (!internationalAddress.country.trim() || !internationalAddress.address.trim() || !internationalAddress.city.trim() || !internationalAddress.postalCode.trim() || !internationalAddress.phone.trim())) throw new Error('Complete the international delivery address before checkout.');
      if (pendingOffer) throw new Error('Complete or remove the selected offer.');
      if (!ratesReady || (!inclusiveQuote && !rates.length) || rates.some((group) => !chosen[group.groupKey])) throw new Error('Delivery prices are not current for this basket and destination. Please wait for the delivery check to finish.');
      const headers = { 'Content-Type': 'application/json' };
      const couriers = rates.map((group) => ({
        groupKey: group.groupKey,
        courierId: chosen[group.groupKey].courier_company_id,
        courierName: chosen[group.groupKey].courier_name,
        quotedRate: chosen[group.groupKey].rate,
        artistId: group.artistId || null,
        artistName: group.artistName || '',
        pickupPincode: group.pickupPincode || '',
        pickupLocation: group.pickupLocation || '',
        printLabManaged: Boolean(group.printLabManaged ?? (group.dispatchType === 'photography')),
        dispatchType: group.dispatchType || '',
      }));
      const response = await portalFetch(fasterSelected ? '/api/faster-delivery' : '/api/create-order', { method: 'POST', credentials: 'include', headers, body: JSON.stringify({ items: availableCart.map((p) => ({ paintingId: p.id, quantity: Number(p.quantity || 1), archival_print_requested: false, edition_grade: Number(p.edition_grade || 1), edition_size_option: p.edition_size_option || '', edition_size: p.edition_size || '', photography_substrate_key: p.photography_substrate_key || '', photography_presentation_format: p.photography_presentation_format || '', presentation_key: p.presentation_key || '', frame_finish_id: p.frame_finish_id || '', frame_catalogue_category: p.frame_catalogue_category || '', frame_finish_image_url: p.frame_finish_image_url || '', frame_finish_name: p.frame_finish_name || '', frame_finish_color: p.frame_finish_color || '', art_o_adda_presentation_key: p.art_o_adda_presentation_key || '', art_o_adda_frame_id: p.art_o_adda_frame_id || '', art_o_adda_frame_name: p.art_o_adda_frame_name || '', art_o_adda_frame_finish: p.art_o_adda_frame_finish || '', art_o_adda_frame_color: p.art_o_adda_frame_color || '', art_o_adda_frame_image_url: p.art_o_adda_frame_image_url || '' })), offerId, coupon_code: appliedCouponCode, destinationCountry, internationalAddress, deliveryPincode: destinationCountry === 'IN' ? profile.pincode : internationalAddress.postalCode, couriers, pricingToken: inclusiveQuote?.token, expectedTotals: { artworkSubtotal: fasterSelected || locationExtra > 0 ? total : subtotal, shippingTotal, packingTotal, totalPayable: total }, copyrightConsent: copyrightConsentAccepted }) });
      const data = await response.json();
      if (!response.ok && data.refreshRequired) {
        lastAutoRateKeyRef.current = '';
        setRatesQuoteFingerprint('');
        setCopyrightConsentAccepted(false);
        setPriceRefresh(count => count + 1);
        throw new Error('The price changed. Review the updated cart before paying.');
      }
      if (!response.ok) throw new Error(data.error || 'Could not start payment.');
      if (!window.Razorpay) throw new Error('Razorpay Checkout did not load. Refresh and try again.');
      const checkoutInstance = new window.Razorpay({
        key: data.keyId, amount: data.amount, currency: data.currency || 'INR', name: 'Artiste™', description: `${availableCart.length} original artwork(s)`,
        image: '/artiste-192.png?v=2', order_id: data.orderId, prefill: { name: profile.full_name, email: session?.user?.email || customerEmail, contact: profile.phone },
        notes: { item_count: String(availableCart.length), courier_groups: String(rates.length) }, theme: { color: '#A6722E' },
        handler: async (payment) => {
          setBusy(true); setMessage('Verifying payment and arranging your shipment…');
          setCheckoutFeedback({ status: 'loading', message: 'Verifying payment and arranging your shipment…' });
          try {
            const verification = await portalFetch('/api/verify-payment', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payment) });
            const result = await verification.json();
            if (!verification.ok) throw new Error(result.error || 'Payment verification failed.');
            setPickupConfirmationDetails(Array.isArray(result.pickupDetails) ? result.pickupDetails : []);
            setCopyrightConsentAccepted(false);
            setSuccess(true); setMessage(result.message || 'Payment received.');
            setCheckoutFeedback({ status: 'success', message: result.message || 'Payment received and verified successfully.' }); setCart([]); setRates([]); setChosen({}); setGateStep('cart');
            window.dispatchEvent(new Event('artiste:payment-confirmed'));
          } catch (err) { setError(err.message); setCheckoutFeedback({ status: 'error', message: err.message || 'Payment verification failed.' }); }
          finally { setBusy(false); }
        },
        modal: { ondismiss: () => { setMessage('Checkout closed. No payment confirmation was received.'); setCheckoutFeedback({ status: 'error', message: 'Checkout was closed. No payment confirmation was received.' }); } },
      });
      checkoutInstance.on('payment.failed', (failure) => { const reason = failure?.error?.description || 'Payment failed. Please try again.'; setError(reason); setCheckoutFeedback({ status: 'error', message: reason }); });
      checkoutInstance.open();
    } catch (err) { setError(err.message); setCheckoutFeedback({ status: 'error', message: err.message || 'Could not start checkout.' }); }
    finally { setBusy(false); checkoutInFlightRef.current = false; }
  }

  useEffect(() => {
    if (!detail && !zoomedArtwork && !drawer) return;
    function dismiss(event) {
      if (event.key !== 'Escape' || event.repeat || document.querySelector('[data-stage-expanded], [data-wall-preview]')) return;
      if (zoomedArtwork) setZoomedArtwork(null);
      else if (drawer) closeDrawer();
      else setDetail(null);
    }
    window.addEventListener('keydown',dismiss,true);
    return () => window.removeEventListener('keydown',dismiss,true);
  }, [detail,zoomedArtwork,drawer,busy]);

  function closeDrawer() { if (!busy) { setDrawer(false); setError(''); setMessage(''); setGateStep(''); setPendingIntent(null); setCopyrightConsentAccepted(false); } }

  return <main className="paper-grain min-h-screen overflow-hidden">

    {pageMode === 'home' ? <section id="top" className="artiste-hero relative mx-auto grid w-[92vw] max-w-none gap-10 px-[max(12px,2vw)] pb-20 pt-8 lg:grid-cols-[1.05fr_.95fr] lg:items-center md:pb-28 md:pt-12"><div className="relative z-10"><p className="mb-6 flex items-center gap-3 text-[.62rem] font-bold uppercase tracking-[.28em] text-clay"><span className="h-px w-9 bg-clay"/> Art with a sense of place</p><h1 className="max-w-full font-display text-[clamp(3rem,4.7vw,6rem)] leading-[.99] tracking-[-.055em] text-ink lg:max-w-[42vw]">A little more <em className="font-normal text-clay hero-word">soul<svg aria-hidden="true" viewBox="0 0 160 18"><path pathLength="1" d="M3 14 Q76 -4 157 6 Q100 6 60 15" /></svg></em> for your walls.</h1><p className="mt-7 max-w-full text-[clamp(1rem,0.95vw,1.25rem)] leading-[1.7] text-muted lg:max-w-[38vw]">Artiste™ — The Indian Art House · Where Indian Heritage Meets Modern Walls. Every painting &amp; photograph carries a human heartbeat — curated from independent studios and delivered with love.</p><div className="hero-actions mt-9 flex flex-wrap items-center gap-3">
        <a href="#collection" className="house-action">Explore the collection <ArrowUpRight size={15}/></a>
        {paintings.length > 0 && (
          <button type="button" className="btn-secondary" aria-haspopup="dialog"
            onClick={() => openArtworkDetails(paintings[Math.floor(Math.random() * paintings.length)])}>
            <Sparkles size={16} aria-hidden="true"/> Surprise me
          </button>
        )}
      </div><div className="mt-16 flex items-center gap-9 border-t border-[#D5C5AA] pt-6"><div><p className="font-display text-2xl">01</p><p className="mt-1 text-[9px] uppercase tracking-[.15em] text-muted">Original works</p></div><div className="h-8 w-px bg-[#D5C5AA]"/><div><p className="font-display text-2xl">IN</p><p className="mt-1 text-[9px] uppercase tracking-[.15em] text-muted">Made in India</p></div><div className="h-8 w-px bg-[#D5C5AA]"/><div><p className="font-display text-2xl">∞</p><p className="mt-1 text-[9px] uppercase tracking-[.15em] text-muted">Stories to keep</p></div></div></div><div className="relative mx-auto w-full max-w-full lg:ml-auto lg:max-w-[42vw]"><div className="absolute -right-5 -top-7 h-36 w-36 rounded-full border border-[#cba878]/50"/><div className="absolute -bottom-8 -left-7 h-48 w-48 rounded-full bg-[#e8d9c5]/70"/><div className="relative aspect-[4/5] overflow-hidden border-[12px] border-[#F9F4EA] bg-[#dcc6ac] shadow-soft"><div className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_25%,rgba(255,246,219,.72),transparent_42%),linear-gradient(145deg,#b77b5b_0%,#dfc49e_42%,#87907b_100%)]"/><ArtHouse3DStage /><div className="hero-frame overflow-hidden absolute left-[18%] top-[13%] h-[68%] w-[63%] rotate-[-5deg] border-[9px] border-[#f4e8d3] bg-[#6d4437] shadow-2xl">
          <svg className="hero-landscape" viewBox="0 0 400 540" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <defs>
              <linearGradient id="evening" x2="0" y2="1">
                <stop stopColor="#b24e32"/><stop offset=".54" stopColor="#fac279"/><stop offset="1" stopColor="#fceac2"/>
              </linearGradient>
            </defs>
            <rect width="400" height="540" fill="url(#evening)"/>
            <g className="hero-sun" fill="#ffedb5">
              <circle cx="235" cy="169" r="76"/>
              {[88,98,108].map(r => <circle key={r} cx="235" cy="169" r={r} fill="none" stroke="currentColor" color="#ffeabe" opacity=".62"/>)}
            </g>
            <g className="hero-flock" fill="none" stroke="#3a3124" strokeWidth="3" strokeLinecap="round">
              <path d="M60 130q13 -1 21 9q5 -14 20 -16M38 108q8 0 13 6q3 -8 12 -10M109 150q10 1 15 7q4 -9 14 -11"/>
            </g>
            <path fill="#af5232" d="M0 168 Q90 164 230 292 T400 260 V540H0Z"/>
            <path fill="#794130" d="M400 160 Q290 178 181 289 T0 337 V540H400Z"/>
            <path fill="#e6ad65" d="M0 322 H400V540H0Z"/>
            <path fill="#446256" d="M0 240 Q80 220 242 365 Q148 387 0 378Z"/>
            <path fill="#21463e" d="M400 268 Q340 330 173 394 T0 466 V540H400Z"/>
            <path fill="#112e2c" d="M0 342 Q52 396 206 437 T400 535V540H0Z"/>
            <g fill="none" stroke="#efc282" opacity=".75">
              {[0,9,18,27,36].map(y => <path key={y} transform={`translate(0 ${y})`} d="M0 360 Q52 414 206 455 T400 553"/>)}
            </g>
          </svg>
        </div><div className="absolute bottom-0 left-0 right-0 h-24 bg-gradient-to-t from-black/25 to-transparent"/><span className="absolute bottom-7 left-7 font-display text-2xl italic text-white">Art that stays.</span></div><div className="hero-note absolute -bottom-7 -right-2 rotate-3 bg-[#F9F4EA] px-5 py-4 shadow-soft md:-right-8"><p className="font-display text-xl italic text-clay">Made to matter.</p><p className="mt-1 text-[8px] uppercase tracking-[.22em] text-muted">An Artiste™ selection</p></div></div></section> : pageMode === 'photography' ? <section id="top" className="mx-auto w-[92vw] max-w-none px-[max(12px,2vw)] pb-10 pt-12 md:pb-14"><p className="eyebrow">The photographic wing</p><h1 className="mt-3 max-w-4xl font-display text-6xl tracking-tight md:text-7xl">Fine-Art <em className="font-normal text-clay">Photography.</em></h1><p className="mt-5 max-w-2xl text-sm leading-7 text-muted">A considered collection of original photographic works by independent Indian creators. Explore each image, process and point of view.</p></section> : null}

    {pageMode === 'home' ? (
      <section id="collection" className="scroll-mt-24 mx-auto w-[92vw] max-w-none px-[max(12px,2vw)] py-14">
        <div className="mb-8 max-w-3xl">
          <p className="eyebrow flex items-center gap-2"><Palette size={14}/> The Collection</p>
          <h2 className="mt-3 font-display text-5xl tracking-tight">Find your <em className="font-normal text-clay">one original.</em></h2>
          <p className="mt-3 text-sm leading-7 text-muted">Enter a considered collection of original paintings and signed archival photography, arranged by curatorial department.</p>
          {activeBundleOffers.length > 0 && <a href="/collection?tab=all" className="mt-5 inline-flex max-w-3xl items-center gap-3 rounded-full border border-[#B88746]/55 bg-[#24382C] px-5 py-3 text-[#F7F1E3] shadow-[0_8px_22px_-16px_rgba(36,28,20,.65)] transition hover:border-[#D6B16B] hover:bg-[#2F4239] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#B88746]"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D6B16B]" aria-hidden="true"/><span className="font-serif text-sm italic leading-relaxed">CURATORIAL PRIVILEGE · A curated multi-work acquisition offer is currently active in the Viewing Room</span><span className="shrink-0 text-base" aria-hidden="true">→</span></a>}
        </div>
        {paintings.length > 0 && <div className="passing-gallery mb-8" role="group" aria-label="Featured artworks">
          <div className="flex w-max">
            {[0,1].map(copy => <div key={copy} aria-hidden={copy === 1} className="flex min-w-[92vw] justify-around">
              {paintings.slice(0,7).map(work => <button type="button" key={work.id}
                tabIndex={copy ? -1 : 0} aria-haspopup="dialog"
                aria-label={`View ${work.title || 'artwork'} by ${work.artist_name || 'the artist'}`}
                onClick={() => openArtworkDetails(work)}
                className="relative mx-3 grid h-32 w-36 place-items-center md:h-48 md:w-52">
                {work.category === 'Photography'
                  ? <img loading="lazy" src={work.image_url} alt="" className="h-full min-h-0 w-full object-contain"/>
                  : <CleanPaintingImage fit="box" className="hung--flat" src={work.image_url} alt="" cropBox={work.clean_crop_box} widthIn={work.artwork_width_in} heightIn={work.artwork_height_in}/>}
              </button>)}
            </div>)}
          </div>
        </div>}
        <div className="department-grid grid gap-4 lg:grid-cols-3">
          <a href="/collection?tab=paintings" className="group flex min-h-[250px] flex-col rounded-[26px] border border-[rgba(166,114,46,.35)] bg-[#FCFBF7] p-7 shadow-[0_16px_34px_-18px_rgba(36,28,20,.18)] transition duration-300 hover:-translate-y-1 hover:border-[#B88746] hover:shadow-[0_22px_42px_-18px_rgba(36,28,20,.22)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B88746]">
            <span className="inline-flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-[#9A6B2F]"><span className="h-px w-7 bg-[#B88746]/65" aria-hidden="true"/>Department 01</span>
            <h3 className="mt-5 font-display text-2xl leading-tight tracking-tight text-[#1F1811] sm:text-[28px]">Original <em className="font-normal italic text-[#9A6B2F]">Paintings</em></h3>
            <p className="mt-2 font-serif text-[15px] italic leading-relaxed text-[#5C4E3E]">One-of-a-kind works on canvas &amp; paper</p>
            <div className="mt-auto flex flex-wrap items-end justify-between gap-4 border-t border-[#E7DCCB] pt-5">
              <span className="text-xs text-[#756B60]">{paintings.filter((item) => item.category !== 'Photography').length} available {paintings.filter((item) => item.category !== 'Photography').length === 1 ? 'painting' : 'paintings'}</span>
              <span className="house-action department-action">
                <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="4" width="12.5" height="15" rx="1.5"/><path d="M6.5 15.5c1.3-1.4 2.4-2.1 3.8-2.1 1 0 1.9.4 2.6 1"/><path d="m18.6 3 2.1 2.1-6.8 6.8-2.8.7.7-2.8L18.6 3Z"/></svg>
                Explore Paintings <span className="text-base leading-none" aria-hidden="true">→</span>
              </span>
            </div>
          </a>
          <a href="/collection?tab=photography" className="group flex min-h-[250px] flex-col rounded-[26px] border border-[rgba(166,114,46,.35)] bg-[#FCFBF7] p-7 shadow-[0_16px_34px_-18px_rgba(36,28,20,.18)] transition duration-300 hover:-translate-y-1 hover:border-[#B88746] hover:shadow-[0_22px_42px_-18px_rgba(36,28,20,.22)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B88746]">
            <span className="inline-flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-[#9A6B2F]"><span className="h-px w-7 bg-[#B88746]/65" aria-hidden="true"/>Department 02</span>
            <h3 className="mt-5 font-display text-2xl leading-tight tracking-tight text-[#1F1811] sm:text-[28px]">Fine-Art <em className="font-normal italic text-[#9A6B2F]">Photography</em></h3>
            <p className="mt-2 font-serif text-[15px] italic leading-relaxed text-[#5C4E3E]">Signed archival limited editions on Canson® &amp; Hahnemühle® rag</p>
            <div className="mt-auto flex flex-wrap items-end justify-between gap-4 border-t border-[#E7DCCB] pt-5">
              <span className="text-xs text-[#756B60]">{paintings.filter((item) => item.category === 'Photography').length} available {paintings.filter((item) => item.category === 'Photography').length === 1 ? 'photograph' : 'photographs'}</span>
              <span className="house-action department-action">
                <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.4"/><path d="m9.2 4 3.1 5.7 6.6 1.1M19.4 15.8l-6.5-1.1-3.2 5.5M4.8 17.1l3.4-5.8L5.1 5.7"/></svg>
                Explore Photography <span className="text-base leading-none" aria-hidden="true">→</span>
              </span>
            </div>
          </a>
          <a href="/collection?tab=all" className="group flex min-h-[250px] flex-col rounded-[26px] border border-[rgba(166,114,46,.35)] bg-[#FCFBF7] p-7 shadow-[0_16px_34px_-18px_rgba(36,28,20,.18)] transition duration-300 hover:-translate-y-1 hover:border-[#B88746] hover:shadow-[0_22px_42px_-18px_rgba(36,28,20,.22)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#B88746]">
            <span className="inline-flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.22em] text-[#9A6B2F]"><span className="h-px w-7 bg-[#B88746]/65" aria-hidden="true"/>The Viewing Room</span>
            <h3 className="mt-5 font-display text-2xl leading-tight tracking-tight text-[#1F1811] sm:text-[28px]">View All <em className="font-normal italic text-[#9A6B2F]">Collection</em></h3>
            <p className="mt-2 font-serif text-[15px] italic leading-relaxed text-[#5C4E3E]">Curated shuffled exhibition across all media</p>
            <div className="mt-auto flex flex-wrap items-end justify-between gap-4 border-t border-[#E7DCCB] pt-5">
              <span className="text-xs text-[#756B60]">{paintings.length} available {paintings.length === 1 ? 'work' : 'works'}</span>
              <span className="house-action department-action">
                <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 20V10.5a8.5 8.5 0 0 1 17 0V20"/><path d="M8 20v-8.5a4 4 0 0 1 8 0V20"/><path d="m12 6.8 3.1 3.1-3.1 3.1-3.1-3.1 3.1-3.1Z"/></svg>
                Enter Viewing Room <span className="text-base leading-none" aria-hidden="true">→</span>
              </span>
            </div>
          </a>
        </div>
      </section>
    ) : pageMode === 'viewing-room' ? (
      <section id="collection" className="scroll-mt-24 mx-auto w-[92vw] max-w-none px-[max(12px,2vw)] pb-20 pt-8">
        <a href="/" className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.15em] text-[#A6722E] hover:underline">← Back to Home</a>
        <div className="mt-8 border-b border-[#D5C5AA] pb-7">
          <p className="eyebrow">The Artiste™ Collection · A collector's viewing room</p>
          <h1 className="mt-3 font-display text-5xl leading-tight tracking-tight text-[#241C14] md:text-6xl">The Viewing <em className="font-normal text-clay">Room.</em></h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-muted">Explore original paintings and signed archival photographic editions from independent Indian studios.</p>
          <nav className="seg mt-7" aria-label="Collection departments">
            {[['paintings','Paintings'],['photography','Photography'],['all','View All']].map(([department, label]) => (
              <a key={department} href={`/collection?tab=${department}`} aria-current={collectionDepartment === department ? 'page' : undefined} data-selected={collectionDepartment === department} className="seg-option btn-secondary">{label}</a>
            ))}
          </nav>
        </div>

        {activeBundleOffers.length > 0 && <section className="mt-7 grid gap-3 lg:grid-cols-2" aria-label="Active Curatorial Bundle Privileges">
          {activeBundleOffers.map((offer) => {
            const eligibleCount = paintings.filter((painting) => bundleArtworkMatches(painting, offer)).length;
            const scope = offer.artwork_ids?.length
              ? `Selected ${offer.category === 'Photography' ? 'photographs' : 'paintings'} · ${offer.artwork_ids.length} curated work(s)`
              : (offer.category === 'Photography' ? 'All Fine-Art Photography' : 'All Original Paintings');
            const tab = offer.category === 'Photography' ? 'photography' : 'paintings';
            const href = `/collection?tab=${tab}&bundle=${encodeURIComponent(offer.id)}`;
            return <article key={offer.id} className="rounded-[22px] border border-[#B88746]/45 bg-[#FCFBF7] p-5 shadow-[0_16px_34px_-24px_rgba(36,28,20,.3)]">
              <p className="text-[9px] font-bold uppercase tracking-[.2em] text-[#9A6B2F]">Curatorial Bundle Privilege</p>
              <h2 className="mt-2 font-display text-2xl italic text-[#241C14]">{offer.name}</h2>
              <p className="mt-2 font-serif text-[16px] italic leading-relaxed text-[#5C4E3E]">{Number(offer.discount_percent)}% Privilege when acquiring {Number(offer.minimum_quantity)}+ eligible works</p>
              <p className="mt-2 text-xs text-[#746A5D]">{scope} · {eligibleCount} currently available</p>
              {offer.ends_at && <p className="mt-2 text-[10px] text-[#8A765A]">Privilege available until {formatBundleValidity(offer.ends_at)} IST</p>}
              <a href={href} className="mt-4 inline-flex items-center justify-center rounded-full border border-[#B88746]/55 bg-[#24382C] px-4 py-2.5 text-[9px] font-bold uppercase tracking-[.13em] text-[#F7F1E3] transition hover:border-[#B88746] hover:bg-[#B88746] hover:text-[#241C14]">View Eligible Works <span className="ml-2 text-sm" aria-hidden="true">→</span></a>
            </article>;
          })}
        </section>}

        {bundleFilterId && selectedBundleOffer && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#B88746]/40 bg-[#F7F0E4] px-4 py-3"><p className="text-xs text-[#5C4E3E]">Viewing eligible works for <strong>{selectedBundleOffer.name}</strong>.</p><button type="button" className="text-[9px] font-bold uppercase tracking-[.14em] text-[#7A572B] underline" onClick={() => { setBundleFilterId(''); const url = new URL(window.location.href); url.searchParams.delete('bundle'); window.history.replaceState({}, '', url.toString()); }}>Show all works</button></div>}

        <div className="mt-7 rounded-[22px] border border-[rgba(166,114,46,.28)] bg-[#FCFBF7] p-4 shadow-[0_12px_28px_-20px_rgba(36,28,20,.18)] md:p-5">
          <div className="grid gap-3 lg:grid-cols-[minmax(220px,1.5fr)_minmax(200px,1fr)_minmax(170px,.9fr)]">
            <label className="label">Search the collection
              <input className="field mt-2" type="search" value={collectionSearch} onChange={(event) => setCollectionSearch(event.target.value)} placeholder="Title, artist, medium, location or subject" aria-label="Search by title, artist, medium, location or subject" />
            </label>
            <label className="label">{collectionDepartment === 'paintings' ? 'Painter' : collectionDepartment === 'photography' ? 'Photographer' : 'Artist / Photographer'}
              <select className="field mt-2" value={activeArtist} onChange={(event) => setSelectedArtist(event.target.value)}>
                {collectionDepartment === 'paintings' ? <>
                  <option value="All">All Painters</option>
                  {artistGroups.painters.map((name) => <option key={`p-${name}`} value={name}>{name}</option>)}
                </> : collectionDepartment === 'photography' ? <>
                  <option value="All">All Photographers</option>
                  {artistGroups.photographers.map((name) => <option key={`ph-${name}`} value={name}>{name}</option>)}
                </> : <>
                  <option value="All">All Artists &amp; Photographers</option>
                  <optgroup label="Painters">{artistGroups.painters.map((name) => <option key={`p-${name}`} value={name}>{name}</option>)}</optgroup>
                  <optgroup label="Photographers">{artistGroups.photographers.map((name) => <option key={`ph-${name}`} value={name}>{name}</option>)}</optgroup>
                </>}
              </select>
            </label>
            <label className="label">Sort works
              <select className="field mt-2" value={collectionSort} onChange={(event) => setCollectionSort(event.target.value)}>
                <option value="shuffle">Curated Shuffle</option>
                <option value="price-low">Price: Low to High</option>
                <option value="price-high">Price: High to Low</option>
                <option value="newest">Newest</option>
              </select>
            </label>
          </div>
          <div className="mt-5 flex flex-col gap-3 border-t border-[#E7DCCB] pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 text-[9px] font-bold uppercase tracking-[.15em] text-[#8B6847]">Price barrier</span>
              {[
                ['all','All Prices','',''],
                ['under-5000','Under ₹5,000','','4999'],
                ['5000-15000','₹5,000 – ₹15,000','5000','15000'],
                ['15000-35000','₹15,000 – ₹35,000','15000','35000'],
                ['35000-plus','₹35,000+','35000',''],
              ].map(([key, label, minimum, maximum]) => (
                <button key={key} type="button" onClick={() => { setCollectionPricePreset(key); setCollectionMinPrice(minimum); setCollectionMaxPrice(maximum); }}
                  className="btn-secondary" aria-pressed={collectionPricePreset === key}>
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="label">Min ₹<input className="field mt-1 w-32" type="number" min="0" value={collectionMinPrice} onChange={(event) => { setCollectionMinPrice(event.target.value); setCollectionPricePreset('custom'); }} placeholder="No minimum" /></label>
              <label className="label">Max ₹<input className="field mt-1 w-32" type="number" min="0" value={collectionMaxPrice} onChange={(event) => { setCollectionMaxPrice(event.target.value); setCollectionPricePreset('custom'); }} placeholder="No maximum" /></label>
              <button type="button" className="btn-secondary" aria-pressed={artOAddaOnly} onClick={() => setArtOAddaOnly((only) => !only)}>Art O Adda</button>
              <p className="ml-auto pb-2 text-xs text-muted" aria-live="polite">Showing {viewingRoomWorks.length} of {categoryFiltered.length} available works</p>
            </div>
          </div>
        </div>

        {galleryError && <p className="mt-7 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{galleryError}</p>}
        {!galleryError && viewingRoomWorks.length > 0 && (
          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {viewingRoomWorks.map((painting) => (
              <ArtCard revision={priceRefresh} key={painting.id} painting={painting} showCommerceActions={canShop} bundleEligible={bundleEligibleArtworkIds.has(String(painting.id))}
                onDetails={(item) => openArtworkDetails(item)}
                onWishlist={canShop ? toggleWishlist : undefined} isWishlisted={wishlist.some((item) => String(item.id) === String(painting.id))}
                onAdd={(item) => item.category === 'Photography' ? openArtworkDetails(item) : startCartIntent(item, 'add')}
                onBuy={(item) => item.category === 'Photography' ? openArtworkDetails(item) : startCartIntent(item, 'buy')}
                onArtistFilter={(name) => setSelectedArtist(name)} />
            ))}
          </div>
        )}
        {!galleryError && !viewingRoomWorks.length && <div className="mt-8 rounded-3xl border border-dashed border-[#cfc2b1] bg-[#FCFBF7] p-14 text-center"><p className="font-display text-3xl text-[#241C14]">No works match these filters.</p><p className="mt-2 text-sm text-muted">Adjust the collective, artist, search or price to widen your results.</p><button type="button" className="mt-5 text-xs font-bold uppercase tracking-wider text-clay underline" onClick={() => { setCollectionSearch(''); setSelectedArtist('All'); setArtOAddaOnly(false); setCollectionMinPrice(''); setCollectionMaxPrice(''); setCollectionPricePreset('all'); setCollectionSort('shuffle'); }}>Clear all filters</button></div>}
      </section>
    ) : (
      <section id="collection" className={`scroll-mt-24 mx-auto w-[92vw] max-w-none px-[max(12px,2vw)] ${pageMode === 'collection' ? 'py-8' : 'py-16'}`}>
        <span id="gallery" className="block scroll-mt-24" aria-hidden="true" />
        <div className="mb-8 flex flex-col gap-6">
          <div>
            <p className="eyebrow flex items-center gap-2"><Palette size={14}/> The collection</p>
            <h2 className="mt-3 font-display text-5xl tracking-tight">{pageMode === 'photography' ? <>Explore <em className="font-normal text-clay">Fine-Art Photography.</em></> : <>Original works by <em className="font-normal text-clay">{collectionArtistName}</em></>}</h2>
            <p className="mt-3 max-w-xl text-sm text-muted">{pageMode === 'collection' ? 'Browse this creator’s available original paintings and fine-art photographs.' : 'Original paintings and fine-art photographs are presented in separate collections.'}</p>
          </div>
          <div className="flex flex-wrap items-end justify-end gap-4"><label className="label">Browse by Artist<select className="field mt-2 min-w-48" value={activeArtist} onChange={(event) => setSelectedArtist(event.target.value)}>{artistOptions.map((artist) => <option key={artist} value={artist}>{artist === 'All' ? 'All artists' : artist}</option>)}</select></label></div>
        </div>
        {galleryError && <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{galleryError}</p>}
        {!galleryError && pageMode === 'photography' && visible.length > 0 && <div className="grid gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{visible.map((painting) => <ArtCard key={painting.id} painting={painting} showCommerceActions={canShop} onWishlist={canShop ? toggleWishlist : undefined} isWishlisted={wishlist.some((item) => String(item.id) === String(painting.id))} onDetails={(item) => openArtworkDetails(item)} onAdd={(item) => openArtworkDetails(item)} onBuy={(item) => openArtworkDetails(item)} onArtistFilter={(name) => setSelectedArtist(name)} />)}</div>}
        {!galleryError && pageMode !== 'photography' && <div className="space-y-14">
          {visible.some((painting) => painting.category !== 'Photography') && <section aria-labelledby="original-paintings-heading"><div className="mb-6"><p className="eyebrow">Section 1</p><h3 id="original-paintings-heading" className="mt-2 font-display text-4xl">Original Paintings</h3></div><div className="grid gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{visible.filter((painting) => painting.category !== 'Photography').map((painting) => <ArtCard key={painting.id} painting={painting} showCommerceActions={canShop} onWishlist={canShop ? toggleWishlist : undefined} isWishlisted={wishlist.some((item) => String(item.id) === String(painting.id))} onDetails={(item) => openArtworkDetails(item)} onAdd={(item) => startCartIntent(item, 'add')} onBuy={(item) => startCartIntent(item, 'buy')} onArtistFilter={(name) => { setSelectedArtist(name); document.getElementById('collection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} />)}</div></section>}
          {visible.some((painting) => painting.category === 'Photography') && <section aria-labelledby="fine-art-photography-heading"><div className="mb-6"><p className="eyebrow">Section 2</p><h3 id="fine-art-photography-heading" className="mt-2 font-display text-4xl">Fine-Art Photography</h3><p className="mt-2 max-w-xl text-sm leading-6 text-muted">A considered collection of original photographic works by independent Indian creators.</p></div><div className="grid gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{visible.filter((painting) => painting.category === 'Photography').map((painting) => <ArtCard key={painting.id} painting={painting} showCommerceActions={canShop} onWishlist={canShop ? toggleWishlist : undefined} isWishlisted={wishlist.some((item) => String(item.id) === String(painting.id))} onDetails={(item) => openArtworkDetails(item)} onAdd={(item) => openArtworkDetails(item)} onBuy={(item) => openArtworkDetails(item)} onArtistFilter={(name) => { setSelectedArtist(name); document.getElementById('collection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} />)}</div></section>}
        </div>}
        {!galleryError && !visible.length && <div className="rounded-3xl border border-dashed border-[#cfc2b1] p-14 text-center"><p className="font-display text-3xl">The next original is on its way.</p><p className="mt-2 text-sm text-muted">There are no available works in this collection yet.</p></div>}
      </section>
    )}



    {pageMode === 'home' && <section className="mx-auto w-[92vw] max-w-none px-[max(12px,2vw)] pb-8"><div className="relative overflow-hidden rounded-[26px] border border-[#B88746]/35 bg-[#F7F2E7] px-6 py-7 shadow-[0_15px_36px_-26px_rgba(36,28,20,.28)] md:px-10 md:py-9"><div className="absolute right-0 top-0 h-full w-1/3 bg-gradient-to-l from-[#E9DECA]/70 to-transparent" aria-hidden="true"/><p className="relative text-[9px] font-bold uppercase tracking-[.22em] text-[#9A6B2F]">Official Studio Collective Partner · Art O Adda, Kolkata</p><div className="relative mt-3 flex flex-col items-start justify-between gap-5 md:flex-row md:items-end"><div><h2 className="font-display text-3xl leading-tight text-[#241C14] md:text-4xl">A shared home for original Indian art.</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-[#5C4E3E]">Artiste™ is proud to present the official digital partnership with Art O Adda, founded by Sri Pranab Roy — bringing a distinguished Kolkata studio collective to collectors across the world.</p></div><a href="/collection?tab=paintings" className="house-action">Explore the Collective <ArrowUpRight size={14}/></a></div></div></section>}

    {pageMode === 'home' && artists.length > 0 && <section className="mx-auto w-[92vw] max-w-none px-[max(12px,2vw)] pb-16"><div className="mb-8 flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow flex items-center gap-2"><UserRound size={14}/> The people behind the art</p><h2 className="mt-3 font-display text-5xl">Meet Our <em className="font-normal text-clay">Artists.</em></h2><p className="mt-3 max-w-xl text-sm leading-6 text-muted">Independent painters and fine-art photographers, their studios and the stories behind their work.</p></div><a href="/artists" className="house-action">Meet all Artists <InlineArrow color="currentColor" /></a></div><div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-4">{artists.filter(Boolean).map((artist, index) => <article style={{ "--stagger": (index % 4) * 85 + "ms" }} onPointerMove={tiltPortrait} onPointerLeave={resetPortrait} key={artist.id} className="portrait-card group rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 text-center transition hover:-translate-y-1 hover:shadow-soft"><a href={`/artists/${artist.id}`} className="block"><span className="portrait-ring mx-auto flex h-36 w-36 items-center justify-center overflow-hidden rounded-full border-[5px] border-[#f0e5d8] bg-[#eadbca] font-display text-5xl text-clay">{artist.avatar_url ? <><img loading="lazy" onError={(event) => { event.currentTarget.hidden = true; event.currentTarget.nextElementSibling.hidden = false; }} src={artist.avatar_url} alt={artist.artist_name} className="h-full w-full object-cover"/><span hidden>{(artist.artist_name || "A")[0]}</span></> : (artist.artist_name || 'A').slice(0,1).toUpperCase()}</span><p className="mt-4 text-[9px] font-bold uppercase tracking-[.18em] text-clay">{artist.creator_role === 'Photographer' ? 'Photographer' : 'Painter'}</p>{String(artist.organization_name || '').trim() === 'Art O Adda' && <span className="mt-1.5 inline-flex rounded-full border border-[#B88746]/45 bg-[#F7F2E7] px-3 py-1 text-[9px] font-semibold uppercase tracking-[.1em] text-[#876239]">Presented by Art O Adda</span>}<h3 className="mt-1 font-display text-2xl group-hover:text-clay">{artist.artist_name}</h3><p className="mt-1 text-[10px] uppercase tracking-widest text-muted">{[artist.city,artist.state].filter(Boolean).join(', ') || 'India'}</p><p className="mx-auto mt-3 line-clamp-3 max-w-xs text-xs leading-6 text-muted">{artist.bio || 'Discover this creator’s original practice and curated collection.'}</p><span className="house-action portrait-link mt-5">View Artist Profile <InlineArrow color="currentColor" /></span></a><AchievementShowcase achievements={artist.achievements || []} compact /></article>)}</div></section>}
    {pageMode === 'home' && <CulturalFeed onExploreCollection={() => { setSelectedArtist('All'); document.getElementById('collection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} />}


    {pageMode === 'home' && <section id="artists" className="mx-auto w-[92vw] max-w-none min-w-0 px-[max(12px,2vw)] pb-20"><div onPointerMove={tiltPortrait} onPointerLeave={resetPortrait} className="artist-invite min-w-0 rounded-[30px] bg-[#2F4239] p-5 text-[#F7F2E7] sm:p-8 md:p-12"><p className="eyebrow flex items-center gap-2 !text-[#F7F2E7]"><Palette size={14}/> For Artists — Painters &amp; Photographers</p><div className="mt-3 grid min-w-0 gap-6 md:grid-cols-[1fr_auto] md:items-end"><div className="min-w-0"><h2 className="max-w-2xl break-words font-display text-3xl leading-tight sm:text-4xl md:text-5xl">Are You a Painter or Fine-Art Photographer? Exhibit &amp; Sell Your Original Work on Artiste™.</h2><p className="mt-4 max-w-2xl break-words text-sm leading-7 text-[#F7F2E7]">Join a thoughtfully curated collective, introduce your practice to new collectors and let your original work find its next home.</p></div><a href="/artist" className="btn-primary inline-flex w-full max-w-full items-center justify-center gap-2 whitespace-normal break-words text-center !px-3 !py-3 text-[10px] leading-snug sm:text-xs md:w-auto md:whitespace-nowrap md:!px-[1.22rem] md:!py-[.72rem] md:text-[.74rem]">APPLY TO JOIN OUR CURATED COLLECTIVE <ArrowUpRight size={15} className="shrink-0"/></a></div></div></section>}

    {detail && <div role="dialog" aria-modal="true" aria-label="The Collection Viewing Room" className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-3 md:p-4" onClick={() => setDetail(null)}><section className={`h-[92dvh] max-h-[92dvh] min-h-0 w-full ${detail.category === 'Photography' && detail.creator_role === 'Photographer' ? 'max-w-4xl grid grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden' : 'max-w-[1540px] flex flex-col overflow-y-auto md:grid md:grid-cols-[minmax(0,1.8fr)_minmax(345px,1fr)] md:grid-rows-1 md:overflow-hidden'} overscroll-contain rounded-3xl bg-[#F9F4EA] shadow-2xl`} onClick={(e) => e.stopPropagation()}>{!(detail.category === 'Photography' && detail.creator_role === 'Photographer') && <div className={`min-h-0 shrink-0 bg-[#e9ddce] p-4 md:p-6 ${detail.category === 'Photography' && detail.creator_role === 'Photographer' ? 'h-full overflow-y-auto overscroll-contain' : 'h-auto overflow-visible md:h-full md:overflow-y-auto md:overscroll-contain'}`}><div className="flex min-h-[220px] md:min-h-[300px] items-center justify-center overflow-hidden rounded-2xl bg-[#e9ddce] p-2">{(detailPhotos[detailImageIndex] || detail.image_url) ? <ArtworkProtectionOverlay className={`mx-auto max-h-[72vh] w-full ${detail.category !== 'Photography' && detail.creator_role !== 'Photographer' ? '!overflow-visible' : ''}`}>{detail.category !== 'Photography' && detail.creator_role !== 'Photographer' ? <CleanPaintingImage widthIn={detail.artwork_width_in} heightIn={detail.artwork_height_in} src={detailPhotos[detailImageIndex] || detail.image_url} cropBox={detailImageIndex === 0 ? detail.clean_crop_box : null} alt={detail.title} onClick={() => setZoomedArtwork({ src: detailPhotos[detailImageIndex] || detail.image_url, title: detail.title, cropBox: detailImageIndex === 0 ? detail.clean_crop_box : null, isPainting: detail.category !== 'Photography' && detail.creator_role !== 'Photographer' })} className="cursor-zoom-in pb-12 pt-6" maxWidth="80%" maxHeight="58vh" surface={paintingSurfaceKind(detail)} interactive loading="eager" /> : <img src={detailPhotos[detailImageIndex] || detail.image_url} alt={detail.title} draggable={false} onContextMenu={(event) => event.preventDefault()} onClick={() => setZoomedArtwork({ src: detailPhotos[detailImageIndex] || detail.image_url, title: detail.title })} className="mx-auto max-h-[52dvh] w-full cursor-zoom-in object-contain select-none md:max-h-[72vh]" style={{ WebkitTouchCallout: 'none' }} />}</ArtworkProtectionOverlay> : <div className="flex min-h-[220px] md:min-h-[300px] w-full items-center justify-center font-display text-2xl text-clay">{detail.title}</div>}</div><p className="mt-2 text-center text-[10px] text-muted">Select the image for a closer look. <button className="ml-2 font-semibold underline" type="button" onClick={()=>document.getElementById("collector-inspection")?.scrollIntoView({block:"start",behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})}>Explore in 3D</button></p><div className="mt-3 flex gap-2 overflow-x-auto">{detailPhotos.map((src, index) => <button key={`${detail.id}-detail-photo-${index}`} type="button" onClick={() => setDetailImageIndex(index)} className={`h-16 w-14 shrink-0 overflow-hidden rounded-lg border-2 ${detailImageIndex === index ? 'border-[#A6722E]' : 'border-transparent'}`} aria-label={`Show artwork photo ${index + 1}`} title={`Artwork photo ${index + 1}`}><img src={src} alt="" draggable={false} onContextMenu={(event) => event.preventDefault()} className="h-full w-full bg-[#EDE6D8] object-contain p-0.5" /></button>)}</div><div id="collector-inspection" className="artwork-stage-motion"><ArtworkPresentationPreview widthIn={detail.artwork_width_in} heightIn={detail.artwork_height_in} image={detail.image_url || detailPhotos[0]} title={detail.title} dimensions={dimensionLabel(detail)} mode={isArtOAddaDetail ? selectedArtOAddaOption.key : ((selectedPresentation?.framed_status || detail.framed_status) === 'Framed' ? 'framed' : 'unframed')} frameFinish={selectedArtOAddaFrame ? { ...selectedArtOAddaFrame, image_url: selectedArtOAddaFrame.image_url } : null} isOriginalPainting={detail.category !== 'Photography'} cleanCropBox={detail.clean_crop_box} medium={detail.medium} frameOuterSize={(() => { const match = dimensionLabel(detail).match(/([\d.]+) × ([\d.]+) in/); return match && selectedArtOAddaOption?.addedInches ? `${Number(match[1]) + selectedArtOAddaOption.addedInches} × ${Number(match[2]) + selectedArtOAddaOption.addedInches}` : ''; })()} deliveryFormat={isArtOAddaDetail ? detail.delivery_format : (selectedPresentation?.delivery_format || detail.delivery_format)} /></div></div>}<div className={`min-h-0 shrink-0 p-6 md:p-9 ${detail.category === 'Photography' && detail.creator_role === 'Photographer' ? 'h-full overflow-y-auto overscroll-contain' : 'h-auto overflow-visible md:h-full md:overflow-y-auto md:overscroll-contain'}`}><div className="flex items-start justify-between gap-3"><p className="eyebrow">{detail.category === 'Photography' ? 'Original Fine-Art Photograph' : 'Original Artiste™ Painting'}</p><div className="flex shrink-0 items-start gap-2"><ArtworkShareButtons artworkId={detail.id} title={detail.title} artistName={detail.artist_name} price={selectedPresentationPrice}/>{canShop && <button type="button" onClick={() => toggleWishlist({ ...(selectedPainterItem || detail), ...(detail.category === 'Photography' ? { edition_grade: Number(detail.edition_grade || 1) } : {}) })} className="rounded-full p-2 text-[#2F4239] hover:bg-[#f2eadd]" aria-label="Add or remove from Wishlist"><Heart size={17} fill={wishlist.some((item) => String(item.id) === String(detail.id)) ? 'currentColor' : 'none'}/></button>}<button onClick={event=>closeWithMotion(event,()=>setDetail(null))} className="rounded-full p-2 text-muted hover:bg-[#f2eadd]" aria-label="Close details"><X size={18}/></button></div></div><h2 className="mt-4 font-display text-4xl">{detail.title}</h2>
      <p className="mt-3 text-sm text-muted">{detail.medium} · {dimensionLabel(detail)} · {(selectedPresentation?.framed_status || detail.framed_status || 'Unframed')}</p><p className="mt-2 text-xs leading-5 text-muted"><b className="text-ink">Presentation &amp; delivery format:</b> {(selectedPresentation?.delivery_format || detail.delivery_format) === 'Other (Specify exact format)' ? (selectedPresentation?.delivery_format_other || detail.delivery_format_other || 'Custom format') : (selectedPresentation?.delivery_format || detail.delivery_format || 'Stretched Canvas (Gallery-Wrapped, Unframed)')}</p>{detail.description && <p className="mt-3 whitespace-pre-line text-sm leading-6 text-muted">{detail.description}</p>}{detail.category === 'Photography' && (detail.edition_details || detail.print_details) && <p className="mt-2 text-xs text-muted">{[detail.edition_details, detail.print_details].filter(Boolean).join(' · ')}</p>}<div className="mt-5 flex items-center gap-3 text-sm"><span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#e7d8c7] bg-[#f3e9dd]">{detail.avatar_url ? <img src={detail.avatar_url} alt={`${detail.artist_name || (detail.creator_role === 'Photographer' ? 'Photographer' : 'Artist')} profile`} className="h-full w-full object-cover"/> : <span className="font-display text-lg font-semibold text-[#2F4239]">{(detail.artist_name || 'A').slice(0, 1).toUpperCase()}</span>}</span><span>{detail.creator_role === 'Photographer' ? 'Photographed by' : 'Painted by'} <button className="font-semibold text-clay underline-offset-4 hover:underline" onClick={() => { setSelectedArtist(detail.artist_name || (detail.creator_role === 'Photographer' ? 'Photography Studio' : 'Artist Studio')); setDetail(null); document.getElementById('collection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>{detail.artist_name || 'Artiste™ Studio'}</button>{String(detail.organization_name || '') === 'Art O Adda' && <span className="ml-1 text-[10px] italic text-[#9A7B56]">· Presented by Art O Adda, Kolkata</span>}</span></div>{(() => { const detailArtist = artists.find((artist) => String(artist.id) === String(detail.artist_id)); const honours = (detailArtist?.achievements || []).map((award) => [award.title, award.achievement_year].filter(Boolean).join(' · ')).filter(Boolean).join('  |  '); return detailArtist && honours ? <a href={`/artists/${detailArtist.id}`} title={honours} aria-label={`View ${detailArtist.artist_name} profile and honours: ${honours}`} className="mt-2 block w-fit max-w-full truncate rounded-full border border-[#B88746]/60 bg-[#F7F2E7] px-3 py-1.5 text-[10px] font-semibold tracking-wide text-[#2F4239] transition-colors hover:border-[#2F4239] hover:bg-[#ECE2D0]">✦ Honoured: {honours}</a> : null; })()}{detail.category === 'Photography' && detail.creator_role === 'Photographer' ? <><PhotographyEditionPanel painting={detail} showPurchaseActions={canShop} onWishlist={canShop ? (item) => startWishlistIntent(item).catch((intentError) => setError(intentError.message || 'Could not save this edition to your Wishlist.')) : undefined} onAdd={(item) => { setDetail(null); startCartIntent(item, 'add'); }} onBuy={(item) => { setDetail(null); startCartIntent(item, 'buy'); }} /></> : <>
      {isArtOAddaDetail && <section className="mt-5 rounded-2xl border border-[#D5C5AA] bg-white/70 p-4"><p className="eyebrow">Art O Adda · Choose presentation</p><div className="mt-3 grid grid-cols-2 gap-2">{ART_O_ADDA_PRESENTATIONS.map((option) => <button key={option.key} type="button" onClick={() => { setArtOAddaPresentationChoice(option.key); if (!option.framed) setArtOAddaFrameChoice(''); }} aria-pressed={selectedArtOAddaOption.key === option.key} className={`rounded-xl border px-3 py-3 text-left ${selectedArtOAddaOption.key === option.key ? 'border-[#A6722E] bg-[#F1E7D7]' : 'border-[#D5C5AA] bg-white'}`}><b className="block text-xs">{option.label}</b><span className="mt-1 block text-[10px] text-muted">{option.framed ? `Adds ${option.addedInches} in to outer width & height` : 'Original canvas / paper, unframed'}</span></button>)}</div>{selectedArtOAddaOption.framed && <div className="mt-4"><p className="text-[9px] font-bold uppercase tracking-wider text-muted">Choose a Host-approved moulding / finish</p>{artOAddaFrames.length ? <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">{artOAddaFrames.map((frame) => <button type="button" key={frame.id} onClick={() => setArtOAddaFrameChoice(String(frame.id))} aria-pressed={String(artOAddaFrameChoice) === String(frame.id)} className={`overflow-hidden rounded-xl border text-left ${String(artOAddaFrameChoice) === String(frame.id) ? 'border-[#A6722E] ring-2 ring-[#B88746]/30' : 'border-[#D5C5AA]'}`}><img src={frame.image_url} alt={`${frame.name} frame finish`} className="h-28 w-full bg-[#F5EDDF] object-contain"/><span className="block p-2 text-[10px] font-semibold">{frame.name}</span><span className="block px-2 pb-2 text-[9px] text-muted">{frame.finish || 'Art O Adda finish'}</span></button>)}</div> : <p className="mt-2 text-xs text-muted">The Host has not published an active painting frame yet. Please choose Unframed or return later.</p>}</div>}<div className="mt-4 flex justify-between border-t border-[#D5C5AA] pt-3 text-sm"><span>Presentation add-on</span><b>{selectedArtOAddaAddOn > 0 ? inr(selectedArtOAddaAddOn) : 'Included'}</b></div>{selectedArtOAddaOption.framed && <p className="mt-2 text-[10px] text-muted">A frame finish must be selected before adding this work to your Cart.</p>}</section>}
      {detailPresentationOptions.length > 1 && <section className="mt-5 rounded-2xl border border-[#D5C5AA] bg-white/65 p-4"><p className="eyebrow">Choose presentation</p><div className="mt-3 grid grid-cols-2 gap-2">{detailPresentationOptions.map((option) => <button key={option.key} type="button" onClick={() => setPresentationChoice(option.key)} aria-pressed={selectedPresentation?.key === option.key} className={`rounded-xl border px-3 py-3 text-left transition-colors ${selectedPresentation?.key === option.key ? 'border-[#A6722E] bg-[#F1E7D7]' : 'border-[#D5C5AA] bg-white'}`}><span className="block text-xs font-bold">{option.label}</span><span className="mt-1 block text-sm">{inclusiveDetail ? '' : inr(Number(option.price) + Number(detail.presentation_options?.self_packing_cost || 0))}</span><span className="mt-1 block text-[9px] text-muted">Total MRP · Artist protective packaging included · {option.delivery_format === 'Other (Specify exact format)' ? option.delivery_format_other : option.delivery_format}</span></button>)}</div></section>}
      {waitingForSelection ? <p>Checking delivered price?</p> : selectedPresentationQuote?.delivered_price_on_request ? <p>Delivered price on request</p> : selectedPresentationQuote?.shipping_included ? <p className="mt-5"><b>{inr(selectedPresentationQuote.collector_price)}</b><br/>Free Insured Shipping Across India<small className="block text-xs text-muted">Some PINs may incur a delivery surcharge at checkout.</small><LocalCurrencyEstimate rupees={selectedPresentationQuote.collector_price} /></p> : detail.category !== 'Photography' ? <><div className="mt-5 rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-4"><span className="block text-[.56rem] font-bold uppercase tracking-wider text-muted">Public MRP · protective packaging included</span>{selectedPresentationQuote?.discount_active && Number(selectedPresentationQuote.discount_percent) > 0 && <del className="mt-1 block text-sm text-muted">{inr(selectedPresentationQuote.original_price)}</del>}<div className="mt-3 flex justify-between gap-3 text-xs"><span>Artwork Price</span><b>{inr(selectedPresentationArtworkPrice)}</b></div><div className="mt-2 flex justify-between gap-3 text-xs"><span>Artist Protective Packaging</span><b>{selectedPresentationPacking > 0 ? inr(selectedPresentationPacking) : 'Included'}</b></div><div className="mt-3 flex justify-between border-t border-[#D5C5AA] pt-3"><b>Total MRP</b><b className="font-display text-3xl">{inr(selectedPresentationPrice)}</b></div><p className="mt-2 text-[10px] leading-5 text-muted">Live courier shipping is calculated separately at checkout.</p></div><InternationalPrice artworkPrice={selectedPresentationArtworkPrice} packing={selectedPresentationPacking} available={!(isArtOAddaDetail ? selectedArtOAddaOption.framed : (selectedPresentation?.framed_status || detail.framed_status) === 'Framed')} /></> : <p className="mt-5"><span className="block text-[.56rem] font-bold uppercase tracking-wider text-muted">Price</span>{selectedPresentationQuote?.discount_active && Number(selectedPresentationQuote.discount_percent) > 0 && <del className="mt-1 block text-sm text-muted">{inr(selectedPresentationQuote.original_price)}</del>}<b className="mt-1 block font-display text-3xl">{inr(selectedPresentationPrice)}</b></p>}<div className="mt-4 grid gap-2 rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-4 text-xs leading-5"><p className="flex items-center gap-2"><ShieldCheck size={15} className="text-clay"/> 100% Original Signed Artwork</p><p className="flex items-center gap-2"><ShieldCheck size={15} className="text-clay"/> {selectedPresentationQuote?.shipping_included ? 'Free Insured Shipping Across India' : selectedPresentationQuote?.delivered_price_on_request ? 'Custom insured delivery quote required' : 'Insured courier delivery, charged separately at checkout'}</p><p className="flex items-center gap-2"><ShieldCheck size={15} className="text-clay"/> Secure Razorpay Checkout</p></div><div className="mt-4 rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-[10px] leading-5 text-muted"><b className="text-ink">Before you purchase:</b> Orders are handed to the exact courier selected at checkout within 72 hours, with a signed COA (and white cotton handling gloves for photography editions). You may cancel from Account → My Orders only while Awaiting Packing / In Preparation and before packing or photography production begins; a valid cancellation is fully refunded to your original payment method within 5–7 business days. Once photography production begins, or an order is marked packed or pickup is scheduled, it cannot be cancelled or returned. Report transit damage within 48 hours to artiste.galleryindia@gmail.com with outer-box photos and a continuous unboxing video. <a href="/shipping-returns" className="font-semibold text-clay underline">Read the full Shipping, Cancellation &amp; Returns Policy.</a></div><p className="mt-4 text-xs leading-6 text-muted">A one-of-a-kind original work. Once sold, this piece will be removed from the available collection.</p>{canShop && <div className="mt-7 grid grid-cols-2 gap-2"><button disabled={waitingForSelection || selectedPresentationQuote?.delivered_price_on_request || (isArtOAddaDetail && selectedArtOAddaOption.framed && !selectedArtOAddaFrame)} className="btn-secondary inline-flex items-center justify-center gap-1 disabled:opacity-40" onClick={() => { setDetail(null); startCartIntent({ ...(selectedPainterItem || detail), archival_print_requested: false }, 'add'); }}><ShoppingBag size={14}/> Add to Cart</button><button disabled={waitingForSelection || selectedPresentationQuote?.delivered_price_on_request || (isArtOAddaDetail && selectedArtOAddaOption.framed && !selectedArtOAddaFrame)} className="btn-primary inline-flex items-center justify-center gap-1 disabled:opacity-40" onClick={() => { setDetail(null); startCartIntent({ ...(selectedPainterItem || detail), archival_print_requested: false }, pendingOffer ? 'add' : 'buy'); }}>{pendingOffer ? 'Add to offer' : 'Buy Now'} <ArrowUpRight size={14}/></button></div>}
      </>}<ArtworkReviews artworkId={detail.id} /></div></section></div>}

    {zoomedArtwork && (
      <div className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-3 bg-[#171412]/95 p-3 md:p-6" role="dialog" aria-modal="true" aria-label={zoomedArtwork.title + ' full-screen view'} onClick={() => setZoomedArtwork(null)}>
        <div className="z-30 flex w-full max-w-[96vw] justify-end gap-2" onClick={(event) => event.stopPropagation()}>
          {zoomedArtwork.isPainting && <button type="button" className="rounded-full border border-white/30 bg-black/30 px-4 py-2 text-sm text-white" onClick={() => setZoomedArtwork((current) => ({ ...current, inspectDetail: !current.inspectDetail }))}>
            {zoomedArtwork.inspectDetail ? 'Fit to screen' : 'Inspect brushwork'}
          </button>}
          <button type="button" className="rounded-full border border-white/30 bg-black/30 px-4 py-2 text-sm text-white" onClick={() => setZoomedArtwork(null)} aria-label="Close full-screen artwork">Close</button>
        </div>
        <div className={'max-h-[84dvh] max-w-[96vw] ' + (zoomedArtwork.inspectDetail ? 'w-full overflow-auto overscroll-contain' : '') + (protectedZoom ? ' invisible' : '')} onClick={(event) => event.stopPropagation()} tabIndex={zoomedArtwork.inspectDetail ? 0 : undefined} aria-label={zoomedArtwork.inspectDetail ? 'Scroll to inspect painting detail' : undefined}>
          <ArtworkProtectionOverlay className={zoomedArtwork.inspectDetail ? 'w-max min-w-full' : ''}>
            {zoomedArtwork.isPainting ? (
              <CleanPaintingImage cropBox={zoomedArtwork.cropBox} widthIn={detail?.artwork_width_in} heightIn={detail?.artwork_height_in} src={zoomedArtwork.src} alt={zoomedArtwork.title} className="hung--flat" inspectDetail={zoomedArtwork.inspectDetail} maxWidth="96vw" maxHeight="84dvh" loading="eager" style={{ width: '96vw' }} />
            ) : (
              <img src={zoomedArtwork.src} alt={zoomedArtwork.title} draggable={false} className="max-h-[84dvh] max-w-[96vw] object-contain select-none" style={{ WebkitTouchCallout: 'none' }} />
            )}
          </ArtworkProtectionOverlay>
        </div>
        {protectedZoom && <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/35 px-6 text-center text-sm font-semibold tracking-wide text-white">Artwork preview protected while the window is out of focus.</div>}
      </div>
    )}

    {drawer && canShop && <div className="fixed inset-0 z-[60] flex justify-end"><button className="modal-backdrop absolute inset-0 cursor-default" onClick={closeDrawer} aria-label="Close cart"/><aside className="relative z-10 flex h-full w-full max-w-xl flex-col overflow-y-auto bg-[#F9F4EA] p-5 shadow-2xl md:p-7"><div className="flex items-start justify-between gap-3 border-b border-[#D5C5AA] pb-4"><div><p className="eyebrow">Your Artiste™ collection</p><h2 className="mt-1 font-display text-3xl">{wishlistMode ? 'Wishlist' : 'Cart'} <span className="text-clay">({wishlistMode ? wishlist.length : cart.length})</span></h2><SegmentedToggle className="mt-3" label="Cart and Wishlist" value={wishlistMode ? 'wishlist' : 'cart'} onChange={(next) => { setWishlistMode(next === 'wishlist'); setGateStep(cartOwnerRef.current ? 'cart' : 'auth'); if (cartOwnerRef.current) refreshSavedItems(); }} options={[{ value: 'cart', label: 'Cart', count: cart.length }, { value: 'wishlist', label: 'Wishlist', count: wishlist.length }]} /></div><button onClick={event=>closeWithMotion(event,closeDrawer)} className="rounded-full p-2 text-muted hover:bg-[#f2eadd]" aria-label="Close cart and wishlist"><X size={19}/></button></div>
      {gateStep === 'auth' && <div className="mt-6"><p className="mb-4 text-sm leading-6 text-muted">Please verify your email as a Customer to keep your Cart and Wishlist saved across devices.</p><EmailOtpAuth accountType="customer" /></div>}
      {gateStep === 'details' && <div className="mt-6"><p className="mb-4 text-sm leading-6 text-muted">Save your complete delivery details before checkout. PIN lookup suggests locality, district and State / UT automatically.</p><form onSubmit={saveCustomerDetails} className="grid gap-4 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5"><IndianAddressForm value={profile} onChange={updateProfile} showContact /><button disabled={busy} aria-busy={busy} className="btn-primary inline-flex w-full items-center justify-center gap-2">{busy ? <><span className="inline-spinner"/> Saving…</> : <>Save Customer details &amp; continue <ArrowUpRight size={15}/></>}</button>{detailsFeedback.message && <p className={`mt-3 rounded-xl border p-3 text-xs ${detailsFeedback.status === 'error' ? 'border-red-200 bg-red-50 text-red-800' : detailsFeedback.status === 'success' ? 'border-green-200 bg-green-50 text-green-800' : 'border-[#D5C5AA] bg-white/70 text-muted'}`} role={detailsFeedback.status === 'error' ? 'alert' : 'status'}>{detailsFeedback.status === 'loading' && <span className="inline-spinner mr-2 align-middle"/>}{detailsFeedback.message}</p>}{error && <p className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800" role="alert">{error}</p>}</form></div>}
      {gateStep === 'cart' && wishlistMode && <div className="mt-5 flex-1">
        {!savedItemsHydrated && <p className="rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-xs text-muted">Refreshing saved works and checking live availability…</p>}
        {savedItemsHydrated && wishlist.map((item) => <article key={item.id} className="mb-3 flex gap-3 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-3">
          <img src={item.image_url} alt={item.title} loading="lazy" decoding="async" className="h-24 w-20 rounded-xl bg-[#e9ddce] object-contain"/>
          <div className="min-w-0 flex-1"><b className="font-display text-xl">{item.title}</b><p className="mt-1 text-xs text-muted">{item.creator_role === 'Photographer' ? 'Photographed by' : 'Created by'} {item.artist_name || (item.creator_role === 'Photographer' ? 'Photography Studio' : 'Artist Studio')}</p>
            {item.category === 'Photography' && <p className="mt-1 text-[10px] text-muted">{item.edition_grade_name || `Grade ${item.edition_grade || 1}`} {item.edition_size ? `· ${item.edition_size}` : ''}</p>}
            {item.is_unavailable === true && <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[10px] font-semibold leading-4 text-red-800" role="status">Out of Stock / Sold — Unavailable for Purchase</p>}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            {!item.is_unavailable && <button type="button" onClick={() => moveWishlistToCart(item)} className="inline-flex items-center gap-1 text-[9px] font-bold uppercase text-[#2F4239]"><ShoppingBag size={13}/> Move to Cart</button>}
            <button type="button" onClick={() => removeFromWishlist(item.id)} className="inline-flex items-center gap-1 text-[9px] font-bold uppercase text-clay"><X size={13}/> Remove from Wishlist</button>
          </div>
        </article>)}
        {savedItemsHydrated && !wishlist.length && <div className="rounded-2xl border border-dashed border-[#cfc2b1] p-10 text-center"><p className="font-display text-2xl">Your Wishlist is empty.</p><p className="mt-2 text-sm text-muted">Save paintings and fine-art photographs to revisit them later.</p></div>}
        {!savedItemsHydrated && error && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">{error}</p>}
      </div>}
      {gateStep === 'cart' && !wishlistMode && <>
        {detailsFeedback.status === 'success' && <p role="status" className="mt-3 rounded-xl border border-green-200 bg-green-50 p-3 text-xs text-green-800">{detailsFeedback.message}</p>}
        {success && <div className="mt-5 rounded-2xl bg-green-50 p-4"><p className="font-semibold text-green-900">Payment successful</p><p className="mt-1 text-sm text-green-800">Your order has been recorded as Paid.</p>{pickupConfirmationDetails.length > 0 && <div className="mt-4 space-y-3 rounded-xl border border-[#D5C5AA] bg-white/80 p-3 text-xs leading-5 text-[#2F4239]"><b className="block uppercase tracking-wider">Private Studio / Center Collection Details</b>{pickupConfirmationDetails.map((item, index) => <div key={`${item.artist_name}-${index}`} className="border-t border-[#E5DACB] pt-2 first:border-0 first:pt-0"><b>{item.artist_name || 'Artist Studio'}</b><p>{item.address || 'Please contact the Artist / studio for the exact address.'}</p><p>Artist contact: {item.contact_name || item.artist_name} · {item.contact_phone || 'Contact not supplied'}</p><p>Collection instructions: {item.instructions || 'Arrange a private collection appointment before visiting.'}</p></div>)}</div>}<a href="/account" className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-green-900 underline">View My Orders <ArrowUpRight size={13}/></a></div>}
        <div className="mt-5 flex-1">
          {cart.map((painting) => {
            const quoted = bundleQuoteItems[String(painting.id)];
            const linePrice = cartPricingReady && quoted ? Number(quoted.price) * (offerId ? 1 : Number(painting.quantity || 1)) : null;
            return <article key={painting.id} className="mb-3 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-3">
              <div className="mb-1 flex justify-end">
                <button onClick={() => removeItem(painting.id)} className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-clay"><X size={13}/> Remove from Cart</button>
              </div>
              <div className="flex gap-3">
                <img src={painting.image_url} alt={painting.title} loading="lazy" decoding="async" className="h-24 w-20 shrink-0 rounded-xl bg-[#e9ddce] object-contain"/>
                <div className="min-w-0 flex-1">
                  <b className="font-display text-xl">{painting.title}</b>
                  <p className="mt-1 text-xs text-muted">{painting.creator_role === 'Photographer' ? 'Photographed by' : 'Created by'} {painting.artist_name || (painting.creator_role === 'Photographer' ? 'Photography Studio' : 'Artist Studio')}</p>
                  {painting.category === 'Photography' && painting.edition_size && <p className="mt-1 text-[10px] text-muted">Selected size tier: {painting.edition_size}{painting.edition_actual_size ? ` · Photograph print: ${painting.edition_actual_size}` : ''}{painting.photo_aspect_ratio ? ` · Original ratio ${painting.photo_aspect_ratio}` : ''}</p>}
                  {painting.category !== 'Photography' && Number(painting.stock_quantity) > 1 && <label className="mt-2 block text-xs">Quantity
                    <select className="ml-2 rounded border p-1" value={painting.quantity || 1} onChange={event => {
                      const quantity = Number(event.target.value);
                      setCart(current => replaceCartSelection(current, { ...painting, quantity }));
                      setCopyrightConsentAccepted(false);
                    }}>
                      {Array.from({ length: Math.min(20, painting.stock_quantity) }, (_, i) => <option key={i+1}>{i+1}</option>)}
                    </select>
                  </label>}
                  {painting.presentation_label && <p className="mt-1 text-[10px] text-clay">{painting.presentation_label} · {painting.delivery_format}</p>}
                  {painting.category !== 'Photography' && dimensionLabel(painting) && <p className="mt-1 text-[10px] text-muted">{dimensionLabel(painting)}</p>}
                  {painting.is_unavailable === true ? <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-[10px] font-semibold leading-4 text-red-800" role="status">Out of Stock / Sold — Unavailable for Purchase</p> : <>
                    {Number(quoted?.bundle_discount_amount || 0) > 0 && linePrice !== null && <><p className="mt-2 text-xs text-muted line-through">{inr(quoted.base_price)}</p><p className="font-semibold">{inr(linePrice)}</p><span className="discount-pill mt-1 inline-flex">{Math.round(Number(quoted.bundle_discount_percent || 0))}% DISCOUNT · {quoted.bundle_discount_name || 'Curated bundle'}</span></>}
                    {Number(quoted?.coupon_discount_amount || 0) > 0 && linePrice !== null && <p className="mt-1 text-[10px] font-semibold text-[#2F4239]">Coupon saving · {inr(quoted.coupon_discount_amount)}</p>}
                    {!(Number(quoted?.bundle_discount_amount || 0) > 0) && <p className="mt-2 font-semibold">{linePrice !== null ? inr(linePrice) : (bundlePricingError ? 'Price verification required' : 'Verifying current price…')}</p>}
                  </>}
                </div>
              </div>
            </article>;
          })}
          {!cart.length && !success && <div className="rounded-2xl border border-dashed border-[#cfc2b1] p-10 text-center"><p className="font-display text-2xl">Your cart is waiting.</p><p className="mt-2 text-sm text-muted">Return to the gallery to discover an original work.</p></div>}
          {cart.length > 0 && !availableCart.length && <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800" role="status">All saved Cart items are sold or unavailable. Remove them to clear your basket; payment is disabled.</p>}
        </div>
        {availableCart.length > 0 && <>
          <div className="mt-4 border-t border-[#D5C5AA] pt-4">
            <CartOffers offers={hostOffers} paintings={paintings} cart={availableCart} selectedId={selectedOfferId}
              select={id => { setOfferId(id); setCopyrightConsentAccepted(false); }} applied={cartPricingReady && Boolean(offerId)}
              open={painting => { setDrawer(false); openArtworkDetails(painting); }} />
            {pendingOffer && <p className="mb-2 text-xs" role="status">Complete the offer or remove it to continue at the regular cart price.</p>}
            {bundlePricingBusy && <p className="mb-2 text-[10px] text-muted">Verifying current artwork prices and eligible offers…</p>}
            {bundlePricingError && <p className="mb-2 rounded-lg border border-red-200 bg-red-50 p-3 text-[10px] text-red-800" role="alert">{bundlePricingError}</p>}
            {bundleAppliedOffer && <p className="mb-3 rounded-xl border border-[#B88746]/45 bg-[#F5EBD9] px-3 py-2 text-[10px] leading-5 text-[#71522B]">{bundleAppliedOffer.discount_percent}% Curatorial Bundle Privilege applied · {bundleAppliedOffer.name}</p>}
            {bundleUnlockProgress && <p className="mb-3 rounded-xl border border-[#B88746]/35 bg-[#FCFBF7] px-3 py-2 text-[10px] leading-5 text-[#6E5A40]">Add {bundleUnlockProgress.remaining_quantity} more eligible {bundleUnlockProgress.remaining_quantity === 1 ? 'work' : 'works'} to unlock {bundleUnlockProgress.discount_percent}% Curatorial Bundle Privilege · {bundleUnlockProgress.name}</p>}
            <div className="rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-3">
              <label className="block text-[9px] font-bold uppercase tracking-wider text-muted">Have a coupon code?</label>
              <div className="mt-2 flex gap-2">
                <input className="field min-w-0 flex-1" value={couponInput} onChange={event=>setCouponInput(event.target.value.toUpperCase())} placeholder="Enter coupon code" maxLength={24} disabled={Boolean(appliedCouponCode)}/>
                {appliedCouponCode ? <button type="button" className="btn-secondary" onClick={()=>{setAppliedCouponCode('');setCouponInput('');setCouponFeedback({status:'',message:''});}}>Remove</button> : <button type="button" className="btn-secondary" disabled={!couponInput.trim()||bundlePricingBusy} onClick={()=>{setCouponFeedback({status:'loading',message:'Checking coupon…'});setAppliedCouponCode(couponInput.trim());}}>Apply</button>}
              </div>
              {couponFeedback.message&&<p className={`mt-2 text-[10px] ${couponFeedback.status==='error'?'text-red-700':couponFeedback.status==='success'?'text-[#2F4239]':'text-muted'}`} role="status">{couponFeedback.message}</p>}
              {!bundleQuote?.shipping_included && hasPaintingItems && <><div className="mt-4 flex justify-between text-sm"><span>Artwork Price</span><b>{cartPricingReady ? inr(paintingArtworkSubtotal) : 'Verifying…'}</b></div><div className="mt-2 flex justify-between text-sm"><span>Artist Protective Packaging</span><b>{cartPricingReady ? (paintingPackingSubtotal > 0 ? inr(paintingPackingSubtotal) : 'Included') : 'Verifying…'}</b></div></>}
              {hasPaintingItems && hasPhotographyItems && <div className="mt-2 flex justify-between text-sm"><span>Fine-Art Photography MRP</span><b>{cartPricingReady ? inr(photographyMrpSubtotal) : 'Verifying…'}</b></div>}
              <div className="mt-2 flex justify-between text-sm"><span>{hasPaintingItems ? 'Total MRP' : 'Artwork / Photography MRP Subtotal'}</span><b>{cartPricingReady ? inr(subtotal) : 'Verifying…'}</b></div>
              {cartPricingReady && !verifiedLocationTotal && <p role="alert" className="mt-2 text-sm text-red-700">Your basket price changed. Reopen the basket to refresh the delivery total.</p>}
              {ratesReady && (locationExtra > 0 || inclusiveQuote?.express_only) ? (
                <div className="mt-3 rounded-xl border border-[#D5C5AA] bg-white/60 p-3 text-sm" role="status">
                  <div className="flex items-baseline justify-between gap-3 font-semibold">
                    <span>{inclusiveQuote.express_only ? 'Only Express delivery is available' : 'Delivery'} for PIN {profile.pincode}</span>
                    <span className="shrink-0">{locationExtra > 0 ? '+' + deliveryMoney(locationExtra) : 'Free'}</span>
                  </div>
                  {inclusiveQuote.delivery_days && <p className="mt-1 text-xs">{transitEstimate(inclusiveQuote.delivery_days)}</p>}
                  {locationExtra > 0 && <>
                    <p className="mt-2 text-xs leading-5 text-muted">We’ve applied your included shipping credit. You pay only the remaining delivery cost.</p>
                    <a className="house-action mt-3" href="/account">Change delivery address <ArrowUpRight size={15} /></a>
                  </>}
                </div>
              ) : ratesReady && !offerId && inclusiveQuote?.faster_extra != null ? (
                <fieldset className="mt-3" disabled={busy}>
                  <legend className="text-sm font-semibold">Delivery</legend>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {[false, true].map(express => (
                      <label key={String(express)} className="cursor-pointer">
                        <input className="peer sr-only" type="radio" name="deliverySpeed"
                          checked={fasterSelected === express} onChange={() => fetchRates(null, express)} />
                        <span className="block rounded-xl border border-[#D5C5AA] bg-white/60 p-3 text-sm text-[#2F4239] peer-checked:border-[#2F4239] peer-checked:bg-[#2F4239] peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-[#B88746] peer-focus-visible:ring-offset-2">
                          <b className="block">{express ? 'Express' : 'Standard'}</b>
                          {express && inclusiveQuote.faster_extra ? '+' + deliveryMoney(inclusiveQuote.faster_extra) : 'Free'}
                          <small className="mt-1 block text-[11px] leading-4">{transitEstimate(express ? inclusiveQuote.faster_days : inclusiveQuote.delivery_days)}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : bundleQuote?.shipping_included ? <p className="mt-2 text-sm font-semibold text-green-800">{destinationCountry === 'IN' ? (ratesReady ? ['Standard delivery · Free', transitEstimate(inclusiveQuote?.delivery_days)].filter(Boolean).join(' · ') : 'Checking delivery for your PIN…') : 'Insured international delivery included'}</p> : <div className="mt-2 flex justify-between text-sm"><span>{destinationCountry === 'IN' ? 'Live Courier Shipping' : 'International Air Courier · DDU'}</span><b>{ratesReady ? inr(shippingTotal) : (ratesBusy ? 'Calculating…' : 'Awaiting rate')}</b></div>}
              {!bundleQuote?.shipping_included && hasPhotographyItems && <p className="mt-3 text-[10px] leading-5 text-muted">{bundleQuote?.shipping_included ? 'Fine-Art Photography MRP includes print preparation, selected presentation, protective packing and insured delivery.' : 'Fine-Art Photography MRP includes print preparation, selected presentation and protective packing. Live courier delivery is calculated separately.'}</p>}
              <div className="mt-3 flex justify-between border-t border-[#D5C5AA] pt-3 font-semibold"><span>Total Payable</span><span className="text-clay">{total !== null ? deliveryMoney(total) : 'Awaiting verified prices'}</span></div>{destinationCountry !== 'IN' && total !== null && <p className="mt-2 text-right text-[10px] text-muted">International MRP includes insured delivery · Import duties may apply <LocalCurrencyEstimate rupees={total} /></p>}
              {!cartPricingReady && <p className="mt-2 text-[9px] leading-4 text-muted">Payment remains disabled until the server verifies the exact selected size, presentation and current artwork prices.</p>}
            </div>
          </div>
          <div className="mt-4 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4">
            <div className="flex items-center justify-between gap-3"><p className="eyebrow">Delivering to</p><button type="button" onClick={refreshSavedAddress} disabled={loadingSavedAddress} aria-busy={loadingSavedAddress} className="inline-flex items-center gap-2 text-[9px] font-bold uppercase tracking-wider text-clay underline disabled:opacity-50">{loadingSavedAddress ? <><span className="inline-spinner"/> Refreshing…</> : 'Refresh saved address'}</button></div>
            <label className="mt-3 block"><span className="text-[9px] font-bold uppercase tracking-wider text-muted">Destination</span><select className="field mt-1 w-full" value={destinationCountry} onChange={(event) => { setDestinationCountry(event.target.value); setRates([]); setChosen({}); setRatesQuoteFingerprint(''); lastAutoRateKeyRef.current = ''; }} aria-label="Destination country / region">{INTERNATIONAL_DESTINATIONS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}</select></label>
            {destinationCountry === 'IN' ? (loadingSavedAddress && !profile.full_name && !profile.address && !profile.pincode ? <p className="mt-3 text-xs text-muted">Loading saved delivery address…</p> : <>
              <p className="mt-2 text-sm font-semibold">{[profile.full_name, profile.phone ? (String(profile.phone).startsWith('+91') ? profile.phone : `+91 ${profile.phone}`) : ''].filter(Boolean).join(' · ') || 'Delivery contact not saved yet.'}</p>
              <p className="mt-1 text-xs leading-5 text-muted">{[profile.address, profile.landmark, profile.locality, profile.city, profile.state].filter(Boolean).join(', ') || 'Add your street address in My Details.'}</p>
            <label className="mt-3 block"><span className="text-[9px] font-bold uppercase tracking-wider text-muted">Delivery PIN Code</span><input type="text" inputMode="numeric" autoComplete="postal-code" maxLength={6} pattern="[0-9]{6}" value={profile.pincode} onChange={(event) => updateProfile({ pincode: event.target.value })} placeholder="Enter 6-digit PIN code" className="field mt-1 w-full" aria-label="Delivery PIN Code" /></label>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><a href="/account" className="text-[10px] font-bold uppercase tracking-wider text-clay underline">Edit in My Details</a></div>
            </> ) : <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {[[ 'fullName','Full name'],['phone','International contact number'],['address','Street address'],['locality','Apartment / locality'],['city','City'],['state','State / Province'],['postalCode','Postal / ZIP code'],['country',internationalRequest ? 'Destination country (2-letter code)' : 'Destination country']].map(([key,label]) => <label className="label" key={key}>{label}<input className="field mt-1 w-full" value={internationalAddress[key]} onChange={(event) => setInternationalAddress((current) => ({ ...current, [key]: event.target.value }))} required={['fullName','phone','address','city','postalCode','country'].includes(key)} /></label>)}
              <p className="sm:col-span-2 rounded-lg bg-[#ECE2D0]/70 px-3 py-2 text-[10px] leading-5 text-muted">{internationalRequest ? 'Framed paintings and photographs can travel in a fitted frame box or crate. Your quote uses the packed dimensions and delivery address.' : 'International delivered pricing uses the selected presentation and packed parcel size. Import customs and duties are payable by the recipient where applicable.'}</p>
            </div>}
          </div>
          {internationalRequest && destinationCountry !== 'IN' && <button type="button" className="btn-primary mt-4" onClick={async () => {
            try {
              const selections = availableCart.map(item => ({ paintingId: item.id, quantity: item.quantity || 1, edition_grade: item.edition_grade,
                edition_size_option: item.edition_size_option, edition_size: item.edition_size, presentation_key: item.presentation_key,
                photography_substrate_key: item.photography_substrate_key, photography_presentation_format: item.photography_presentation_format,
                art_o_adda_presentation_key: item.art_o_adda_presentation_key, art_o_adda_frame_id: item.art_o_adda_frame_id,
                art_o_adda_frame_name: item.art_o_adda_frame_name, art_o_adda_frame_image_url: item.art_o_adda_frame_image_url,
                frame_finish_id: item.frame_finish_id, frame_finish_name: item.frame_finish_name, frame_finish_image_url: item.frame_finish_image_url,
                frame_catalogue_category: item.frame_catalogue_category }));
              const response = await portalFetch('/api/international-quotes', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'request', destination: internationalAddress, selections }) });
              const data = await response.json();
              if (!response.ok) throw new Error(data.error);
              setMessage('Quote requested. Review the delivered price and customs terms in Account under Existing Orders & Tracking.');
            } catch (error) { setError(error.message); }
          }}>Request international delivered quote</button>}
          {ratesFeedback.message && <p className={`mt-3 rounded-xl border p-3 text-xs ${ratesFeedback.status === 'error' ? 'border-red-200 bg-red-50 text-red-800' : ratesFeedback.status === 'success' ? 'border-green-200 bg-green-50 text-green-800' : 'border-[#D5C5AA] bg-white/70 text-muted'}`} role={ratesFeedback.status === 'error' ? 'alert' : 'status'}>{ratesFeedback.status === 'loading' && <span className="inline-spinner mr-2 align-middle"/>}{ratesFeedback.message}</p>}
          {ratesReady && rates.length > 0 && <div className="mt-4">
            <h3 className="font-display text-2xl">Choose a delivery option for each dispatch location</h3>
            <div className="mt-3 grid gap-4">
              {rates.map((group) => {
                const serviceableCount = group.couriers.filter((courier) => courier.delivery_mode === 'shiprocket').length;
                const parcel = group.package || {};
                return <section key={group.groupKey} className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <b className="font-display text-xl">{group.dispatchType === 'photography' ? 'Fine-Art Photography' : group.artistName}</b>
                      <p className="text-[10px] text-muted">{group.itemCount} {group.dispatchType === 'photography' ? (group.itemCount === 1 ? 'photograph' : 'photographs') : (group.itemCount === 1 ? 'artwork' : 'artworks')} prepared for delivery</p>
                    </div>
                    <span className="pill">{group.dispatchType === 'photography' ? 'Fine-art print dispatch' : 'Artist studio'}</span>
                  </div>
                  <p className="mb-3 rounded-lg bg-[#ECE2D0]/70 px-3 py-2 text-[10px] leading-5 text-muted">
                    Shiprocket returned {serviceableCount} live serviceable courier option(s) for this pickup PIN, your delivery PIN and the parcel dimensions below. Other carriers are not displayed unless Shiprocket reports them as available.
                    {parcel.length_cm && parcel.breadth_cm && parcel.height_cm ? ` Parcel dimensions supplied for the quote: ${cmToInchesLabel(parcel.length_cm)} × ${cmToInchesLabel(parcel.breadth_cm)} × ${cmToInchesLabel(parcel.height_cm)} in.` : ''}
                  </p>
                  <div className="grid gap-2">
                    {group.couriers.map((rate) => {
                      const quoteParts = [
                        ['Freight charge', rate.freight_charge], ['Coverage charges', rate.coverage_charges],
                        ['Other charges', rate.other_charges], ['Entry tax', rate.entry_tax],
                        ['COD charges', rate.cod_charges], ['RTO charges', rate.rto_charges],
                      ].filter(([, value]) => value !== null && value !== undefined && value !== '');
                      return <div key={rate.courier_company_id} className={`rounded-xl border p-3 ${chosen[group.groupKey]?.courier_company_id === rate.courier_company_id ? 'border-clay bg-[#f7eee6]' : 'border-[#D5C5AA] bg-white/55'}`}>
                        <label className="flex cursor-pointer items-center justify-between gap-3">
                          <span className="flex min-w-0 items-start gap-2">
                            <input type="radio" className="mt-1" name={`courier-${group.groupKey}`} checked={chosen[group.groupKey]?.courier_company_id === rate.courier_company_id} onChange={() => setChosen((current) => ({ ...current, [group.groupKey]: rate }))} />
                            <span className="min-w-0">
                              <b className="block text-sm">{rate.courier_name}</b>
                              <small className="block text-muted">{rate.description || rate.etd || 'Delivery estimate unavailable'}</small>
                              {rate.estimated_delivery_days !== null && rate.estimated_delivery_days !== undefined && <small className="block text-[9px] text-muted">Shiprocket delivery estimate: {rate.estimated_delivery_days}</small>}
                              {rate.delivery_mode === 'studio_pickup' ? <small className="text-[9px] font-semibold text-[#2F4239]">Complimentary collection · available for eligible painting orders</small> : <small className="text-[9px] text-muted">Live Shiprocket rate · no Artiste™ shipping markup</small>}
                            </span>
                          </span>
                          <b className="whitespace-nowrap text-green-800">{inr(rate.rate)}</b>
                        </label>
                        {rate.delivery_mode === 'shiprocket' && <details className="mt-2 border-t border-[#D5C5AA]/70 pt-2 text-[9px] text-muted">
                          <summary className="cursor-pointer font-semibold uppercase tracking-wider text-[#745B3A]">View returned quote details</summary>
                          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                            {rate.charge_weight !== null && rate.charge_weight !== undefined && <p>Shiprocket billable weight: <b>{/\bkg\b/i.test(String(rate.charge_weight)) ? rate.charge_weight : `${rate.charge_weight} kg`}</b></p>}
                            {rate.zone && <p>Courier zone: <b>{rate.zone}</b></p>}
                            {rate.rating !== null && rate.rating !== undefined && <p>Shiprocket rating: <b>{rate.rating}</b></p>}
                            {quoteParts.map(([label, value]) => <p key={label}>{label}: <b>{inr(value)}</b></p>)}
                            {!quoteParts.length && <p>Shiprocket did not return a separate charge-component breakdown for this service. The displayed amount is its full quoted rate; no extra fee is added here.</p>}
                          </div>
                          <p className="mt-2">The billable weight and component details are returned by Shiprocket. Billable weight can reflect actual parcel weight or courier-specific volumetric weight. The amount on the right is the full courier quote; component amounts shown here must not be added a second time.</p>
                        </details>}
                      </div>;
                    })}
                  </div>
                </section>;
              })}
            </div>
          </div>}
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4 text-xs leading-5 text-[#2F4239]">
            <input type="checkbox" checked={copyrightConsentAccepted} onChange={(event) => setCopyrightConsentAccepted(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-[#2F4239]" required aria-required="true"/>
            <span><strong className="block text-[10px] font-bold uppercase tracking-[.12em]">Collector Copyright &amp; Personal Acquisition Consent</strong><span className="mt-1 block">I confirm that this artwork is being acquired for my personal collection or private display. I understand that buying the physical artwork does not transfer copyright or reproduction rights. I will not reproduce, publish, distribute, license, or commercially exploit the artwork without the rights holder’s prior written permission, except where applicable law permits.</span></span>
          </label>
          <div className="mt-4 rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-[10px] leading-5 text-muted"><b className="text-ink">Shipping &amp; cancellation policy — please review before payment.</b> Orders are prepared and handed over to the exact courier you selected within 72 hours of order confirmation, with a signed COA; photography editions also include white cotton art-handling gloves. You may cancel from Account → My Orders only while Awaiting Packing / In Preparation and before “Mark Packed &amp; Schedule Courier Pickup” is selected. A valid pre-packing cancellation is fully refunded to your original payment method within 5–7 business days. Once packed, in production or scheduled for pickup, the order is non-cancellable and non-returnable. Report physical transit damage to artiste.galleryindia@gmail.com within 48 hours with clear outer-box photographs and a continuous unboxing video. <a href="/shipping-returns" className="font-semibold text-clay underline">Read the full policy.</a></div>
          <button onClick={checkout} disabled={busy || pendingOffer || !copyrightConsentAccepted || !cartPricingReady || !ratesReady || total === null} aria-busy={busy} className="btn-primary mt-4 w-full">
            {busy ? <><span className="inline-spinner"/> Processing payment…</> : <>Pay {total !== null ? deliveryMoney(total) : '—'} with Razorpay <IndianRupee size={15}/></>}
          </button>
          {checkoutFeedback.message && <p className={`mt-3 rounded-xl border p-3 text-xs ${checkoutFeedback.status === 'error' ? 'border-red-200 bg-red-50 text-red-800' : checkoutFeedback.status === 'success' ? 'border-green-200 bg-green-50 text-green-800' : 'border-[#D5C5AA] bg-white/70 text-muted'}`} role={checkoutFeedback.status === 'error' ? 'alert' : 'status'}>{checkoutFeedback.status === 'loading' && <span className="inline-spinner mr-2 align-middle"/>}{checkoutFeedback.message}</p>}

        </>}
      </>}
    </aside></div>}
  </main>;
}
