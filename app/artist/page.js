"use client";

import { Component, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowUpRight,
  BadgeCheck,
  Landmark,
  LogOut,
  MapPin,
  Palette,
  PenLine,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import {
  clearPortalSession,
  getPortalSession,
  portalFetch,
  subscribePortalSession,
} from '@/lib/client-auth';
import ArtHouse3DStage from '@/components/ArtHouse3DStage';
import EmailOtpAuth from '@/components/EmailOtpAuth';
import IndianAddressForm from '@/components/IndianAddressForm';
import FoundingArtistApplication from '@/components/FoundingArtistApplication';
import ImageCropperModal from '@/components/ImageCropperModal';
import {commissionTerms, splitSale} from '@/lib/commission';
import CleanPaintingImage from '@/components/CleanPaintingImage';
import PerspectiveArtworkCropper from '@/components/PerspectiveArtworkCropper';
import SegmentedToggle from '@/components/SegmentedToggle';
import StudioStepRail from '@/components/StudioStepRail';
import { restraightenArtwork } from '@/lib/artwork-straighten';
import { internationalExportPrice } from '@/lib/art-o-adda';
import AccountSettings from '@/components/AccountSettings';
import PasswordInput from '@/components/PasswordInput';
import { uploadArtworkFiles } from '@/lib/artwork-direct-upload';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import { compressImageForUpload } from '@/lib/browser-image-compression';
import { normaliseIndianPhone } from '@/lib/india-address';
import { PAINTING_FRAMED_FORMAT } from '@/lib/artist-presentation';
import { ART_O_ADDA_NAME, isArtOAddaArtist } from '@/lib/art-o-adda';
import { approximatePaperSizeLabel } from '@/lib/standard-paper-size';
import { PAINTER_PACKAGING_METHODS, calculatePainterParcel, getArtworkDimensionsIn, getDefaultPainterPackagingDepth, getDefaultPainterPackagingMethod, getSuggestedFramedOuterDimensions, hasFramedPresentation, resolveFramedOuterDimensions } from '@/lib/painter-packaging';

class ArtistOrdersErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error, info) {
    console.error('[Artist Portal] Orders list rendering failed safely:', error, info?.componentStack || '');
  }
  render() {
    if (this.state.hasError) {
      return (
        <section role="alert" className="mt-7 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <b>Order details are temporarily unavailable.</b>
          <p className="mt-1 text-xs leading-5">Your Artist Portal and profile remain available. Please refresh the order list or contact Artiste™ Host support if this message continues.</p>
        </section>
      );
    }
    return this.props.children;
  }
}

const Interactive3DPaintingViewer = dynamic(() => import('@/components/Interactive3DPaintingViewer'), { ssr: false });
const ArtistPrivateEarnings = dynamic(
  () => import('@/components/ArtistPrivateEarnings'),
  { ssr: false, loading: () => null }
);

const money = (value) => new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
}).format(Number(value || 0));

function parseIstDateTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;

  // Zone-free Shiprocket scan strings are IST wall-clock values. Explicit
  // offsets (including +05:30) and UTC ISO strings are real instants and are
  // formatted below in Asia/Kolkata without subtracting the offset twice.
  const zoneFree = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw);
  const parsed = new Date(zoneFree ? `${raw.replace(' ', 'T')}+05:30` : raw);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function formatIstDateTime(value) {
  const parsed = parseIstDateTime(value);
  return parsed ? parsed.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
  }) : '—';
}

function sortedTrackingHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.map((scan, index) => ({ scan, index, parsed: parseIstDateTime(scan?.timestamp || scan?.date || scan?.activity_date) }))
    .sort((a, b) => {
      if (a.parsed && b.parsed) return b.parsed.getTime() - a.parsed.getTime() || a.index - b.index;
      if (a.parsed) return -1;
      if (b.parsed) return 1;
      return a.index - b.index;
    })
    .map(({ scan }) => scan);
}

function pickupDateFromTrackingHistory(shipment = {}) {
  const pickupScan = sortedTrackingHistory(shipment.tracking_history).find((scan) =>
    /pickup generated|pickup scheduled/i.test(String(scan?.status || scan?.activity || scan?.status_text || ''))
  );
  const raw = String(pickupScan?.timestamp || pickupScan?.date || pickupScan?.activity_date || '').trim();
  if (!raw) return '';
  // Historical values created by the old formatter carry a +05:30 suffix on
  // an IST wall-clock value. Preserve its calendar day for the pickup-date
  // fallback; new values are stored as UTC ISO (Z) and are formatted normally.
  const legacyLocal = raw.match(/^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\+05:30$/i);
  if (legacyLocal) return legacyLocal[1];
  return raw;
}

function formatPickupDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return 'Awaiting real-time Shiprocket confirmation';
  const isoDate = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  // Pickup/EDD fields are date values, not scan instants. Retain the date part
  // when Shiprocket returns a date-time carrying its India offset; scan-history
  // values use the instant-aware formatter above.
  const indiaDateTime = raw.match(/^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\+05:30$/i);
  const parsed = isoDate ? new Date(`${raw}T00:00:00Z`) : (indiaDateTime ? new Date(`${indiaDateTime[1]}T00:00:00Z`) : parseIstDateTime(raw));
  const useUtcDate = Boolean(isoDate || indiaDateTime);
  return parsed && Number.isFinite(parsed.getTime())
    ? parsed.toLocaleDateString('en-IN', { timeZone: useUtcDate ? 'UTC' : 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })
    : raw;
}

function isLocalCollection(shipment = {}) {
  return Number(shipment.courier_id) < 0 || /local delivery|studio pickup|studio collection/i.test(String(shipment.shipment_status || ''));
}
function expectedPickupWindow(shipment = {}) {
  return isLocalCollection(shipment) ? 'Appointment-based' : '10:00 AM – 6:00 PM IST';
}
function expectedPickupDate(shipment = {}) {
  if (isLocalCollection(shipment)) return 'Not applicable — arranged by appointment';
  const status = String(shipment.tracking_status || shipment.shipment_status || '').trim();
  const currentStatusDate = /pickup generated|pickup scheduled/i.test(status) ? shipment.latest_scan_at : '';
  return formatPickupDate(shipment.pickup_scheduled_date || pickupDateFromTrackingHistory(shipment) || currentStatusDate);
}

function isOutForDelivery(shipment = {}) {
  return /out for delivery|\bofd\b/i.test(String(shipment.tracking_status || shipment.shipment_status || ''));
}

function estimatedDeliveryLabel(shipment = {}) {
  return shipment.edd ? formatPickupDate(shipment.edd) : 'Awaiting real-time Shiprocket confirmation';
}

function isShiprocketCancelled(shipment = {}) {
  const status = `${shipment.tracking_status || ''} ${shipment.shipment_status || ''}`;
  const note = `${shipment.dispatch_note || ''} ${shipment.shipment_note || ''}`;
  return /cancelled|canceled/i.test(status) || /previous shipment cancelled in shiprocket/i.test(note);
}

const emptyPickup = {
  full_name: '',
  phone: '',
  address: '',
  landmark: '',
  locality: '',
  city: '',
  state: '',
  pincode: '',
};

const MARKET_CANVAS_SIZES = [
  [8, 10], [10, 12], [12, 16], [14, 18], [16, 20], [18, 24],
  [20, 24], [24, 30], [24, 36], [30, 40], [36, 48],
];

const formatInches = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return String(Number(number.toFixed(2)));
};

// Artist-facing parcel measurements are entered in inches. Keep the existing
// database/API contract in centimetres for Shiprocket and packing calculations.
const centimetresAsInches = (value) => {
  if (value === '' || value === null || value === undefined) return '';
  const number = Number(value);
  return Number.isFinite(number) ? formatInches(number / 2.54) : '';
};
const inchesAsCentimetres = (value) => {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  const number = Number(trimmed);
  return Number.isFinite(number) && number > 0 ? String(Number((number * 2.54).toFixed(2))) : '';
};

function InlineActionFeedback({ feedback }) {
  if (!feedback?.message) return null;
  const success = feedback.type === 'success';
  const loading = feedback.type === 'loading';
  return (
    <p role={success || loading ? 'status' : 'alert'} aria-live="polite"
      className={`mt-3 rounded-xl border px-3 py-2 text-xs leading-5 ${success ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : loading ? 'border-[#D5C5AA] bg-[#F9F4EA] text-[#675B4C]' : 'border-red-200 bg-red-50 text-red-800'}`}>
      {success ? '✓ ' : loading ? '◌ ' : '! '}{feedback.message}
    </p>
  );
}

function achievementPhotoStoragePath(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const match = url.pathname.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/artist-achievements\/(.+)$/i);
    if (!match) return '';
    return decodeURIComponent(match[1]).replace(/^\/+/, '');
  } catch {
    return '';
  }
}

const FRAME_MARGIN_CHOICES = Object.freeze([
  { value: '0', label: 'No Margin (0 in)' },
  { value: '1', label: '1 in Margin (each side · +2 in total)' },
  { value: '2', label: '2 in Margin (each side · +4 in total)' },
]);
const FRAME_BORDER_CHOICES = Object.freeze([
  { value: '1', label: '1 in Frame (each side · +2 in total)' },
  { value: '1.5', label: '1.5 in Frame (each side · +3 in total)' },
  { value: '2', label: '2 in Frame (each side · +4 in total)' },
]);

function calculateFrameOuterDimensions(source = {}) {
  const width = Number(source.artwork_width_in);
  const height = Number(source.artwork_height_in);
  const margin = Number(source.frame_margin_in);
  const border = Number(source.frame_border_in);
  if (![width, height, margin, border].every(Number.isFinite) || width <= 0 || height <= 0 || margin < 0 || border <= 0) return null;
  const addition = 2 * (margin + border);
  return {
    framed_outer_width_in: String(Number((width + addition).toFixed(2))),
    framed_outer_height_in: String(Number((height + addition).toFixed(2))),
  };
}

function applyFrameOuterCalculation(current = {}, patch = {}) {
  const next = { ...current, ...patch };
  if (next.frame_margin_in === 'custom' || next.frame_border_in === 'custom') return next;
  const calculated = calculateFrameOuterDimensions(next);
  return calculated ? { ...next, ...calculated } : next;
}

function inferFrameChoicesFromSavedDimensions(artworkWidth, artworkHeight, outerWidth, outerHeight) {
  const w = Number(artworkWidth);
  const h = Number(artworkHeight);
  const ow = Number(outerWidth);
  const oh = Number(outerHeight);
  if (![w, h, ow, oh].every(Number.isFinite) || w <= 0 || h <= 0 || ow <= 0 || oh <= 0) {
    return { frame_margin_in: '2', frame_border_in: '1' };
  }
  const horizontalEachSide = (ow - w) / 2;
  const verticalEachSide = (oh - h) / 2;
  if (horizontalEachSide < 0 || verticalEachSide < 0 || Math.abs(horizontalEachSide - verticalEachSide) > 0.06) {
    return { frame_margin_in: 'custom', frame_border_in: 'custom' };
  }
  const matches = [];
  for (const margin of FRAME_MARGIN_CHOICES) {
    for (const border of FRAME_BORDER_CHOICES) {
      if (Math.abs(Number(margin.value) + Number(border.value) - horizontalEachSide) <= 0.06) {
        matches.push({ frame_margin_in: margin.value, frame_border_in: border.value });
      }
    }
  }
  return matches.find((choice) => choice.frame_margin_in === '2' && choice.frame_border_in === '1')
    || matches.find((choice) => choice.frame_margin_in === '2' && choice.frame_border_in === '1.5')
    || matches[0]
    || { frame_margin_in: 'custom', frame_border_in: 'custom' };
}

const artworkBlank = {
  category: 'Painting',
  title: '',
  medium: '',
  dimensions: '',
  artwork_width_in: '',
  artwork_height_in: '',
  description: '',
  framed_status: 'Unframed',
  price: '',
  stock_quantity: '1',
  edition_details: '',
  print_details: '',
  weight_kg: '0.5',
  length_cm: '',
  breadth_cm: '',
  height_cm: '',
  delivery_format: 'Stretched Canvas (Gallery-Wrapped, Unframed)',
  delivery_format_other: '',
  packing_mode: 'self',
  self_packing_cost: '0',
  packaging_method: 'flat_5ply_stretched_canvas',
  packaging_depth_in: '1.5',
  framed_outer_width_in: '',
  framed_outer_height_in: '',
  frame_margin_in: '2',
  frame_border_in: '1',
  manual_packed_weight_kg: '',
  // Artist-facing manual carton dimensions are inches; API/storage fields remain centimetres.
  manual_packed_length_in: '',
  manual_packed_breadth_in: '',
  manual_packed_height_in: '',
  artist_fee_grade_1: '1000',
  photo_aspect_ratio: '',
  series_collection: '',
  capture_location: '',
  capture_year: '',
  camera_capture_notes: '',
  photo_orientation: '',
  video_urls: '',
  presentation_mode: 'single',
  pickup_origin: 'artist_personal',
  unframed_price: '',
  framed_price: '',
};

const approvedCrop = {version:2,manual:true,xmin:0,ymin:0,xmax:1000,ymax:1000};
const payoutBlank = {
  account_holder_name: '',
  bank_account_number: '',
  confirm_bank_account_number: '',
  ifsc_code: '',
  upi_id: '',
};

function photoAspectRatioLabel(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return '';
  const ratio = w / h;
  const known = [
    [2 / 3, '2:3'], [3 / 2, '3:2'], [3 / 4, '3:4'],
    [4 / 3, '4:3'], [1, '1:1'], [16 / 9, '16:9'], [9 / 16, '9:16'],
    [5 / 4, '5:4'], [4 / 5, '4:5'],
  ];
  const match = known.find(([value]) => Math.abs(Math.log(ratio / value)) <= 0.018);
  if (match) return match[1];
  return ratio >= 1 ? `${ratio.toFixed(2)}:1` : `1:${(1 / ratio).toFixed(2)}`;
}

async function readPhotoDimensions(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      const dimensions = { width: bitmap.width, height: bitmap.height };
      bitmap.close?.();
      if (dimensions.width > 0 && dimensions.height > 0) return dimensions;
    } catch {}
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error('The browser could not read this image’s pixel dimensions. Enter its aspect ratio manually.'));
      image.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}


export function ArtistStudioWorkspace({ embeddedOrganization = '' }) {
  const router = useRouter();
  const isEmbeddedArtOAdda = embeddedOrganization === 'Art O Adda';

  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileChecking, setProfileChecking] = useState(false);
  const [artist, setArtist] = useState(null);
  const photographerStudio = artist?.creator_role === 'Photographer';
  const isArtOAdda = !photographerStudio && (isEmbeddedArtOAdda || isArtOAddaArtist(artist));
  const [application, setApplication] = useState(null);

  useEffect(() => {
    if (!artist || window.location.hash !== '#settings') return undefined;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById('settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [artist]);

  const [profile, setProfile] = useState({
    artist_name: '',
    creator_role: 'Painter',
    bio: '',
    city: '',
    state: '',
    pickup_location: 'Primary',
  });

  const [pickup, setPickup] = useState(emptyPickup);
  const [profilePhoto, setProfilePhoto] = useState(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState('');
  const [profilePhotoCropSource, setProfilePhotoCropSource] = useState(null);

  const [payoutForm, setPayoutForm] = useState(payoutBlank);
  const [payoutAccount, setPayoutAccount] = useState(null);
  const [verifiedIfsc, setVerifiedIfsc] = useState(null);

  const [artworks, setArtworks] = useState([]);
  const [artistWorksFilter, setArtistWorksFilter] = useState('Listed Works');
  const [stockDrafts, setStockDrafts] = useState({});
  const [ledger, setLedger] = useState([]);
  const [fulfilmentOrders, setFulfilmentOrders] = useState([]);
  const [ordersExpanded, setOrdersExpanded] = useState(false);
  const [packingBusyId, setPackingBusyId] = useState('');
  const [trackingSyncBusyId, setTrackingSyncBusyId] = useState('');
  const [achievements, setAchievements] = useState([]);
  const [achievementForm, setAchievementForm] = useState({ title: '', year: String(new Date().getFullYear()), description: '' });
  const [achievementPhotos, setAchievementPhotos] = useState([]);
  const [editingAchievementId, setEditingAchievementId] = useState(null);
  const [achievementExistingPhotos, setAchievementExistingPhotos] = useState([]);
  const [achievementBusy, setAchievementBusy] = useState(false);
  const [signatureFile, setSignatureFile] = useState(null);
  const [signatureCropSource, setSignatureCropSource] = useState(null);
  const [signatureBusy, setSignatureBusy] = useState(false);
  const [signatureStatus, setSignatureStatus] = useState('');
  const [experienceSaving, setExperienceSaving] = useState(false);

  const [form, setForm] = useState(artworkBlank);
  const [photos, setPhotos] = useState([]);
  const [paintingOriginalPhoto, setPaintingOriginalPhoto] = useState(null);
  const [paintingOriginalPreviewUrl, setPaintingOriginalPreviewUrl] = useState('');
  const [paintingUploadCrop, setPaintingUploadCrop] = useState(null);
  const [paintingCropperRequest, setPaintingCropperRequest] = useState(null);
  const [paintingEditMasterCrop, setPaintingEditMasterCrop] = useState(null);
  const paintingPreviewUrlsRef = useRef([]);
  const [editingPaintingId, setEditingPaintingId] = useState(null);
  const [savingPaintingId, setSavingPaintingId] = useState(null);
  const [actionFeedback, setActionFeedback] = useState({});
  const setActionResult = (key, type, message) => setActionFeedback((current) => ({
    ...current,
    [key]: { type, message },
  }));
  const [paintingEditForm, setPaintingEditForm] = useState({});
  const [paintingEditPhotos, setPaintingEditPhotos] = useState([]);
  const [paintingEditGalleryImages, setPaintingEditGalleryImages] = useState([]);
  const [selectedStudioImages, setSelectedStudioImages] = useState({});

  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [ifscBusy, setIfscBusy] = useState(false);

  function revokePaintingPreviewUrls() {
    paintingPreviewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    paintingPreviewUrlsRef.current = [];
  }

  useEffect(() => () => {
    paintingPreviewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    paintingPreviewUrlsRef.current = [];
  }, []);

  function handleOriginalPaintingFilesSelected(event) {
    const selected = Array.from(event.target.files || []).slice(0, 5);
    revokePaintingPreviewUrls();
    setPhotos(selected);
    setPaintingUploadCrop(null);
    setPaintingCropperRequest(null);

    const masterFile = selected[0] || null;
    setPaintingOriginalPhoto(masterFile);
    if (!masterFile) {
      setPaintingOriginalPreviewUrl('');
      return;
    }

    const originalPreviewUrl = URL.createObjectURL(masterFile);
    paintingPreviewUrlsRef.current.push(originalPreviewUrl);
    setPaintingOriginalPreviewUrl(originalPreviewUrl);

    // Original Painting selection opens the local four-corner tool immediately.
    // Fine-Art Photography follows its unchanged upload path and never opens it.
    if (!photographerStudio) {
      setPaintingCropperRequest({ kind: 'upload', file: masterFile });
    }
  }

  function applyPerspectiveArtworkCrop(result) {
    const request = paintingCropperRequest;
    if (!request || !result?.file || !result?.previewUrl) return;
    paintingPreviewUrlsRef.current.push(result.previewUrl);

    if (request.kind === 'upload') {
      setPhotos((current) => [result.file, ...current.slice(1)]);
      setPaintingUploadCrop(result);
    } else if (request.kind === 'edit' && request.painting?.id) {
      const paintingId = request.painting.id;
      const previousCrop = paintingEditMasterCrop?.paintingId === paintingId
        ? paintingEditMasterCrop
        : null;
      const originalMasterUrl = String(
        previousCrop?.originalMasterUrl || request.painting.image_url || request.imageUrl || paintingEditGalleryImages[0] || ''
      ).trim();
      // Replace any staged crop file rather than accidentally uploading an
      // earlier intermediate crop when the artist re-crops the preview.
      setPaintingEditPhotos((current) => [
        result.file,
        ...current.filter((item) => item !== result.file && item !== previousCrop?.file),
      ]);
      setPaintingEditMasterCrop({
        paintingId,
        file: result.file,
        previewUrl: result.previewUrl,
        width: result.width,
        height: result.height,
        corners: result.corners,
        quarterTurns: result.quarterTurns,
        sourceFile: request.file,
        sourceUrl: request.imageUrl,
        reusePrimaryMaster: request.reusePrimaryMaster,
        originalMasterUrl,
        originalGalleryImages: previousCrop?.originalGalleryImages || [...paintingEditGalleryImages],
      });
    }

    setPaintingCropperRequest(null);
  }

  function openNewPaintingCropper() {
    // Always start from the raw photo, so quality never drops on a second try.
    const sourceFile = paintingOriginalPhoto;
    if (!sourceFile) return;
    setPaintingCropperRequest({ kind: 'upload', file: sourceFile, initialCrop: paintingUploadCrop });
  }

  function resetNewPaintingToOriginal() {
    if (!paintingOriginalPhoto) return;
    setPaintingCropperRequest(null);
    setPhotos((current) => [paintingOriginalPhoto, ...current.slice(1)]);
    setPaintingUploadCrop(null);
  }

  function resetExistingPaintingMasterCrop(painting) {
    if (!painting || paintingEditMasterCrop?.paintingId !== painting.id) return;
    const cropFile = paintingEditMasterCrop.file;
    setPaintingCropperRequest(null);
    setPaintingEditPhotos((current) => current.filter((item) => item !== cropFile));
    setPaintingEditGalleryImages(paintingEditMasterCrop.originalGalleryImages || [paintingEditMasterCrop.originalMasterUrl].filter(Boolean));
    setPaintingEditMasterCrop(null);
  }

  async function openExistingPaintingCropper(painting) {
    if (!painting?.id || photographerStudio || painting.category === 'Photography') return;
    const pendingCrop = paintingEditMasterCrop?.paintingId === painting.id
      ? paintingEditMasterCrop
      : null;
    let sourceFile = pendingCrop?.sourceFile || null;
    let sourceImageUrl = pendingCrop?.sourceUrl || String(painting.image_url || paintingEditGalleryImages[0] || '').trim();
    if (!pendingCrop && !sourceFile) {
      // The full-resolution master gives a far sharper result than the web preview.
      try {
        const master = await api(`/api/artist/paintings/${painting.id}/master`);
        if (master.url) sourceImageUrl = master.url;
      } catch (masterError) { console.warn('Using the gallery preview for re-cropping:', masterError?.message || masterError); }
    }
    if (!sourceFile && !sourceImageUrl) {
      document.getElementById(`painting-master-crop-source-${painting.id}`)?.click();
      return;
    }
    if (!sourceFile) {
      try {
        const response = await fetch(sourceImageUrl);
        if (response.ok) {
          const blob = await response.blob();
          if (blob.type.startsWith('image/')) {
            sourceFile = new File([blob], new URL(sourceImageUrl).pathname.split('/').pop() || 'artwork', { type: blob.type });
          }
        }
      } catch {}
    }
    setPaintingCropperRequest({
      kind: 'edit',
      file: sourceFile,
      imageUrl: sourceImageUrl,
      painting,
      initialCrop: pendingCrop,
      reusePrimaryMaster: pendingCrop?.reusePrimaryMaster ?? true,
    });
  }

  function handleExistingPaintingCropFileSelected(event, painting) {
    const selectedFile = event.target.files?.[0] || null;
    event.target.value = '';
    if (!selectedFile) return;
    if (selectedFile.size > 50 * 1024 * 1024) {
      setActionResult(`edit-${painting.id}`, 'error', 'The original master photo must be 50 MB or smaller.');
      return;
    }
    setPaintingCropperRequest({ kind: 'edit', file: selectedFile, imageUrl: '', painting });
  }

  const [editingDetails, setEditingDetails] = useState(false);
  const [editingPayout, setEditingPayout] = useState(false);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Primitive identity key: getPortalSession() returns a fresh object on each read.
  // Never use that object itself as an effect dependency.
  const sessionToken = session?.access_token || '';
  const sessionUserId = session?.user?.id || '';
  const sessionAccountType =
    session?.accountType || session?.user?.user_metadata?.account_type || '';
  const sessionCreatorRole =
    session?.creatorRole || session?.user?.user_metadata?.creator_role || '';

  const studioSessionKey =
    sessionToken && sessionUserId && sessionAccountType === 'artist'
      ? `${sessionAccountType}:${sessionCreatorRole}:${sessionUserId}:${sessionToken}`
      : '';

  const studioLoadKeyRef = useRef('');

  /* ==========================================
     UNIFIED SIGNED PORTAL AUTHENTICATION

     Supports:
     - artiste_portal_session HTTP-only cookie
     - Custom HMAC-signed Bearer token
     - Separate Customer and Artist sessions
     - Separate Painter and Photographer identities
  ========================================== */

  useEffect(() => {
    let active = true;

    const syncPortalSession = () => {
      if (!active) return;

      const value = getPortalSession('artist');

      setSession(value);
      setAuthLoading(false);

      if (!value) {
        setArtist(null);
        setApplication(null);
        setArtworks([]);
        setLedger([]);
        setPayoutAccount(null);
        setPayoutForm(payoutBlank);
        setVerifiedIfsc(null);
      }
    };

    syncPortalSession();

    const unsubscribe = subscribePortalSession(syncPortalSession);

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  /* ==========================================
     DISCIPLINE DEFAULTS
  ========================================== */

  useEffect(() => {
    if (!artist) return;
    setForm((current) => current.title || current.medium || current.price
      ? current
      : { ...current, category: artist.creator_role === 'Photographer' ? 'Photography' : 'Painting' });
  }, [artist?.id, artist?.creator_role]);

  /* ==========================================
     PRIVATE ARTIST PAYOUT CALCULATIONS
     Rendered only inside the authenticated Creator Studio.
  ========================================== */

  const saleCreator = {creator_role:photographerStudio ? 'Photographer' : 'Painter',
    organization_name:isArtOAdda ? 'Art O Adda' : '', is_founding_artist:artist?.is_founding_artist};
  const {rate:artistCommissionRate,founder} = commissionTerms(saleCreator);
  const tierLabel = photographerStudio ? 'Photographer 75% / Artiste 25%' : isArtOAdda
    ? 'Art O Adda 70% artist / 15% mentor / 15% Artiste'
    : founder ? 'Founding painter 80% / Artiste 20%' : 'Painter 75% / Artiste 25%';
  const artistShareRate = 1 - artistCommissionRate;
  const previewArtworkPrice = Math.max(0, Number(form.presentation_mode === 'both' ? form.unframed_price : form.price) || 0);
  const previewSelfPackingCost = form.packing_mode === 'self' ? Math.max(0, Number(form.self_packing_cost) || 0) : 0;
  const previewSplit = splitSale(saleCreator,previewArtworkPrice,previewSelfPackingCost);
  const previewPlatformShare = previewSplit.platform_fee;
  const previewArtistTotal = previewSplit.artist_payout;
  const editSelectedPresentation = paintingEditForm.presentation_options?.options?.find((option) => option.key === paintingEditForm.presentation_options?.default_key) || paintingEditForm.presentation_options?.options?.[0];
  const editArtworkPrice = Math.max(0, Number(editSelectedPresentation?.price ?? paintingEditForm.price) || 0);
  const editSelfPackingCost = paintingEditForm.packing_mode === 'self' ? Math.max(0, Number(paintingEditForm.self_packing_cost) || 0) : 0;
  const {artist_payout:editArtistPayout,platform_fee:editPlatformPayout,organization_fee:editMentorShare} = splitSale(saleCreator,editArtworkPrice,editSelfPackingCost);

  /* ==========================================
     UNIFIED AUTHENTICATED API HELPER
  ========================================== */

  async function api(url, options = {}) {
    const response = await portalFetch(url, {
      ...options,
      cache: 'no-store',
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (response.status === 401) {
        clearPortalSession();
      }

      throw new Error(data.error || 'Request failed.');
    }

    return data;
  }

  async function updatePhotographerExperience(value) {
    if (experienceSaving) return;
    const experienceYears15Plus = value === 'true';
    const currentFee = Number(form.artist_fee_grade_1 || artist?.grade_1_artist_fee || 1000);
    const feeForSelectedBand = !experienceYears15Plus && currentFee > 1500 ? '1500' : String(form.artist_fee_grade_1 || '1000');
    if (!experienceYears15Plus && currentFee > 1500) {
      setForm((current) => ({ ...current, artist_fee_grade_1: '1500' }));
    }
    setExperienceSaving(true);
    setError('');
    try {
      const result = await api('/api/artist/photography-pricing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ experience_years_15_plus: experienceYears15Plus, grade_1_artist_fee: feeForSelectedBand }),
      });
      setArtist((current) => current ? { ...current, experience_years_15_plus: result.experience_years_15_plus, grade_1_artist_fee: result.grade_1_artist_fee } : current);
      setForm((current) => ({ ...current, artist_fee_grade_1: String(result.grade_1_artist_fee) }));
      setNotice(result.message || 'Photography experience saved.');
    } catch (err) {
      setError(err.message || 'Could not update photography experience.');
    } finally {
      setExperienceSaving(false);
    }
  }


  /* ==========================================
     LOAD ARTIST PROFILE AND STUDIO DATA
  ========================================== */

  async function scheduleArtistShipment(shipment) {
    const id = String(shipment?.id || '').trim();
    const orderId = String(shipment?.order_id || '').trim();
    if (!id || !orderId || packingBusyId) {
      if (id && !orderId) setError('This shipment is missing its order reference. Please ask the Host to review the order record.');
      return;
    }
    setPackingBusyId(id);
    setError('');
    setNotice('');
    try {
      const result = await api('/api/shipping/schedule-pickup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, shipmentId: id }),
      });
      setFulfilmentOrders((current) => current.map((row) => String(row.id) === id ? { ...row, ...result, fulfillment_status: result.fulfillment_status || 'pickup_scheduled', packed_at: result.packed_at || new Date().toISOString(), awb_code: result.awb_code, courier_name: result.courier_name, pickup_scheduled_date: result.pickup_scheduled_date, edd: result.edd, shipping_label_url: result.shipping_label_url } : row));
      setNotice('Packed status saved. The selected courier pickup has been scheduled.');
      await loadArtistStudio(false);
    } catch (dispatchError) {
      setError(dispatchError.message || 'Could not schedule the courier pickup.');
    } finally {
      setPackingBusyId('');
    }
  }

  async function syncArtistShipment(shipment) {
    const id = String(shipment?.id || '').trim();
    const orderId = String(shipment?.order_id || '').trim();
    if (!id || !orderId || (!shipment?.awb_code && !shipment?.shiprocket_order_id) || trackingSyncBusyId) return;
    setTrackingSyncBusyId(id);
    setError('');
    setNotice('');
    try {
      const result = await api('/api/shipping/sync-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, shipmentId: id }),
      });
      setFulfilmentOrders((current) => current.map((row) => String(row.id) === id ? { ...row, ...result } : row));
      setNotice('Live Shiprocket status refreshed.');
      await loadArtistStudio(false);
    } catch (syncError) {
      setError(syncError.message || 'Could not refresh live courier status.');
    } finally {
      setTrackingSyncBusyId('');
    }
  }


  async function loadArtistStudio(
    showInlineLoading = false,
    shouldApply = () => true
  ) {
    if (!session || !shouldApply()) return;

    if (showInlineLoading) {
      setProfileChecking(true);
    }

    try {
      const data = await api('/api/artist/profile');

      if (!shouldApply()) return;

      setArtist(data.artist || null);
      setApplication(data.application || null);
      setLedger(data.ledger || []);
      setFulfilmentOrders(Array.isArray(data.fulfilmentOrders)
        ? data.fulfilmentOrders.filter((row) => row && typeof row === 'object' && !Array.isArray(row))
        : []);

      setForm((current) => ({
        ...current,
        category: current.title || current.medium || current.price
          ? current.category
          : (data.artist?.creator_role === 'Photographer' ? 'Photography' : current.category),
        artist_fee_grade_1: current.artist_fee_grade_1 || String(data.artist?.grade_1_artist_fee ?? '1000'),
      }));

      const complete = Boolean(
        data.artist?.artist_name &&
        data.artist?.bio &&
        data.artist?.whatsapp_number &&
        data.artist?.email &&
        data.artist?.city &&
        data.artist?.state &&
        (data.artist?.creator_role === 'Photographer' || (
          data.artist?.pickup_address &&
          data.artist?.pickup_phone &&
          data.artist?.pickup_locality &&
          /^\d{6}$/.test(String(data.artist?.pickup_pincode || ''))
        ))
      );

      // INCOMPLETE PROFILE: open inline editor instead of redirecting.
      if (!complete) {
        setEditingDetails(true);
      } else {
        setEditingDetails(false);
      }

      setEditingPayout(false);

      setPayoutAccount(data.payoutAccount || null);

      if (data.payoutAccount) {
        setPayoutForm({
          ...payoutBlank,
          account_holder_name:
            data.payoutAccount.account_holder_name || '',
          ifsc_code:
            data.payoutAccount.ifsc_code || '',
          upi_id:
            data.payoutAccount.upi_id || '',
        });

        setVerifiedIfsc({
          bank_name: data.payoutAccount.bank_name,
          branch_name: data.payoutAccount.branch_name,
          ifsc: data.payoutAccount.ifsc_code,
        });
      }

      if (data.artist) {
        const a = data.artist;

        setProfile({
          artist_name: a.artist_name || '',
          creator_role:
            a.creator_role === 'Photographer'
              ? 'Photographer'
              : 'Painter',
          bio: a.bio || '',
          city: a.city || '',
          state: a.state || '',
          pickup_location: a.pickup_location || 'Primary',
          instagram_handle: a.instagram_handle || '',
          whatsapp_number: a.whatsapp_number || a.phone || '',
        });

        setPickup({
          full_name:
            a.pickup_contact_name || a.artist_name || '',
          phone: a.pickup_phone || '',
          address: a.pickup_address || '',
          landmark: a.pickup_landmark || '',
          locality: a.pickup_locality || '',
          city: a.city || '',
          state: a.state || '',
          pincode: a.pickup_pincode || '',
        });

        const paintings = await api('/api/artist/paintings');

        if (!shouldApply()) return;

        setArtworks(paintings.paintings || []);
        try {
          const awardData = await api('/api/artist/achievements');
          if (!shouldApply()) return;
          setAchievements(awardData.achievements || []);
        } catch (awardError) {
          console.error('Artist achievements could not be loaded:', awardError.message);
          setAchievements([]);
        }
      }
    } finally {
      if (showInlineLoading && shouldApply()) {
        setProfileChecking(false);
      }
    }
  }

  /* ==========================================
     LOAD DASHBOARD AFTER AUTHENTICATION

     Primitive session key + ref prevent repeated loads.
  ========================================== */

  useEffect(() => {
    if (!studioSessionKey) {
      studioLoadKeyRef.current = '';

      setArtist(null);
      setApplication(null);
      setArtworks([]);
      setStockDrafts({});
      setLedger([]);
      setAchievements([]);
      setSignatureFile(null);
      setSignatureStatus('');
      setPayoutAccount(null);
      setPayoutForm(payoutBlank);
      setVerifiedIfsc(null);
      setProfileChecking(false);

      return;
    }

    if (studioLoadKeyRef.current === studioSessionKey) return;

    studioLoadKeyRef.current = studioSessionKey;

    const isCurrentLoad = () =>
      studioLoadKeyRef.current === studioSessionKey;

    setError('');

    loadArtistStudio(true, isCurrentLoad).catch((err) => {
      if (isCurrentLoad()) {
        setError(err.message);
      }
    });

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studioSessionKey, router]);

  /* ==========================================
     HASH NAVIGATION
  ========================================== */

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const scrollToArtistHash = () => {
      if (authLoading || !artist) return;
      const targetId = window.location.hash.replace(/^#/, '');
      if (!['profile', 'earnings'].includes(targetId)) return;

      window.requestAnimationFrame(() => {
        document.getElementById(targetId)?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      });
    };

    window.addEventListener('hashchange', scrollToArtistHash);
    scrollToArtistHash();
    return () => window.removeEventListener('hashchange', scrollToArtistHash);
  }, [authLoading, artist]);

  /* ==========================================
     PROFILE PHOTO PREVIEW
  ========================================== */

  useEffect(() => {
    if (!profilePhoto) {
      setProfilePhotoPreview('');
      return undefined;
    }

    const url = URL.createObjectURL(profilePhoto);

    setProfilePhotoPreview(url);

    return () => URL.revokeObjectURL(url);
  }, [profilePhoto]);

  /* ==========================================
     SAVE ARTIST PROFILE
  ========================================== */

  async function saveProfile(event) {
    event.preventDefault();
    setActionResult('profile', 'loading', 'Saving your Studio Profile…');
    setBusy(true);
    try {
      let photoPath = '';
      if (profilePhoto) {
        if (profilePhoto.size > 10 * 1024 * 1024) throw new Error('Profile photos must be 10 MB or smaller.');
        const compressed = await compressImageForUpload(profilePhoto);
        const prepared = await api('/api/artist/media-upload-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'profile', files: [{ name: compressed.name, type: compressed.type, size: compressed.size }] }) });
        const upload = prepared.uploads?.[0];
        if (!upload) throw new Error('Could not prepare the profile photo upload.');
        const { error: uploadError } = await getBrowserSupabase().storage.from('artist-profiles').uploadToSignedUrl(upload.path, upload.token, compressed, { contentType: compressed.type, cacheControl: '31536000' });
        if (uploadError) throw new Error(uploadError.message || 'Could not upload the profile photo.');
        photoPath = upload.path;
      }
      const payload = {
        ...profile,
        organization_name: isEmbeddedArtOAdda && !photographerStudio ? ART_O_ADDA_NAME : '',
        pickup_address: pickup.address,
        pickup_contact_name: pickup.full_name,
        pickup_phone: pickup.phone,
        pickup_landmark: pickup.landmark,
        pickup_locality: pickup.locality,
        pickup_pincode: pickup.pincode,
        ...(photoPath ? { photo_path: photoPath } : {}),
      };
      const result = await api('/api/artist/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      setArtist(result.artist);
      setForm((current) => ({ ...current, category: result.artist?.creator_role === 'Photographer' ? 'Photography' : 'Painting' }));
      setProfilePhoto(null);
      setActionResult('profile', 'success', result.message || 'Studio Profile saved successfully.');
      await loadArtistStudio(false);
      window.dispatchEvent(new Event('artiste:artist-profile-updated'));
    } catch (err) { setActionResult('profile', 'error', err.message || 'Could not save Artist profile.'); }
    finally { setBusy(false); }
  }

  /* ==========================================
     VERIFY IFSC
  ========================================== */

  async function verifyIFSC() {
    const ifsc = payoutForm.ifsc_code.trim().toUpperCase();

    setActionResult('ifsc', 'loading', 'Verifying IFSC…');
    setIfscBusy(true);
    setVerifiedIfsc(null);

    try {
      const result = await api(
        `/api/artist/verify-ifsc?ifsc=${encodeURIComponent(ifsc)}`
      );

      setVerifiedIfsc(result);

      setPayoutForm((current) => ({
        ...current,
        ifsc_code: result.ifsc,
      }));

      setActionResult('ifsc', 'success', `Verified: ${result.bank_name}, ${result.branch_name}.`);
    } catch (err) {
      setActionResult('ifsc', 'error', err.message || 'Could not verify this IFSC code.');
    } finally {
      setIfscBusy(false);
    }
  }

  /* ==========================================
     SAVE PAYOUT DETAILS
  ========================================== */

  async function savePayout(event) {
    event.preventDefault();

    setActionResult('payout', 'loading', 'Saving verified payout details…');
    setBusy(true);

    try {
      const result = await api('/api/artist/payout-account', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payoutForm),
      });

      setPayoutAccount(result.account);

      setPayoutForm((current) => ({
        ...payoutBlank,
        account_holder_name: current.account_holder_name,
        ifsc_code: current.ifsc_code,
        upi_id: current.upi_id,
      }));

      setVerifiedIfsc({
        ifsc: result.account.ifsc_code,
        bank_name: result.account.bank_name,
        branch_name: result.account.branch_name,
      });

      setActionResult('payout', 'success', result.message || 'Verified payout details saved securely.');

      await loadArtistStudio(false);

      setEditingPayout(false);
      setEditingDetails(false);
    } catch (err) {
      setActionResult('payout', 'error', err.message || 'Could not save payout details.');
    } finally {
      setBusy(false);
    }
  }

  function beginEditAchievement(award) {
    if (!award || achievementBusy) return;
    const photos = (Array.isArray(award.photo_urls) ? award.photo_urls : []).map((url) => ({
      url: String(url || ''),
      path: achievementPhotoStoragePath(url),
    }));
    if (photos.some((photo) => !photo.path)) {
      setActionResult('achievement', 'error', 'One or more saved achievement photos have an unsupported storage URL. Please contact Artiste™ support before editing this achievement.');
      return;
    }
    setEditingAchievementId(award.id);
    setAchievementForm({
      title: award.title || '',
      year: String(award.achievement_year || new Date().getFullYear()),
      description: award.description || '',
    });
    setAchievementExistingPhotos(photos);
    setAchievementPhotos([]);
    setActionResult('achievement', 'success', 'Editing this achievement. Update its details and manage its photos below.');
    document.getElementById('artist-achievement-editor')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function cancelEditAchievement() {
    if (achievementBusy) return;
    setEditingAchievementId(null);
    setAchievementForm({ title: '', year: String(new Date().getFullYear()), description: '' });
    setAchievementExistingPhotos([]);
    setAchievementPhotos([]);
    setActionResult('achievement', 'success', 'Achievement editing cancelled.');
  }

  function removeExistingAchievementPhoto(path) {
    if (achievementBusy) return;
    setAchievementExistingPhotos((current) => current.filter((photo) => photo.path !== path));
  }

  async function addAchievement(event) {
    event.preventDefault();
    const isEditing = Boolean(editingAchievementId);
    const finalPhotoCount = achievementExistingPhotos.length + achievementPhotos.length;
    if ((!isEditing && achievementPhotos.length < 1) || finalPhotoCount > 3) {
      setActionResult('achievement', 'error', isEditing ? 'Keep up to 3 achievement photos. You may remove existing photos or add replacements.' : 'Upload 1–3 award or exhibition photos.');
      return;
    }
    if (isEditing && achievementExistingPhotos.some((photo) => !photo.path)) {
      setActionResult('achievement', 'error', 'A saved achievement photo could not be identified. Please contact Artiste™ support before saving.');
      return;
    }
    if (achievementPhotos.some((file) => file.size > 10 * 1024 * 1024)) { setActionResult('achievement', 'error', 'Each achievement photo must be 10 MB or smaller.'); return; }
    setActionResult('achievement', 'loading', isEditing ? 'Updating achievement…' : 'Saving achievement…');
    setAchievementBusy(true);
    const uploadedPaths = [];
    try {
      if (achievementPhotos.length) {
        const preparedFiles = await Promise.all(achievementPhotos.map((file) => compressImageForUpload(file)));
        const prepared = await api('/api/artist/media-upload-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'achievement', files: preparedFiles.map((file) => ({ name: file.name, type: file.type, size: file.size })) }) });
        const uploads = prepared.uploads || [];
        if (uploads.length !== preparedFiles.length) throw new Error('Could not prepare every achievement photo.');
        const storage = getBrowserSupabase().storage.from('artist-achievements');
        for (let index = 0; index < preparedFiles.length; index += 1) {
          const upload = uploads[index]; uploadedPaths.push(upload.path);
          const { error: uploadError } = await storage.uploadToSignedUrl(upload.path, upload.token, preparedFiles[index], { contentType: preparedFiles[index].type, cacheControl: '31536000' });
          if (uploadError) throw new Error(uploadError.message || 'Could not upload an achievement photo.');
        }
      }
      const retainedPaths = isEditing ? achievementExistingPhotos.map((photo) => photo.path) : [];
      const payload = {
        title: achievementForm.title,
        year: achievementForm.year,
        description: achievementForm.description,
        photo_paths: [...retainedPaths, ...uploadedPaths],
      };
      const result = await api('/api/artist/achievements', {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isEditing ? { ...payload, id: editingAchievementId } : payload),
      });
      if (isEditing) {
        setAchievements((current) => current.map((item) => item.id === editingAchievementId ? result.achievement : item));
      } else {
        setAchievements((current) => [result.achievement, ...current]);
      }
      setEditingAchievementId(null);
      setAchievementForm({ title: '', year: String(new Date().getFullYear()), description: '' });
      setAchievementExistingPhotos([]);
      setAchievementPhotos([]);
      setActionResult('achievement', 'success', result.message || (isEditing ? 'Achievement updated.' : 'Achievement added.'));
    } catch (err) {
      if (uploadedPaths.length) { try { await api('/api/artist/media-upload-url', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'achievement', paths: uploadedPaths }) }); } catch {} }
      setActionResult('achievement', 'error', err.message || (isEditing ? 'Could not update this achievement.' : 'Could not save this achievement.'));
    } finally { setAchievementBusy(false); }
  }

  async function removeAchievement(id) {
    if (!id || achievementBusy) return;
    setAchievementBusy(true); setError('');
    try {
      await api(`/api/artist/achievements?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      setAchievements((current) => current.filter((item) => item.id !== id));
      if (editingAchievementId === id) {
        setEditingAchievementId(null);
        setAchievementForm({ title: '', year: String(new Date().getFullYear()), description: '' });
        setAchievementExistingPhotos([]);
        setAchievementPhotos([]);
      }
    } catch (err) { setError(err.message || 'Could not remove this achievement.'); }
    finally { setAchievementBusy(false); }
  }

  async function makeTransparentSignature(sourceFile) {
    if (!sourceFile || !String(sourceFile.type || '').startsWith('image/')) throw new Error('Choose a JPG, PNG or WEBP signature image.');
    if (sourceFile.size > 10 * 1024 * 1024) throw new Error('The source signature image must be 10 MB or smaller.');
    const sourceUrl = URL.createObjectURL(sourceFile);
    try {
      const image = new Image();
      image.decoding = 'async';
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('The selected signature image could not be opened.'));
        image.src = sourceUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 420;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Your browser could not prepare the transparent signature image.');
      const scale = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      const drawWidth = Math.max(1, Math.round(image.naturalWidth * scale));
      const drawHeight = Math.max(1, Math.round(image.naturalHeight * scale));
      const drawX = Math.floor((canvas.width - drawWidth) / 2);
      const drawY = Math.floor((canvas.height - drawHeight) / 2);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, drawX, drawY, drawWidth, drawHeight);

      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const data = pixels.data;
      const borderSamples = [];
      const edgeX = Math.max(2, Math.floor(drawWidth * 0.035));
      const edgeY = Math.max(2, Math.floor(drawHeight * 0.06));
      const sampleStep = 2;
      for (let y = drawY; y < drawY + drawHeight; y += sampleStep) {
        for (let x = drawX; x < drawX + drawWidth; x += sampleStep) {
          const inOuterBorder = x < drawX + edgeX || x >= drawX + drawWidth - edgeX || y < drawY + edgeY || y >= drawY + drawHeight - edgeY;
          if (!inOuterBorder) continue;
          const index = (y * canvas.width + x) * 4;
          if (data[index + 3] < 24) continue;
          const luminance = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
          borderSamples.push(luminance);
        }
      }
      borderSamples.sort((a, b) => a - b);
      const paperLuminance = borderSamples.length ? borderSamples[Math.floor((borderSamples.length - 1) * 0.72)] : 235;
      const inkThreshold = Math.max(40, Math.min(245, paperLuminance - 24));
      let minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1;

      for (let y = 0; y < canvas.height; y += 1) {
        for (let x = 0; x < canvas.width; x += 1) {
          const index = (y * canvas.width + x) * 4;
          const insideImage = x >= drawX && x < drawX + drawWidth && y >= drawY && y < drawY + drawHeight;
          if (!insideImage || data[index + 3] < 8) {
            data[index + 3] = 0;
            continue;
          }
          const luminance = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
          if (luminance > inkThreshold) {
            data[index + 3] = 0;
            continue;
          }
          // Crisp charcoal cores with a narrow anti-aliased edge band.
          const edgeAlpha = Math.max(0, Math.min(1, (inkThreshold - luminance) / 12));
          const alpha = Math.round(255 * edgeAlpha);
          if (alpha <= 6) {
            data[index + 3] = 0;
            continue;
          }
          data[index] = 24;
          data[index + 1] = 21;
          data[index + 2] = 18;
          data[index + 3] = alpha;
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
      }
      if (maxX < minX || maxY < minY) throw new Error('No signature ink was detected. Use a clear dark-ink signature on light paper.');
      context.putImageData(pixels, 0, 0);
      const trimCanvas = document.createElement('canvas');
      trimCanvas.width = maxX - minX + 1;
      trimCanvas.height = maxY - minY + 1;
      const trimContext = trimCanvas.getContext('2d');
      if (!trimContext) throw new Error('Your browser could not trim the transparent signature.');
      trimContext.putImageData(context.getImageData(minX, minY, trimCanvas.width, trimCanvas.height), 0, 0);
      const blob = await new Promise((resolve) => trimCanvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('The browser could not export the transparent PNG.');
      return new File([blob], `artist-${artist?.id || 'signature'}-sign.png`, { type: 'image/png' });
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  }

  async function uploadArtistSignature() {
    if (!signatureFile || !artist?.id || signatureBusy) return;
    setSignatureBusy(true);
    setError('');
    setSignatureStatus('');
    try {
      const transparentFile = await makeTransparentSignature(signatureFile);
      const body = new FormData();
      body.append('signature', transparentFile);
      const result = await api('/api/artist/signature', { method: 'POST', body });
      setArtist((current) => current ? { ...current, signature_storage_path: result.signature_storage_path, signature_preview_url: result.signature_preview_url || '' } : current);
      setSignatureFile(null);
      setSignatureStatus(result.message || 'Signature saved.');
      setNotice(result.message || 'Signature saved for future Certificates of Authenticity.');
    } catch (err) {
      setError(err.message || 'Could not upload the signature.');
    } finally {
      setSignatureBusy(false);
    }
  }

  async function deleteArtistSignature() {
    if (signatureBusy || !artist?.signature_storage_path) return;
    setSignatureBusy(true); setError(''); setSignatureStatus('');
    try {
      const result = await api('/api/artist/signature', { method: 'DELETE' });
      setArtist((current) => current ? { ...current, signature_storage_path: '', signature_preview_url: '' } : current);
      setSignatureFile(null);
      setSignatureStatus(result.message || 'Signature deleted.');
    } catch (err) { setError(err.message || 'Could not delete the signature.'); }
    finally { setSignatureBusy(false); }
  }

  /* ==========================================
     UPLOAD NEW ARTWORK
  ========================================== */

  async function uploadArtwork(event) {
    event.preventDefault();
    const photoLimit = photographerStudio ? 1 : 5;
    const minimumPhotos = 1;
    if (photographerStudio) {
      const gradeOneFee = Number(form.artist_fee_grade_1);
      const maximumFee = 1500;
      if (!Number.isFinite(gradeOneFee) || gradeOneFee < 1000 || gradeOneFee > maximumFee) {
        setActionResult('publish', 'error', `Your Grade I Artist Fee must be between ₹1,000 and ₹${maximumFee.toLocaleString('en-IN')} for the selected experience band.`);
        return;
      }
      if (!/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(String(form.photo_aspect_ratio || '').trim())) {
        setActionResult('publish', 'error', 'Confirm the original photograph aspect ratio (for example 2:3, 3:2, 4:3 or 1:1) before publishing.');
        return;
      }
    }
    if (photos.length < minimumPhotos || photos.length > photoLimit) {
      setActionResult('publish', 'error', photographerStudio ? 'Choose exactly 1 master photograph for Fine-Art Photography.' : 'Choose one master photo and up to four additional views for Original Painting.');
      return;
    }
    const originals = paintingUploadCrop ? [paintingOriginalPhoto, ...photos.slice(1)] : photos;
    if (originals.some((file) => file.size > 50 * 1024 * 1024)) {
      setActionResult('publish', 'error', 'Each original artwork photo must be 50 MB or smaller.');
      return;
    }
    if (!photographerStudio && !paintingUploadCrop) {
      setActionResult('publish', 'error', 'Confirm the painting’s four inside corners before publishing.');
      openNewPaintingCropper();
      return;
    }
    if (artist?.is_suspended) {
      setActionResult('publish', 'error', 'Your Artist account is suspended. Please contact Artiste™ support.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    setActionResult('publish', 'loading', photographerStudio ? 'Publishing artwork…' : 'Publishing artwork…');
    setUploadProgress({ percent: 0, label: 'Preparing artwork uploads…' });
    try {
      if (!artist?.id) throw new Error('Your Artist profile could not be verified. Refresh the portal and try again.');
      let filesToUpload = photos;
      if (!photographerStudio && paintingUploadCrop?.corners && paintingOriginalPhoto) {
        const real = Number(form.artwork_width_in) / Number(form.artwork_height_in);
        const drift = Math.abs(Math.log((paintingUploadCrop.width / paintingUploadCrop.height) / real));
        // The size was corrected after cropping: render once more at the true shape.
        if (drift > 0.004) {
          setUploadProgress({ percent: 0, label: 'Matching the picture to the painting’s real size…' });
          const exact = await restraightenArtwork(paintingOriginalPhoto, { corners: paintingUploadCrop.corners, quarterTurns: paintingUploadCrop.quarterTurns, widthIn: Number(form.artwork_width_in), heightIn: Number(form.artwork_height_in) });
          paintingPreviewUrlsRef.current.push(exact.previewUrl);
          setPaintingUploadCrop({ ...paintingUploadCrop, ...exact });
          setPhotos([exact.file, ...photos.slice(1)]);
          filesToUpload = [exact.file, ...photos.slice(1)];
        }
      }
      const uploads = await uploadArtworkFiles(filesToUpload, (progress) => {
        setUploadProgress({ percent: Math.max(0, Math.min(100, Number(progress.percent || 0))), label: progress.label || 'Uploading artwork…' });
      }, { sharpPreviews: !photographerStudio, originalMaster: paintingUploadCrop ? paintingOriginalPhoto : null });
      const payload = {
        ...form,
        artist_id: artist.id,
        category: photographerStudio ? 'Photography' : 'Painting',
        files: uploads,
        ...(!photographerStudio && paintingUploadCrop ? { approved_crop:true } : {}),
        video_urls: String(form.video_urls || '').split(/[\n,]+/).map((url) => url.trim()).filter(Boolean),
        ...(isArtOAdda ? { organization_name: ART_O_ADDA_NAME } : {}),
      };
      if (!photographerStudio) {
        const paired = form.presentation_mode === 'both';
        const singleKey = form.framed_status === 'Framed' ? 'framed' : 'unframed';
        payload.presentation_options = paired ? {
          default_key: 'unframed',
          options: [
            { key: 'unframed', label: 'Unframed', framed_status: 'Unframed', delivery_format: form.delivery_format, delivery_format_other: form.delivery_format_other, price: form.unframed_price },
            { key: 'framed', label: 'Framed', framed_status: 'Framed', delivery_format: 'Framed Artwork (Canvas or Paper, Ready to Hang)', delivery_format_other: '', price: form.framed_price },
          ],
        } : {
          default_key: singleKey,
          options: [{ key: singleKey, label: form.framed_status, framed_status: form.framed_status, delivery_format: form.delivery_format, delivery_format_other: form.delivery_format_other, price: form.price }],
        };
        if (paired) {
          payload.framed_status = 'Unframed';
          payload.price = form.unframed_price;
        }
        payload.packing_mode = 'self';
        const framedPresentationOffered = form.framed_status === 'Framed' || form.presentation_mode === 'both';
        const framedOuterDimensions = framedPresentationOffered ? resolveFramedOuterDimensions(form) : {
          framed_outer_width_in: null,
          framed_outer_height_in: null,
        };
        payload.framed_outer_width_in = framedOuterDimensions.framed_outer_width_in;
        payload.framed_outer_height_in = framedOuterDimensions.framed_outer_height_in;
        payload.presentation_options = {
          ...payload.presentation_options,
          ...framedOuterDimensions,
          frame_margin_in: form.frame_margin_in || '2',
          frame_border_in: form.frame_border_in || '1',
          self_packing_cost: Number(form.self_packing_cost || 0),
          ...(isArtOAdda ? { pickup_origin: form.pickup_origin === 'art_o_adda_studio' ? 'art_o_adda_studio' : 'artist_personal' } : {}),
          packaging_method: form.packaging_method || getDefaultPainterPackagingMethod({ framedStatus: form.framed_status, deliveryFormat: form.delivery_format }),
          packaging_depth_in: Number(form.packaging_depth_in || getDefaultPainterPackagingDepth(form.packaging_method)),
          manual_packed_weight_kg: !String(form.manual_packed_weight_kg ?? '').trim() ? null : Number(form.manual_packed_weight_kg),
          manual_packed_length_cm: !String(form.manual_packed_length_in ?? '').trim() ? null : Number(inchesAsCentimetres(form.manual_packed_length_in)),
          manual_packed_breadth_cm: !String(form.manual_packed_breadth_in ?? '').trim() ? null : Number(inchesAsCentimetres(form.manual_packed_breadth_in)),
          manual_packed_height_cm: !String(form.manual_packed_height_in ?? '').trim() ? null : Number(inchesAsCentimetres(form.manual_packed_height_in)),
          manual_packed_for_key: paired ? 'unframed' : singleKey,
        };
      }
      delete payload.dimensions;
      const result = await api('/api/artist/paintings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      setActionResult('publish', 'success', result.message || 'Artwork published successfully.');
      setForm({ ...artworkBlank, category: photographerStudio ? 'Photography' : 'Painting' });
      setPhotos([]);
      setPaintingOriginalPhoto(null);
      setPaintingOriginalPreviewUrl('');
      setPaintingUploadCrop(null);
      setPaintingCropperRequest(null);
      revokePaintingPreviewUrls();
      const photoInput = document.getElementById('artist-painting-photo');
      if (photoInput) photoInput.value = '';
      await loadArtistStudio(false);
    } catch (err) {
      setActionResult('publish', 'error', err.message || 'Artwork upload failed.');
    } finally {
      setBusy(false);
      setUploadProgress(null);
    }
  }

  /* ==========================================
     UPDATE STOCK QUANTITY
  ========================================== */

  async function updateStock(painting, quantity) {
    const next = Number(quantity);

    if (
      !Number.isInteger(next) ||
      next < 0 ||
      next > 10000
    ) {
      setError(
        'Stock quantity must be a whole number from 0 to 10,000.'
      );
      return;
    }

    const feedbackKey = `stock-${painting.id}`;

    setError('');
    setNotice('');
    setActionResult(feedbackKey, 'loading', 'Saving stock quantity…');

    try {
      const result = await api(`/api/artist/paintings/${painting.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          stock_quantity: next,
        }),
      });
      if (!result?.painting) throw new Error('The server did not confirm the saved stock quantity. Refresh your studio before retrying.');
      setArtworks((current) => current.map((item) => item.id === painting.id ? result.painting : item));
      setStockDrafts((current) => {
        const nextDrafts = { ...current };
        delete nextDrafts[painting.id];
        return nextDrafts;
      });

      const successMessage = next > 0
        ? `Stock saved. ${next} ${next === 1 ? 'unit is' : 'units are'} now available.`
        : 'Stock saved as zero. This listing is now sold out / unavailable.';
      setNotice(successMessage);
      setActionResult(feedbackKey, 'success', successMessage);
    } catch (err) {
      setError(err.message || 'Could not save the stock quantity.');
      setActionResult(feedbackKey, 'error', err.message || 'Could not save the stock quantity.');
    }
  }

  /* ==========================================
     DELETE ARTWORK LISTING
  ========================================== */

  async function remove(painting) {
    if (!confirm(`Delete “${painting.title}”?`)) {
      return;
    }

    const previous = artworks;

    setArtworks((current) =>
      current.filter((item) => item.id !== painting.id)
    );

    try {
      await api(`/api/artist/paintings/${painting.id}`, {
        method: 'DELETE',
      });

      setNotice('Artwork deleted from your studio.');
    } catch (err) {
      setArtworks(previous);
      setError(err.message);
    }
  }

  /* ==========================================
     SAVE ARTWORK DETAILS
  ========================================== */

  async function savePaintingDetails(event, painting) {
    event.preventDefault();
    if (savingPaintingId) return;
    const pendingMasterCrop = paintingEditMasterCrop?.paintingId === painting.id ? paintingEditMasterCrop : null;
    if (pendingMasterCrop && paintingEditGalleryImages.filter((url) => url !== painting.image_url).length + paintingEditPhotos.length > 5) {
      setActionResult(`edit-${painting.id}`, 'error', 'Keep up to four supporting photos alongside the main painting image.');
      return;
    }
    setSavingPaintingId(painting.id);
    setActionResult(`edit-${painting.id}`, 'loading', 'Saving artwork…');
    const before = painting;
    let serverSavedPainting = null;
    const draft = paintingEditForm;
    const optimistic = { ...painting, ...draft };
    setArtworks((current) => current.map((item) => item.id === painting.id ? optimistic : item));
    setError('');
    setNotice('');
    try {
      let uploads = [];
      if (paintingEditPhotos.length) {
        setUploadProgress({ percent: 0, label: 'Preparing updated artwork files…' });
        let filesToUpload = paintingEditPhotos;
        const ratio = Number(draft.artwork_width_in) / Number(draft.artwork_height_in);
        if (pendingMasterCrop && Math.abs(Math.log(pendingMasterCrop.width / pendingMasterCrop.height / ratio)) > 0.004) {
          const exact = await restraightenArtwork(pendingMasterCrop.sourceFile || pendingMasterCrop.sourceUrl, {
            corners: pendingMasterCrop.corners, quarterTurns: pendingMasterCrop.quarterTurns,
            widthIn: Number(draft.artwork_width_in), heightIn: Number(draft.artwork_height_in),
          });
          URL.revokeObjectURL(exact.previewUrl);
          filesToUpload = [exact.file, ...paintingEditPhotos.slice(1)];
        }
        uploads = await uploadArtworkFiles(filesToUpload, (progress) => {
          setUploadProgress({ percent: Math.max(0, Math.min(100, Number(progress.percent || 0))), label: progress.label || 'Uploading artwork…' });
        }, { sharpPreviews: artist?.creator_role !== 'Photographer', originalMaster: pendingMasterCrop?.sourceFile });
      }
      const payload = artist?.creator_role === 'Photographer'
        ? {
            title: draft.title,
            description: draft.description,
            photo_aspect_ratio: draft.photo_aspect_ratio,
            series_collection: draft.series_collection,
            capture_location: draft.capture_location,
            capture_year: draft.capture_year,
            photo_orientation: draft.photo_orientation,
            camera_capture_notes: draft.camera_capture_notes,
            video_urls: draft.video_urls,
            gallery_images: paintingEditGalleryImages,
            uploads,
          }
        : {
            ...draft,
            stock_quantity: Number(draft.stock_quantity),
            gallery_images: paintingEditGalleryImages,
            uploads,
            ...(pendingMasterCrop ? { approved_crop: true, replace_primary_photo: painting.image_url, reuse_primary_master: pendingMasterCrop.reusePrimaryMaster === true } : {}),
          };
      if (artist?.creator_role !== 'Photographer') {
        const framedRequired = draft.framed_status === 'Framed' || hasFramedPresentation(draft.presentation_options);
        const framedOuterDimensions = framedRequired ? resolveFramedOuterDimensions(draft) : {
          framed_outer_width_in: null,
          framed_outer_height_in: null,
        };
        payload.framed_outer_width_in = framedOuterDimensions.framed_outer_width_in;
        payload.framed_outer_height_in = framedOuterDimensions.framed_outer_height_in;
        payload.manual_packed_weight_kg = !String(draft.manual_packed_weight_kg ?? '').trim() ? '' : Number(draft.manual_packed_weight_kg);
        payload.manual_packed_length_cm = !String(draft.manual_packed_length_in ?? '').trim() ? '' : Number(inchesAsCentimetres(draft.manual_packed_length_in));
        payload.manual_packed_breadth_cm = !String(draft.manual_packed_breadth_in ?? '').trim() ? '' : Number(inchesAsCentimetres(draft.manual_packed_breadth_in));
        payload.manual_packed_height_cm = !String(draft.manual_packed_height_in ?? '').trim() ? '' : Number(inchesAsCentimetres(draft.manual_packed_height_in));
        const manualPackedForKey = draft.manual_packed_for_key || payload.presentation_options?.default_key || (draft.framed_status === 'Framed' ? 'framed' : 'unframed');
        payload.presentation_options = {
          ...(payload.presentation_options || {}),
          ...(isArtOAdda ? { pickup_origin: draft.pickup_origin === 'art_o_adda_studio' ? 'art_o_adda_studio' : 'artist_personal' } : {}),
          ...framedOuterDimensions,
          frame_margin_in: draft.frame_margin_in || '2',
          frame_border_in: draft.frame_border_in || '1',
          packaging_method: draft.packaging_method,
          packaging_depth_in: draft.packaging_depth_in,
          manual_packed_weight_kg: payload.manual_packed_weight_kg,
          manual_packed_length_cm: payload.manual_packed_length_cm,
          manual_packed_breadth_cm: payload.manual_packed_breadth_cm,
          manual_packed_height_cm: payload.manual_packed_height_cm,
          manual_packed_for_key: manualPackedForKey,
        };
      }
      const firstSave = await api(`/api/artist/paintings/${painting.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      serverSavedPainting = firstSave.painting || null;

      if (serverSavedPainting) {
        setArtworks((current) => current.map((item) => item.id === painting.id ? serverSavedPainting : item));
      }
      setPaintingEditPhotos([]);
      setPaintingEditMasterCrop(null);
      setEditingPaintingId(null);
      setActionResult(`edit-${painting.id}`, 'success', pendingMasterCrop ? 'Artwork details and full-resolution perspective crop saved successfully.' : 'Artwork details saved successfully.');
    } catch (err) {
      setArtworks((current) => current.map((item) => item.id === painting.id ? (serverSavedPainting || before) : item));
      setActionResult(`edit-${painting.id}`, 'error', err.message || 'Could not save artwork details.');
    } finally {
      setUploadProgress(null);
      setSavingPaintingId(null);
    }
  }

  function beginPaintingEdit(painting) {
    setActionFeedback((current) => ({ ...current, [`edit-${painting.id}`]: undefined }));
    setPaintingEditMasterCrop(null);
    setPaintingCropperRequest(null);
    setPaintingEditPhotos([]);
    setEditingPaintingId(painting.id);
    const savedArtworkDimensions = getArtworkDimensionsIn(painting);
    const legacyDimensionsMatch = String(painting.dimensions || '').match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    const artworkWidthIn = Number.isFinite(savedArtworkDimensions.widthIn) && savedArtworkDimensions.widthIn > 0
      ? savedArtworkDimensions.widthIn
      : legacyDimensionsMatch ? Number(legacyDimensionsMatch[1]) : null;
    const artworkHeightIn = Number.isFinite(savedArtworkDimensions.heightIn) && savedArtworkDimensions.heightIn > 0
      ? savedArtworkDimensions.heightIn
      : legacyDimensionsMatch ? Number(legacyDimensionsMatch[2]) : null;
    const savedFrameDimensions = resolveFramedOuterDimensions({
      ...painting,
      artwork_width_in: artworkWidthIn,
      artwork_height_in: artworkHeightIn,
      presentation_options: painting.presentation_options || {},
    });
    const hasFrameChoice = painting.framed_status === 'Framed' || painting.delivery_format === PAINTING_FRAMED_FORMAT || hasFramedPresentation(painting.presentation_options);
    const inferredFrameChoices = painting.presentation_options?.frame_margin_in || painting.presentation_options?.frame_border_in
      ? { frame_margin_in: String(painting.presentation_options.frame_margin_in || 'custom'), frame_border_in: String(painting.presentation_options.frame_border_in || 'custom') }
      : inferFrameChoicesFromSavedDimensions(artworkWidthIn, artworkHeightIn, savedFrameDimensions.framed_outer_width_in, savedFrameDimensions.framed_outer_height_in);

    setPaintingEditForm({
      title: painting.title || '',
      description: painting.description || '',
      medium: painting.medium || '',
      dimensions: painting.dimensions || '',
      artwork_width_in: Number.isFinite(artworkWidthIn) ? String(Number(artworkWidthIn.toFixed(2))) : '',
      artwork_height_in: Number.isFinite(artworkHeightIn) ? String(Number(artworkHeightIn.toFixed(2))) : '',
      photo_aspect_ratio: painting.photo_aspect_ratio || '',
      series_collection: painting.series_collection || '',
      capture_location: painting.capture_location || '',
      capture_year: painting.capture_year == null ? '' : String(painting.capture_year),
      camera_capture_notes: painting.camera_capture_notes || '',
      photo_orientation: painting.photo_orientation || '',
      video_urls: Array.isArray(painting.video_urls) ? painting.video_urls.join('\n') : '',
      presentation_options: painting.presentation_options && typeof painting.presentation_options === 'object' ? JSON.parse(JSON.stringify(painting.presentation_options)) : null,
      pickup_origin: painting.presentation_options?.pickup_origin === 'art_o_adda_studio' ? 'art_o_adda_studio' : 'artist_personal',
      framed_outer_width_in: hasFrameChoice && savedFrameDimensions.framed_outer_width_in != null ? String(savedFrameDimensions.framed_outer_width_in) : '',
      framed_outer_height_in: hasFrameChoice && savedFrameDimensions.framed_outer_height_in != null ? String(savedFrameDimensions.framed_outer_height_in) : '',
      frame_margin_in: inferredFrameChoices.frame_margin_in,
      frame_border_in: inferredFrameChoices.frame_border_in,
      framed_status: painting.framed_status === 'Framed' || painting.delivery_format === PAINTING_FRAMED_FORMAT ? 'Framed' : 'Unframed',
      delivery_format: painting.framed_status === 'Framed' || painting.delivery_format === PAINTING_FRAMED_FORMAT
        ? PAINTING_FRAMED_FORMAT
        : (painting.delivery_format || 'Canvas Board'),
      delivery_format_other: painting.delivery_format_other || '',
      packing_mode: 'self',
      packaging_method: (painting.framed_status === 'Framed' || painting.delivery_format === PAINTING_FRAMED_FORMAT) ? 'reinforced_framed_box' : (painting.presentation_options?.packaging_method || getDefaultPainterPackagingMethod({ framedStatus: painting.framed_status, deliveryFormat: painting.delivery_format })),
      packaging_depth_in: String((painting.framed_status === 'Framed' || painting.delivery_format === PAINTING_FRAMED_FORMAT) ? 2.2 : (painting.presentation_options?.packaging_depth_in ?? getDefaultPainterPackagingDepth(painting.presentation_options?.packaging_method || getDefaultPainterPackagingMethod({ framedStatus: painting.framed_status, deliveryFormat: painting.delivery_format })))),
      manual_packed_weight_kg: painting.presentation_options?.manual_packed_weight_kg == null ? '' : String(painting.presentation_options.manual_packed_weight_kg),
      // Convert legacy and current saved centimetre values into the Artist's inch-based editor.
      manual_packed_length_in: centimetresAsInches(painting.presentation_options?.manual_packed_length_cm),
      manual_packed_breadth_in: centimetresAsInches(painting.presentation_options?.manual_packed_breadth_cm),
      manual_packed_height_in: centimetresAsInches(painting.presentation_options?.manual_packed_height_cm),
      manual_packed_for_key: painting.presentation_options?.manual_packed_for_key || painting.presentation_options?.default_key || (painting.framed_status === 'Framed' ? 'framed' : 'unframed'),
      legacy_packed_weight_kg: !painting.presentation_options?.weight_basis && Number(painting.weight_kg) >= 0.2 ? String(painting.weight_kg) : '',
      weight_kg: painting.weight_kg == null ? '' : String(painting.weight_kg),
      length_cm: painting.length_cm == null ? '' : String(painting.length_cm),
      breadth_cm: painting.breadth_cm == null ? '' : String(painting.breadth_cm),
      height_cm: painting.height_cm == null ? '' : String(painting.height_cm),
      self_packing_cost: String(painting.presentation_options?.self_packing_cost ?? 0),
      stock_quantity: String(painting.stock_quantity ?? (painting.is_sold ? 0 : 1)),
      price: String(painting.price || ''),
    });

    setPaintingEditPhotos([]);

    setPaintingEditGalleryImages(
      Array.isArray(painting.gallery_images) &&
      painting.gallery_images.length
        ? [...painting.gallery_images]
        : [painting.image_url].filter(Boolean)
    );
  }

  /* ==========================================
     SIGN OUT
  ========================================== */

  async function logout() {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      });
    } catch {
      // Clear local credentials even if the logout request cannot reach the server.
    } finally {
      clearPortalSession();

      setSession(null);
      setArtist(null);
      setArtworks([]);
      setStockDrafts({});
      setLedger([]);
      setAchievements([]);
      setSignatureFile(null);
      setSignatureStatus('');
      setPayoutAccount(null);
      setPayoutForm(payoutBlank);
      setVerifiedIfsc(null);

      setNotice('You have been signed out.');
      if (isEmbeddedArtOAdda) {
        router.replace('/art-o-adda');
        router.refresh();
      }
    }
  }

  /* ==========================================
     DISPLAY VALUES
  ========================================== */

  const avatarUrl =
    profilePhotoPreview ||
    artist?.avatar_url ||
    artist?.profile_photo_url ||
    '';

  const addressLine = [
    artist?.pickup_address,
    artist?.pickup_landmark,
    artist?.pickup_locality,
    artist?.city,
    artist?.state,
    artist?.pickup_pincode,
  ].filter(Boolean).join(', ');

  const isSuspended = Boolean(artist?.is_suspended);
  const safeFulfilmentOrders = Array.isArray(fulfilmentOrders)
    ? fulfilmentOrders.filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    : [];
  const pendingPackingOrders = safeFulfilmentOrders.filter((shipment) => (
    String(shipment?.fulfillment_status || '').trim().toLowerCase() === 'awaiting_packing'
    && !shipment?.packed_at
    && !shipment?.pickup_requested_at
  ));
  const pendingPackingOrderCount = new Set(
    pendingPackingOrders.map((shipment) => String(shipment?.order_id || shipment?.id || '')).filter(Boolean)
  ).size;
  const foundingAccessApproved = Boolean(
    isArtOAdda ||
    artist?.is_founding_artist === true ||
    String(application?.status || application?.application_status || '').trim().toLowerCase() === 'approved'
  );
  const foundingLockMessage = 'Locked — This section will only open once Artiste™ approves your Founding Artist application.';
  const isStudioWorkSold = (painting) => painting?.is_sold === true || Number(painting?.stock_quantity ?? (painting?.is_sold ? 0 : 1)) <= 0;
  const listedStudioWorks = artworks.filter((painting) => !isStudioWorkSold(painting));
  const soldStudioWorks = artworks.filter(isStudioWorkSold);
  const listingSteps = [
    { id: 'listing-photo', label: 'Photo', done: photos.length > 0 && paintingCropperRequest?.kind !== 'upload' },
    { id: 'listing-size', label: 'Size', done: Number(form.artwork_width_in) > 0 && Number(form.artwork_height_in) > 0 },
    { id: 'listing-story', label: 'Title', done: Boolean(form.title.trim() && form.medium.trim()) },
    { id: 'listing-price', label: 'Price', done: form.presentation_mode === 'both' ? Number(form.unframed_price) > 0 && Number(form.framed_price) > 0 : Number(form.price) > 0 },
  ];
  const visibleStudioWorks = artistWorksFilter === 'Sold Works' ? soldStudioWorks : listedStudioWorks;

  /* ==========================================
     AUTHENTICATION LOADING SCREEN
  ========================================== */

  if (authLoading) {
    return (
      <main className="paper-grain min-h-screen px-5 py-16">
        <div className="mx-auto max-w-3xl rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-10 text-center">
          <ShieldCheck
            size={28}
            className="mx-auto text-clay"
          />

          <h1 className="mt-3 font-display text-2xl">
            Securing your Artist Portal…
          </h1>
        </div>
      </main>
    );
  }

  /* ==========================================
     COMPLETE ARTIST DASHBOARD
  ========================================== */

  return (
    <main className="paper-grain min-h-screen px-5 py-8 md:px-10">
      <div className="mx-auto w-full max-w-[1600px] px-4 sm:px-8 lg:px-12">

        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <a href={isEmbeddedArtOAdda ? '/art-o-adda' : '/#gallery'} className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-clay">
            <ArrowLeft size={14} /> {isEmbeddedArtOAdda ? 'Back to Art O Adda Collective' : 'Back to Collection'}
          </a>
        </div>

        {isEmbeddedArtOAdda && (
          <p className="mb-3 text-[10px] font-bold uppercase tracking-[.16em] text-[#9A6B2F]">
            Presented by Art O Adda, Kolkata · Founder &amp; Mentor: Sri Pranab Roy
          </p>
        )}

        <p className="eyebrow flex items-center gap-2">
          <Palette size={14} />
          {!session ? 'FOR CREATORS · PAINTERS, PHOTOGRAPHERS & VISUAL ARTISTS' : ((artist?.creator_role || sessionCreatorRole) === 'Photographer' ? 'ARTIST STUDIO • FOUNDING PHOTOGRAPHER' : 'For Artists — Painters & Photographers')}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-4">

          {session && (
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border-4 border-[#e9d8c4] bg-[#f1e8dc] shadow-soft">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt={`${artist?.artist_name || 'Artist'} profile`}
                  className="h-full w-full rounded-full object-cover"
                />
              ) : (
                <span className="font-display text-3xl text-clay">
                  A
                </span>
              )}
            </div>
          )}

          <div>
            <h1 className="max-w-4xl font-display text-5xl leading-tight md:text-6xl">
              {!session ? "Your Art Deserves a Collector's Wall—Not an Algorithm." : ((artist?.creator_role || sessionCreatorRole) === 'Photographer' ? 'You Frame the Moment. We Honor Every Edition—And Only Earn When You Do.' : 'You Paint the Story. We Value Every Brushstroke—And Only Earn When You Do.')}
            </h1>

            <p className="mt-3 max-w-3xl text-sm leading-7 text-muted">
              {!session ? "Join Artiste™ — The Indian Art House, India's curated sanctuary for original painters, fine-art photographers, and independent visual artists. You define what your craft is worth—we honor every brushstroke and every captured frame with museum-grade presentation, gold-sealed provenance, and insured doorstep delivery at ₹0 upfront cost." : ((artist?.creator_role || sessionCreatorRole) === 'Photographer' ? 'Present your fine-art photography as strictly numbered collector editions. Artiste™ coordinates museum-grade archival production, bespoke framing, provenance and insured dispatch, with no upfront listing fee.' : 'Stop underpricing your hours of effort or paying upfront gallery fees. Tell us the exact amount you want in your bank account—we honor your craft, tell the emotional story behind your canvas, and handle buyer trust, insured doorstep shipping, and marketing at ₹0 upfront cost.')}
            </p>

            <div className="mt-4 grid max-w-4xl gap-2 text-xs leading-5 text-[#53615A] sm:grid-cols-2">
              {!session ? (
                <>
                  <p>✓ Aligned Success (You Earn, We Earn — ₹0 Listing Fees)</p>
                  <p>✓ Your Craft &amp; Story Properly Valued</p>
                  <p>✓ 100% Original Signed Artwork</p>
                  <p>✓ Insured Doorstep Pickup &amp; Delivery Across the World</p>
                </>
              ) : (
                <>
                  <p>✓ Aligned Success (You Earn, We Earn — ₹0 Listing Fees)</p>
                  <p>✓ Your Effort &amp; Story Properly Valued</p>
                  <p>✓ {(artist?.creator_role || sessionCreatorRole) === 'Photographer' ? 'Instant Collector Trust & Official Certificate of Authenticity' : '100% Original Signed Artwork'}</p>
                  <p>{(artist?.creator_role || sessionCreatorRole) === 'Photographer' ? '✓ Archival Print Lab & Shiprocket Fulfilment' : '✓ Doorstep Courier Pickup Straight From Your Studio'}</p>
                </>
              )}
            </div>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-6 rounded-xl bg-red-50 p-3 text-sm text-red-800"
          >
            {error}
          </p>
        )}

        {notice && (
          <p
            role="status"
            className="mt-6 rounded-xl bg-green-50 p-3 text-sm text-green-800"
          >
            {notice}
          </p>
        )}

        {!session ? (
          <div className="artist-login-scene relative mt-8 max-w-xl">
            <ArtHouse3DStage kind="wing-right" />
            {isEmbeddedArtOAdda ? (
              <EmailOtpAuth
                accountType="artist"
                organizationLabel="Presented by Art O Adda"
                stayOnCurrentPath
                onAuthenticated={(authenticatedSession) => {
                  setSession(getPortalSession('artist') || authenticatedSession);
                  setAuthLoading(false);
                }}
              />
            ) : (
              <EmailOtpAuth accountType="artist" />
            )}
          </div>
        ) : (
          <>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">
                Verified Creator account{' '}
                <b className="text-ink">
                  {session?.user?.email || 'Verified Artist account'}
                </b>
              </p>

              <button
                onClick={logout}
                className="action-btn inline-flex items-center gap-2"
              >
                <LogOut size={14} />
                Sign out
              </button>
            </div>

            {(artist?.creator_role || sessionCreatorRole) !== 'Photographer' && (
              <div className="mt-3">
                <button
                  type="button"
                  aria-expanded={ordersExpanded}
                  aria-controls="packing-courier-pickup"
                  onClick={() => setOrdersExpanded((current) => !current)}
                  className="inline-flex items-center gap-2 rounded-full border border-[#B88746]/55 bg-white/85 px-4 py-2 text-xs font-bold uppercase tracking-wider text-[#2F4239] shadow-sm transition hover:bg-[#F5EAD5]"
                >
                  Orders ({pendingPackingOrderCount} Pending)
                  {pendingPackingOrderCount > 0 && <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-[#B88746] px-1.5 py-0.5 text-[10px] font-bold text-white">{pendingPackingOrderCount}</span>}
                  <span aria-hidden="true">{ordersExpanded ? '−' : '+'}</span>
                </button>
            {(artist?.creator_role || sessionCreatorRole) !== 'Photographer' && ordersExpanded && (
              <ArtistOrdersErrorBoundary key={sessionUserId}>
                    <section id="packing-courier-pickup" className="mt-4 scroll-mt-6 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5">
                      <p className="eyebrow">Paid orders · Dispatch action</p>
                      <div className="mt-1 flex flex-wrap items-center gap-3">
                        <h2 className="font-display text-2xl">Packing &amp; courier pickup</h2>
                        {pendingPackingOrderCount > 0 && <span className="rounded-full border border-[#B88746] bg-[#F5EAD5] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#735021]">{pendingPackingOrderCount} Pending</span>}
                      </div>
                      <p className="mt-1 text-xs leading-5 text-muted">When the painting is fully packed, confirm below. Artiste™ will assign the collector’s exact selected courier, schedule pickup and retain the printable label here.</p>
                      {safeFulfilmentOrders.length ? (
                        <div className="mt-4 grid gap-3">
                          {safeFulfilmentOrders.map((shipment, index) => {
                            const order = shipment?.order && typeof shipment.order === 'object' ? shipment.order : {};
                            const shipmentItems = Array.isArray(shipment?.items)
                              ? shipment.items.filter((item) => item && typeof item === 'object' && !Array.isArray(item))
                              : [];
                            const itemTitles = shipmentItems.map((item) => String(item.title || item.painting_title || '').trim()).filter(Boolean).join(' · ');
                            const rawDate = order.paid_at || order.created_at || null;
                            const parsedDate = rawDate ? new Date(rawDate) : null;
                            const dateLabel = parsedDate && Number.isFinite(parsedDate.getTime()) ? parsedDate.toLocaleDateString('en-IN') : 'Date unavailable';
                            const shipmentState = String(shipment?.fulfillment_status || '').toLowerCase();
                            const ready = Boolean(String(shipment?.awb_code || shipment?.shiprocket_awb_code || '').trim()) || ['pickup_scheduled', 'shipped', 'in_transit', 'out_for_delivery', 'delivered'].includes(shipmentState) || Boolean(shipment?.pickup_requested_at);
                            const shipmentCancelledByShiprocket = isShiprocketCancelled(shipment);
                            const dispatchStarted = Boolean(shipment?.packed_at) && !ready;
                            const hasOrderRef = Boolean(String(shipment?.order_id || '').trim());
                            const orderTitle = String(order.merchant_order_ref || order.painting_title || 'Artwork order');
                            const rowKey = String(shipment?.id || `${shipment?.order_id || 'order'}-${index}`);
                            const dispatchError = shipment?.dispatch_note || shipment?.last_fulfillment_error || shipment?.shipment_note || '';
                            return <article key={rowKey} className="rounded-xl border border-[#dfd1bd] bg-white/70 p-4">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0"><b className="font-display text-lg">{orderTitle}</b><p className="mt-1 text-xs text-muted">{itemTitles || 'Original painting'} · {dateLabel}</p><p className="mt-1 text-xs">Collector-selected courier: <b>{shipment?.courier_name || 'Selected at checkout'}</b></p></div>
                                <span className="pill">{ready ? 'Pickup Scheduled' : shipmentCancelledByShiprocket ? 'Shipment Cancelled · Ready to Reschedule' : dispatchStarted ? 'Packed · Pickup pending' : 'Awaiting Packing'}</span>
                              </div>
                              {dispatchError && (!ready || /pickup exception|pickup rescheduled/i.test(`${shipment?.tracking_status || ''} ${shipment?.shipment_status || ''}`)) && <p className="mt-2 break-words rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-900">Dispatch note: {String(dispatchError)}</p>}
                              {(shipment?.awb_code || shipment?.shiprocket_order_id) && <div className="mt-3 flex flex-wrap items-center gap-2"><button type="button" onClick={() => syncArtistShipment(shipment)} disabled={trackingSyncBusyId === String(shipment?.id || '')} className="rounded-full border border-[#B88746]/60 bg-white px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#2F4239] disabled:opacity-50">{trackingSyncBusyId === String(shipment?.id || '') ? 'Syncing…' : 'Sync Live Status'}</button>{shipment?.latest_scan_location && <span className="text-[10px] text-muted">Latest scan: {shipment.latest_scan_location}{shipment?.latest_scan_at ? ` · ${formatIstDateTime(shipment.latest_scan_at)}` : ''}</span>}</div>}
                              {(shipment?.delivery_executive_name || shipment?.delivery_executive_phone || isOutForDelivery(shipment)) && <div className="mt-2 rounded-lg border border-[#e8dece] bg-[#FBF8F1] p-2 text-xs"><b>{isOutForDelivery(shipment) ? 'Out-for-delivery contact' : 'Delivery executive'}</b><p>{shipment.delivery_executive_name || (isOutForDelivery(shipment) ? 'Delivery executive assigned' : 'Assigned courier rider')}{shipment.delivery_executive_phone ? <> · <a className="font-semibold underline" href={`tel:${shipment.delivery_executive_phone}`}>{shipment.delivery_executive_phone}</a></> : isOutForDelivery(shipment) ? <span className="text-muted"> · Courier has not shared the delivery number yet.</span> : null}</p></div>}
                              {((Array.isArray(shipment?.tracking_history) && shipment.tracking_history.length > 0) || shipment?.tracking_status || shipment?.latest_scan_at) && <details className="mt-3 rounded-lg border border-[#e8dece] bg-[#FBF8F1] p-3"><summary className="cursor-pointer list-none text-xs font-bold text-[#2F4239]">View full tracking details · {Array.isArray(shipment.tracking_history) ? shipment.tracking_history.length : 0} events</summary><p className="mt-2 text-[10px] uppercase tracking-wider text-muted">Complete courier journey · newest first</p>{Array.isArray(shipment.tracking_history) && shipment.tracking_history.length > 0 ? <ol className="mt-2 grid gap-2">{sortedTrackingHistory(shipment.tracking_history).map((scan, scanIndex) => <li key={`${scan?.timestamp || scan?.date || scanIndex}-${scan?.status || 'scan'}`} className="border-l-2 border-[#B88746]/50 pl-3 text-[11px] leading-5"><b>{scan?.shipment_attempt === 'previous' ? `Previous shipment · ${scan?.status || scan?.activity || 'Tracking update'}` : (/cancel/i.test(String(scan?.status || scan?.activity || '')) ? 'Previous shipment attempt · Cancelled' : (scan?.status || scan?.activity || 'Tracking update'))}</b>{scan?.location ? ` · ${scan.location}` : ''}{(scan?.timestamp || scan?.date || scan?.activity_date) ? <span className="block text-muted">{formatIstDateTime(scan.timestamp || scan.date || scan.activity_date)}</span> : null}{scan?.remarks ? <span className="block text-muted">{scan.remarks}</span> : null}</li>)}</ol> : <p className="mt-2 text-xs text-muted">Shiprocket has not supplied scan events for this shipment yet.</p>}</details>}
                              <div className="mt-3 grid gap-1 text-xs sm:grid-cols-2"><p>Expected Pickup Date: <b>{expectedPickupDate(shipment || {})}</b></p><p>Expected Pickup Window: <b>{expectedPickupWindow(shipment || {})}</b></p><p>Estimated Delivery Date (EDD): <b>{estimatedDeliveryLabel(shipment || {})}</b></p></div>
                              {ready ? <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2"><p>Courier: <b>{shipment?.courier_name || '—'}</b></p><p>AWB: <b className="break-all">{shipment?.awb_code || 'Assigning upon pickup'}</b></p><p>Tracking status: <b>{shipment?.tracking_status || shipment?.shipment_status || 'Pickup scheduled'}</b></p>{shipment?.shipping_label_url ? <a href={shipment.shipping_label_url} target="_blank" rel="noreferrer" className="btn-primary inline-flex items-center justify-center">Download / Print Shipping Label (PDF)</a> : <button type="button" onClick={() => scheduleArtistShipment(shipment)} disabled={Boolean(packingBusyId) || !hasOrderRef} className="btn-primary inline-flex items-center justify-center gap-2 disabled:opacity-60">{packingBusyId === String(shipment?.id || '') ? 'Retrieving label…' : 'Retrieve Shipping Label'}</button>}</div> : <div className="mt-4 grid gap-2"><p className="rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] px-3 py-2 text-[11px] leading-5 text-[#5F4A34]"><b>Pack &amp; Seal First:</b> Clicking this button immediately books the courier for <b>same-day pickup (before 2:00 PM IST)</b> or <b>next-business-day pickup (after 2:00 PM IST)</b> based on Shiprocket&apos;s live slot engine. Click only when the box is sealed and ready for handover.</p><button type="button" onClick={() => scheduleArtistShipment(shipment)} disabled={Boolean(packingBusyId) || !hasOrderRef || shipment?.pickup_operation_status === 'uncertain'} className="btn-primary inline-flex items-center justify-center gap-2 disabled:opacity-60">{packingBusyId === String(shipment?.id || '') ? 'Scheduling courier pickup…' : shipment?.pickup_operation_status === 'uncertain' ? 'Pickup verification required — contact Host' : 'Mark Packed & Schedule Courier Pickup'}</button></div>}
                            </article>;
                          })}
                        </div>
                      ) : (
                        <p className="mt-4 rounded-xl border border-dashed border-[#D5C5AA] bg-white/60 p-4 text-sm text-muted">No paid orders are currently available in your studio.</p>
                      )}
                    </section>
              </ArtistOrdersErrorBoundary>
            )}
              </div>
            )}

            {profileChecking && !artist && (
              <div className="mt-5 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 text-sm text-muted">
                Loading your Artist studio…
              </div>
            )}

            {artist && (
              <>
                {isSuspended && (
                  <div className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
                    <b>
                      Your Artist studio is currently suspended.
                    </b>

                    <p className="mt-1 text-xs leading-5">
                      Your existing records remain safe, but you
                      cannot publish or sell artworks while the studio
                      is suspended. Please contact Artiste™ support
                      for assistance.
                    </p>
                  </div>
                )}

                {!isArtOAdda && <div className="mt-8"><FoundingArtistApplication application={application || (artist?.is_founding_artist ? { status: 'approved' } : null)} discipline={artist?.creator_role || 'Painter'} organizationName={isEmbeddedArtOAdda ? 'Art O Adda' : (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('org') === 'art-o-adda' ? 'Art O Adda' : '')} /></div>}

                {foundingAccessApproved ? (
                <>
                <div className="mt-7 grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)]">

                  {/* ARTWORK UPLOAD STUDIO */}

                  <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft md:p-7">

                    <p className="eyebrow flex items-center gap-2">
                      <Palette size={13} />

                      Artist Studio •{' '}
                      {tierLabel}
                    </p>

                    <h2 className="mt-2 font-display text-3xl">
                      {artist?.creator_role === 'Photographer' ? 'List a Photography Edition' : 'List an Artwork'}
                    </h2>

                    <p className="mt-2 text-xs leading-5 text-muted">
                      {artist?.creator_role === 'Photographer'
                        ? 'Your verified Photographer studio can publish strictly numbered fine-art photography editions with archival print-lab production and bespoke framing managed by Artiste™.'
                        : 'Your verified Artist studio can publish original paintings and fine-art photography directly to the Artiste™ gallery.'}
                    </p>

                    {foundingAccessApproved ? (
                      <>
                        {isSuspended && (
                          <p className="mt-4 rounded-xl bg-red-50 p-3 text-xs text-red-800">
                            Publishing is disabled while your account is suspended.
                          </p>
                        )}

                        {artist?.creator_role === 'Photographer' ? (
                      <form onSubmit={uploadArtwork} className="mt-5 grid gap-4">
                        <div className="rounded-2xl border border-[#D5C5AA] bg-white/70 p-4">
                          <p className="eyebrow">Fine-Art Photography · Simple listing</p>
                          <p className="mt-1 text-xs leading-5 text-muted">Choose your professional experience band, then enter your Grade I pricing base. Artiste™ applies the appropriate edition-tier calculation automatically.</p>
                        </div>
                        <label className="label">Professional Photography Experience
                          <select className="field mt-1" value={artist?.experience_years_15_plus ? 'true' : 'false'} disabled={experienceSaving || isSuspended} onChange={(event) => updatePhotographerExperience(event.target.value)}>
                            <option value="false">Under 15 Years</option>
                            <option value="true">15 Years or More</option>
                          </select>
                          <span className={`mt-2 inline-flex w-fit items-center rounded-full px-3 py-1 text-[9px] font-bold uppercase tracking-wider ${experienceSaving ? 'bg-[#EEE7DA] text-[#75634B]' : artist?.experience_years_15_plus ? 'bg-[#E6EFE7] text-[#2F4239]' : 'bg-[#F5EBDD] text-[#8B5D2F]'}`}>{experienceSaving ? 'Validating experience band…' : artist?.experience_years_15_plus ? 'Fee validation · custom Grade I fee enabled' : 'Fee validation · Grade I maximum ₹1,500'}</span>
                        </label>
                        <input type="hidden" name="category" value="Photography" />
                        <label className="label">Photograph Title
                          <input className="field mt-1" required maxLength={120} value={form.title} onChange={(e) => setForm((current) => ({ ...current, category: 'Photography', title: e.target.value }))} />
                        </label>
                        <label className="label">Story / Description
                          <textarea className="field mt-1 min-h-28" maxLength={3000} required value={form.description} onChange={(e) => setForm((current) => ({ ...current, description: e.target.value }))} placeholder="Share the story, intention and creative process behind this photograph." />
                        </label>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <label className="label">Series / Collection<input className="field mt-1" maxLength={160} value={form.series_collection} onChange={(event) => setForm((current) => ({ ...current, series_collection: event.target.value }))} placeholder="Optional series name" /></label>
                          <label className="label">Location Captured<input className="field mt-1" maxLength={180} value={form.capture_location} onChange={(event) => setForm((current) => ({ ...current, capture_location: event.target.value }))} placeholder="City, region or landscape" /></label>
                          <label className="label">Year Captured<input className="field mt-1" type="number" min="1800" max="3000" value={form.capture_year} onChange={(event) => setForm((current) => ({ ...current, capture_year: event.target.value }))} placeholder="Year" /></label>
                          <label className="label">Orientation<select className="field mt-1" value={form.photo_orientation} onChange={(event) => setForm((current) => ({ ...current, photo_orientation: event.target.value }))}><option value="">Select orientation</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option><option value="square">Square</option><option value="panoramic">Panoramic</option></select></label>
                          <label className="label sm:col-span-2">Camera / Capture Notes<textarea className="field mt-1 min-h-20" maxLength={1000} value={form.camera_capture_notes} onChange={(event) => setForm((current) => ({ ...current, camera_capture_notes: event.target.value }))} placeholder="Camera body, lens, exposure or capture process (optional)" /></label>
                        </div>
                        <label className="label">Optional video links · one HTTPS URL per line<textarea className="field mt-1 min-h-20" maxLength={10000} value={form.video_urls} onChange={(event) => setForm((current) => ({ ...current, video_urls: event.target.value }))} placeholder="https://…" /></label>
                        <label className="label">High-Resolution / Preview Photos
                          <input id="artist-painting-photo" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/tiff" required onChange={async (event) => {
                            const selected = Array.from(event.target.files || []).slice(0, 1);
                            setPhotos(selected);
                            setForm((current) => ({ ...current, photo_aspect_ratio: '' }));
                            if (!selected[0]) return;
                            try {
                              const dimensions = await readPhotoDimensions(selected[0]);
                              const ratio = photoAspectRatioLabel(dimensions.width, dimensions.height);
                              setForm((current) => ({ ...current, photo_aspect_ratio: ratio }));
                            } catch (ratioError) {
                              setError(ratioError.message || 'Could not detect the photograph ratio. Enter it below.');
                            }
                          }} className="mt-2 block w-full text-xs" />
                          <small className="mt-1 block text-muted">Upload exactly 1 JPG, PNG, WEBP, AVIF or TIFF master photograph · up to 50 MB. Full-resolution master uploads directly with resumable progress; a compressed preview is created automatically. {photos.length} selected.</small>
                        </label>
                        <label className="label">Original Photograph Aspect Ratio (Width : Height)
                          <input className="field mt-1" type="text" required inputMode="decimal" pattern="\d+(?:\.\d+)?:\d+(?:\.\d+)?" value={form.photo_aspect_ratio || ''} onChange={(event) => setForm((current) => ({ ...current, photo_aspect_ratio: event.target.value.replace(/\s/g, '') }))} placeholder="Auto-detected · e.g. 2:3, 3:2, 4:3 or 1:1" />
                          <small className="mt-1 block text-muted">Detected automatically from the uploaded photograph’s original pixel dimensions. Please confirm the ratio shown. If your browser cannot read a TIFF, enter the ratio manually. This helps collectors choose a print size that preserves the photograph’s natural proportions.</small>
                        </label>
                        <EarningsEstimate creator={saleCreator} />
                        <label className="label">Grade I pricing base (Edition of 30 · All Sizes) in ₹
                          <input className="field mt-1" type="number" min="1000" max={1500} step="1" required value={form.artist_fee_grade_1} onChange={(e) => { const typed = e.target.value; const safeValue = typed !== '' && Number(typed) > 1500 ? '1500' : typed; setForm((current) => ({ ...current, artist_fee_grade_1: safeValue })); }} placeholder="₹1,000 minimum" />
                          <small className="mt-1 block text-muted">Default ₹1,000 · Maximum ₹1,500 across all experience bands</small>
                        </label>
                        <p className="text-xs text-muted">The Grade I base sets edition pricing. Your payout is 75% of the final edition price excluding packing.</p>
                        {uploadProgress && <div className="rounded-xl border border-[#D5C5AA] bg-white p-3" role="status" aria-live="polite"><div className="flex items-center justify-between gap-3 text-xs"><span>{uploadProgress.label}</span><b className="tabular-nums">{uploadProgress.percent}%</b></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-[#eee5d9]"><div className="h-full rounded-full bg-[#C69249] transition-[width] duration-200" style={{ width: `${uploadProgress.percent}%` }}/></div></div>}
                        <button disabled={busy || isSuspended} aria-busy={busy} className="btn-primary inline-flex items-center justify-center gap-2">{busy ? <><span className="inline-spinner"/> PUBLISHING ARTWORK...</> : isSuspended ? 'Studio suspended' : <>Publish Photography <ArrowUpRight size={15}/></>}</button>
                        <InlineActionFeedback feedback={actionFeedback.publish}/>
                      </form>
                    ) : (
                    <form
                      onSubmit={uploadArtwork}
                      onInvalidCapture={(event) => { const closed = event.target.closest?.('details:not([open])'); if (closed) closed.open = true; }}
                      className="mt-5 grid grid-cols-1 gap-3"
                    >
                      <StudioStepRail steps={listingSteps} />

                      <div id="listing-photo" className="step-anchor" aria-hidden="true" />
                      <label className={photographerStudio ? 'label' : 'label upload-drop'}
                        onDragOver={photographerStudio ? undefined : event=>event.preventDefault()}
                        onDrop={photographerStudio ? undefined : event=>{
                          event.preventDefault();
                          const input = event.currentTarget.querySelector('input');
                          if (!event.dataTransfer.files.length) return;
                          input.files = event.dataTransfer.files;
                          handleOriginalPaintingFilesSelected({target:input});
                        }}>
                        Artwork master files
                        {!photographerStudio && <span className="block text-xs font-normal">Drop images here or choose files. Put the full artwork first.</span>}

                        <input
                          id="artist-painting-photo"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/avif,image/tiff"
                          multiple
                          required
                          onChange={handleOriginalPaintingFilesSelected}
                          className="mt-2 block w-full text-xs"
                        />

                        <small className="mt-1 block text-muted">
                          {photos.length} selected ·{' '}
                          {'One master photo and up to four supporting views, up to 50 MB each. Use the original camera file for the most detail. The gallery displays a separate preview.'}
                        </small>
                      </label>

                      {!photographerStudio && paintingOriginalPhoto && (
                        <section className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="eyebrow">Your painting</p>
                              <p className="mt-1 text-xs leading-5 text-muted">Choose the four inside corners where the painting meets its frame or mat. Enter the width and height of the painting itself.</p>
                            </div>
                            {!paintingCropperRequest || paintingCropperRequest.kind !== 'upload' ? (
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={openNewPaintingCropper}
                                  className="rounded-full border border-[#B88746] bg-[#18221D] px-4 py-2.5 text-[9px] font-bold uppercase tracking-[.15em] text-[#F7F1E3] shadow-sm transition hover:bg-[#2F4239]"
                                >
                                  {paintingUploadCrop ? 'Adjust corners' : 'Select painting'}
                                </button>
                                {paintingUploadCrop && (
                                  <button type="button" onClick={resetNewPaintingToOriginal} className="rounded-full border border-[#C9B99F] bg-white px-4 py-2.5 text-[9px] font-bold uppercase tracking-[.15em] text-[#51483F] transition hover:bg-[#F5EFE5]">
                                    Reset to Original Photo
                                  </button>
                                )}
                              </div>
                            ) : null}
                          </div>

                          {paintingCropperRequest?.kind === 'upload' ? (
                            <div className="mt-4">
                              <PerspectiveArtworkCropper
                                file={paintingCropperRequest.file || null}
                                imageUrl={paintingCropperRequest.imageUrl || ''}
                                initialCrop={paintingCropperRequest.initialCrop}
                                widthIn={form.artwork_width_in}
                                heightIn={form.artwork_height_in}
                                onSizeChange={(patch) => setForm((current) => applyFrameOuterCalculation(current, Object.fromEntries(Object.entries(patch).map(([key, value]) => [key === 'widthIn' ? 'artwork_width_in' : 'artwork_height_in', value]))))}
                                onApply={applyPerspectiveArtworkCrop}
                                onCancel={() => setPaintingCropperRequest(null)}
                              />
                            </div>
                          ) : (
                            <>
                              <div className="mt-4">
                                <Interactive3DPaintingViewer
                                  image={paintingUploadCrop?.previewUrl || paintingOriginalPreviewUrl}
                                  cropBox={paintingUploadCrop ? approvedCrop : null}
                                  fallback={<CleanPaintingImage cropBox={paintingUploadCrop ? approvedCrop : null}
                                    src={paintingUploadCrop?.previewUrl || paintingOriginalPreviewUrl} className="hung--flat" maxHeight="62vh"/>}
                                  title={form.title || 'Your painting'}
                                  widthIn={paintingUploadCrop ? Number(form.artwork_width_in) || null : null}
                                  heightIn={paintingUploadCrop ? Number(form.artwork_height_in) || null : null}
                                  presentation={/paper/i.test(`${form.medium} ${form.delivery_format}`) ? 'paper' : 'canvas'}
                                  depthIn={/board|panel/i.test(form.delivery_format) ? 0.3 : 1.5}
                                />
                              </div>
                              <details className="mt-3 text-xs text-[#51483F]">
                                <summary className="cursor-pointer font-semibold">Inspect full-resolution preview</summary>
                                <div className="mt-3 max-h-[64dvh] overflow-auto overscroll-contain rounded-xl bg-[#ece2d0]" tabIndex={0} aria-label="Scroll to inspect the full-resolution image">
                                  <img className="block h-auto max-w-none" loading="lazy" draggable={false}
                                    src={paintingUploadCrop?.previewUrl || paintingOriginalPreviewUrl}
                                    alt={form.title || 'Your painting at original resolution'}/>
                                </div>
                                <p className="mt-2">Scroll to inspect details before publishing. The private master keeps the original file.</p>
                              </details>
                              <p className="mt-3 text-xs leading-5 text-[#51483F]" role="status" aria-live="polite">
                                {paintingUploadCrop
                                  ? `Selected painting · ${paintingUploadCrop.width.toLocaleString('en-IN')} × ${paintingUploadCrop.height.toLocaleString('en-IN')} px before gallery upload.`
                                  : 'Choose Select painting to confirm the inside edges before publishing.'}
                              </p>
                            </>
                          )}
                        </section>
                      )}

                      <div id="listing-size" className="step-anchor" aria-hidden="true" />
                      <section className="rounded-2xl border border-[#D5C5AA] bg-white/60 p-4">
                        <p className="eyebrow">Exact artwork dimensions · public size callout</p>
                        <p className="mt-1 text-xs leading-5 text-muted">Enter the actual artwork width and height. These measurements appear on the public listing and its separate dimension-guide view.</p>
                        <label className="label mt-3 block">Quick-select canvas board size
                          <select className="field mt-1" value={MARKET_CANVAS_SIZES.some(([width, height]) => Number(form.artwork_width_in) === width && Number(form.artwork_height_in) === height) ? `${form.artwork_width_in}x${form.artwork_height_in}` : 'custom'} onChange={(event) => {
                            const selected = MARKET_CANVAS_SIZES.find(([width, height]) => `${width}x${height}` === event.target.value);
                            if (selected) setForm((current) => applyFrameOuterCalculation(current, { artwork_width_in: String(selected[0]), artwork_height_in: String(selected[1]) }));
                          }}>
                            <option value="custom">Custom inches</option>
                            {MARKET_CANVAS_SIZES.map(([width, height]) => <option key={`${width}x${height}`} value={`${width}x${height}`}>{width} × {height} in{approximatePaperSizeLabel(width, height) ? ` · approx. ${approximatePaperSizeLabel(width, height)}` : ''}</option>)}
                          </select>
                        </label>
                        <div className="mt-3 grid grid-cols-2 gap-3">
                          <label className="label">Width (in)<input className="field mt-1" type="number" min="0.1" max="1000" step="0.01" required value={form.artwork_width_in} onChange={(event) => setForm((current) => applyFrameOuterCalculation(current, { artwork_width_in: event.target.value }))}/></label>
                          <label className="label">Height (in)<input className="field mt-1" type="number" min="0.1" max="1000" step="0.01" required value={form.artwork_height_in} onChange={(event) => setForm((current) => applyFrameOuterCalculation(current, { artwork_height_in: event.target.value }))}/></label>
                        </div>
                        {approximatePaperSizeLabel(form.artwork_width_in, form.artwork_height_in) && <p className="mt-2 text-[10px] font-medium text-[#2F4239]">Your entered dimensions are close to standard {approximatePaperSizeLabel(form.artwork_width_in, form.artwork_height_in)} paper size. The exact dimensions above remain unchanged.</p>}
                      </section>

                      <div id="listing-story" className="step-anchor" aria-hidden="true" />
                      {[
                        ['title', 'Title'],
                        [
                          'medium',
                          form.category === 'Photography'
                            ? 'Photographic process / medium'
                            : 'Medium',
                        ],
                      ].map(([name, label]) => (
                        <label className="label" key={name}>
                          {label}

                          <input
                            className="field mt-1"
                            value={form[name]}
                            onChange={(e) => setForm(
                              (current) => ({
                                ...current,
                                [name]: e.target.value,
                              })
                            )}
                            required
                            maxLength={
                              name === 'title' ? 120 : 100
                            }
                          />
                        </label>
                      ))}

                      <label className="label">
                        Artwork story / description

                        <textarea
                          className="field mt-1 min-h-24"
                          maxLength={3000}
                          value={form.description}
                          onChange={(e) => setForm((current) => ({
                            ...current,
                            description: e.target.value,
                          }))}
                          placeholder="Share the feeling, process and story behind this work."
                        />
                      </label>

                      {/* LISTING PRICE */}
                      <EarningsEstimate creator={saleCreator} packing={previewSelfPackingCost} price={previewArtworkPrice} framed={form.presentation_mode === 'both' ? form.framed_price : 0} />
                      <div id="listing-price" className="step-anchor" aria-hidden="true" />

                      {form.presentation_mode !== 'both' && <label className="label">
                        Artwork Selling Price (₹) · excludes packing

                        <input
                          className="field mt-1"
                          value={form.price}
                          onChange={(e) => setForm((current) => ({
                            ...current,
                            price: e.target.value,
                          }))}
                          required
                          type="number"
                          min="1"
                          step="0.01"
                        />
                        <small className="text-muted">Enter the retail selling price for the artwork before packing. Your Artist / Platform split is shown below.</small>
                      </label>}
                      {form.presentation_mode === 'both' && <p className="rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-xs leading-5 text-muted">Enter separate Unframed and Framed artwork selling prices above. The self-packing amount below is added once to the selected presentation at checkout.</p>}
                      <div className="rounded-xl border border-[#B88746]/45 bg-[#F7F2E7] p-3 text-xs leading-5 text-[#51483F]">
                        <b className="block text-[10px] uppercase tracking-[.13em] text-[#2F4239]">Artist Self-Packing Standard</b>
                        <p className="mt-1">All original paintings are packed by the artist prior to courier pickup using the selected packaging format above. Enter your fair packing material cost below—100% of this packing charge goes directly to you and is shown transparently within the collector's MRP.</p>
                      </div>
                      <label className="label">
                        Artist Protective Packaging Cost (₹)
                        <input className="field mt-1" type="number" min="0" max="1000000" step="0.01" value={form.self_packing_cost} onChange={(event) => setForm((current) => ({ ...current, self_packing_cost: event.target.value }))} />
                        <small className="mt-1 block text-muted">This amount is added to the public MRP. It is paid entirely to you and is excluded from the artwork commission split.</small>
                      </label>
                      <section className="overflow-hidden rounded-2xl border border-[#B88746]/70 bg-[#F7F2E7] p-4 shadow-[0_8px_24px_rgba(77,59,35,0.07)]">
                        <p className="border-b border-[#B88746]/45 pb-3 text-xs leading-6 text-[#51483F]">Your artwork selling price (excluding packing cost) is split <b>{isArtOAdda ? '70% Artist / 15% Mentor Sri Pranab Roy / 15% Artiste' : `${Math.round(artistShareRate * 100)}% Artist / ${Math.round(artistCommissionRate * 100)}% Platform`}</b>{!isArtOAdda ? ` (${artist?.is_founding_artist ? 'Founding Artist' : 'Standard Artist'})` : ''}. Any self-packing cost entered above is added separately and 100% recovered by you.</p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-3">
                          <div className="rounded-xl border border-[#2F4239] bg-[#2F4239] p-3 text-[#F7F2E7]"><span className="block text-[9px] font-bold uppercase tracking-[.14em] text-[#E6D4B2]">Artist share</span><b className="mt-1 block font-display text-2xl">{money(previewArtistTotal)}</b><small className="mt-1 block text-[10px] leading-4 text-[#E5E7DF]">Includes 100% self-packing recovery</small></div>
                          <div className="rounded-xl border border-[#D6C6A9] bg-white/75 p-3"><span className="block text-[9px] font-bold uppercase tracking-[.14em] text-[#78684F]">Platform commission</span><b className="mt-1 block font-display text-xl text-[#3E463F]">{money(previewPlatformShare)}</b>{isArtOAdda && <p>Mentor Sri Pranab Roy {money(previewSplit.organization_fee)}</p>}<small className="mt-1 block text-[10px] leading-4 text-muted">Artwork selling price only</small></div>
                          <div className="rounded-xl border border-[#D6C6A9] bg-white/75 p-3"><span className="block text-[9px] font-bold uppercase tracking-[.14em] text-[#78684F]">Collector total</span><b className="mt-1 block font-display text-xl text-[#3E463F]">{money(previewArtworkPrice + previewSelfPackingCost)}</b><small className="mt-1 block text-[10px] leading-4 text-muted">Before courier charges</small></div>
                        </div>
                      </section>

                      {previewArtworkPrice > 0 && <p className="rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-[13px] leading-6 text-[#51483F]">Collectors outside India see <b>{money(internationalExportPrice(previewArtworkPrice).inr + previewSelfPackingCost)}</b>, calculated for you from this price. It ships unframed, and air courier is added at checkout.</p>}
                      <details className="listing-more" open={form.presentation_mode === 'both' || undefined}>
                        <summary>Framing, packing and extras <span>Already filled in. Open only to change something.</span></summary>
                        <div className="grid grid-cols-1 gap-3 pt-3">
                      <div id="listing-presentation" className="step-anchor" aria-hidden="true" />
                      <div>
                        <p className="choice-label">Presentation offer</p>
                        <SegmentedToggle
                          as="choice"
                          layout="fill"
                          label="Presentation offer"
                          value={form.presentation_mode}
                          onChange={(mode) => setForm((current) => { const deliveryFormat = current.delivery_format === PAINTING_FRAMED_FORMAT ? 'Canvas Board' : current.delivery_format; const packagingMethod = getDefaultPainterPackagingMethod({ framedStatus: 'Unframed', deliveryFormat }); return { ...current, presentation_mode: mode, framed_status: 'Unframed', delivery_format: deliveryFormat, packaging_method: packagingMethod, packaging_depth_in: String(getDefaultPainterPackagingDepth(packagingMethod)) }; })}
                          options={[{ value: 'single', label: 'One format' }, { value: 'both', label: 'Unframed and framed' }]}
                        />
                        <small className="mt-1.5 block text-muted">With both, collectors can switch the presentation and see its matching price before checkout.</small>
                      </div>
                      {isArtOAdda && <div>
                        <p className="choice-label">Dispatch / pickup location</p>
                        <SegmentedToggle
                          as="choice"
                          layout="fill"
                          label="Dispatch or pickup location"
                          value={form.pickup_origin || 'artist_personal'}
                          onChange={(origin) => setForm((current) => ({ ...current, pickup_origin: origin }))}
                          options={[{ value: 'artist_personal', label: 'My studio' }, { value: 'art_o_adda_studio', label: 'Art O Adda Studio' }]}
                        />
                        <small className="mt-1.5 block text-muted">Where this painting will be handed to the courier.</small>
                      </div>}

                      {form.presentation_mode !== 'both' && <div>
                        <p className="choice-label">Framed or unframed</p>
                        <SegmentedToggle
                          as="choice"
                          layout="fill"
                          label="Framed or unframed"
                          value={form.framed_status}
                          onChange={(nextStatus) => setForm((current) => {
                            return {
                              ...current,
                              framed_status: nextStatus,
                              delivery_format: nextStatus === 'Framed'
                                ? PAINTING_FRAMED_FORMAT
                                : current.delivery_format === PAINTING_FRAMED_FORMAT ? 'Canvas Board' : current.delivery_format,
                              packaging_method: nextStatus === 'Framed'
                                ? 'reinforced_framed_box'
                                : (current.packaging_method === 'reinforced_framed_box' ? getDefaultPainterPackagingMethod({ framedStatus: 'Unframed', deliveryFormat: current.delivery_format === PAINTING_FRAMED_FORMAT ? 'Canvas Board' : current.delivery_format }) : current.packaging_method),
                              packaging_depth_in: String(getDefaultPainterPackagingDepth(nextStatus === 'Framed' ? 'reinforced_framed_box' : (current.packaging_method === 'reinforced_framed_box' ? getDefaultPainterPackagingMethod({ framedStatus: 'Unframed', deliveryFormat: current.delivery_format === PAINTING_FRAMED_FORMAT ? 'Canvas Board' : current.delivery_format }) : current.packaging_method))),
                            };
                          })}
                          options={[{ value: 'Unframed', label: 'Unframed' }, { value: 'Framed', label: 'Framed' }]}
                        />
                        <small className="mt-1.5 block text-muted">One artwork photo is enough. A framed work does not need a second photograph.</small>
                      </div>}

                      <section className="rounded-2xl border border-[#D5C5AA] bg-white/60 p-5">
                        <div><h3 className="font-display text-xl">Artwork presentation &amp; delivery format</h3><p className="mt-1 text-xs leading-5 text-muted">Choose how this artwork will be presented and prepared for delivery.</p></div>
                        <label className="label mt-3 block">Presentation format
                          <select className="field mt-1" value={form.delivery_format} onChange={(e) => setForm((current) => { const framedStatus = e.target.value === PAINTING_FRAMED_FORMAT ? 'Framed' : 'Unframed'; const packagingMethod = getDefaultPainterPackagingMethod({ framedStatus, deliveryFormat: e.target.value }); const next = { ...current, delivery_format: e.target.value, framed_status: framedStatus, packaging_method: packagingMethod, packaging_depth_in: String(getDefaultPainterPackagingDepth(packagingMethod)) }; return framedStatus === 'Framed' ? applyFrameOuterCalculation(next) : next; })}>
                            <option>Canvas Board</option>
                                        <option>Stretched Canvas (Gallery-Wrapped, Unframed)</option>
                            {form.presentation_mode !== 'both' && <option>Framed Artwork (Canvas or Paper, Ready to Hang)</option>}
                            <option>Rolled Canvas (Unstretched, Shipped in Protective Tube)</option>
                            <option>Unframed Fine-Art Paper / Print (Flat)</option>
                            <option>Unframed Fine-Art Paper / Print (Rolled in Protective Tube)</option>
                            {form.delivery_format === 'Unframed Fine-Art Paper / Print (Flat or Tube)' && <option>Unframed Fine-Art Paper / Print (Flat or Tube)</option>}
                            <option>Rigid Panel / Canvas Board / Wood / Metal</option>
                            <option>Other (Specify exact format)</option>
                          </select>
                          <small className="mt-1 block text-muted">Choose the packaging method that matches how you will prepare this painting. Courier parcel dimensions and volumetric weight are calculated from the artwork size and selected packaging method.</small>
                        </label>
                        {form.delivery_format === 'Other (Specify exact format)' && <label className="label mt-3 block">Exact presentation / packing format
                          <input className="field mt-1" maxLength={160} required value={form.delivery_format_other} onChange={(e) => setForm((current) => ({ ...current, delivery_format_other: e.target.value }))} placeholder="e.g. 2-Panel Diptych or Textured Relief on Board" />
                        </label>}
                        {form.presentation_mode === 'both' && <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="label">Unframed Price ₹<input className="field mt-1" type="number" min="1" step="0.01" required value={form.unframed_price} onChange={(event) => setForm((current) => ({ ...current, unframed_price: event.target.value, price: event.target.value }))} /></label><label className="label">Framed Price ₹<input className="field mt-1" type="number" min="1" step="0.01" required value={form.framed_price} onChange={(event) => setForm((current) => ({ ...current, framed_price: event.target.value }))} /></label></div>}
                        <div className="mt-4 rounded-xl border border-[#2F4239]/20 bg-[#F7F2E7] p-3">
                          <p className="text-[10px] font-bold uppercase tracking-[.15em] text-[#2F4239]">Packing responsibility</p>
                          <p className="mt-1 text-sm font-semibold text-[#2F4239]">Artist Self-Packing</p>
                          <p className="mt-1 text-xs leading-5 text-muted">You will pack this original artwork at your own studio / home before courier pickup using the packaging method selected below.</p>
                        </div>
                        {(form.framed_status === 'Framed' || form.presentation_mode === 'both') && <section className="mt-3 rounded-xl border border-[#B88746]/55 bg-[#FAF7F1] p-3 sm:col-span-2">
                          <p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#51483F]">Outer framed dimensions</p>
                          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <label className="label">Mat / Margin around artwork
                              <select className="field mt-1" value={form.frame_margin_in || '2'} onChange={(event) => setForm((current) => applyFrameOuterCalculation(current, { frame_margin_in: event.target.value }))}>
                                {FRAME_MARGIN_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                                <option value="custom">Custom measured outer dimensions</option>
                              </select>
                            </label>
                            <label className="label">Frame moulding width
                              <select className="field mt-1" value={form.frame_border_in || '1'} onChange={(event) => setForm((current) => applyFrameOuterCalculation(current, { frame_border_in: event.target.value }))}>
                                {FRAME_BORDER_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                                <option value="custom">Custom measured outer dimensions</option>
                              </select>
                            </label>
                            <label className="label">Outer Framed Width (in)
                              <input className="field mt-1" type="number" step="0.01" min="0" max="1000" value={form.framed_outer_width_in} onChange={(event) => setForm((current) => ({ ...current, frame_margin_in: 'custom', framed_outer_width_in: event.target.value }))} placeholder="Enter outer width" />
                            </label>
                            <label className="label">Outer Framed Height (in)
                              <input className="field mt-1" type="number" step="0.01" min="0" max="1000" value={form.framed_outer_height_in} onChange={(event) => setForm((current) => ({ ...current, frame_margin_in: 'custom', framed_outer_height_in: event.target.value }))} placeholder="Enter outer height" />
                            </label>
                            <button type="button" className="btn-secondary min-h-[42px] whitespace-normal text-xs sm:col-span-2" disabled={!getSuggestedFramedOuterDimensions(form.artwork_width_in, form.artwork_height_in)} onClick={() => {
                              const width = Number(form.artwork_width_in);
                              const height = Number(form.artwork_height_in);
                              const small = width <= 9 && height <= 12.5;
                              setForm((current) => applyFrameOuterCalculation(current, { frame_margin_in: '2', frame_border_in: small ? '1' : '1.5' }));
                            }}>Auto-fill (+6 in A4 mat &amp; 1&quot; frame / +7 in canvas mat &amp; 1.5&quot; frame)</button>
                          </div>
                          <p className="mt-2 rounded-lg border border-[#B88746]/35 bg-white px-3 py-2 text-xs font-semibold leading-5 text-[#2F4239]">Artwork ({form.artwork_width_in || 'W'} × {form.artwork_height_in || 'H'} in) + Margin {form.frame_margin_in === 'custom' ? '(custom)' : `${form.frame_margin_in || '2'} in each side`} + Frame {form.frame_border_in === 'custom' ? '(custom)' : `${form.frame_border_in || '1'} in each side`} = Final Framed Size ({form.framed_outer_width_in || '—'} × {form.framed_outer_height_in || '—'} in) → Auto Shiprocket Carton &amp; Billable Weight</p>
                          <small className="mt-2 block text-muted">Set the mat and moulding sizes to calculate the outer frame, or type tape-measured dimensions directly. Manual dimensions are preserved until an automatic option is selected.</small>
                        </section>}
                      </section>


                      <label className="label">Optional video links · one HTTPS URL per line<textarea className="field mt-1 min-h-20" maxLength={10000} value={form.video_urls} onChange={(event) => setForm((current) => ({ ...current, video_urls: event.target.value }))} placeholder="https://…" /></label>
                      {/* STOCK, EDITION AND PRINT DETAILS */}

                      {photographerStudio && <p className="rounded-xl border border-[#D5C5AA] bg-[#F7F2E7] p-3 text-xs leading-5 text-muted">Fine-Art Photography stock is managed automatically from the launched Grade I–IV editions (30 / 20 / 10 / 5). No manual stock quantity is required.</p>}
                      {[
                        [
                          'stock_quantity',
                          'Stock quantity',
                        ],
                        [
                          'edition_details',
                          'Edition details (optional)',
                        ],
                        [
                          'print_details',
                          'Print / paper details (optional)',
                        ],
                        [
                          'weight_kg',
                          'Packed weight (kg)',
                        ],
                      ].filter(([name]) => photographerStudio ? !['weight_kg', 'stock_quantity'].includes(name) : name !== 'weight_kg').map(([name, label]) => (
                        <label className="label" key={name}>
                          {label}

                          <input
                            className="field mt-1"
                            value={form[name]}
                            onChange={(e) => setForm((current) => ({
                              ...current,
                              [name]: e.target.value,
                            }))}
                            required={
                              name === 'stock_quantity' ||
                              name === 'weight_kg'
                            }
                            type={
                              ['weight_kg', 'stock_quantity'].includes(name)
                                ? 'number'
                                : 'text'
                            }
                            step={
                              name === 'weight_kg'
                                ? '0.1'
                                : name === 'stock_quantity'
                                  ? '1'
                                  : undefined
                            }
                            min={
                              name === 'weight_kg'
                                ? '0.2'
                                : name === 'stock_quantity'
                                  ? '1'
                                  : undefined
                            }
                            max={
                              name === 'stock_quantity'
                                ? '10000'
                                : name === 'weight_kg'
                                  ? '200'
                                  : undefined
                            }
                          />

                          {name === 'weight_kg' && (
                            <small className="text-muted">
                              Light parcels from 0.2 kg · default 0.5 kg
                            </small>
                          )}

                          {name === 'stock_quantity' && (
                            <small className="text-muted">
                              Set 1 for a one-off original or higher
                              for limited print editions.
                            </small>
                          )}
                        </label>
                      ))}

                      <section className="rounded-2xl border border-[#D5C5AA] bg-white/60 p-4">
                        <p className="eyebrow">Packaging method &amp; courier parcel calculation</p>
                        <label className="label mt-3 block">Packaging Method
                          <select className="field mt-1" value={form.packaging_method} onChange={(event) => setForm((current) => ({ ...current, packaging_method: event.target.value, packaging_depth_in: String(getDefaultPainterPackagingDepth(event.target.value)) }))}>
                            {PAINTER_PACKAGING_METHODS.map((method) => <option key={method.key} value={method.key}>{method.label}</option>)}
                          </select>
                        </label>
                        <p className="mt-2 rounded-lg bg-[#F7F2E7] p-3 text-xs leading-5 text-muted">{PAINTER_PACKAGING_METHODS.find((method) => method.key === form.packaging_method)?.guidance}</p>
                        <div className="mt-3 grid grid-cols-2 gap-2">
                          <label className="label">Depth / Thickness (in)
                            <input className="field mt-1" type="number" min="0.1" max="24" step="0.1" value={form.packaging_depth_in} onChange={(event) => setForm((current) => ({ ...current, packaging_depth_in: event.target.value }))}/>
                          </label>
                          <label className="label">Measured packed gross weight (kg) · optional
                            <input className="field mt-1" type="number" min="0.01" max="200" step="0.01" value={form.manual_packed_weight_kg} onChange={(event) => setForm((current) => ({ ...current, manual_packed_weight_kg: event.target.value }))} placeholder="Weigh the sealed parcel; optional"/>
                          </label>
                        </div>
                        <div className="mt-2 rounded-xl border border-[#D5C5AA] bg-white/80 p-3">
                          <p className="text-xs font-bold text-[#2F4239]">Measured final outer carton (inches) · optional</p>
                          <p className="mt-1 text-[11px] leading-5 text-muted">For the most accurate courier quote, measure the outside length, breadth and height of the fully sealed carton after wrapping, corner guards and cushioning. Enter all three in inches, or leave all three blank to use the calculated estimate.</p>
                          <div className="mt-2 grid grid-cols-3 gap-2">
                            <label className="label">Length (in)<input className="field mt-1" type="number" min="0.2" max="118.11" step="0.01" value={form.manual_packed_length_in} onChange={(event) => setForm((current) => ({ ...current, manual_packed_length_in: event.target.value }))} placeholder="in"/></label>
                            <label className="label">Breadth (in)<input className="field mt-1" type="number" min="0.2" max="118.11" step="0.01" value={form.manual_packed_breadth_in} onChange={(event) => setForm((current) => ({ ...current, manual_packed_breadth_in: event.target.value }))} placeholder="in"/></label>
                            <label className="label">Height (in)<input className="field mt-1" type="number" min="0.2" max="118.11" step="0.01" value={form.manual_packed_height_in} onChange={(event) => setForm((current) => ({ ...current, manual_packed_height_in: event.target.value }))} placeholder="in"/></label>
                          </div>
                        </div>
                        {(() => {
                          try {
                            const previewFramedStatus = form.framed_status === 'Framed' ? 'Framed' : 'Unframed';
                            const framedOuterDimensions = resolveFramedOuterDimensions(form);
                            const previewPackagingMethod = previewFramedStatus === 'Framed' ? 'reinforced_framed_box' : form.packaging_method;
                            const parcel = calculatePainterParcel({
                              artworkWidthIn: form.artwork_width_in,
                              artworkHeightIn: form.artwork_height_in,
                              framedStatus: previewFramedStatus,
                              outerFramedWidthIn: framedOuterDimensions.framed_outer_width_in,
                              outerFramedHeightIn: framedOuterDimensions.framed_outer_height_in,
                              packagingMethod: previewPackagingMethod,
                              packagingDepthIn: previewFramedStatus === 'Framed' ? 2.2 : form.packaging_depth_in,
                              manualPackedWeightKg: form.manual_packed_weight_kg,
                              manualPackedDimensionsCm: {
                                length_cm: inchesAsCentimetres(form.manual_packed_length_in),
                                breadth_cm: inchesAsCentimetres(form.manual_packed_breadth_in),
                                height_cm: inchesAsCentimetres(form.manual_packed_height_in),
                              },
                            });
                            return <div className="mt-3 rounded-xl border border-[#B88746]/45 bg-[#F7F2E7] p-3 text-xs leading-5">
                              <p className="font-bold uppercase tracking-wider text-[#2F4239]">Calculated packed outer parcel</p>
                              <p className="mt-1">{centimetresAsInches(parcel.length_cm)} × {centimetresAsInches(parcel.breadth_cm)} × {centimetresAsInches(parcel.height_cm)} in</p>
                              <p className="mt-1">Estimated dimensional weight (common ÷ 5,000 guide): <b>{parcel.volumetric_weight_kg.toFixed(3)} kg</b></p>
                              <p>Shiprocket gross-weight input: <b>{parcel.weight_kg.toFixed(3)} kg</b> · {parcel.weight_basis === 'measured_packed_gross_weight' ? 'measured packed weight' : 'estimated packed weight'}</p>
                              <p>Indicative billable comparison: <b>{parcel.billable_weight_kg.toFixed(3)} kg</b> · {parcel.dimensions_basis === 'measured_final_outer_package_dimensions' ? 'measured carton dimensions' : 'calculated carton estimate'}</p>
                              <small className="mt-1 block text-muted">All dimensions shown here are inches. Artiste automatically converts them for the courier service. A physical scale reading and final sealed-carton measurements give the most accurate quote; the live courier quote accounts for the selected carrier's rules.</small>
                            </div>;
                          } catch (error) {
                            return <p className="mt-3 text-xs text-muted">Enter valid artwork dimensions and a packaging depth to preview the courier parcel: {error.message}</p>;
                          }
                        })()}
                      </section>

                        </div>
                      </details>

                      {uploadProgress && <div className="rounded-xl border border-[#D5C5AA] bg-white p-3" role="status" aria-live="polite"><div className="flex items-center justify-between gap-3 text-xs"><span>{uploadProgress.label}</span><b className="tabular-nums">{uploadProgress.percent}%</b></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-[#eee5d9]"><div className="h-full rounded-full bg-[#C69249] transition-[width] duration-200" style={{ width: `${uploadProgress.percent}%` }}/></div></div>}

                      <button
                        disabled={busy || isSuspended}
                        className="btn-primary inline-flex items-center justify-center gap-2"
                      >
                        {busy
                          ? <><span className="inline-spinner"/> PUBLISHING ARTWORK...</>
                          : isSuspended
                            ? 'Studio suspended'
                            : <>Publish Artwork <ArrowUpRight size={15}/></>}
                      </button>
                      <InlineActionFeedback feedback={actionFeedback.publish}/>

                    </form>
                    )}
                      </>
                    ) : (
                      <div className="mt-5 rounded-2xl border border-dashed border-[#C9B99F] bg-[#F9F4EA] p-5 text-sm leading-6 text-[#6C5947]">
                        <p className="font-semibold">{foundingLockMessage}</p>
                      </div>
                    )}
                  </section>

                  {/* WORKS AND EARNINGS */}

                  <section className="min-w-0">
                    {foundingAccessApproved ? (
                      <>
                        <section className="mb-5 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft md:p-7">
                          <p className="eyebrow flex items-center gap-2"><BadgeCheck size={14} /> Artist Recognition</p>
                          <h2 className="mt-2 font-display text-3xl">Achievements, Awards &amp; Exhibitions</h2>
                          <p className="mt-2 text-xs leading-5 text-muted">Show collectors the recognition, prizes and exhibitions behind your creative practice. Available to both Painters and Photographers.</p>
                          <form id="artist-achievement-editor" onSubmit={addAchievement} className="mt-4 grid gap-3">
                            <label className="label">Award / Exhibition Title<input className="field mt-1" required maxLength={180} value={achievementForm.title} onChange={(e) => setAchievementForm((current) => ({ ...current, title: e.target.value }))} placeholder="e.g. State Akademi Award 2025" /></label>
                            <div className="grid gap-3 sm:grid-cols-2"><label className="label">Year<input className="field mt-1" type="number" min="1900" max={new Date().getFullYear() + 1} required value={achievementForm.year} onChange={(e) => setAchievementForm((current) => ({ ...current, year: e.target.value }))} /></label><label className="label">{`Award / Exhibition Photos (${editingAchievementId ? 'up to 3' : '1–3'})`}<input key={editingAchievementId || 'new-achievement'} className="mt-2 block w-full text-xs" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/tiff" multiple disabled={achievementBusy || (editingAchievementId && achievementExistingPhotos.length >= 3)} required={!editingAchievementId && achievementPhotos.length === 0} onChange={(e) => { const remaining = editingAchievementId ? Math.max(0, 3 - achievementExistingPhotos.length) : 3; setAchievementPhotos(Array.from(e.target.files || []).slice(0, remaining)); }} /><small className="text-muted">{editingAchievementId ? `${achievementExistingPhotos.length} saved + ${achievementPhotos.length} new · maximum 3` : `${achievementPhotos.length} selected · 1–3 photos`} · JPG, PNG, WEBP or AVIF · 10 MB max each</small></label></div>
                            {editingAchievementId && achievementExistingPhotos.length > 0 && <div className="rounded-xl border border-[#D5C5AA] bg-white/70 p-3"><p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-muted">Currently saved achievement photos · remove any you no longer want</p><div className="flex flex-wrap gap-3">{achievementExistingPhotos.map((photo, index) => <div key={photo.path} className="relative"><img src={photo.url} alt={`Saved achievement photo ${index + 1}`} className="h-16 w-16 rounded-lg border border-[#D5C5AA] object-cover"/><button type="button" disabled={achievementBusy} onClick={() => removeExistingAchievementPhoto(photo.path)} className="mt-1 block text-[9px] font-bold uppercase text-red-700 underline">Remove photo</button></div>)}</div></div>}
                            {editingAchievementId && achievementPhotos.length > 0 && <div className="rounded-xl border border-[#D5C5AA] bg-white/70 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-muted">New photos to add</p><div className="mt-2 flex flex-wrap gap-2">{achievementPhotos.map((file, index) => <span key={`${file.name}-${index}`} className="rounded-lg bg-[#ECE2D0] px-2 py-1 text-xs">{file.name}</span>)}</div></div>}
                            <label className="label">Short Description<textarea className="field mt-1 min-h-20" maxLength={1600} value={achievementForm.description} onChange={(e) => setAchievementForm((current) => ({ ...current, description: e.target.value }))} placeholder="A few lines about the award, recognition or exhibition." /></label>
                            <div className="flex flex-wrap gap-2"><button disabled={achievementBusy || isSuspended} aria-busy={achievementBusy} className="btn-primary">{achievementBusy ? <><span className="inline-spinner"/> {editingAchievementId ? 'UPDATING ACHIEVEMENT...' : 'SAVING ACHIEVEMENT...'}</> : (editingAchievementId ? 'Save Achievement Changes' : 'Add Achievement')}</button>{editingAchievementId && <button type="button" disabled={achievementBusy} onClick={cancelEditAchievement} className="rounded-full border border-[#B88746]/60 px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-[#6D5B42]">Cancel Editing</button>}</div>
                            <InlineActionFeedback feedback={actionFeedback.achievement}/>
                          </form>
                          {achievements.length > 0 && <div className="mt-5 grid gap-3">{achievements.map((award) => <article key={award.id} className="rounded-xl border border-[#D5C5AA] bg-white/70 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-sm font-semibold">{award.title}</p><p className="text-[10px] uppercase tracking-widest text-clay">{award.achievement_year}</p><p className="mt-1 text-xs leading-5 text-muted">{award.description}</p></div><div className="flex items-center gap-3"><button type="button" disabled={achievementBusy || isSuspended} onClick={() => beginEditAchievement(award)} className="text-[10px] font-bold uppercase text-[#8A682F] underline">Edit</button><button type="button" disabled={achievementBusy} onClick={() => removeAchievement(award.id)} className="text-[10px] font-bold uppercase text-red-700 underline">Remove</button></div></div><div className="mt-2 flex gap-2">{(award.photo_urls || []).map((url, index) => <img key={index} src={url} alt={`${award.title} photo ${index + 1}`} className="h-14 w-14 rounded-lg object-cover" />)}</div></article>)}</div>}
                        </section>
                        <div className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft md:p-7">

                      <p className="eyebrow flex items-center gap-2">
                        <Wallet size={13} />

                        Sales &amp; Payouts •{' '}
                        {tierLabel}
                      </p>

                      <h2
                        id="earnings"
                        className="mt-2 scroll-mt-28 font-display text-3xl"
                      >
                        My Works &amp; Earnings
                      </h2>

                      <SegmentedToggle
                        className="mt-4"
                        label="My works inventory"
                        value={artistWorksFilter}
                        onChange={setArtistWorksFilter}
                        options={[
                          { value: 'Listed Works', label: 'Listed', count: listedStudioWorks.length },
                          { value: 'Sold Works', label: 'Sold', count: soldStudioWorks.length },
                        ]}
                      />
                      <p className="mt-2 text-[10px] leading-5 text-muted">Your available works and completed sales stay organised here. Stock indicators update from the current inventory record.</p>
                      <div className="mt-4 grid gap-3">

                        {visibleStudioWorks.map((painting) => (
                          <article
                            key={painting.id}
                            className="flex gap-3 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-3"
                          >

                            <div className="w-24 shrink-0">

                              {!photographerStudio && (!selectedStudioImages[painting.id] || selectedStudioImages[painting.id] === painting.image_url) ?
                                <CleanPaintingImage fit="box" className="hung--flat !h-24 rounded-xl bg-[#E9E0D2]" src={painting.image_url}
                                  alt={painting.title} cropBox={painting.clean_crop_box} widthIn={painting.artwork_width_in} heightIn={painting.artwork_height_in}/>
                                : <img
                                src={selectedStudioImages[painting.id] || painting.image_url}
                                alt={painting.title}
                                className="h-24 w-24 rounded-xl bg-[#E9E0D2] object-contain p-1"
                              />}

                              <div className="mt-1 flex gap-1 overflow-x-auto">
                                {(Array.isArray(painting.gallery_images) && painting.gallery_images.length
                                  ? painting.gallery_images
                                  : [painting.image_url]
                                ).map((src, index) => (
                                  <button
                                    key={`${painting.id}-thumb-${index}`}
                                    type="button"
                                    onClick={() => setSelectedStudioImages((current) => ({
                                      ...current,
                                      [painting.id]: src,
                                    }))}
                                    className={`h-7 w-7 shrink-0 overflow-hidden rounded-md border ${
                                      ((selectedStudioImages[painting.id] || painting.image_url) === src)
                                        ? 'border-[#A6722E]'
                                        : 'border-[#D5C5AA]'
                                    }`}
                                    aria-label={`Show photo ${index + 1} of ${painting.title}`}
                                  >
                                    <img
                                      src={src}
                                      alt=""
                                      className="h-full w-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="min-w-0 flex-1">

                              <h3 className="font-display text-xl">
                                {painting.title}
                              </h3>

                              <p className="text-xs text-muted">
                                {painting.category === 'Photography'
                                  ? 'Fine-Art Photography'
                                  : 'Original Painting'}

                                {' · '}

                                {money(painting.price)}

                                {' · '}

                                {isStudioWorkSold(painting)
                                  ? 'SOLD OUT'
                                  : painting.category === 'Photography'
                                    ? `${Number(painting.stock_quantity || 0)} in stock · G1 / G2 / G3 / G4 remaining: ${(painting.edition_inventory?.grade_breakdown || [0, 0, 0, 0]).join(' / ')}`
                                    : `${Number(painting.stock_quantity ?? 1)} in stock`}

                                {' · '}

                                {painting.is_approved
                                  ? 'Published'
                                  : 'Unpublished by Artiste™'}
                              </p>
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                <span className={`rounded-full px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider ${isStudioWorkSold(painting) ? 'bg-red-100 text-red-800' : 'bg-green-100 text-green-800'}`}>{isStudioWorkSold(painting) ? 'Sold' : 'Available'}</span>
                                {!isStudioWorkSold(painting) && Number(painting.stock_quantity ?? (painting.is_sold ? 0 : 1)) > 1 && <span className="rounded-full border border-[#B88746]/40 bg-[#F2E5D1] px-2.5 py-1 text-[9px] font-bold text-[#795629]">{Number(painting.stock_quantity)} in stock</span>}
                              </div>

                              {painting.category === 'Photography' && (
                                <p className="mt-1 text-[10px] text-muted">
                                  {[
                                    painting.edition_details,
                                    painting.print_details,
                                  ].filter(Boolean).join(' · ')}
                                </p>
                              )}

                              <p className="mt-1 text-xs leading-5 text-muted">
                                {painting.description || 'No artwork story added yet.'}
                                {' · '}
                                {painting.framed_status || 'Unframed'}
                              </p>

                              <div className="mt-3 flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  className="action-btn"
                                  onClick={() => {
                                    if (editingPaintingId === painting.id) {
                                      setPaintingCropperRequest(null);
                                      setEditingPaintingId(null);
                                    } else {
                                      beginPaintingEdit(painting);
                                    }
                                  }}
                                >
                                  {editingPaintingId === painting.id
                                    ? 'Close editor'
                                    : 'Edit Details'}
                                </button>
                              </div>

                              {editingPaintingId === painting.id && (
                                <form
                                  onSubmit={(event) =>
                                    savePaintingDetails(event, painting)
                                  }
                                  onInvalid={() => setActionResult(`edit-${painting.id}`, 'error', 'Check required artwork dimensions or fields above before saving.')}
                                  className="mt-3 grid gap-2 rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-3"
                                >
                                  {artist?.creator_role !== 'Photographer' && painting.category !== 'Photography' && (
                                    <section className="rounded-xl border border-[#D5C5AA] bg-[#F4EDDF] p-3">
                                      <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                          <p className="text-[9px] font-bold uppercase tracking-[.17em] text-[#9A713F]">Original master · Perspective correction</p>
                                          <p className="mt-1 text-[10px] leading-5 text-[#71685B]">Crop the painting’s current master photo directly, or choose a different full-resolution master file. The correction stays local until you save Artwork.</p>
                                        </div>
                                        {!((paintingCropperRequest?.kind === 'edit') && paintingCropperRequest.painting?.id === painting.id) && (
                                          <div className="flex flex-wrap gap-2">
                                            <button
                                              type="button"
                                              disabled={savingPaintingId === painting.id}
                                              onClick={() => openExistingPaintingCropper(painting)}
                                              className="rounded-full border border-[#B88746] bg-[#18221D] px-4 py-2.5 text-[9px] font-bold uppercase tracking-[.15em] text-[#F7F1E3] shadow-sm transition hover:bg-[#2F4239] disabled:opacity-50"
                                            >
                                              {paintingEditMasterCrop?.paintingId === painting.id ? 'Adjust corners' : 'Straighten painting'}
                                            </button>
                                            <button
                                              type="button"
                                              disabled={savingPaintingId === painting.id}
                                              onClick={() => document.getElementById(`painting-master-crop-source-${painting.id}`)?.click()}
                                              className="rounded-full border border-[#C9B99F] bg-white px-4 py-2.5 text-[9px] font-bold uppercase tracking-[.15em] text-[#51483F] transition hover:bg-[#F5EFE5] disabled:opacity-50"
                                            >
                                              Choose Another Master Photo
                                            </button>
                                            {paintingEditMasterCrop?.paintingId === painting.id && (
                                              <button type="button" onClick={() => resetExistingPaintingMasterCrop(painting)} className="rounded-full border border-[#C9B99F] bg-white px-4 py-2.5 text-[9px] font-bold uppercase tracking-[.15em] text-[#51483F] transition hover:bg-[#F5EFE5]">
                                                Reset to Original Photo
                                              </button>
                                            )}
                                          </div>
                                        )}
                                      </div>

                                      {paintingCropperRequest?.kind === 'edit' && paintingCropperRequest.painting?.id === painting.id ? (
                                        <div className="mt-3">
                                          <PerspectiveArtworkCropper
                                            file={paintingCropperRequest.file || null}
                                            imageUrl={paintingCropperRequest.imageUrl || ''}
                                            initialCrop={paintingCropperRequest.initialCrop}
                                            widthIn={paintingEditForm.artwork_width_in || ''}
                                            heightIn={paintingEditForm.artwork_height_in || ''}
                                            onSizeChange={(patch) => setPaintingEditForm((current) => applyFrameOuterCalculation(current, Object.fromEntries(Object.entries(patch).map(([key, value]) => [key === 'widthIn' ? 'artwork_width_in' : 'artwork_height_in', value]))))}
                                            onApply={applyPerspectiveArtworkCrop}
                                            onCancel={() => setPaintingCropperRequest(null)}
                                          />
                                        </div>
                                      ) : (
                                        <div className="mt-3 rounded-lg bg-[#EDE6D8] p-3">
                                          <div className="flex justify-center rounded-md border border-[#CBBDA7] bg-[#FCFAF4] p-2 shadow-[0_8px_22px_rgba(49,39,27,.13)]">
                                            <img
                                              src={paintingEditMasterCrop?.paintingId === painting.id ? paintingEditMasterCrop.previewUrl : (painting.image_url || paintingEditGalleryImages[0] || '')}
                                              alt={paintingEditMasterCrop?.paintingId === painting.id ? 'Full-resolution straightened painting preview' : 'Current original painting master preview'}
                                              draggable={false}
                                              onContextMenu={(previewEvent) => previewEvent.preventDefault()}
                                              className="mx-auto block max-h-64 w-auto max-w-full select-none object-contain"
                                              style={{ userSelect: 'none', WebkitUserDrag: 'none' }}
                                            />
                                          </div>
                                          {paintingEditMasterCrop?.paintingId === painting.id ? (
                                            <p className="mt-2 text-[10px] text-[#51483F]">New master: {paintingEditMasterCrop.width.toLocaleString('en-IN')} × {paintingEditMasterCrop.height.toLocaleString('en-IN')} px. Save Artwork to promote this crop to the master; the current master will remain as a supporting view. Remove a supporting photo if the five-photo limit would be exceeded.</p>
                                          ) : (
                                            <p className="mt-2 text-[10px] text-[#51483F]">Current master photo. Crop &amp; Straighten opens this image immediately; no file selection is required.</p>
                                          )}
                                        </div>
                                      )}

                                      <input
                                        id={`painting-master-crop-source-${painting.id}`}
                                        type="file"
                                        accept="image/jpeg,image/png,image/webp,image/avif,image/tiff"
                                        className="hidden"
                                        onChange={(event) => handleExistingPaintingCropFileSelected(event, painting)}
                                      />
                                    </section>
                                  )}

                                  <label className="label">
                                    Title

                                    <input
                                      className="field mt-1"
                                      required
                                      maxLength={120}
                                      value={paintingEditForm.title || ''}
                                      onChange={(e) => setPaintingEditForm((current) => ({
                                        ...current,
                                        title: e.target.value,
                                      }))}
                                    />
                                  </label>

                                  <label className="label">
                                    Story / description

                                    <textarea
                                      className="field mt-1 min-h-20"
                                      maxLength={3000}
                                      value={paintingEditForm.description || ''}
                                      onChange={(e) => setPaintingEditForm((current) => ({
                                        ...current,
                                        description: e.target.value,
                                      }))}
                                    />
                                  </label>

                                  {isArtOAdda && artist?.creator_role !== 'Photographer' && <label className="label">Dispatch / Pickup Location
                                    <select className="field mt-1" value={paintingEditForm.pickup_origin || 'artist_personal'} onChange={(event) => setPaintingEditForm((current) => ({ ...current, pickup_origin: event.target.value }))}>
                                      <option value="art_o_adda_studio">Art O Adda Studio (Kolkata)</option>
                                      <option value="artist_personal">My Personal Studio Address</option>
                                    </select>
                                    <small className="mt-1 block text-muted">This choice is saved for this painting only.</small>
                                  </label>}

                                  {artist?.creator_role === 'Photographer' ? (
                                    <div className="grid gap-3">
                                      <label className="label">Original Photograph Aspect Ratio (Width : Height)
                                        <input className="field mt-1" type="text" required inputMode="decimal" pattern="\d+(?:\.\d+)?:\d+(?:\.\d+)?" value={paintingEditForm.photo_aspect_ratio || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, photo_aspect_ratio: event.target.value.replace(/\s/g, '') }))} placeholder="e.g. 2:3, 3:2, 4:3 or 1:1" />
                                        <small className="mt-1 block text-muted">Enter the original photograph ratio. This is shown to collectors as a size recommendation; it does not restrict their choice.</small>
                                      </label>
                                      <div className="grid gap-3 sm:grid-cols-2">
                                        <label className="label">Series / Collection<input className="field mt-1" maxLength={160} value={paintingEditForm.series_collection || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, series_collection: event.target.value }))}/></label>
                                        <label className="label">Location Captured<input className="field mt-1" maxLength={180} value={paintingEditForm.capture_location || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, capture_location: event.target.value }))}/></label>
                                        <label className="label">Year Captured<input className="field mt-1" type="number" min="1800" max="3000" value={paintingEditForm.capture_year || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, capture_year: event.target.value }))}/></label>
                                        <label className="label">Orientation<select className="field mt-1" value={paintingEditForm.photo_orientation || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, photo_orientation: event.target.value }))}><option value="">Select orientation</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option><option value="square">Square</option><option value="panoramic">Panoramic</option></select></label>
                                        <label className="label sm:col-span-2">Camera / Capture Notes<textarea className="field mt-1 min-h-20" maxLength={1000} value={paintingEditForm.camera_capture_notes || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, camera_capture_notes: event.target.value }))}/></label>
                                      </div>
                                      <label className="label">Optional video links · one HTTPS URL per line<textarea className="field mt-1 min-h-20" maxLength={10000} value={paintingEditForm.video_urls || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, video_urls: event.target.value }))}/></label>
                                    </div>
                                  ) : (
                                    <>
                                  <label className="label">Optional video links · one HTTPS URL per line<textarea className="field mt-1 min-h-20" maxLength={10000} value={paintingEditForm.video_urls || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, video_urls: event.target.value }))}/></label>

                                  <div className="grid gap-2 sm:grid-cols-2">

                                    <label className="label">
                                      Medium

                                      <input
                                        className="field mt-1"
                                        required
                                        maxLength={120}
                                        value={paintingEditForm.medium || ''}
                                        onChange={(e) => setPaintingEditForm((current) => ({
                                          ...current,
                                          medium: e.target.value,
                                        }))}
                                      />
                                    </label>

                                    <label className="label">
                                      Stock quantity
                                      <input
                                        className="field mt-1"
                                        type="number"
                                        min="0"
                                        max="10000"
                                        step="1"
                                        required
                                        value={paintingEditForm.stock_quantity ?? ''}
                                        onChange={(event) => setPaintingEditForm((current) => ({
                                          ...current,
                                          stock_quantity: event.target.value,
                                        }))}
                                      />
                                      <small className="mt-1 block text-muted">Enter 1 for a one-off original, more than 1 for multiple available works, or 0 when sold out.</small>
                                    </label>

                                    <label className="label sm:col-span-2">Quick-select canvas board size
                                      <select className="field mt-1" value={MARKET_CANVAS_SIZES.some(([width, height]) => Number(paintingEditForm.artwork_width_in) === width && Number(paintingEditForm.artwork_height_in) === height) ? `${paintingEditForm.artwork_width_in}x${paintingEditForm.artwork_height_in}` : 'custom'} onChange={(event) => {
                                        const selected = MARKET_CANVAS_SIZES.find(([width, height]) => `${width}x${height}` === event.target.value);
                                        if (selected) setPaintingEditForm((current) => applyFrameOuterCalculation(current, { artwork_width_in: String(selected[0]), artwork_height_in: String(selected[1]) }));
                                      }}>
                                        <option value="custom">Custom inches</option>
                                        {MARKET_CANVAS_SIZES.map(([width, height]) => <option key={`${width}x${height}`} value={`${width}x${height}`}>{width} × {height} in{approximatePaperSizeLabel(width, height) ? ` · approx. ${approximatePaperSizeLabel(width, height)}` : ''}</option>)}
                                      </select>
                                    </label>
                                    <div className="grid grid-cols-2 gap-2 sm:col-span-2">
                                      <label className="label">Width (in)<input className="field mt-1" type="number" min="0.1" max="1000" step="0.01" required value={paintingEditForm.artwork_width_in || ''} onChange={(event) => setPaintingEditForm((current) => applyFrameOuterCalculation(current, { artwork_width_in: event.target.value }))}/></label>
                                      <label className="label">Height (in)<input className="field mt-1" type="number" min="0.1" max="1000" step="0.01" required value={paintingEditForm.artwork_height_in || ''} onChange={(event) => setPaintingEditForm((current) => applyFrameOuterCalculation(current, { artwork_height_in: event.target.value }))}/></label>
                                    </div>
                                    {approximatePaperSizeLabel(paintingEditForm.artwork_width_in, paintingEditForm.artwork_height_in) && <p className="text-[10px] font-medium text-[#2F4239] sm:col-span-2">These dimensions are close to standard {approximatePaperSizeLabel(paintingEditForm.artwork_width_in, paintingEditForm.artwork_height_in)} paper size. The exact dimensions remain unchanged.</p>}

                                    <label className="label">
                                      Framed / Unframed

                                      <select
                                        className="field mt-1"
                                        value={paintingEditForm.framed_status || 'Unframed'}
                                        onChange={(e) => setPaintingEditForm((current) => {
                                          const nextStatus = e.target.value;
                                          return {
                                            ...current,
                                            framed_status: nextStatus,
                                            delivery_format: nextStatus === 'Framed'
                                              ? PAINTING_FRAMED_FORMAT
                                              : current.delivery_format === PAINTING_FRAMED_FORMAT ? 'Canvas Board' : current.delivery_format,
                                            packaging_method: nextStatus === 'Framed'
                                              ? 'reinforced_framed_box'
                                              : (current.packaging_method === 'reinforced_framed_box' ? getDefaultPainterPackagingMethod({ framedStatus: 'Unframed', deliveryFormat: current.delivery_format === PAINTING_FRAMED_FORMAT ? 'Canvas Board' : current.delivery_format }) : current.packaging_method),
                                            packaging_depth_in: String(getDefaultPainterPackagingDepth(nextStatus === 'Framed' ? 'reinforced_framed_box' : (current.packaging_method === 'reinforced_framed_box' ? getDefaultPainterPackagingMethod({ framedStatus: 'Unframed', deliveryFormat: current.delivery_format === PAINTING_FRAMED_FORMAT ? 'Canvas Board' : current.delivery_format }) : current.packaging_method))),
                                          };
                                        })}
                                      >
                                        <option>Unframed</option>
                                        <option>Framed</option>
                                      </select>
                                    </label>

                                    <label className="label">Presentation &amp; delivery format
                                      <select className="field mt-1" value={paintingEditForm.delivery_format || 'Stretched Canvas (Gallery-Wrapped, Unframed)'} onChange={(e) => setPaintingEditForm((current) => { const framedStatus = e.target.value === PAINTING_FRAMED_FORMAT ? 'Framed' : 'Unframed'; const packagingMethod = getDefaultPainterPackagingMethod({ framedStatus, deliveryFormat: e.target.value }); const next = { ...current, delivery_format: e.target.value, framed_status: framedStatus, packaging_method: packagingMethod, packaging_depth_in: String(getDefaultPainterPackagingDepth(packagingMethod)) }; return framedStatus === 'Framed' ? applyFrameOuterCalculation(next) : next; })}>
                                        <option>Canvas Board</option>
                                        <option>Stretched Canvas (Gallery-Wrapped, Unframed)</option>
                                        <option>Framed Artwork (Canvas or Paper, Ready to Hang)</option>
                                        <option>Rolled Canvas (Unstretched, Shipped in Protective Tube)</option>
                                        <option>Unframed Fine-Art Paper / Print (Flat)</option>
                                        <option>Unframed Fine-Art Paper / Print (Rolled in Protective Tube)</option>
                                        {paintingEditForm.delivery_format === 'Unframed Fine-Art Paper / Print (Flat or Tube)' && <option>Unframed Fine-Art Paper / Print (Flat or Tube)</option>}
                                        <option>Rigid Panel / Canvas Board / Wood / Metal</option>
                                        <option>Other (Specify exact format)</option>
                                      </select>
                                      <small className="mt-1 block text-muted">Choose the packaging method that matches how you will prepare this painting. Courier parcel dimensions and volumetric weight are calculated from the artwork size and selected packaging method.</small>
                                    </label>
                                    {paintingEditForm.delivery_format === 'Other (Specify exact format)' && <label className="label">Exact format
                                      <input className="field mt-1" maxLength={160} required value={paintingEditForm.delivery_format_other || ''} onChange={(e) => setPaintingEditForm((current) => ({ ...current, delivery_format_other: e.target.value }))} placeholder="Specify the presentation / packing format" />
                                    </label>}
                                    <div className="rounded-xl border border-[#2F4239]/20 bg-[#F7F2E7] p-3">
                                      <p className="text-[10px] font-bold uppercase tracking-[.15em] text-[#2F4239]">Packing responsibility</p>
                                      <p className="mt-1 text-sm font-semibold text-[#2F4239]">Artist Self-Packing</p>
                                      <p className="mt-1 text-xs leading-5 text-muted">You will pack this original artwork at your own studio / home before courier pickup.</p>
                                    </div>
                                    {(paintingEditForm.framed_status === 'Framed' || hasFramedPresentation(paintingEditForm.presentation_options)) && <section className="rounded-xl border border-[#B88746]/55 bg-[#FAF7F1] p-3 sm:col-span-2">
                                      <p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#51483F]">Outer framed dimensions</p>
                                      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                                        <label className="label">Mat / Margin around artwork
                                          <select className="field mt-1" value={paintingEditForm.frame_margin_in || '2'} onChange={(event) => setPaintingEditForm((current) => applyFrameOuterCalculation(current, { frame_margin_in: event.target.value }))}>
                                            {FRAME_MARGIN_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                                            <option value="custom">Custom measured outer dimensions</option>
                                          </select>
                                        </label>
                                        <label className="label">Frame moulding width
                                          <select className="field mt-1" value={paintingEditForm.frame_border_in || '1'} onChange={(event) => setPaintingEditForm((current) => applyFrameOuterCalculation(current, { frame_border_in: event.target.value }))}>
                                            {FRAME_BORDER_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                                            <option value="custom">Custom measured outer dimensions</option>
                                          </select>
                                        </label>
                                        <label className="label">Outer Framed Width (in)
                                          <input className="field mt-1" type="number" step="0.01" min="0" max="1000" value={paintingEditForm.framed_outer_width_in || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, frame_margin_in: 'custom', framed_outer_width_in: event.target.value }))} placeholder="Enter outer width" />
                                        </label>
                                        <label className="label">Outer Framed Height (in)
                                          <input className="field mt-1" type="number" step="0.01" min="0" max="1000" value={paintingEditForm.framed_outer_height_in || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, frame_margin_in: 'custom', framed_outer_height_in: event.target.value }))} placeholder="Enter outer height" />
                                        </label>
                                        <button type="button" className="btn-secondary min-h-[42px] whitespace-normal text-xs sm:col-span-2" disabled={!getSuggestedFramedOuterDimensions(paintingEditForm.artwork_width_in, paintingEditForm.artwork_height_in)} onClick={() => {
                                          const width = Number(paintingEditForm.artwork_width_in);
                                          const height = Number(paintingEditForm.artwork_height_in);
                                          const small = width <= 9 && height <= 12.5;
                                          setPaintingEditForm((current) => applyFrameOuterCalculation(current, { frame_margin_in: '2', frame_border_in: small ? '1' : '1.5' }));
                                        }}>Auto-fill (+6 in A4 mat &amp; 1&quot; frame / +7 in canvas mat &amp; 1.5&quot; frame)</button>
                                      </div>
                                      <p className="mt-2 rounded-lg border border-[#B88746]/35 bg-white px-3 py-2 text-xs font-semibold leading-5 text-[#2F4239]">Artwork ({paintingEditForm.artwork_width_in || 'W'} × {paintingEditForm.artwork_height_in || 'H'} in) + Margin {paintingEditForm.frame_margin_in === 'custom' ? '(custom)' : `${paintingEditForm.frame_margin_in || '2'} in each side`} + Frame {paintingEditForm.frame_border_in === 'custom' ? '(custom)' : `${paintingEditForm.frame_border_in || '1'} in each side`} = Final Framed Size ({paintingEditForm.framed_outer_width_in || '—'} × {paintingEditForm.framed_outer_height_in || '—'} in) → Auto Shiprocket Carton &amp; Billable Weight</p>
                                      <small className="mt-2 block text-muted">Saved tape-measured outer dimensions remain unchanged when a legacy custom size is detected. Choose a margin or frame value to switch back to calculated dimensions.</small>
                                    </section>}
                                    {artist?.creator_role !== 'Photographer' && <section className="rounded-xl border border-[#D5C5AA] bg-[#FAF7F1] p-3 sm:col-span-2">
                                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#51483F]">Packaging method &amp; courier parcel calculation</p>
                                      <label className="label mt-2 block">Packaging Method
                                        <select className="field mt-1" value={paintingEditForm.packaging_method || getDefaultPainterPackagingMethod({ framedStatus: paintingEditForm.framed_status, deliveryFormat: paintingEditForm.delivery_format })} onChange={(event) => setPaintingEditForm((current) => ({ ...current, packaging_method: event.target.value, packaging_depth_in: String(getDefaultPainterPackagingDepth(event.target.value)) }))}>
                                          {PAINTER_PACKAGING_METHODS.map((method) => <option key={method.key} value={method.key}>{method.label}</option>)}
                                        </select>
                                      </label>
                                      <p className="mt-2 rounded-lg bg-white p-2 text-xs leading-5 text-muted">{PAINTER_PACKAGING_METHODS.find((method) => method.key === paintingEditForm.packaging_method)?.guidance}</p>
                                      <div className="mt-2 grid grid-cols-2 gap-2">
                                        <label className="label">Depth / Thickness (in)<input className="field mt-1" type="number" min="0.1" max="24" step="0.1" value={paintingEditForm.packaging_depth_in || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, packaging_depth_in: event.target.value }))}/></label>
                                        <label className="label">Measured packed gross weight (kg) · optional<input className="field mt-1" type="number" min="0.01" max="200" step="0.01" value={paintingEditForm.manual_packed_weight_kg || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, manual_packed_weight_kg: event.target.value }))} placeholder="Weigh the sealed parcel"/></label>
                                      </div>
                                      <div className="mt-2 rounded-xl border border-[#D5C5AA] bg-white/80 p-3">
                                        <p className="text-xs font-bold text-[#2F4239]">Measured final outer carton (inches) · optional</p>
                                        <p className="mt-1 text-[11px] leading-5 text-muted">Enter the complete outside dimensions of the sealed carton after cushioning and corner protection. Use inches for all three measurements, or leave all three blank to use the calculated estimate.</p>
                                        <div className="mt-2 grid grid-cols-3 gap-2">
                                          <label className="label">Length (in)<input className="field mt-1" type="number" min="0.2" max="118.11" step="0.01" value={paintingEditForm.manual_packed_length_in || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, manual_packed_length_in: event.target.value }))} placeholder="in"/></label>
                                          <label className="label">Breadth (in)<input className="field mt-1" type="number" min="0.2" max="118.11" step="0.01" value={paintingEditForm.manual_packed_breadth_in || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, manual_packed_breadth_in: event.target.value }))} placeholder="in"/></label>
                                          <label className="label">Height (in)<input className="field mt-1" type="number" min="0.2" max="118.11" step="0.01" value={paintingEditForm.manual_packed_height_in || ''} onChange={(event) => setPaintingEditForm((current) => ({ ...current, manual_packed_height_in: event.target.value }))} placeholder="in"/></label>
                                        </div>
                                      </div>
                                      {(() => { try { const previewFramedStatus = paintingEditForm.framed_status === 'Framed' ? 'Framed' : 'Unframed'; const framedOuterDimensions = resolveFramedOuterDimensions(paintingEditForm); const parcel = calculatePainterParcel({ artworkWidthIn: paintingEditForm.artwork_width_in, artworkHeightIn: paintingEditForm.artwork_height_in, framedStatus: previewFramedStatus, outerFramedWidthIn: framedOuterDimensions.framed_outer_width_in, outerFramedHeightIn: framedOuterDimensions.framed_outer_height_in, packagingMethod: previewFramedStatus === 'Framed' ? 'reinforced_framed_box' : paintingEditForm.packaging_method, packagingDepthIn: previewFramedStatus === 'Framed' ? 2.2 : paintingEditForm.packaging_depth_in, manualPackedWeightKg: paintingEditForm.manual_packed_weight_kg, legacyPackedWeightKg: paintingEditForm.legacy_packed_weight_kg, manualPackedDimensionsCm: { length_cm: inchesAsCentimetres(paintingEditForm.manual_packed_length_in), breadth_cm: inchesAsCentimetres(paintingEditForm.manual_packed_breadth_in), height_cm: inchesAsCentimetres(paintingEditForm.manual_packed_height_in) } }); return <div className="mt-2 rounded-lg border border-[#B88746]/45 bg-white p-2 text-xs leading-5"><b>Calculated packed parcel:</b> {centimetresAsInches(parcel.length_cm)} × {centimetresAsInches(parcel.breadth_cm)} × {centimetresAsInches(parcel.height_cm)} in · Dimensional estimate {parcel.volumetric_weight_kg.toFixed(3)} kg · Shiprocket gross-weight input {parcel.weight_kg.toFixed(3)} kg · Indicative billable {parcel.billable_weight_kg.toFixed(3)} kg</div>; } catch (error) { return <p className="mt-2 text-xs text-muted">Enter valid artwork dimensions and packaging details to preview the courier parcel. {error.message}</p>; } })()}<small className="mt-2 block text-[11px] leading-5 text-muted">For an exact packed parcel, enter the measured gross weight and all three outside dimensions of the sealed carton. Dimensions are shown in inches throughout the Artist Studio. Artiste converts them automatically for the courier service; the live courier quote is authoritative because carrier-specific dimensional and chargeable-weight rules can vary.</small>
                                    </section>}
                                    {artist?.creator_role !== 'Photographer' && <>
                                      <div className="rounded-xl border border-[#B88746]/45 bg-[#F7F2E7] p-3 text-xs leading-5 text-[#51483F]">
                                        <b className="block text-[10px] uppercase tracking-[.13em] text-[#2F4239]">Artist Self-Packing Standard</b>
                                        <p className="mt-1">All original paintings are packed by the artist prior to courier pickup using the selected packaging format above. Enter your fair packing material cost below—100% of this packing charge goes directly to you and is shown transparently within the collector's MRP.</p>
                                      </div>
                                      <label className="label">Artist Protective Packaging Cost (₹)
                                        <input className="field mt-1" type="number" min="0" max="1000000" step="0.01" value={paintingEditForm.self_packing_cost || '0'} onChange={(event) => setPaintingEditForm((current) => ({ ...current, self_packing_cost: event.target.value }))}/>
                                        <small className="mt-1 block text-muted">Added to public MRP and paid entirely to you; excluded from the artwork commission split.</small>
                                      </label>
                                    </>}

                                    {artist?.creator_role === 'Photographer' ? (
                                      <p className="rounded-lg border border-[#D5C5AA] bg-[#FAF7F1] p-3 text-xs leading-5 text-[#675B4C]">
                                        Photography edition retail prices are calculated privately from your saved Grade I Artist Fee. You do not need to enter or edit a retail price here.
                                      </p>
                                    ) : paintingEditForm.presentation_options?.options?.length > 1 ? (
                                      <div className="grid gap-3 sm:grid-cols-2"><p className="label sm:col-span-2">Paired presentation prices</p>{paintingEditForm.presentation_options.options.map((option) => <label key={option.key} className="label">{option.label} Price ₹<input className="field mt-1" type="number" min="1" step="0.01" required value={option.price || ''} onChange={(event) => setPaintingEditForm((current) => { const options = current.presentation_options.options.map((entry) => entry.key === option.key ? { ...entry, price: event.target.value } : entry); const selected = options.find((entry) => entry.key === current.presentation_options.default_key); return { ...current, presentation_options: { ...current.presentation_options, options }, price: selected?.price || current.price }; })}/></label>)}</div>
                                    ) : (
                                      <label className="label">
                                        Price (₹)
                                        <input
                                          className="field mt-1"
                                          type="number"
                                          min="1"
                                          step="0.01"
                                          required
                                          value={paintingEditForm.price || ''}
                                          onChange={(e) => setPaintingEditForm((current) => {
                                            const nextPrice = e.target.value;
                                            const nextPresentation = current.presentation_options && Array.isArray(current.presentation_options.options)
                                              ? {
                                                  ...current.presentation_options,
                                                  options: current.presentation_options.options.map((entry) => ({
                                                    ...entry,
                                                    price: nextPrice,
                                                  })),
                                                }
                                              : current.presentation_options;
                                            return {
                                              ...current,
                                              price: nextPrice,
                                              presentation_options: nextPresentation,
                                            };
                                          })}
                                        />
                                      </label>
                                    )}
                                    {artist?.creator_role !== 'Photographer' && <section className="overflow-hidden rounded-xl border border-[#B88746]/70 bg-[#F7F2E7] p-3 shadow-sm sm:col-span-2">
                                      <p className="border-b border-[#B88746]/45 pb-2 text-xs leading-5 text-[#51483F]">Your artwork selling price (excluding packing cost) is split <b>{isArtOAdda ? '70% Artist / 15% Mentor Sri Pranab Roy / 15% Artiste' : `${Math.round(artistShareRate * 100)}% Artist / ${Math.round(artistCommissionRate * 100)}% Platform`}</b>{!isArtOAdda ? ` (${artist?.is_founding_artist ? 'Founding Artist' : 'Standard Artist'})` : ''}. Any self-packing cost entered above is added separately and 100% recovered by you.</p>
                                      <div className="mt-2 grid grid-cols-3 gap-2 text-xs"><div className="rounded-lg bg-[#2F4239] p-2 text-[#F7F2E7]"><span className="block text-[9px] font-bold uppercase tracking-wider text-[#E6D4B2]">Artist share</span><b className="mt-1 block">{money(editArtistPayout)}</b></div><div className="rounded-lg border border-[#D6C6A9] bg-white/75 p-2"><span className="block text-[9px] font-bold uppercase tracking-wider text-[#78684F]">Platform commission</span><b className="mt-1 block text-[#3E463F]">{money(editPlatformPayout)}</b>{isArtOAdda && <p>Mentor {money(editMentorShare)}</p>}</div><div className="rounded-lg border border-[#D6C6A9] bg-white/75 p-2"><span className="block text-[9px] font-bold uppercase tracking-wider text-[#78684F]">Collector total</span><b className="mt-1 block text-[#3E463F]">{money(editArtworkPrice + editSelfPackingCost)}</b></div></div>
                                    </section>}

                                  </div>
                                    </>
                                  )}

                                  <div className="grid gap-2">

                                    <p className="label">
                                      Current artwork photos · choose which to keep
                                    </p>

                                    <div className="flex flex-wrap gap-2">
                                      {paintingEditGalleryImages.map((src, index) => (
                                        <div
                                          key={`${painting.id}-edit-photo-${index}`}
                                          className="flex items-center gap-2 rounded-lg border border-[#D5C5AA] bg-white p-1.5"
                                        >
                                          <div className="flex flex-col items-center gap-1">
                                            <img
                                              src={src}
                                              alt={`Artwork photo ${index + 1}`}
                                              className="h-12 w-12 rounded-md object-contain"
                                            />
                                            
                                          </div>

                                          <button
                                            type="button"
                                            disabled={paintingEditMasterCrop?.paintingId === painting.id && src === paintingEditMasterCrop.originalMasterUrl}
                                            className="text-[10px] font-semibold text-clay underline disabled:cursor-not-allowed disabled:opacity-50"
                                            onClick={() => setPaintingEditGalleryImages((current) =>
                                              current.filter(
                                                (_, imageIndex) => imageIndex !== index
                                              )
                                            )}
                                          >
                                            {paintingEditMasterCrop?.paintingId === painting.id && src === paintingEditMasterCrop.originalMasterUrl ? 'Keep until saved' : 'Remove'}
                                          </button>
                                        </div>
                                      ))}
                                    </div>

                                  </div>

                                  <label className="label">
                                    {artist?.creator_role === 'Photographer' ? 'Add one replacement master photograph' : 'Add photos (up to 5 total)'}

                                    <input
                                      className="mt-1 block w-full text-xs"
                                      type="file"
                                      multiple={artist?.creator_role !== 'Photographer'}
                                      accept="image/jpeg,image/png,image/webp,image/avif,image/tiff"
                                      onChange={(e) => {
                                        const selectedFiles = Array.from(e.target.files || []);
                                        const cropFile = paintingEditMasterCrop?.paintingId === painting.id ? paintingEditMasterCrop.file : null;
                                        const retainedCount = cropFile
                                          ? paintingEditGalleryImages.filter((url) => url !== painting.image_url).length
                                          : paintingEditGalleryImages.length;
                                        const capacity = Math.max(0, (artist?.creator_role === 'Photographer' ? 1 : 5) - retainedCount);
                                        setPaintingEditPhotos((current) => [
                                          ...(cropFile ? [cropFile] : []),
                                          ...current.filter((item) => item !== cropFile),
                                          ...selectedFiles,
                                        ].slice(0, capacity));
                                      }}
                                    />
                                  </label>

                                  <p className="text-[10px] text-muted">
                                    {paintingEditGalleryImages.filter((url) => paintingEditMasterCrop?.paintingId !== painting.id || url !== painting.image_url).length + paintingEditPhotos.length} photos after saving. {photographerStudio ? 'Keep one master photograph.' : 'Keep one main photo and up to four supporting views.'}
                                  </p>

                                  <button
                                    type="submit"
                                    className="btn-secondary inline-flex items-center justify-center gap-2"
                                    disabled={isSuspended || savingPaintingId === painting.id}
                                    aria-busy={savingPaintingId === painting.id}
                                  >
                                    {savingPaintingId === painting.id ? <><span className="inline-spinner"/> SAVING ARTWORK...</> : 'Save Artwork'}
                                  </button>
                                  <InlineActionFeedback feedback={actionFeedback[`edit-${painting.id}`]}/>

                                </form>
                              )}
                              {!editingPaintingId && actionFeedback[`edit-${painting.id}`]?.type === 'success' && (
                                <InlineActionFeedback feedback={actionFeedback[`edit-${painting.id}`]}/>
                              )}

                              {/* STOCK MANAGEMENT */}

                              {painting.category === 'Photography' ? (
                                <div className="mt-3 rounded-xl border border-[#D5C5AA] bg-[#F7F2E7] p-3 text-xs leading-5 text-muted">
                                  <p className="font-semibold text-[#2F4239]">Live edition inventory · Grades I–IV only</p>
                                  <p>{Number(painting.stock_quantity || 0)} in stock · G1 / G2 / G3 / G4 remaining: {(painting.edition_inventory?.grade_breakdown || [0, 0, 0, 0]).join(' / ')}</p>
                                  <p className="mt-1">Stock is updated automatically from sold edition counts. Manual stock controls are disabled for Fine-Art Photography.</p>
                                  <button type="button" className="action-btn danger mt-2" disabled={busy} onClick={() => remove(painting)}>Delete</button>
                                </div>
                              ) : (
                                <div className="mt-3 flex flex-wrap items-center gap-2">
                                  <button type="button" className="action-btn" disabled={busy || isSuspended || Number(stockDrafts[painting.id] ?? painting.stock_quantity ?? (painting.is_sold ? 0 : 1)) <= 0} onClick={() => updateStock(painting, Math.max(0, Number(stockDrafts[painting.id] ?? painting.stock_quantity ?? 1) - 1))}>− Stock</button>
                                  <input aria-label={`Stock quantity for ${painting.title}`} className="field !w-20 !px-2 !py-1 text-center" type="number" min="0" max="10000" step="1" value={stockDrafts[painting.id] ?? painting.stock_quantity ?? (painting.is_sold ? 0 : 1)} disabled={busy || isSuspended} onChange={(event) => setStockDrafts((current) => ({ ...current, [painting.id]: event.target.value }))}/>
                                  <button type="button" className="action-btn" disabled={busy || isSuspended} onClick={() => updateStock(painting, stockDrafts[painting.id] ?? painting.stock_quantity ?? (painting.is_sold ? 0 : 1))}>Save stock</button>
                                  <button type="button" className="action-btn" disabled={busy || isSuspended || Number(stockDrafts[painting.id] ?? painting.stock_quantity ?? 0) >= 10000} onClick={() => updateStock(painting, Math.min(10000, Number(stockDrafts[painting.id] ?? painting.stock_quantity ?? 0) + 1))}>+ Restock</button>
                                  <button type="button" className="action-btn" disabled={busy || isSuspended || Number(stockDrafts[painting.id] ?? painting.stock_quantity ?? (painting.is_sold ? 0 : 1)) === 0} onClick={() => updateStock(painting, 0)}>Withdraw / Delist</button>
                                  <button type="button" className="action-btn danger" disabled={busy} onClick={() => remove(painting)}>Delete</button>
                                  <InlineActionFeedback feedback={actionFeedback[`stock-${painting.id}`]}/>
                                </div>
                              )}
                            </div>
                          </article>
                        ))}

                        {!artworks.length && (
                          <p className="rounded-2xl border border-dashed p-7 text-center text-sm text-muted">
                            Your published paintings and fine-art
                            photographs will appear here.
                          </p>
                        )}

                      </div>
                    </div>

                        <ArtistPrivateEarnings
                          isArtOAdda={isArtOAdda}
                          ledger={ledger}
                          creatorRole={artist?.creator_role || 'Painter'}
                          isFoundingArtist={Boolean(artist?.is_founding_artist)}
                          showLedger
                        />
                      </>
                    ) : (
                      <div className="mt-5 rounded-2xl border border-dashed border-[#C9B99F] bg-[#F9F4EA] p-5 text-sm leading-6 text-[#6C5947]">
                        <p className="font-semibold">{foundingLockMessage}</p>
                      </div>
                    )}

                  </section>
                </div>

                {/* ARTIST PROFILE AND BANK DETAILS */}

                <section
                  id="profile"
                  className="mt-8 scroll-mt-28 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft md:p-8"
                >
                  {foundingAccessApproved ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-3">

                    <div>
                      <p className="eyebrow flex items-center gap-2">
                        <BadgeCheck size={13} />
                        Studio &amp; payout profile
                      </p>

                      <h2 className="mt-2 font-display text-3xl">
                        Your saved Artist details
                      </h2>

                      <p className="mt-1 text-xs leading-5 text-muted">
                        {artist.creator_role === 'Photographer' ? 'Your public profile location and payout destination are private. Photography production and shipping are managed by the Artiste™ Print Lab.' : 'Your studio pickup address and payout destination are private. Bank details are optional and may be added or edited at any time.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingDetails((value) => !value);

                        setEditingPayout(
                          !editingDetails &&
                          Boolean(payoutAccount?.verified_at)
                        );
                      }}
                      className="btn-secondary"
                    >
                      {editingDetails
                        ? 'Close editor'
                        : 'Edit Studio & Bank Details'}
                    </button>

                  </div>

                  {(artist.creator_role === 'Photographer' || isArtOAdda) && <div className="mt-5 rounded-2xl border border-[#D5C5AA] bg-white/65 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span className="rounded-full bg-[#F9F4EA] p-2 text-clay"><PenLine size={17} /></span>
                        <div>
                          <h3 className="font-display text-xl">Certificate of Authenticity Signature</h3>
                          <p className="mt-1 max-w-2xl text-xs leading-5 text-muted">Upload your handwritten signature. Light paper pixels are converted to transparency in your browser and the clean PNG is placed above your artist name on A5 Collector Certificates.</p>
                        </div>
                      </div>
                      <span className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider ${artist.signature_storage_path ? 'bg-green-50 text-green-800' : 'bg-[#F9F4EA] text-[#7C6547]'}`}>{artist.signature_storage_path ? 'Signature saved' : 'Signature not added'}</span>
                    </div>
                    {artist.signature_storage_path && <div className="mt-4 flex items-center gap-4 rounded-xl border border-[#D5C5AA] bg-white/70 p-3"><div className="flex h-16 w-44 items-center justify-center rounded-lg bg-[#f7f2ea] p-2">{artist.signature_preview_url ? <img src={artist.signature_preview_url} alt="Saved artist signature" className="max-h-full max-w-full object-contain" /> : <span className="text-[10px] text-muted">Preview unavailable</span>}</div><div className="min-w-0"><p className="text-xs font-semibold">Saved COA signature</p><p className="mt-1 text-[10px] leading-5 text-muted">Transparent ink artwork · 34 × 12 mm COA signature plaque</p><button type="button" disabled={signatureBusy || isSuspended} aria-busy={signatureBusy} onClick={deleteArtistSignature} className="mt-2 inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[#965341] underline">{signatureBusy && <span className="inline-spinner" aria-hidden="true"/>}{signatureBusy ? 'Deleting…' : 'Delete Signature'}</button></div></div>}
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <label className="inline-flex cursor-pointer items-center justify-center rounded-full border border-[#C69249] px-4 py-2.5 text-xs font-semibold text-[#795b37] hover:bg-[#f6eee4]">{artist.signature_storage_path ? 'Change Signature' : 'Choose Signature'}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(event) => { const file = event.target.files?.[0] || null; if (file) { setSignatureCropSource(file); setSignatureFile(null); setSignatureStatus(''); } event.target.value = ''; }} /></label><small className="block w-full text-muted">JPG, PNG or WEBP · up to 10 MB · opens a square cutout editor with zoom and drag positioning.</small>
                      <button type="button" disabled={!signatureFile || signatureBusy || isSuspended} aria-busy={signatureBusy} onClick={uploadArtistSignature} className="btn-primary inline-flex items-center gap-2">{signatureBusy ? <span className="inline-spinner" aria-hidden="true"/> : <PenLine size={14} />}{signatureBusy ? 'Preparing & saving…' : artist.signature_storage_path ? 'Save Changed Signature' : 'Save Signature'}</button>
                    </div>
                    {signatureFile && <p className="mt-2 text-xs font-semibold text-[#796044]">Cutout ready: {signatureFile.name}</p>}
                    {signatureStatus && <p className="mt-2 text-xs font-semibold text-green-800">{signatureStatus}</p>}
                  </div>}

                  {!editingDetails ? (

                    <div className="mt-5 grid gap-4 md:grid-cols-2">

                      {/* CREATOR LOCATION / PICKUP DETAILS */}

                      <div className="rounded-2xl bg-[#F9F4EA] p-4">

                        <div className="flex items-center gap-2 font-semibold">
                          <MapPin size={16} className="text-clay" />
                          {artist.creator_role === 'Photographer' ? 'Public profile location' : 'Studio pickup'}
                        </div>

                        <p className="mt-2 text-sm font-semibold">{artist.artist_name}</p>

                        {artist.creator_role === 'Photographer' ? (
                          <><p className="mt-1 text-xs leading-6 text-muted">{[artist.city, artist.state].filter(Boolean).join(', ') || 'Location not saved'}</p><p className="mt-1 text-xs text-muted">Print Lab handles production and courier pickup; no creator studio pickup is required.</p></>
                        ) : (
                          <><p className="mt-1 text-xs leading-6 text-muted">{addressLine || 'Pickup address not saved'}</p><p className="mt-1 text-xs text-muted">{artist.pickup_contact_name} · {artist.pickup_phone}</p><p className="mt-1 text-[10px] text-muted">Shiprocket location: {artist.pickup_location || 'Primary'}</p></>
                        )}

                      </div>

                      {/* VERIFIED BANK / UPI */}

                      <div className="rounded-2xl bg-[#F9F4EA] p-4">

                        <div className="flex items-center gap-2 font-semibold">
                          <Landmark size={16} className="text-clay" />
                          Verified bank / UPI
                        </div>

                        {payoutAccount?.verified_at ? (
                          <>
                            <p className="mt-2 text-sm font-semibold">
                              {payoutAccount.bank_name} · {payoutAccount.branch_name}
                            </p>

                            <p className="mt-1 text-xs leading-6 text-muted">
                              {payoutAccount.account_holder_name} ·{' '}
                              {payoutAccount.bank_account_number_masked} ·{' '}
                              {payoutAccount.ifsc_code}
                            </p>

                            <p className="mt-1 text-xs text-muted">
                              {payoutAccount.upi_id
                                ? `UPI: ${payoutAccount.upi_id}`
                                : 'No UPI ID saved'}
                            </p>
                          </>
                        ) : (
                          <p className="mt-2 text-xs text-muted">
                            Payout details not verified.
                          </p>
                        )}

                      </div>
                    </div>

                  ) : (

                    <div className="mt-5 grid gap-5">

                      {/* CREATOR PROFILE EDITOR */}

                      <form
                        onSubmit={saveProfile}
                        className="rounded-2xl border border-[#eee6db] p-5"
                      >

                        <h3 className="font-display text-2xl">
                          {artist?.creator_role === 'Photographer' ? 'Creator profile & public location' : 'Creator profile & studio pickup'}
                        </h3>

                        <div className="mt-4 flex flex-wrap items-center gap-4">

                          <label className="group relative flex h-24 w-24 cursor-pointer items-center justify-center overflow-hidden rounded-full border-4 border-[#eadbca] bg-[#f5eadc] shadow-soft">

                            {avatarUrl ? (
                              <img
                                src={avatarUrl}
                                alt="Artist profile preview"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span className="font-display text-3xl text-clay">
                                A
                              </span>
                            )}

                            <span className="absolute inset-x-0 bottom-0 bg-ink/75 py-1 text-center text-[9px] font-bold uppercase tracking-wider text-white">
                              Change photo
                            </span>

                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/avif,image/tiff"
                              onChange={(e) => { setProfilePhotoCropSource(e.target.files?.[0] || null); e.target.value = ''; }}
                              className="sr-only"
                            />

                          </label>

                          <div>
                            <p className="font-semibold">
                              Circular Creator profile photo
                            </p>

                            <p className="mt-1 max-w-sm text-xs leading-5 text-muted">
                              Upload a JPG, PNG, WEBP or AVIF image up to
                              10 MB. It appears beside your Artist name
                              in the public gallery.
                            </p>

                            {profilePhoto && (
                              <p className="mt-1 text-xs text-green-700">
                                New photo selected. Save your Artist
                                profile to publish it.
                              </p>
                            )}
                          </div>

                        </div>

                        <div className="mt-5 grid gap-4 md:grid-cols-2">



                          <label className="label">
                            Creator / Studio name

                            <input
                              className="field mt-1"
                              value={profile.artist_name}
                              onChange={(e) => setProfile({
                                ...profile,
                                artist_name: e.target.value,
                              })}
                              required
                              maxLength={100}
                            />
                          </label>

                          <label className="label">
                            Instagram handle

                            <input
                              className="field mt-1"
                              value={profile.instagram_handle || artist?.instagram_handle || ''}
                              onChange={(e) => setProfile({
                                ...profile,
                                instagram_handle: e.target.value,
                              })}
                              placeholder="@yourstudio"
                            />
                          </label>

                          <label className="label">
                            WhatsApp number (+91)

                            <div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] px-3"><span className="mr-2 text-sm text-muted">+91</span><input
                              className="w-full bg-transparent py-3 text-sm outline-none"
                              value={normaliseIndianPhone(profile.whatsapp_number || artist?.whatsapp_number || pickup.phone || '')}
                              onChange={(e) => setProfile({
                                ...profile,
                                whatsapp_number: normaliseIndianPhone(e.target.value),
                              })}
                              placeholder="10-digit mobile number"
                              required
                              inputMode="numeric"
                              autoComplete="tel-national"
                              maxLength={18}
                            /></div>
                          </label>

                          <label className="label">
                            Verified email

                            <input
                              className="field mt-1"
                              value={session.user.email || ''}
                              readOnly
                            />
                          </label>

                          <label className="label md:col-span-2">
                            Artist bio

                            <textarea
                              className="field mt-1 min-h-24"
                              value={profile.bio}
                              onChange={(e) => setProfile({
                                ...profile,
                                bio: e.target.value,
                              })}
                              required
                              maxLength={1200}
                              placeholder="Tell collectors about your practice…"
                            />
                          </label>

                          {artist?.creator_role === 'Photographer' && (
                            <>
                              <label className="label">City<input className="field mt-1" value={profile.city || ''} onChange={(e) => setProfile({ ...profile, city: e.target.value })} required /></label>
                              <label className="label">State / UT<input className="field mt-1" value={profile.state || ''} onChange={(e) => setProfile({ ...profile, state: e.target.value })} required /></label>
                            </>
                          )}

                        </div>

                        {/* PAINTER STUDIO PICKUP ADDRESS */}

                        {artist?.creator_role !== 'Photographer' && <div className="mt-5 border-t border-[#eee6db] pt-5">

                          <h4 className="font-display text-xl">
                            Artist pickup address
                          </h4>

                          <div className="mt-3">
                            <IndianAddressForm
                              value={pickup}
                              onChange={(patch) => {
                                setPickup((current) => ({
                                  ...current,
                                  ...patch,
                                }));

                                setProfile((current) => ({
                                  ...current,
                                  ...(patch.city
                                    ? { city: patch.city }
                                    : {}),
                                  ...(patch.state
                                    ? { state: patch.state }
                                    : {}),
                                }));
                              }}
                              showContact
                              addressLabel="Full pickup street address"
                            />
                          </div>

                          <label className="label mt-4 block">
                            Shiprocket pickup location name

                            <input
                              className="field mt-1"
                              value={profile.pickup_location}
                              onChange={(e) => setProfile({
                                ...profile,
                                pickup_location: e.target.value,
                              })}
                              required
                              placeholder="Exact location name in Shiprocket"
                            />
                          </label>

                        </div>}

                        <button
                          disabled={busy}
                          aria-busy={busy}
                          className="btn-primary mt-5 inline-flex items-center gap-2"
                        >
                          {busy ? <><span className="inline-spinner"/> SAVING PROFILE...</> : <>Save Studio Profile <ArrowUpRight size={15}/></>}
                        </button>
                        <InlineActionFeedback feedback={actionFeedback.profile}/>
                      </form>

                      {/* VERIFIED BANK AND UPI PAYOUT DETAILS */}

                      <section className="rounded-2xl border border-[#eee6db] p-5">

                        <div className="flex flex-wrap items-center justify-between gap-3">

                          <div>
                            <h3 className="font-display text-2xl">
                              Optional bank &amp; UPI payout details
                            </h3>

                            <p className="mt-1 text-xs leading-5 text-muted">
                              Bank details are optional. Add or edit them whenever you are ready; account numbers are encrypted and only a masked number is shown here.
                            </p>
                          </div>

                          {payoutAccount?.verified_at && (
                            <span className="pill">
                              IFSC verified
                            </span>
                          )}

                        </div>

                        {payoutAccount?.verified_at && !editingPayout && (
                          <div className="mt-4 rounded-xl bg-[#f4e8d9] p-4 text-sm">

                            <b>
                              {payoutAccount.bank_name} · {payoutAccount.branch_name}
                            </b>

                            <p className="mt-1 text-xs text-muted">
                              {payoutAccount.account_holder_name} ·{' '}
                              {payoutAccount.bank_account_number_masked} ·{' '}
                              {payoutAccount.ifsc_code}

                              {payoutAccount.upi_id
                                ? ` · UPI: ${payoutAccount.upi_id}`
                                : ''}
                            </p>

                            <button
                              type="button"
                              onClick={() => setEditingPayout(true)}
                              className="mt-3 text-xs font-bold text-clay underline"
                            >
                              Update bank / UPI details
                            </button>

                          </div>
                        )}

                        {(!payoutAccount?.verified_at || editingPayout) && (

                          <form
                            onSubmit={savePayout}
                            className="mt-4 grid gap-4 md:grid-cols-2"
                          >

                            <label className="label">
                              Account holder name

                              <input
                                className="field mt-1"
                                required
                                maxLength={120}
                                value={payoutForm.account_holder_name}
                                onChange={(e) => setPayoutForm({
                                  ...payoutForm,
                                  account_holder_name: e.target.value,
                                })}
                              />
                            </label>

                            <label className="label">
                              UPI ID{' '}
                              <span className="normal-case tracking-normal text-muted">
                                (optional)
                              </span>

                              <input
                                className="field mt-1"
                                placeholder="name@bank"
                                value={payoutForm.upi_id}
                                onChange={(e) => setPayoutForm({
                                  ...payoutForm,
                                  upi_id: e.target.value,
                                })}
                              />
                            </label>

                            <label className="label">
                              Bank account number

                              <PasswordInput
                                className="field mt-1"
                                inputMode="numeric"
                                autoComplete="off"
                                required
                                pattern="[0-9]{8,20}"
                                value={payoutForm.bank_account_number}
                                onChange={(e) => setPayoutForm({
                                  ...payoutForm,
                                  bank_account_number: e.target.value
                                    .replace(/\D/g, '')
                                    .slice(0, 20),
                                })}
                              />
                            </label>

                            <label className="label">
                              Confirm bank account number

                              <PasswordInput
                                className="field mt-1"
                                inputMode="numeric"
                                autoComplete="off"
                                required
                                pattern="[0-9]{8,20}"
                                value={payoutForm.confirm_bank_account_number}
                                onChange={(e) => setPayoutForm({
                                  ...payoutForm,
                                  confirm_bank_account_number: e.target.value
                                    .replace(/\D/g, '')
                                    .slice(0, 20),
                                })}
                              />
                            </label>

                            <div>

                              <label className="label">
                                11-character IFSC code

                                <input
                                  className="field mt-1 uppercase"
                                  maxLength={11}
                                  required
                                  value={payoutForm.ifsc_code}
                                  onChange={(e) => {
                                    setPayoutForm({
                                      ...payoutForm,
                                      ifsc_code: e.target.value
                                        .toUpperCase()
                                        .replace(/[^A-Z0-9]/g, '')
                                        .slice(0, 11),
                                    });

                                    setVerifiedIfsc(null);
                                  }}
                                />
                              </label>

                              <button
                                type="button"
                                onClick={verifyIFSC}
                                disabled={
                                  ifscBusy ||
                                  payoutForm.ifsc_code.length !== 11
                                }
                                className="btn-secondary mt-2 w-full"
                              >
                                {ifscBusy
                                  ? <><span className="inline-spinner"/> VERIFYING IFSC...</>
                                  : 'Verify IFSC'}
                              </button>
                              <InlineActionFeedback feedback={actionFeedback.ifsc}/>

                            </div>

                            {verifiedIfsc && (
                              <div className="md:col-span-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-900">

                                <b>Verified bank:</b>{' '}
                                {verifiedIfsc.bank_name} ·{' '}
                                {verifiedIfsc.branch_name}

                                <p className="mt-1 text-xs">
                                  IFSC {verifiedIfsc.ifsc}
                                </p>

                              </div>
                            )}

                            <div className="flex flex-wrap gap-2 md:col-span-2">

                              <button
                                disabled={busy || !verifiedIfsc}
                                className="btn-primary inline-flex items-center gap-2"
                              >
                                {busy
                                  ? <><span className="inline-spinner"/> SAVING PAYOUT DETAILS...</>
                                  : <>Save verified payout details <ArrowUpRight size={15}/></>}
                              </button>
                              <InlineActionFeedback feedback={actionFeedback.payout}/>

                              {editingPayout && (
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  onClick={() => setEditingPayout(false)}
                                >
                                  Cancel payout edit
                                </button>
                              )}

                            </div>

                          </form>
                        )}
                        {!editingPayout && actionFeedback.payout?.type === 'success' && (
                          <InlineActionFeedback feedback={actionFeedback.payout}/>
                        )}

                      </section>

                    </div>
                      )}
                    </>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-[#C9B99F] bg-[#F9F4EA] p-5 text-sm leading-6 text-[#6C5947]">
                      <p className="font-semibold">{foundingLockMessage}</p>
                    </div>
                  )}

                </section>
                </>
                ) : (
                  <div className="mt-8 grid gap-5 lg:grid-cols-2">
                    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft"><h2 className="font-display text-2xl">List an Artwork</h2><p className="mt-4 rounded-2xl border border-dashed border-[#C9B99F] bg-[#F9F4EA] p-5 text-sm leading-6 text-[#6C5947]">{foundingLockMessage}</p></section>
                    <section id="profile" className="scroll-mt-28 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 shadow-soft"><h2 className="font-display text-2xl">Studio &amp; Payout Profile</h2><p className="mt-4 rounded-2xl border border-dashed border-[#C9B99F] bg-[#F9F4EA] p-5 text-sm leading-6 text-[#6C5947]">{foundingLockMessage}</p></section>
                  </div>
                )}
              </>
            )}



          </>
        )}

        {artist && <div className="mt-8"><AccountSettings accountType="artist" stayOnCurrentPath={isEmbeddedArtOAdda} /></div>}



        <ImageCropperModal file={signatureCropSource} shape="square" title="Signature cutout" initialZoom={1.65} maxZoom={4} onCancel={() => setSignatureCropSource(null)} onSave={(file) => { setSignatureFile(file); setSignatureCropSource(null); }} />
        <ImageCropperModal file={profilePhotoCropSource} shape="circle" title="Circular creator profile photo" onCancel={() => setProfilePhotoCropSource(null)} onSave={(file) => { setProfilePhoto(file); setProfilePhotoCropSource(null); }} />
        <p className="mt-14 text-center text-[9px] uppercase tracking-[.2em] text-muted">
          Artiste™ · Painters &amp; Fine-Art Photographers
        </p>

      </div>
    </main>
  );
}

export default function ArtistPage() {
  return <ArtistStudioWorkspace />;
}

function EarningsEstimate({ creator, price, framed, packing = 0 }) {
  const [photoPacking, setPhotoPacking] = useState('');
  const [retail, setRetail] = useState('');
  const {photo,rate} = commissionTerms(creator);
  const net = amount => money(splitSale(creator,amount,packing).artist_payout);
  const base = photo ? Math.max(0,Number(retail)-Math.max(0,Number(photoPacking))) : price;
  return <section className="rounded-2xl bg-[#273e35] p-5 text-sm text-[#faf4e7]">
    <h3 className="font-display text-xl">Estimated payout at {100-Math.round(rate*100)}%</h3>
    {photo && <label className="block my-3">Edition price including packing (INR)<input type="number" min="0" step="0.01" className="field mt-2 text-ink" value={retail} onChange={e => setRetail(e.target.value)} /></label>}
    {photo && <label>Packing included in price (INR)<input className="field mt-2 text-ink" type="number" min="0" step="0.01" value={photoPacking} onChange={event => setPhotoPacking(event.target.value)} /></label>}
    <output className="my-2 block text-xl">{net(base)}{Number(framed)>0 && ' / Framed '+net(framed)}</output>
    <p className="text-xs">{photo ? 'Packing is excluded. Printing and framing are covered by Artiste.' : 'Includes your full self-packing cost. The percentage applies only to the artwork price.'}</p>
  </section>;
}
