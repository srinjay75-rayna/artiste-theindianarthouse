"use client";
import { hostFetch } from '@/lib/host-fetch';
import { formatIndianPhone, lookupIndianPincode, normaliseIndianPhone } from '@/lib/india-address';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgePercent, CheckCircle2, Crown, LockKeyhole, Plus, RefreshCw, Save, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import HostCouponManager from '@/components/HostCouponManager';
import IndianAddressForm from '@/components/IndianAddressForm';
import { MASTER_SIZE_GROUPS, getMasterFormatsForSubstrate, sanitiseMasterGradationMatrix, sanitisePhotographyFrameCatalogue } from '@/lib/photography-master-gradation';

const grades = ['Grade I · The Cotton Sheet · Canson Edition Etching Rag 310 gsm', 'Grade II · Photo Rag Ultra Smooth 305 gsm / Daguerre Canvas 400 gsm', 'Grade III · Photo Rag 308 gsm', 'Grade IV · Photo Rag Baryta 315 gsm', 'Grade V · The Sovereign Museum Edition (Single Edition 1 of 1)'];
const SIGNATURE_SIZE_KEYS = Object.freeze({ 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' });
const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));
const dateInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};
const dateIso = (value) => value ? new Date(value).toISOString() : null;

const bundleDateIso = (value) => {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  // datetime-local values have no timezone. Artiste offers are configured in IST;
  // persist them with an explicit +05:30 offset so server UTC never shifts the window.
  const localMatch = raw.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?$/);
  const zoned = localMatch
    ? `${localMatch[1]}:${localMatch[2] || '00'}${localMatch[3] ? `.${localMatch[3]}` : ''}+05:30`
    : raw;
  const date = new Date(zoned);
  if (!Number.isFinite(date.getTime())) throw new Error('Enter a valid start and end date/time, or leave the field completely blank.');
  return date.toISOString();
};

const bundleDateInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const part = (name) => parts.find((item) => item.type === name)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
};

// New and cleared bundle drafts must remain OFF until the Host explicitly enables them.
const createEmptyBundleDraft = () => ({
  id: '',
  name: '',
  category: 'Photography',
  mode: 'series',
  minimum_quantity: '2',
  discount_percent: '0',
  availability_mode: 'individual_and_bundle',
  enabled: false,
  starts: '',
  ends: '',
  artwork_ids: [],
});

export default function OwnerCommerceSettings({ paintings = [], artists = [], initialView = 'photography', workspaceVisible = true, refreshKey = 0 }) {
  const view = initialView === 'art-o-adda' ? 'art-o-adda' : initialView === 'discounts' ? 'discounts' : 'photography';
  const [snapshot, setSnapshot] = useState({ global: {}, global_grades: [], artworks: [], pricing_artists: [], bundle_discounts: [] });
  const [pricingArtistId, setPricingArtistId] = useState('');
  const [pricingSelectionMode, setPricingSelectionMode] = useState('all');
  const [pricingArtworkIds, setPricingArtworkIds] = useState([]);
  const [pricingSearch, setPricingSearch] = useState('');
  const [pricingDropdownOpen, setPricingDropdownOpen] = useState(false);
  const [pricingMode, setPricingMode] = useState('profit');
  const [releaseArtworkId, setReleaseArtworkId] = useState('');
  const [discountScope, setDiscountScope] = useState('global');
  const [discountCategory, setDiscountCategory] = useState('photography');
  const [discountArtworkId, setDiscountArtworkId] = useState('');
  const [profitValues, setProfitValues] = useState(['', '', '', '']);
  const [retailValues, setRetailValues] = useState(['', '', '', '']);
  const [packingCostsByGradeSize, setPackingCostsByGradeSize] = useState({});
  const [discount, setDiscount] = useState({ enabled: false, percent: '0', starts: '', ends: '' });
  const [release, setRelease] = useState({ grades: [1, 2, 3, 4, 5], note: '' });
  const [grade5, setGrade5] = useState({ small: '', large: '', cost: '', note: '', finishes: [], pricesPublished: false });
  const [artOAddaFrames, setArtOAddaFrames] = useState([]);
  const [artOAddaPickup, setArtOAddaPickup] = useState({ full_name: '', phone: '', address: '', landmark: '', locality: '', city: 'Kolkata', state: 'West Bengal', pincode: '' });
  const [artOAddaRates, setArtOAddaRates] = useState({ default: { unframed: 0, frame_1: 0, frame_2: 0, margin_2_frame_1: 0 } });
  const [newArtOAddaFrame, setNewArtOAddaFrame] = useState({ name: '', color: '#6B5745' });
  const [finishDraft, setFinishDraft] = useState({ name: '', color: '#A6722E' });
  const [bundleDraft, setBundleDraft] = useState(createEmptyBundleDraft);
  const [editingBundle, setEditingBundle] = useState('');
  const [occasion, setOccasion] = useState({ enabled: false, message: '', starts: '', ends: '', scrollDuration: '14' });
  const [photoStop, setPhotoStop] = useState({ name: 'Photo Stop', contactName: '', email: '', phone: '', whatsapp: '', address: '', landmark: '', locality: '', city: '', state: '', pincode: '', instructions: '' });
  const [testArtworkId, setTestArtworkId] = useState('');
  const [mentorTestPaintingId, setMentorTestPaintingId] = useState('');
  const [testSubstrateKey, setTestSubstrateKey] = useState('grade_2_canvas');
  const [testSizeKey, setTestSizeKey] = useState('8x12');
  const [testExactSizeLabel, setTestExactSizeLabel] = useState('8 × 12 in');
  const [testPresentationFormat, setTestPresentationFormat] = useState('gallery_wrap');
  const [testFrameFinishId, setTestFrameFinishId] = useState('');
  const [testCoaResult, setTestCoaResult] = useState(null);
  const [mentorTestBusy, setMentorTestBusy] = useState(false);
  const [grade5Vendor, setGrade5Vendor] = useState({ name: '', contactName: '', email: '', phone: '', whatsapp: '', address: '', landmark: '', locality: '', city: '', state: '', pincode: '', instructions: '' });
  const [supportPhone, setSupportPhone] = useState('9748172985');
  const [secondarySupportPhone, setSecondarySupportPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [collapsedSections, setCollapsedSections] = useState({ supportPhone: true, profit: true, discount: true, release: true, photoStop: true, grade5: true, bundle: true, occasion: true, artOAddaPickup: true });

  useEffect(() => {
    const objectUrl = testCoaResult?.blobUrl;
    return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [testCoaResult?.blobUrl]);

  const load = useCallback(async () => {
    const response = await hostFetch('/api/owner/commerce-settings', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not load private pricing settings.');
    setSnapshot({ global: data.global || {}, global_grades: data.global_grades || [], artworks: data.artworks || [], pricing_artists: data.pricing_artists || [], bundle_discounts: data.bundle_discounts || [] });
    setSupportPhone(normaliseIndianPhone(data.global?.support_phone || '+91 97481 72985'));
    setSecondarySupportPhone(normaliseIndianPhone(data.global?.secondary_support_phone || ''));
    setPricingArtistId((current) => current || data.pricing_artists?.[0]?.id || '');
    setReleaseArtworkId((current) => current || data.artworks?.find((item) => item.category === 'Photography')?.id || '');
    setTestArtworkId((current) => current || data.artworks?.find((item) => item.category === 'Photography' && item.is_approved)?.id || data.artworks?.find((item) => item.category === 'Photography')?.id || '');
    setDiscountArtworkId((current) => current || data.artworks?.find((item) => item.category === 'Photography')?.id || '');
    setGrade5({ small: String(data.global?.grade_5_small_retail_price ?? ''), large: String(data.global?.grade_5_large_retail_price ?? ''), cost: String(data.global?.grade_5_vendor_cost ?? ''), note: data.global?.grade_5_material_note || '', finishes: Array.isArray(data.global?.grade_5_frame_finishes) ? data.global.grade_5_frame_finishes : [], pricesPublished: Boolean(data.global?.grade_5_prices_published) });
    setPackingCostsByGradeSize(data.global?.photography_packing_costs_by_grade_size && typeof data.global.photography_packing_costs_by_grade_size === 'object' ? data.global.photography_packing_costs_by_grade_size : {});
    setArtOAddaFrames(Array.isArray(data.global?.art_o_adda_painting_frame_catalogue) ? data.global.art_o_adda_painting_frame_catalogue : []);
    setArtOAddaPickup({ full_name: data.global?.art_o_adda_studio_pickup?.contact_name || data.global?.art_o_adda_studio_pickup?.full_name || '', phone: normaliseIndianPhone(data.global?.art_o_adda_studio_pickup?.phone || ''), address: data.global?.art_o_adda_studio_pickup?.address || '', landmark: data.global?.art_o_adda_studio_pickup?.landmark || '', locality: data.global?.art_o_adda_studio_pickup?.locality || '', city: data.global?.art_o_adda_studio_pickup?.city || 'Kolkata', state: data.global?.art_o_adda_studio_pickup?.state || 'West Bengal', pincode: data.global?.art_o_adda_studio_pickup?.pincode || '' });
    setArtOAddaRates(data.global?.art_o_adda_framing_rates && typeof data.global.art_o_adda_framing_rates === 'object' ? data.global.art_o_adda_framing_rates : { default: { unframed: 0, frame_1: 0, frame_2: 0, margin_2_frame_1: 0 } });
    setPhotoStop({
      name: data.global?.photo_stop_partner_name || 'Photo Stop',
      contactName: data.global?.photo_stop_partner_contact_name || '',
      email: data.global?.photo_stop_partner_email || '',
      phone: normaliseIndianPhone(data.global?.photo_stop_partner_phone || ''),
      whatsapp: normaliseIndianPhone(data.global?.photo_stop_partner_whatsapp || ''),
      address: data.global?.photo_stop_partner_warehouse_address || data.global?.honeycomb_hub_warehouse_address || '',
      landmark: data.global?.photo_stop_partner_landmark || '',
      locality: data.global?.photo_stop_partner_locality || '',
      instructions: data.global?.photo_stop_partner_pickup_instructions || '',
      city: data.global?.photo_stop_partner_city || '',
      state: data.global?.photo_stop_partner_state || '',
      pincode: data.global?.photo_stop_partner_pincode || data.global?.honeycomb_hub_pincode || '',
    });
    setGrade5Vendor({
      name: data.global?.grade_5_vendor_name || '', contactName: data.global?.grade_5_vendor_contact_name || '', email: data.global?.grade_5_bespoke_partner_email || '',
      phone: normaliseIndianPhone(data.global?.grade_5_vendor_phone || ''), whatsapp: normaliseIndianPhone(data.global?.grade_5_vendor_whatsapp || ''),
      address: data.global?.grade_5_vendor_warehouse_address || '', landmark: data.global?.grade_5_vendor_landmark || '', locality: data.global?.grade_5_vendor_locality || '', instructions: data.global?.grade_5_vendor_pickup_instructions || '', city: data.global?.grade_5_vendor_city || '',
      state: data.global?.grade_5_vendor_state || '', pincode: data.global?.grade_5_vendor_pincode || '',
    });
    setOccasion({
      enabled: Boolean(data.global?.occasion_banner_enabled),
      message: data.global?.occasion_banner_message || '',
      starts: dateInput(data.global?.occasion_banner_starts_at),
      ends: dateInput(data.global?.occasion_banner_ends_at),
      scrollDuration: String(data.global?.occasion_banner_scroll_duration_seconds ?? 14),
    });
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    load().catch((loadError) => { if (active) setError(loadError.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [load, refreshKey]);

  useEffect(() => {
    const pin = String(photoStop.pincode || '');
    if (!/^\d{6}$/.test(pin)) return undefined;
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const location = await lookupIndianPincode(pin, { signal: controller.signal });
        if (active) setPhotoStop((current) => current.pincode === pin ? { ...current, locality: location.locality || current.locality, city: location.district || current.city, state: location.state || current.state } : current);
      } catch { /* Keep the Host's manual city / district / state fields editable when India Post is offline. */ }
    }, 350);
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [photoStop.pincode]);

  useEffect(() => {
    const pin = String(grade5Vendor.pincode || '');
    if (!/^\d{6}$/.test(pin)) return undefined;
    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const location = await lookupIndianPincode(pin, { signal: controller.signal });
        if (active) setGrade5Vendor((current) => current.pincode === pin ? { ...current, locality: location.locality || current.locality, city: location.district || current.city, state: location.state || current.state } : current);
      } catch { /* Manual entry remains available if the PIN service is offline. */ }
    }, 350);
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [grade5Vendor.pincode]);

  function setSectionCollapsed(key, collapsed) {
    setCollapsedSections((current) => {
      const next = Object.fromEntries(Object.keys(current).map((sectionKey) => [sectionKey, true]));
      next[key] = Boolean(collapsed);
      try { window.localStorage.setItem('artiste_host_saved_sections_v24', JSON.stringify(next)); } catch { /* Saving remains server-backed if browser storage is unavailable. */ }
      return next;
    });
  }

  const pricingArtistPhotos = useMemo(() => snapshot.artworks.filter((item) => item.category === 'Photography' && String(item.artist_id) === String(pricingArtistId)), [snapshot.artworks, pricingArtistId]);
  const artOAddaArtistIds = useMemo(() => new Set((artists || []).filter((artist) => String(artist.organization_name || '').trim() === 'Art O Adda').map((artist) => String(artist.id))), [artists]);
  const artOAddaPaintingOptions = useMemo(() => (paintings || []).filter((painting) => String(painting.category || '').toLowerCase() !== 'photography' && artOAddaArtistIds.has(String(painting.artist_id))), [paintings, artOAddaArtistIds]);
  const pricingTargetIds = useMemo(() => pricingSelectionMode === 'all'
    ? pricingArtistPhotos.map((item) => item.id)
    : pricingArtworkIds.filter((id) => pricingArtistPhotos.some((item) => String(item.id) === String(id))), [pricingSelectionMode, pricingArtistPhotos, pricingArtworkIds]);
  const selectedArtwork = useMemo(() => pricingArtistPhotos.find((item) => pricingTargetIds.some((id) => String(id) === String(item.id))) || null, [pricingArtistPhotos, pricingTargetIds]);
  const releaseArtwork = useMemo(() => snapshot.artworks.find((item) => String(item.id) === String(releaseArtworkId) && item.category === 'Photography') || null, [snapshot.artworks, releaseArtworkId]);
  const testSubstrateRows = useMemo(() => sanitiseMasterGradationMatrix(snapshot.global?.photography_master_gradation_matrix), [snapshot.global]);
  const testSubstrate = testSubstrateRows.find((row) => row.key === testSubstrateKey) || testSubstrateRows.find((row) => row.key === 'grade_2_canvas');
  const testSizeGroup = MASTER_SIZE_GROUPS.find((row) => row.key === testSizeKey) || MASTER_SIZE_GROUPS[0];
  const testFormats = getMasterFormatsForSubstrate(testSubstrateKey);
  const testFrameCatalogue = useMemo(() => sanitisePhotographyFrameCatalogue(snapshot.global?.photography_frame_catalogue), [snapshot.global]);
  const testFrameCategory = testPresentationFormat === 'gallery_wrap_floating_frame' ? 'floating_canvas' : 'standard';
  const testFrameOptions = (testFrameCatalogue[testFrameCategory] || []).filter((row) => row.active !== false && /^https:\/\//i.test(String(row.image_url || '')));

  const pricingPreview = useMemo(() => {
    const sourceGrades = selectedArtwork?.grades || [];
    const sourceSizes = selectedArtwork?.size_pricing || [];
    const previewGrades = sourceGrades.filter((grade) => Number(grade.grade) <= 4).map((grade) => {
      const gradeNumber = Number(grade.grade);
      const group = sourceSizes.find((item) => Number(item.grade) === gradeNumber);
      const sizeRows = group?.sizes || [];
      const signature = sizeRows.find((size) => size.key === SIGNATURE_SIZE_KEYS[gradeNumber]);
      const index = gradeNumber - 1;
      const rawValue = pricingMode === 'profit' ? profitValues[index] : retailValues[index];
      const enteredValue = Number(rawValue);
      const hasEnteredValue = rawValue !== '' && Number.isFinite(enteredValue);
      const referenceLab = Number(signature?.lab_cost ?? grade.fixed_lab_cost ?? 0);
      const referencePacking = Number(packingCostsByGradeSize[`${gradeNumber}_${SIGNATURE_SIZE_KEYS[gradeNumber]}`] ?? signature?.packing_cost ?? 0);
      const referencePayout = Number(signature?.photographer_payout_locked ?? grade.artist_payout_locked ?? 0);
      const hostProfitBeforeDiscount = hasEnteredValue
        ? (pricingMode === 'profit' ? enteredValue : enteredValue - referenceLab - referencePacking - referencePayout)
        : Number(grade.host_profit ?? 0);
      const safeHostProfit = Number.isFinite(hostProfitBeforeDiscount) ? Math.max(0, hostProfitBeforeDiscount) : 0;
      const discountPercent = Math.max(0, Number(grade.discount_percent || 0));
      const originalRetail = referenceLab + referencePacking + referencePayout + safeHostProfit;
      const discountAmount = Math.min(Math.round(originalRetail * discountPercent) / 100, safeHostProfit);
      const roundedDiscount = Math.round(discountAmount * 100) / 100;
      return {
        ...grade,
        fixed_lab_cost: referenceLab,
        packing_cost: referencePacking,
        production_cost: referenceLab + referencePacking,
        artist_payout_locked: referencePayout,
        host_profit: safeHostProfit,
        host_profit_after_discount: Math.round((safeHostProfit - roundedDiscount) * 100) / 100,
        original_retail_price: Math.round(originalRetail * 100) / 100,
        retail_price: Math.round((originalRetail - roundedDiscount) * 100) / 100,
        discount_amount: roundedDiscount,
        size_rows: sizeRows.map((size) => {
          const lab = Number(size.lab_cost ?? size.production_cost ?? 0);
          const packing = Number(packingCostsByGradeSize[`${gradeNumber}_${size.key}`] ?? size.packing_cost ?? 0);
          const production = lab + packing;
          const payout = Number(size.photographer_payout_locked || 0);
          const retail = production + payout + safeHostProfit;
          const sizeDiscount = Math.min(Math.round(retail * discountPercent) / 100, safeHostProfit);
          const roundedSizeDiscount = Math.round(sizeDiscount * 100) / 100;
          return {
            ...size,
            lab_cost: lab,
            packing_cost: packing,
            production_cost: production,
            host_profit: safeHostProfit,
            host_profit_after_discount: Math.round((safeHostProfit - roundedSizeDiscount) * 100) / 100,
            base_retail_price: Math.round(retail * 100) / 100,
            customer_price: Math.round((retail - roundedSizeDiscount) * 100) / 100,
            discount_amount: roundedSizeDiscount,
          };
        }),
      };
    });
    return { grades: previewGrades, sizePricing: previewGrades.map((grade) => ({ grade: grade.grade, sizes: grade.size_rows })) };
  }, [selectedArtwork, pricingMode, profitValues, retailValues, packingCostsByGradeSize]);
  const displayedGrades = pricingPreview.grades;
  const pricingArtistName = snapshot.pricing_artists.find((artist) => String(artist.id) === String(pricingArtistId))?.artist_name || '';
  const filteredPricingPhotos = pricingArtistPhotos.filter((item) => String(item.title || '').toLowerCase().includes(pricingSearch.trim().toLowerCase()));
  const discountArtworks = useMemo(() => snapshot.artworks.filter((item) => item.category === (discountCategory === 'painting' ? 'Painting' : 'Photography')), [snapshot.artworks, discountCategory]);
  const selectedDiscountArtwork = discountArtworks.find((item) => String(item.id) === String(discountArtworkId)) || null;
  const savedDiscountOverrides = useMemo(() => {
    const now = Date.now();
    return snapshot.artworks.flatMap((item) => {
      const settings = item.settings || {};
      const hasOverride = settings.discount_enabled !== null && settings.discount_enabled !== undefined;
      if (!hasOverride) return [];
      const percent = Number(settings.discount_percent ?? 0);
      const enabled = Boolean(settings.discount_enabled);
      if (!enabled && !(percent > 0)) return [];

      const start = settings.discount_starts_at ? new Date(settings.discount_starts_at).getTime() : null;
      const end = settings.discount_ends_at ? new Date(settings.discount_ends_at).getTime() : null;

      let status = 'ARTWORK OVERRIDE OFF';
      if (enabled && percent > 0) {
        if (start !== null && (!Number.isFinite(start) || now < start)) status = 'SCHEDULED / INVALID START';
        else if (end !== null && (!Number.isFinite(end) || now > end)) status = 'DATE WINDOW INACTIVE';
        else status = 'LIVE · INDIVIDUAL OVERRIDE';
      } else if (!enabled && percent > 0) {
        status = 'OFF · STORED PERCENTAGE IGNORED';
      }

      return [{ ...item, discount_override_percent: percent, discount_override_enabled: enabled, discount_override_status: status }];
    });
  }, [snapshot.artworks, snapshot.global]);

  useEffect(() => {
    const source = selectedArtwork?.grades || [];
    setProfitValues([1, 2, 3, 4].map((gradeNo) => {
      const row = source.find((grade) => Number(grade.grade) === gradeNo);
      return String(row?.host_profit ?? '');
    }));
    setRetailValues([1, 2, 3, 4].map((gradeNo) => {
      const row = source.find((grade) => Number(grade.grade) === gradeNo);
      const signature = selectedArtwork?.size_pricing?.find((group) => Number(group.grade) === gradeNo)?.sizes?.find((size) => size.key === SIGNATURE_SIZE_KEYS[gradeNo]);
      const lab = Number(signature?.lab_cost ?? row?.fixed_lab_cost ?? 0);
      const packing = Number(packingCostsByGradeSize[`${gradeNo}_${SIGNATURE_SIZE_KEYS[gradeNo]}`] ?? signature?.packing_cost ?? 0);
      const payout = Number(signature?.photographer_payout_locked ?? row?.artist_payout_locked ?? 0);
      const profit = Number(row?.host_profit ?? 0);
      return String(lab + packing + payout + profit);
    }));
  }, [selectedArtwork]);

  useEffect(() => {
    const artSettings = releaseArtwork?.settings || {};
    const legacyGrades = artSettings.edition_release_mode_v23 === 'grade_3_only' ? [3]
      : artSettings.edition_release_mode_v23 === 'collector_sovereign' ? [4, 5]
      : artSettings.edition_release_mode_v23 === 'sovereign_single' ? [5] : [1, 2, 3, 4, 5];
    setRelease({ grades: Array.isArray(artSettings.released_grade_numbers_v24) ? artSettings.released_grade_numbers_v24 : legacyGrades, note: artSettings.edition_release_note_v24 || artSettings.edition_release_note_v23 || '' });
  }, [releaseArtwork]);

  useEffect(() => {
    const artSettings = selectedDiscountArtwork?.settings || {};
    const hasOverride = discountScope === 'artwork' && artSettings.discount_enabled !== null && artSettings.discount_enabled !== undefined;
    const source = discountCategory === 'painting'
      ? (hasOverride ? artSettings : { discount_enabled: snapshot.global.painting_discount_enabled, discount_percent: snapshot.global.painting_discount_percent, discount_starts_at: snapshot.global.painting_discount_starts_at, discount_ends_at: snapshot.global.painting_discount_ends_at })
      : (hasOverride ? artSettings : snapshot.global);
    setDiscount({ enabled: Boolean(source.discount_enabled), percent: String(source.discount_percent ?? 0), starts: dateInput(source.discount_starts_at), ends: dateInput(source.discount_ends_at) });
  }, [discountCategory, discountScope, selectedDiscountArtwork, snapshot.global]);

  async function save(payload, key, successMessage) {
    if (busy) return false;
    setBusy(key); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/commerce-settings', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save these settings.');
      setNotice('✓ Saved Successfully');
      setSectionCollapsed(key, true);
      await load();
      if (Object.prototype.hasOwnProperty.call(payload || {}, 'support_phone') || Object.prototype.hasOwnProperty.call(payload || {}, 'secondary_support_phone')) {
        window.dispatchEvent(new CustomEvent('artiste:support-contacts-updated'));
      }
      return true;
    } catch (saveError) { setError(saveError.message || 'Could not save these settings.'); return false; }
    finally { setBusy(''); }
  }

  function signatureParts(gradeNumber) {
    const grade = (selectedArtwork?.grades || []).find((item) => Number(item.grade) === Number(gradeNumber));
    const size = selectedArtwork?.size_pricing?.find((group) => Number(group.grade) === Number(gradeNumber))?.sizes?.find((item) => item.key === SIGNATURE_SIZE_KEYS[gradeNumber]);
    return {
      lab: Number(size?.lab_cost ?? grade?.fixed_lab_cost ?? 0),
      packing: Number(packingCostsByGradeSize[`${gradeNumber}_${SIGNATURE_SIZE_KEYS[gradeNumber]}`] ?? size?.packing_cost ?? 0),
      payout: Number(size?.photographer_payout_locked ?? grade?.artist_payout_locked ?? 0),
      profit: Number(grade?.host_profit ?? 0),
    };
  }

  function changePricingMode(nextMode) {
    if (nextMode === pricingMode) return;
    if (nextMode === 'retail') {
      setRetailValues((current) => current.map((value, index) => {
        const parts = signatureParts(index + 1);
        const profit = profitValues[index] === '' ? parts.profit : Math.max(0, Number(profitValues[index]) || 0);
        return String(parts.lab + parts.packing + parts.payout + profit);
      }));
    } else {
      setProfitValues((current) => current.map((value, index) => {
        const parts = signatureParts(index + 1);
        const retail = retailValues[index] === '' ? parts.lab + parts.packing + parts.payout + parts.profit : Number(retailValues[index]);
        return String(Math.max(0, retail - parts.lab - parts.packing - parts.payout));
      }));
    }
    setPricingMode(nextMode);
  }

  function updateProfitValue(index, value) {
    setProfitValues((current) => current.map((entry, i) => i === index ? value : entry));
    if (value === '') return;
    const parts = signatureParts(index + 1);
    const profit = Math.max(0, Number(value) || 0);
    setRetailValues((current) => current.map((entry, i) => i === index ? String(parts.lab + parts.packing + parts.payout + profit) : entry));
  }

  function updateRetailValue(index, value) {
    setRetailValues((current) => current.map((entry, i) => i === index ? value : entry));
    if (value === '') return;
    const parts = signatureParts(index + 1);
    const retail = Number(value);
    setProfitValues((current) => current.map((entry, i) => i === index ? String(Math.max(0, retail - parts.lab - parts.packing - parts.payout)) : entry));
  }

  function updatePackingCost(gradeNumber, sizeKey, value) {
    setPackingCostsByGradeSize((current) => ({ ...current, [`${gradeNumber}_${sizeKey}`]: value }));
  }

  function saveProfit() {
    if (!pricingArtistId || !pricingTargetIds.length) {
      setError('Choose one Photographer and at least one photograph before saving pricing.');
      return;
    }
    const values = {};
    for (let index = 0; index < 4; index += 1) {
      const raw = pricingMode === 'profit' ? profitValues[index] : retailValues[index];
      values[String(index + 1)] = raw;
    }
    save({
      scope: 'artwork',
      pricing_update: true,
      artist_id: pricingArtistId,
      painting_ids: pricingTargetIds,
      pricing_mode: pricingMode,
      pricing_values: values,
      packing_costs_by_grade_size: Object.fromEntries([1, 2, 3, 4].flatMap((grade) => ['8x12', '12x18', '16x24', '20x30', '24x36', '30x40', '36x48'].map((size) => [`${grade}_${size}`, Number(packingCostsByGradeSize[`${grade}_${size}`] || 0)]))),
    }, 'profit', 'Photography pricing saved for the selected Photographer’s photographs.');
  }

  function saveDiscount() {
    if (discountScope === 'artwork' && !selectedDiscountArtwork) return;
    save({
      scope: discountScope,
      category: discountCategory,
      ...(discountScope === 'artwork' ? { painting_id: selectedDiscountArtwork.id } : {}),
      discount_enabled: discount.enabled,
      discount_percent: Number(discount.percent || 0),
      discount_starts_at: dateIso(discount.starts),
      discount_ends_at: dateIso(discount.ends),
    }, 'discount', 'Discount settings saved.');
  }

  function resetDiscount() {
    if (discountScope === 'artwork' && !selectedDiscountArtwork) return;
    const resetValues = discountScope === 'artwork'
      ? { scope: 'artwork', category: discountCategory, painting_id: selectedDiscountArtwork.id, discount_enabled: false, discount_percent: 0, discount_starts_at: null, discount_ends_at: null }
      : { scope: 'global', category: discountCategory, discount_enabled: false, discount_percent: 0, discount_starts_at: null, discount_ends_at: null };
    save(resetValues, 'discount', 'Discount reset to 0% and switched OFF.');
  }

  function saveRelease() {
    if (!releaseArtwork) return;
    save({ scope: 'artwork', category: 'photography', painting_id: releaseArtwork.id, released_grade_numbers_v24: release.grades, edition_release_note_v24: release.note }, 'release', 'Edition release controls saved.');
  }

  function addGrade5Finish() {
    const name = String(finishDraft.name || '').trim();
    if (!name) { setError('Enter a frame finish name before adding it.'); return; }
    if (grade5.finishes.length >= 8) { setError('A maximum of eight Sovereign frame finishes is supported.'); return; }
    const baseId = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'finish';
    let id = baseId; let suffix = 2;
    while (grade5.finishes.some((item) => item.id === id)) id = `${baseId}-${suffix++}`;
    setGrade5((current) => ({ ...current, finishes: [...current.finishes, { id, name, color: finishDraft.color }] }));
    setFinishDraft({ name: '', color: '#A6722E' });
    setError('');
  }

  function saveGrade5() {
    if (grade5.pricesPublished && (!(Number(grade5.small) > 0) || !(Number(grade5.large) > 0))) {
      setError('Enter both final bespoke prices before publishing Grade V prices.');
      return;
    }
    if (grade5.pricesPublished && grade5.finishes.length === 0) {
      setError('Add at least one approved frame finish before publishing the Sovereign Edition.');
      return;
    }
    save({ scope: 'global', category: 'photography', grade_5_small_retail_price: grade5.small === '' ? null : Number(grade5.small), grade_5_large_retail_price: grade5.large === '' ? null : Number(grade5.large), grade_5_vendor_cost: grade5.cost === '' ? null : Number(grade5.cost), grade_5_material_note: grade5.note, grade_5_frame_finishes: grade5.finishes, grade_5_prices_published: Boolean(grade5.pricesPublished), grade_5_vendor_name: grade5Vendor.name, grade_5_vendor_contact_name: grade5Vendor.contactName, grade_5_bespoke_partner_email: grade5Vendor.email, grade_5_vendor_phone: grade5Vendor.phone, grade_5_vendor_whatsapp: grade5Vendor.whatsapp, grade_5_vendor_warehouse_address: grade5Vendor.address, grade_5_vendor_landmark: grade5Vendor.landmark, grade_5_vendor_locality: grade5Vendor.locality, grade_5_vendor_city: grade5Vendor.city, grade_5_vendor_state: grade5Vendor.state, grade_5_vendor_pincode: grade5Vendor.pincode, grade_5_vendor_pickup_instructions: grade5Vendor.instructions }, 'grade5', 'Sovereign grade configuration and live vendor contacts saved in the Host Vault.');
  }

  async function saveBundle() {
    if (busy) return false;
    const enabled = bundleDraft.enabled === true;
    const selected = bundleDraft.mode === 'series' ? [...new Set(bundleDraft.artwork_ids.map(String))] : [];
    const name = String(bundleDraft.name || '').trim();

    if (!enabled && !name && !bundleDraft.id) {
      setEditingBundle('');
      setBundleDraft(createEmptyBundleDraft());
      setError('');
      setNotice('Form reset successfully. Offer is OFF; no empty offer was created and no saved offer was changed.');
      // Even a deliberate blank/OFF no-op must close the editor when the Host
      // presses SAVE & LOCK. Previously this early return left the section open.
      setSectionCollapsed('bundle', true);
      return true;
    }

    const minimum = Number(bundleDraft.minimum_quantity);
    const percent = Number(bundleDraft.discount_percent);
    if (!name || name.length > 100) { setError('Enter a bundle offer name of 1–100 characters.'); return false; }
    if (!Number.isInteger(minimum) || minimum < 2 || minimum > 20) { setError('Bundle minimum quantity must be between 2 and 20 works.'); return false; }
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) { setError('Bundle discount must be greater than 0% and no more than 100%.'); return false; }
    if (enabled && bundleDraft.mode === 'series' && selected.length < 2) { setError('To turn this curated series ON, select at least two works. You can save it OFF without selecting any works.'); return false; }
    if (enabled && bundleDraft.mode === 'series' && minimum > selected.length) { setError('The bundle minimum cannot exceed the number of selected works.'); return false; }

    let startsAt;
    let endsAt;
    try {
      startsAt = bundleDateIso(bundleDraft.starts);
      endsAt = bundleDateIso(bundleDraft.ends);
      if (startsAt && endsAt && new Date(endsAt).getTime() < new Date(startsAt).getTime()) {
        throw new Error('Bundle offer end date/time must be on or after its start date/time.');
      }
    } catch (dateError) { setError(dateError.message); return false; }

    const payload = {
      scope: 'bundle',
      action: 'save',
      bundle: {
        ...(bundleDraft.id ? { id: bundleDraft.id } : {}),
        name,
        category: bundleDraft.category,
        mode: bundleDraft.mode,
        minimum_quantity: minimum,
        discount_percent: percent,
        enabled,
        starts_at: startsAt,
        ends_at: endsAt,
        artwork_ids: selected,
        availability_mode: bundleDraft.availability_mode,
      },
    };

    setBusy('bundle');
    setError('');
    setNotice('');
    try {
      const response = await hostFetch('/api/owner/commerce-settings', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'The bundle offer was not saved. Please review the details and try again.');

      // Reflect the confirmed database write immediately. A later list-refresh
      // failure must not turn a successful save into a misleading failed save.
      if (data.bundle) {
        setSnapshot((current) => {
          const exists = current.bundle_discounts.some((rule) => String(rule.id) === String(data.bundle.id));
          const nextRules = exists
            ? current.bundle_discounts.map((rule) => String(rule.id) === String(data.bundle.id) ? data.bundle : rule)
            : [data.bundle, ...current.bundle_discounts];
          return { ...current, bundle_discounts: nextRules };
        });
      }
      setNotice(data.message || (enabled ? 'Curatorial bundle offer saved and activated.' : 'Curatorial bundle offer saved OFF.'));
      setEditingBundle('');
      setBundleDraft(createEmptyBundleDraft());
      setSectionCollapsed('bundle', true);
      try {
        await load();
      } catch (refreshError) {
        setError(`Offer saved successfully, but the saved-offer list could not refresh: ${refreshError.message || 'Please reopen the section to refresh.'}`);
      }
      return true;
    } catch (saveError) {
      setError(saveError.message || 'Could not save the bundle offer.');
      return false;
    } finally {
      setBusy('');
    }
  }

  function editBundle(rule) {
    setSectionCollapsed('bundle', false);
    setEditingBundle(rule.id);
    setBundleDraft({ id: rule.id, name: rule.name || '', category: rule.category || 'Photography', mode: Array.isArray(rule.artwork_ids) && rule.artwork_ids.length ? 'series' : 'any', minimum_quantity: String(rule.minimum_quantity || 2), discount_percent: String(rule.discount_percent || 0), availability_mode: rule.availability_mode || 'individual_and_bundle', enabled: Boolean(rule.enabled), starts: bundleDateInput(rule.starts_at), ends: bundleDateInput(rule.ends_at), artwork_ids: Array.isArray(rule.artwork_ids) ? rule.artwork_ids : [] });
  }

  async function deleteBundle(id) {
    if (busy) return;
    const saved = await save({ scope: 'bundle', action: 'delete', id }, 'bundle', 'Curated series / bundle discount removed.');
    if (saved && editingBundle === id) { setEditingBundle(''); setBundleDraft(createEmptyBundleDraft()); }
  }

  function savePhotoStop() {
    save({ scope: 'global', photo_stop_partner_name: photoStop.name, photo_stop_partner_contact_name: photoStop.contactName, photo_stop_partner_email: photoStop.email, photo_stop_partner_phone: photoStop.phone, photo_stop_partner_whatsapp: photoStop.whatsapp, photo_stop_partner_warehouse_address: photoStop.address, photo_stop_partner_landmark: photoStop.landmark, photo_stop_partner_locality: photoStop.locality, photo_stop_partner_city: photoStop.city, photo_stop_partner_state: photoStop.state, photo_stop_partner_pincode: photoStop.pincode, photo_stop_partner_pickup_instructions: photoStop.instructions }, 'photoStop', 'Photo Stop production and courier contact details saved in the Host Vault.');
  }

  async function uploadArtOAddaFrame(file, frameId) {
    if (!file) return '';
    const form = new FormData(); form.append('file', file); form.append('frameId', frameId);
    const response = await hostFetch('/api/owner/art-o-adda-frame-upload', { method: 'POST', credentials: 'same-origin', body: form });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not upload this frame photograph.');
    return data.image_url;
  }

  async function addArtOAddaFrame(file) {
    const name = String(newArtOAddaFrame.name || '').trim();
    if (!name) { setError('Enter a name for the Art O Adda frame finish.'); return; }
    if (!file) { setError('Choose a frame corner / moulding photograph.'); return; }
    const baseId = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'frame';
    let id = baseId; let suffix = 2;
    while (artOAddaFrames.some((frame) => frame.id === id)) id = `${baseId}-${suffix++}`;
    setBusy('artOAddaFrames'); setError(''); setNotice('');
    try {
      const image_url = await uploadArtOAddaFrame(file, id);
      setArtOAddaFrames((current) => [...current, { id, name, image_url, color: newArtOAddaFrame.color, active: true }]);
      setNewArtOAddaFrame({ name: '', color: '#6B5745' });
      setNotice('Frame photo uploaded. Save & Lock the catalogue to publish this finish.');
    } catch (e) { setError(e.message || 'Could not add frame finish.'); }
    finally { setBusy(''); }
  }

  async function sendTestArtOAddaMentorEmail() {
    if (mentorTestBusy || busy) return;
    setMentorTestBusy(true); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/test-art-o-adda-mentor-email', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paintingId: mentorTestPaintingId || null }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || `Test email failed (HTTP ${response.status}). Check the SMTP settings and saved mentor email.`);
      setNotice(`SMTP accepted the TEST-ONLY order and Painting COA PDF email for ${data.recipient}. Reference: ${data.reference}. Attachment: ${data.attachment_filename || 'Painting COA PDF'}. SMTP acceptance confirms relay acceptance, not final inbox delivery; please check Inbox, Spam and Promotions.`);
    } catch (testError) {
      setError(testError.message || 'Could not send the Art O Adda mentor test email.');
    } finally {
      setMentorTestBusy(false);
    }
  }

  async function saveArtOAddaStudioPickup() {
    if (busy) return;
    setBusy('artOAddaPickup'); setError(''); setNotice('');
    try {
      const response = await hostFetch('/api/owner/commerce-settings', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_art_o_adda_studio_pickup', pickup: artOAddaPickup }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save the Art O Adda studio pickup address.');
      setNotice(data.message || 'Art O Adda studio pickup address saved.');
      setSectionCollapsed('artOAddaPickup', true);
      await load();
    } catch (saveError) { setError(saveError.message || 'Could not save the Art O Adda studio pickup address.'); }
    finally { setBusy(''); }
  }

  async function saveArtOAddaFrames() {
    await save({ action: 'save_art_o_adda_frames', frames: artOAddaFrames, rates: artOAddaRates }, 'artOAddaFrames', 'Art O Adda painting frame catalogue and presentation rates saved.');
  }

  function updateArtOAddaRate(sizeKey, optionKey, value) {
    setArtOAddaRates((current) => ({ ...current, [sizeKey]: { ...(current[sizeKey] || current.default || {}), [optionKey]: value === '' ? 0 : Number(value) } }));
  }

  async function sendTestHoneycomb(gradeOverride = null) {
    if (busy) return;
    if (!testArtworkId) { setError('Select the exact approved photograph for this test dispatch.'); return; }
    const grade = gradeOverride === 5 ? 5 : Number(testSubstrate?.grade || 0);
    if (!grade) { setError('Choose an active photography substrate before sending the test.'); return; }
    const savedPartnerEmail = String(grade === 5 ? snapshot.global?.grade_5_bespoke_partner_email || '' : snapshot.global?.photo_stop_partner_email || '').trim().toLowerCase();
    const currentPartnerEmail = String(grade === 5 ? grade5Vendor.email || '' : photoStop.email || '').trim().toLowerCase();
    if (!savedPartnerEmail || currentPartnerEmail !== savedPartnerEmail) {
      setError('The test email uses the SAVED partner email from Host Vault. Save & Lock the Photo Stop / Grade V vendor details first, then send the test again.');
      return;
    }
    const payload = { grade, artworkId: testArtworkId, test_contract_version: 2 };
    if (grade !== 5) {
      payload.substrateKey = testSubstrateKey;
      payload.sizeKey = testSizeKey;
      payload.exactSizeLabel = testExactSizeLabel;
      payload.presentationFormat = testPresentationFormat;
      payload.frameFinishId = testFrameFinishId;
    }
    setBusy('test-email'); setError(''); setNotice(''); setTestCoaResult(null);
    try {
      const response = await hostFetch('/api/owner/exact-photo-coa-test', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok && data.test_coa_contract !== 'exact-photo-coa-v2') {
        throw new Error(data.error || `Test dispatch failed (HTTP ${response.status}). Check the saved partner email and Vercel SMTP environment variables.`);
      }
      if (data.test_coa_contract !== 'exact-photo-coa-v2' || !data.coa_pdf_base64 || !data.coa_pdf_sha256 || !data.coa_attachment_filename) {
        throw new Error('The deployed server did not return the verified selected-artwork COA PDF. No sample or generic COA is accepted. Deploy the exact-photo COA test route before sending another test email.');
      }
      if (String(data.selected_artwork_id) !== String(testArtworkId) || String(data.selected_artist_id) !== String(data.artist_id)) {
        throw new Error('The server response does not match the exact selected photograph and its linked Artist. No certificate preview or email confirmation is accepted.');
      }
      const binary = window.atob(data.coa_pdf_base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      if (bytes.length < 8 || String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') {
        throw new Error('The generated exact-artwork attachment is not a valid PDF. No sample certificate will be substituted.');
      }
      const digest = await window.crypto.subtle.digest('SHA-256', bytes);
      const actualHash = Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, '0')).join('');
      if (actualHash !== String(data.coa_pdf_sha256).toLowerCase()) {
        throw new Error('The selected-artwork PDF failed its SHA-256 integrity check. It will not be presented as the email attachment.');
      }
      const artistSignatureAccepted = data.artist_signature_verified === true || data.artist_signature_fallback === true;
      if (!artistSignatureAccepted || String(data.artist_signature_owner_id) !== String(data.artist_id)) {
        throw new Error('The PDF response does not prove that the selected Artist’s own signature or explicitly identified Artist-name fallback was used. No other Artist or sample signature is accepted.');
      }
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      setTestCoaResult({ ...data, blobUrl, client_sha256_verified: true });
      const signatureDescription = data.artist_signature_fallback === true
        ? 'Selected Artist calligraphic fallback'
        : 'Selected Artist verified uploaded signature';
      const summary = `${data.artwork_title} · ${data.artist_name} · ${data.grade_label} · ${data.exact_selected_dimension} · ${data.capture_year} · ${signatureDescription}`;
      if (!response.ok || !data.ok) {
        throw new Error(`The exact COA PDF was generated and is shown below, but the email was not sent. ${data.email?.reason || data.error || data.message || 'Check SMTP configuration and retry.'}`);
      }
      setNotice(`Exact-artwork COA generated and SHA-256 verified. SMTP accepted the test email for ${data.email?.recipient || data.recipient || 'the saved partner email'}${data.email?.host_copy_recipient ? `, with a Host copy to ${data.email.host_copy_recipient}` : ''}. Message ID: ${data.email?.message_id || 'not returned'}. Check Inbox, Spam and Promotions; SMTP acceptance confirms relay acceptance, not final inbox delivery. ${summary}.`);
    } catch (err) { setError(err.message || 'Could not complete the exact-photo COA test.'); } finally { setBusy(''); }
  }

  function saveOccasion() {
    save({
      scope: 'global',
      occasion_banner_enabled: occasion.enabled,
      occasion_banner_message: occasion.message,
      occasion_banner_starts_at: dateIso(occasion.starts),
      occasion_banner_ends_at: dateIso(occasion.ends),
      occasion_banner_scroll_duration_seconds: Number(occasion.scrollDuration || 14),
    }, 'occasion', 'Floating Occasion Announcement Banner settings saved.');
  }

  const spin = (key) => busy === key ? <span className="inline-spinner" aria-hidden="true"/> : <Save size={14}/>;
  const savedSummary = (key, label, value) => <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#CFC0A8] bg-[#FAF5EB] p-4"><div className="min-w-0"><p className="inline-flex items-center gap-2 text-[9px] font-bold uppercase tracking-[.14em] text-[#24332C]"><LockKeyhole size={13}/> LOCKED</p><p className="mt-1 text-sm font-semibold text-[#231F1E]">{label}</p><p className="mt-1 truncate text-[10px] text-muted">{value || 'No saved configuration yet'}</p></div><button type="button" className="btn-secondary" onClick={() => setSectionCollapsed(key, false)}>EDIT</button></div>;

  return <section className="grid grid-cols-1 gap-6">
    <div hidden={!workspaceVisible}>
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="eyebrow">Private Host workspace</p><h2 className="mt-1 font-display text-3xl">{view === 'photography' ? 'Fine-Art Photography' : view === 'art-o-adda' ? 'Art O Adda Mentor & Order Settings' : 'Consolidated Discounts & Offers'}</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-muted">{view === 'photography' ? 'Grade I–V pricing, edition release locks, bespoke Sovereign configuration and confidential production partner routing.' : view === 'art-o-adda' ? 'Private Host-only contact and payout routing for Art O Adda Mentor Sri Pranab Roy, including automatic paid-order and Painting COA email notifications.' : 'Global and individual discounts, curated series / bundle offers and the floating occasion announcement banner.'}</p></div><span className="pill"><LockKeyhole size={11} className="mr-1"/> Host authenticated</span></div>
    {loading && <p className="rounded-xl border border-[#D5C5AA] bg-white/70 p-4 text-xs text-muted">Loading private host settings…</p>}
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'art-o-adda'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="eyebrow">Mentor coordination · Kolkata</p><h3 className="mt-1 font-display text-2xl">Art O Adda Mentor Contact · Read Only</h3><p className="mt-2 max-w-3xl text-xs leading-5 text-muted">Sri Pranab Roy manages his email, phone and payout instructions inside the secured Mentor Portal. This Host Vault view is read-only.</p></div>
        <button type="button" className="btn-secondary inline-flex items-center gap-2" disabled={loading || Boolean(busy) || mentorTestBusy} onClick={() => { setError(''); setNotice(''); setLoading(true); load().catch((loadError) => setError(loadError.message)).finally(() => setLoading(false)); }}><RefreshCw size={13} className={loading ? 'animate-spin' : ''}/> Refresh</button>
      </div>
      <div className="mt-4 rounded-2xl border border-[#CFC0A8] bg-[#FAF5EB] p-4">
        <p className="inline-flex items-center gap-2 text-[9px] font-bold uppercase tracking-[.14em] text-[#24332C]"><LockKeyhole size={13}/> LOCKED · READ ONLY</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div><p className="eyebrow">Account Holder Name</p><p className="mt-1 text-sm font-semibold">{snapshot.global?.art_o_adda_mentor_contact?.account_holder_name || 'Not supplied'}</p></div>
          <div><p className="eyebrow">Bank &amp; Branch</p><p className="mt-1 text-sm font-semibold">{[snapshot.global?.art_o_adda_mentor_contact?.bank_name, snapshot.global?.art_o_adda_mentor_contact?.branch_name].filter(Boolean).join(' · ') || 'Not verified'}</p></div>
          <div><p className="eyebrow">Account Number</p><p className="mt-1 break-all text-sm font-semibold">{snapshot.global?.art_o_adda_mentor_contact?.bank_account_number || snapshot.global?.art_o_adda_mentor_contact?.bank_account_number_masked || 'Not supplied'}</p></div>
          <div><p className="eyebrow">IFSC Code</p><p className="mt-1 text-sm font-semibold">{snapshot.global?.art_o_adda_mentor_contact?.ifsc_code || 'Not supplied'} · {snapshot.global?.art_o_adda_mentor_contact?.verified_at ? 'Verified' : 'Not verified'}</p></div>
          <div><p className="eyebrow">UPI ID</p><p className="mt-1 break-all text-sm font-semibold">{snapshot.global?.art_o_adda_mentor_contact?.upi_id || 'Not supplied'}</p></div>
          <div><p className="eyebrow">Order &amp; Painting COA Email</p><p className="mt-1 break-all text-sm font-semibold">{snapshot.global?.art_o_adda_mentor_contact?.email || 'Not configured in Mentor Portal'}</p></div>
          <div><p className="eyebrow">Primary Phone</p><p className="mt-1 text-sm font-semibold">{formatIndianPhone(snapshot.global?.art_o_adda_mentor_contact?.phone) || 'Not supplied'}</p></div>
          <div><p className="eyebrow">WhatsApp Number</p><p className="mt-1 text-sm font-semibold">{formatIndianPhone(snapshot.global?.art_o_adda_mentor_contact?.whatsapp) || 'Not supplied'}</p></div>
          <div className="lg:col-span-3"><p className="eyebrow">Optional Payout Note</p><p className="mt-1 whitespace-pre-wrap text-sm">{snapshot.global?.art_o_adda_mentor_contact?.payout_note || 'No payout note saved.'}</p></div>
        </div>
      </div>
      <div className="mt-5 rounded-2xl border border-[#D5C5AA] bg-white/70 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="eyebrow">SMTP delivery check</p><h4 className="mt-1 font-display text-xl">TEST ORDER &amp; COA EMAIL TO SRI PRANAB ROY</h4><p className="mt-1 max-w-3xl text-xs leading-5 text-muted">Sends a clearly marked TEST-ONLY sample order email with a newly generated Painting COA PDF. It does not create an order, reserve stock, or trigger shipping.</p></div><span className="pill">No order / no stock change</span></div>
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="label">Art O Adda painting for test<select className="field mt-1" value={mentorTestPaintingId} onChange={(event) => setMentorTestPaintingId(event.target.value)}><option value="">Latest Art O Adda painting</option>{artOAddaPaintingOptions.map((painting) => <option key={painting.id} value={painting.id}>{painting.title || 'Untitled painting'} · {painting.artist_name || 'Artist'} · {money(painting.price)}</option>)}</select></label>
          <button type="button" className="btn-primary inline-flex items-center justify-center gap-2" disabled={mentorTestBusy || Boolean(busy) || loading || !snapshot.global?.art_o_adda_mentor_contact?.email} onClick={sendTestArtOAddaMentorEmail}>{mentorTestBusy ? <span className="inline-spinner"/> : <Sparkles size={14}/>} {mentorTestBusy ? 'Sending test email…' : 'SEND TEST ORDER & COA EMAIL'}</button>
        </div>
        {!snapshot.global?.art_o_adda_mentor_contact?.email && <p className="mt-3 text-xs text-amber-800">Sri Pranab Roy must first save a notification email inside the Mentor Portal.</p>}
        {snapshot.global?.art_o_adda_mentor_contact?.email && !artOAddaPaintingOptions.length && <p className="mt-3 text-xs text-amber-800">No Art O Adda original painting is currently available for a test attachment.</p>}
      </div>
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'photography'}>
      {collapsedSections.supportPhone ? savedSummary('supportPhone', 'Host Support Contact', [formatIndianPhone(supportPhone), secondarySupportPhone ? formatIndianPhone(secondarySupportPhone) : 'Second number not supplied'].filter(Boolean).join(' · ')) : <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="eyebrow">Printed on official customer Bills of Supply</p><h3 className="mt-1 font-display text-2xl">Host Support Contact</h3><p className="mt-1 text-xs leading-5 text-muted">Both numbers appear across the website and in the bottom-left official invoice footer. Enter 10-digit Indian mobile numbers only; +91 is added automatically.</p></div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 sm:items-end">
          <label className="label">Official Support Phone<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={18} value={supportPhone} onChange={(event) => setSupportPhone(normaliseIndianPhone(event.target.value))} placeholder="10-digit mobile number" /></div></label>
          <label className="label">Secondary Support Phone<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={18} value={secondarySupportPhone} onChange={(event) => setSecondarySupportPhone(normaliseIndianPhone(event.target.value))} placeholder="Optional second 10-digit number" /></div></label>
          <button type="button" className="btn-primary sm:col-span-2 sm:justify-self-end" disabled={Boolean(busy)} onClick={() => save({ scope: 'global', support_phone: supportPhone, secondary_support_phone: secondarySupportPhone }, 'supportPhone', 'Both Host support phone numbers saved successfully.')}>{spin('supportPhone')} {busy === 'supportPhone' ? 'Saving…' : 'SAVE & LOCK SUPPORT PHONES'}</button>
        </div>
      </>}
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'discounts'}>
{collapsedSections.discount ? savedSummary('discount', 'Discounts & Promo Offers', `${discountCategory === 'painting' ? 'Original Paintings' : 'Fine-Art Photography'} · ${discountCategory === 'painting' ? (snapshot.global.painting_discount_enabled && Number(snapshot.global.painting_discount_percent) > 0 ? `${snapshot.global.painting_discount_percent}% MASTER ON` : 'GLOBAL MASTER OFF') : (snapshot.global.discount_enabled && Number(snapshot.global.discount_percent) > 0 ? `${snapshot.global.discount_percent}% MASTER ON` : 'GLOBAL MASTER OFF')} · ${savedDiscountOverrides.length} saved artwork override(s)`) : <>
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#ECE2D0] p-2 text-[#C69249]"><BadgePercent size={18}/></span><div><p className="eyebrow">Timed discounts</p><h3 className="font-display text-2xl">Discount</h3></div></div>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <label className="label">Artwork category<select className="field mt-1" value={discountCategory} onChange={(event) => { setDiscountCategory(event.target.value); const next = snapshot.artworks.find((item) => item.category === (event.target.value === 'painting' ? 'Painting' : 'Photography')); setDiscountArtworkId(next?.id || ''); }}><option value="painting">All Original Paintings</option><option value="photography">All Fine-Art Photography</option></select></label>
        <label className="label">Discount scope<select className="field mt-1" value={discountScope} onChange={(event) => setDiscountScope(event.target.value)}><option value="global">Global Default</option><option value="artwork">Individual Artwork</option></select></label>
        {discountScope === 'artwork' && <label className="label">Select artwork<select className="field mt-1" value={discountArtworkId} onChange={(event) => setDiscountArtworkId(event.target.value)}><option value="">Choose an artwork</option>{discountArtworks.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.artist_name} · {Number(item.stock_quantity || 0)} in stock · G1 / G2 / G3 / G4: {(item.edition_inventory?.grade_breakdown || [0, 0, 0, 0]).join(' / ')}</option>)}</select></label>}
        <label className="label">Discount Percentage (%)<input className="field mt-1" type="number" min="0" max="100" step="0.5" value={discount.percent} onChange={(event) => setDiscount((current) => ({ ...current, percent: event.target.value }))}/></label>
        <label className="label">Start date &amp; time<input className="field mt-1" type="datetime-local" value={discount.starts} onChange={(event) => setDiscount((current) => ({ ...current, starts: event.target.value }))}/></label>
        <label className="label">End date &amp; time<input className="field mt-1" type="datetime-local" value={discount.ends} onChange={(event) => setDiscount((current) => ({ ...current, ends: event.target.value }))}/></label>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><label className="inline-flex items-center gap-3 text-xs font-semibold"><input type="checkbox" checked={discount.enabled} onChange={(event) => setDiscount((current) => ({ ...current, enabled: event.target.checked }))} className="h-4 w-4 accent-[#C69249]"/> {discountScope === 'global' ? 'CATEGORY MASTER ON' : 'ARTWORK OVERRIDE ON'}</label><div className="flex gap-2"><button type="button" className="btn-secondary" disabled={Boolean(busy) || (discountScope === 'artwork' && !selectedDiscountArtwork)} onClick={resetDiscount}>Reset / Remove</button><button type="button" className="btn-primary" disabled={Boolean(busy) || (discountScope === 'artwork' && !selectedDiscountArtwork)} onClick={saveDiscount} aria-busy={busy === 'discount'}>{spin('discount')} {busy === 'discount' ? 'Saving…' : 'SAVE & LOCK DISCOUNT'}</button></div></div>
      <p className="mt-3 text-[10px] leading-5 text-muted">Painting discounts reduce the artwork price first; the remaining artwork amount is then split using the Painter's approved 80/20 or 75/25 Artist / Platform agreement. Packing is calculated separately and is excluded from that split. Photography discounts do not reduce the Photographer's fixed payout. Only active date windows are advertised or charged. A 0% setting never produces a discount badge or crossed-out price.</p>
      <p className="mt-5 rounded-xl border border-[#D5C5AA] bg-white/60 p-3 text-xs leading-5 text-muted">The Global Default applies to artworks without an individual override. An Individual Artwork override marked ON with a percentage above 0% runs independently, even when the Global Default is OFF. An individual override marked OFF or set to 0% never creates a discount; stored percentages with their ON control disabled are ignored.</p>

      </>}
      <div className="mt-4 border-t border-[#D5C5AA] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><p className="eyebrow">Saved artwork-level settings</p><h4 className="font-display text-lg">Individual Discount Overrides</h4></div>
          <span className="text-[10px] text-muted">{savedDiscountOverrides.length} saved override(s)</span>
        </div>
        {savedDiscountOverrides.length ? <div className="mt-3 grid gap-2">{savedDiscountOverrides.map((item) => <article key={`${item.category}-${item.id}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#D5C5AA] bg-white/70 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold">{item.title || 'Untitled artwork'} · {item.discount_override_percent}% saved</p>
            <p className="mt-1 text-[10px] text-muted">{item.category} · {item.artist_name || 'Artist'} · {item.discount_override_status}</p>
          </div>
          <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => save({ scope: 'artwork', category: item.category === 'Painting' ? 'painting' : 'photography', painting_id: item.id, discount_enabled: false, discount_percent: 0, discount_starts_at: null, discount_ends_at: null }, 'discount', `Discount for ${item.title || 'artwork'} reset to 0%.`)}>Reset to 0%</button>
        </article>)}</div> : <p className="mt-3 rounded-xl border border-dashed border-[#D5C5AA] p-3 text-xs text-muted">No individual artwork discount overrides are saved. Global category settings control the default discount.</p>}
      </div>
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'photography'}>
{collapsedSections.release ? savedSummary('release', 'Edition Grade Release Lock', `${releaseArtwork?.title || 'Selected photograph'} · Released grades: ${release.grades.join(', ') || 'None'}`) : <>
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#ECE2D0] p-2 text-[#C69249]"><Crown size={18}/></span><div><p className="eyebrow">Curatorial access</p><h3 className="font-display text-2xl">Edition Grade Release Lock</h3></div></div>
      {releaseArtwork ? <>
        <p className="mt-3 text-xs text-muted">First choose one photograph. The switches below apply only to that photograph; they never change another photograph's release.</p>
        <label className="label mt-3 block">Photograph to manage<select className="field mt-1" value={releaseArtworkId} onChange={(event) => setReleaseArtworkId(event.target.value)}><option value="">Choose a photograph</option>{snapshot.artworks.filter((item) => item.category === 'Photography').map((item) => <option key={item.id} value={item.id}>{item.title} · {item.artist_name} · {Number(item.stock_quantity || 0)} in stock · G1 / G2 / G3 / G4: {(item.edition_inventory?.grade_breakdown || [0, 0, 0, 0]).join(' / ')}</option>)}</select></label>
        <p className="mt-2 rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-xs leading-5 text-muted">{Number(releaseArtwork.stock_quantity || 0)} in stock · G1 / G2 / G3 / G4 remaining: {(releaseArtwork.edition_inventory?.grade_breakdown || [0, 0, 0, 0]).join(' / ')} · Live Grades I–IV counts from photography_editions.</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{grades.map((label, index) => { const number = index + 1; const enabled = release.grades.includes(number); return <label key={number} className="flex items-center gap-3 rounded-xl border border-[#D5C5AA] bg-white/70 p-3 text-xs font-semibold"><input type="checkbox" className="h-4 w-4 accent-[#C69249]" checked={enabled} onChange={(event) => setRelease((current) => ({ ...current, grades: event.target.checked ? [...new Set([...current.grades, number])].sort((a,b) => a-b) : current.grades.filter((grade) => grade !== number) }))}/><span>{label}</span><span className={`ml-auto text-[9px] ${enabled ? 'text-[#365B48]' : 'text-muted'}`}>{enabled ? 'ON' : 'OFF'}</span></label>; })}</div>
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-secondary" onClick={() => setRelease((current) => ({ ...current, grades: [1,2,3,4,5] }))}>Release All Grades</button><button type="button" className="btn-secondary" onClick={saveRelease}>Release Selected Grades</button><button type="button" className="btn-secondary" onClick={() => setRelease((current) => ({ ...current, grades: [] }))}>Release None</button></div>
        {release.grades.length < 5 && <label className="label mt-3">Curatorial Release Note<textarea className="field mt-1 min-h-24" maxLength={500} value={release.note} onChange={(event) => setRelease((current) => ({ ...current, note: event.target.value }))} placeholder="A short curatorial reason for this restricted release."/></label>}
        <div className="mt-4 flex justify-end"><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveRelease} aria-busy={busy === 'release'}>{spin('release')} {busy === 'release' ? 'Saving…' : 'Save Grade Availability'}</button></div>
      </> : <p className="mt-3 text-xs text-muted">Choose a fine-art photograph above to manage its individual grade switches.</p>}

      </>}
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'photography'}>
      {collapsedSections.artOAddaPickup ? savedSummary('artOAddaPickup', 'Art O Adda Studio Pickup Address', [artOAddaPickup.locality, artOAddaPickup.city, artOAddaPickup.state, artOAddaPickup.pincode].filter(Boolean).join(' · ') || 'No studio pickup address saved') : <>
        <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="eyebrow">Collective fulfilment · Kolkata</p><h3 className="mt-1 font-display text-2xl">Art O Adda Studio Pickup Address</h3><p className="mt-2 max-w-3xl text-xs leading-5 text-muted">This address is used only for Art O Adda paintings whose creator selects “Art O Adda Studio” as their dispatch origin. All personal artist pickup addresses and solo artist dispatch remain unchanged.</p></div><span className="pill">Shiprocket registration</span></div>
        <div className="mt-4 rounded-2xl border border-[#D5C5AA] bg-white/65 p-4"><IndianAddressForm value={artOAddaPickup} onChange={(patch) => setArtOAddaPickup((current) => ({ ...current, ...patch }))} showContact addressLabel="Full studio street address"/><p className="mt-3 text-[10px] leading-5 text-muted">The studio pickup contact, full address and six-digit PIN are stored in photography_global_settings and registered as “Art O Adda Studio” with Shiprocket. Use a Kolkata, West Bengal address.</p></div>
        <div className="mt-4 flex justify-end"><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveArtOAddaStudioPickup} aria-busy={busy === 'artOAddaPickup'}>{spin('artOAddaPickup')} {busy === 'artOAddaPickup' ? 'Saving & registering…' : 'SAVE ART O ADDA STUDIO PICKUP'}</button></div>
      </>}
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'art-o-adda'}>
      <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="eyebrow">Separate Original Painting catalogue · Art O Adda only</p><h3 className="mt-1 font-display text-2xl">Art O Adda Painting Frames &amp; Presentation Rates</h3><p className="mt-2 max-w-3xl text-xs leading-5 text-muted">This catalogue is independent from PhotoStop photography frames. It is exposed only for paintings linked to an artist whose organisation is Art O Adda.</p></div><span className="pill">Host controlled</span></div>
      <div className="mt-4 grid gap-3 rounded-2xl border border-[#D5C5AA] bg-white/60 p-4 md:grid-cols-[1fr_auto_auto]"><label className="label">Frame / moulding name<input className="field mt-1" maxLength={100} value={newArtOAddaFrame.name} onChange={(e) => setNewArtOAddaFrame((current) => ({ ...current, name: e.target.value }))} placeholder="e.g. Antique Champagne Gold"/></label><label className="label">Finish colour<input className="mt-1 h-11 w-full rounded-xl border border-[#D5C5AA] bg-white p-1" type="color" value={newArtOAddaFrame.color} onChange={(e) => setNewArtOAddaFrame((current) => ({ ...current, color: e.target.value }))}/></label><label className="label">Corner / moulding photo<input className="mt-2 block w-full text-xs" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const file = e.target.files?.[0]; if (file) addArtOAddaFrame(file); e.target.value = ''; }}/></label></div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{artOAddaFrames.map((frame) => <article key={frame.id} className="rounded-xl border border-[#D5C5AA] bg-white/70 p-3"><div className="flex gap-3"><img src={frame.image_url} alt={`${frame.name} moulding reference`} className="h-20 w-24 rounded-lg bg-[#EEE6DA] object-contain"/><div className="min-w-0 flex-1"><p className="text-xs font-semibold">{frame.name}</p><p className="mt-1 text-[10px] text-muted">{frame.color}</p><label className="mt-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider"><input type="checkbox" checked={frame.active === true} onChange={(e) => setArtOAddaFrames((rows) => rows.map((row) => row.id === frame.id ? { ...row, active: e.target.checked } : row))}/> Active</label></div></div><button type="button" onClick={() => setArtOAddaFrames((rows) => rows.filter((row) => row.id !== frame.id))} className="mt-2 text-[9px] font-bold uppercase tracking-wider text-red-700">Remove</button></article>)}</div>
      {!artOAddaFrames.length && <p className="mt-3 rounded-xl border border-dashed border-[#D5C5AA] p-4 text-xs text-muted">No Art O Adda painting finishes uploaded yet.</p>}
      <div className="mt-6 border-t border-[#D5C5AA] pt-5"><p className="eyebrow">Host-configured add-on prices · INR</p><h4 className="mt-1 font-display text-xl">Presentation Rates by Size</h4><p className="mt-1 text-[10px] text-muted">Enter framing / presentation add-ons. The Unframed option can remain zero. Rates are saved separately from photography pricing.</p>
        <div className="mt-3 grid gap-3">{['default','8x10','8x12','12x16','12x18','16x20','16x24','18x24','24x36','30x40','36x48'].map((sizeKey) => <div key={sizeKey} className="grid grid-cols-2 gap-2 rounded-xl border border-[#D5C5AA] bg-white/60 p-3 sm:grid-cols-5"><p className="col-span-2 self-center text-xs font-semibold sm:col-span-1">{sizeKey === 'default' ? 'All other sizes' : sizeKey.replace('x',' × ') + ' in'}</p>{[['unframed','Unframed'],['frame_1','1” Frame'],['frame_2','2” Frame'],['margin_2_frame_1','2” Margin + 1” Frame']].map(([key,label]) => <label key={key} className="label text-[9px]">{label}<input className="field mt-1 py-2" type="number" min="0" max="10000000" step="1" value={String(artOAddaRates[sizeKey]?.[key] ?? artOAddaRates.default?.[key] ?? 0)} onChange={(e) => updateArtOAddaRate(sizeKey,key,e.target.value)}/></label>)}</div>)}</div>
      </div>
      <div className="mt-5 flex justify-end"><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveArtOAddaFrames} aria-busy={busy === 'artOAddaFrames'}>{spin('artOAddaFrames')} {busy === 'artOAddaFrames' ? 'Saving…' : 'SAVE & LOCK ART O ADDA FRAME CATALOGUE'}</button></div>
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'photography'}>
      {collapsedSections.photoStop ? savedSummary('photoStop', 'Photo Stop · Grades I–IV Production Partner', `${photoStop.name || 'Photo Stop'} · ${formatIndianPhone(photoStop.phone) || 'No phone saved'} · ${formatIndianPhone(photoStop.whatsapp) || 'No WhatsApp saved'} · ${photoStop.email || 'No email saved'} · ${photoStop.pincode || 'No pickup PIN saved'}`) : <>
        <div className="flex items-center gap-3"><span className="rounded-full bg-[#ECE2D0] p-2 text-[#C69249]"><ShieldCheck size={18}/></span><div><p className="eyebrow">Grades I–IV only · Private dispatch routing</p><h3 className="font-display text-2xl">Photo Stop — Grades I to IV Production Partner Only</h3></div></div>
        <p className="mt-3 rounded-xl border border-[#D5C5AA] bg-[#ECE2D0] p-3 text-[11px] leading-5 text-[#51483D]">Host Vault is the single source of truth for Photo Stop. Saving these details automatically updates future Shiprocket pickup registrations, partner WhatsApp dispatches and production emails. No separate recipient edits are needed when contact details change.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <label className="label">Production Partner Name<input className="field mt-1" maxLength={100} value={photoStop.name} onChange={(event) => setPhotoStop((current) => ({ ...current, name: event.target.value }))}/></label>
          <label className="label">Primary Contact Person<input className="field mt-1" maxLength={120} value={photoStop.contactName} onChange={(event) => setPhotoStop((current) => ({ ...current, contactName: event.target.value }))} placeholder="Production / dispatch coordinator"/></label>
          <label className="label">Partner Email / Gmail<input className="field mt-1" type="email" maxLength={254} value={photoStop.email} onChange={(event) => setPhotoStop((current) => ({ ...current, email: event.target.value }))}/></label>
          <label className="label">Primary Phone Number<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" inputMode="numeric" autoComplete="tel-national" maxLength={18} value={photoStop.phone} onChange={(event) => setPhotoStop((current) => ({ ...current, phone: normaliseIndianPhone(event.target.value) }))} placeholder="10-digit mobile"/></div></label>
          <label className="label">WhatsApp Number<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" inputMode="numeric" autoComplete="tel-national" maxLength={18} value={photoStop.whatsapp} onChange={(event) => setPhotoStop((current) => ({ ...current, whatsapp: normaliseIndianPhone(event.target.value) }))} placeholder="10-digit WhatsApp"/></div></label>
          <label className="label md:col-span-2">Production Hub Warehouse Address<textarea className="field mt-1 min-h-20" maxLength={1000} value={photoStop.address} onChange={(event) => setPhotoStop((current) => ({ ...current, address: event.target.value }))}/></label>
          <label className="label">Landmark<input className="field mt-1" maxLength={120} value={photoStop.landmark} onChange={(event) => setPhotoStop((current) => ({ ...current, landmark: event.target.value }))}/></label>
          <label className="label">Locality<input className="field mt-1" maxLength={120} value={photoStop.locality} onChange={(event) => setPhotoStop((current) => ({ ...current, locality: event.target.value }))}/></label>
          <label className="label">City / District<input className="field mt-1" maxLength={100} value={photoStop.city} onChange={(event) => setPhotoStop((current) => ({ ...current, city: event.target.value }))}/></label>
          <label className="label">State<input className="field mt-1" maxLength={100} value={photoStop.state} onChange={(event) => setPhotoStop((current) => ({ ...current, state: event.target.value }))}/></label>
          <label className="label">Pickup Pincode<input className="field mt-1" inputMode="numeric" maxLength={6} value={photoStop.pincode} onChange={(event) => setPhotoStop((current) => ({ ...current, pincode: event.target.value.replace(/\D/g, '').slice(0, 6) }))}/></label>
          <label className="label md:col-span-2">Production & Courier Pickup Instructions<textarea className="field mt-1 min-h-20" maxLength={1500} value={photoStop.instructions} onChange={(event) => setPhotoStop((current) => ({ ...current, instructions: event.target.value }))} placeholder="Pickup hours, gate / floor details, contact sequence, handling or arrival notes"/></label>
        </div>
        <div className="mt-4 rounded-2xl border border-[#B88746]/55 bg-[#F7F2E7] p-4">
          <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#72583D]">Exact artwork & material test</p>
          <p className="mt-1 text-[11px] leading-5 text-muted">The test email and attached TEST-ONLY COA are generated from this exact photograph, its saved capture year, linked Artist record and that Artist's verified signature. The exact PDF is previewed below and is byte-for-byte the same attachment sent by email. No customer collector or edition is reserved.</p>
          <p className="mt-2 rounded-lg border border-[#B88746]/35 bg-white/70 p-3 text-[11px] leading-5 text-[#51483D]">Email routing: the test goes to the saved Partner Email / Gmail above and a copy goes to the Host test mailbox configured by <strong>SMTP_TEST_COPY_TO</strong> (or <strong>SMTP_USER</strong> if no separate copy address is configured). Save &amp; Lock partner details before testing. The result below shows which addresses the SMTP server actually accepted.</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <label className="label">Photograph<select className="field mt-1" value={testArtworkId} onChange={(event) => { setTestArtworkId(event.target.value); setTestCoaResult(null); }}><option value="">Choose an approved photograph</option>{snapshot.artworks.filter((item) => item.category === 'Photography' && item.is_approved).map((item) => <option key={item.id} value={item.id}>{item.title} · {item.artist_name} · {item.capture_year || 'Capture year missing'}</option>)}</select></label>
            <label className="label">Material / Grade<select className="field mt-1" value={testSubstrateKey} onChange={(event) => { const key = event.target.value; setTestSubstrateKey(key); setTestCoaResult(null); setTestSizeKey('8x12'); setTestExactSizeLabel('8 × 12 in'); setTestPresentationFormat(key === 'grade_2_canvas' ? 'gallery_wrap' : 'only_print'); setTestFrameFinishId(''); }}>{testSubstrateRows.map((row) => <option key={row.key} value={row.key} disabled={row.active === false}>{row.label} · {row.name}</option>)}</select></label>
            <label className="label">Price size tier<select className="field mt-1" value={testSizeKey} onChange={(event) => { const next = MASTER_SIZE_GROUPS.find((row) => row.key === event.target.value) || MASTER_SIZE_GROUPS[0]; setTestSizeKey(next.key); setTestCoaResult(null); setTestExactSizeLabel(next.variants[0]); }} >{MASTER_SIZE_GROUPS.map((row) => <option key={row.key} value={row.key}>{row.label}</option>)}</select></label>
            <label className="label">Exact dimension<select className="field mt-1" value={testExactSizeLabel} onChange={(event) => { setTestExactSizeLabel(event.target.value); setTestCoaResult(null); }}>{testSizeGroup.variants.map((variant) => <option key={variant} value={variant}>{variant}</option>)}</select></label>
            <label className="label">Presentation<select className="field mt-1" value={testPresentationFormat} onChange={(event) => { setTestPresentationFormat(event.target.value); setTestCoaResult(null); setTestFrameFinishId(''); }}>{testFormats.map((format) => <option key={format.key} value={format.key}>{format.label}</option>)}</select></label>
            {testFormats.find((format) => format.key === testPresentationFormat)?.requiresFrame && <label className="label">Host-approved frame finish<select className="field mt-1" value={testFrameFinishId} onChange={(event) => { setTestFrameFinishId(event.target.value); setTestCoaResult(null); }}><option value="">Choose frame finish</option>{testFrameOptions.map((finish) => <option key={finish.id} value={finish.id}>{finish.name} · {finish.color || 'Reference photo saved'}</option>)}</select></label>}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="text-[10px] text-muted">Selected grade: {testSubstrate?.label || 'Not selected'} · Selected material: {testSubstrate?.name || 'Not selected'}</p><button type="button" className="btn-secondary" disabled={Boolean(busy) || !testArtworkId || !testSubstrate} onClick={() => sendTestHoneycomb()} aria-busy={busy === 'test-email'}>{busy === 'test-email' ? 'Sending test…' : 'TEST SELECTED PHOTO & COA'}</button></div>
        </div>
        {testCoaResult && <div className="mt-4 overflow-hidden rounded-2xl border border-[#B88746]/65 bg-[#F7F2E7] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#2F4239]">Exact selected-artwork COA test result</p><p className="mt-1 text-xs leading-5 text-muted">This preview is the exact PDF generated for the test. Email acceptance is reported separately below; an attached PDF preview does not mean an email was delivered.</p></div>
            <span className="rounded-full border border-[#2F4239]/30 bg-white px-3 py-1 text-[9px] font-bold uppercase tracking-wider text-[#2F4239]">Signature verified</span>
          </div>
          <div className={`mt-3 rounded-xl border p-3 text-xs ${testCoaResult.email?.sent ? 'border-[#2F4239]/25 bg-white/80' : 'border-red-300 bg-red-50'}`}>
            <p className="font-bold uppercase tracking-[.12em]">Email transmission: {testCoaResult.email?.sent ? 'Accepted by SMTP relay' : 'Not confirmed / not sent'}</p>
            <p className="mt-1 break-all"><strong>Partner recipient:</strong> {testCoaResult.email?.recipient || testCoaResult.recipient || 'Not returned'}</p>
            <p className="mt-1 break-all"><strong>Host copy:</strong> {testCoaResult.email?.host_copy_recipient || 'No separate Host copy configured'}</p>
            <p className="mt-1 break-all"><strong>SMTP accepted:</strong> {(testCoaResult.email?.accepted || []).join(', ') || 'None reported'}</p>
            {(testCoaResult.email?.rejected?.length > 0 || testCoaResult.email?.reason) && <p className="mt-1 break-all text-red-800"><strong>SMTP issue:</strong> {testCoaResult.email?.reason || `Rejected: ${testCoaResult.email.rejected.join(', ')}`}</p>}
            {testCoaResult.email?.message_id && <p className="mt-1 break-all"><strong>SMTP message ID:</strong> {testCoaResult.email.message_id}</p>}
            {testCoaResult.email?.smtp_response && <p className="mt-1 break-all"><strong>SMTP server response:</strong> {testCoaResult.email.smtp_response}</p>}
            <p className="mt-2 text-[10px] text-muted">SMTP acceptance means the mail server accepted the message for processing. It cannot guarantee Inbox placement; check Spam and Promotions too.</p>
          </div>
          <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
            <p><strong>Artwork:</strong> {testCoaResult.artwork_title}</p><p><strong>Artist:</strong> {testCoaResult.artist_name}</p>
            <p><strong>Capture year:</strong> {testCoaResult.capture_year}</p><p><strong>Grade / material:</strong> {testCoaResult.grade_label} · {testCoaResult.photography_material || ''}</p>
            <p><strong>Size tier:</strong> {testCoaResult.selected_size_tier}</p><p><strong>Exact medium:</strong> {testCoaResult.exact_selected_dimension}</p>
            <p><strong>Presentation:</strong> {testCoaResult.presentation_format}</p><p><strong>Edition cap:</strong> {testCoaResult.edition_cap} · No edition reserved</p>
            <p className="sm:col-span-2 break-all"><strong>Attached filename:</strong> {testCoaResult.coa_attachment_filename}</p>
            <p className="sm:col-span-2 break-all"><strong>PDF SHA-256:</strong> {testCoaResult.coa_pdf_sha256}</p>
          </div>
          <div className="mt-3 flex flex-wrap gap-2"><a className="btn-secondary" href={testCoaResult.blobUrl} target="_blank" rel="noopener noreferrer">OPEN EXACT ATTACHED PDF</a><a className="btn-primary" href={testCoaResult.blobUrl} download={testCoaResult.coa_attachment_filename}>DOWNLOAD EXACT ATTACHMENT</a></div>
          <iframe title="Exact selected-artwork test COA PDF" src={testCoaResult.blobUrl} className="mt-4 h-[680px] w-full rounded-xl border border-[#D5C5AA] bg-white" />
        </div>}
        <div className="mt-4 flex flex-wrap justify-end gap-2"><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={savePhotoStop} aria-busy={busy === 'photoStop'}>{spin('photoStop')} {busy === 'photoStop' ? 'Saving…' : 'SAVE & LOCK PHOTOSTOP DETAILS'}</button></div>
      </>}
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'photography'}>
{collapsedSections.grade5 ? savedSummary('grade5', 'Sovereign Museum Edition · Grade V', `${grade5Vendor.name || 'Vendor not configured'} · ${formatIndianPhone(grade5Vendor.phone) || 'No phone saved'} · ${formatIndianPhone(grade5Vendor.whatsapp) || 'No WhatsApp saved'} · ${grade5Vendor.email || 'No email saved'} · 24 × 36: ${grade5.small || 'Not configured'} · 36 × 54: ${grade5.large || 'Not configured'}`) : <>
      <div><p className="eyebrow">Host quotation · one shared 1 of 1 edition</p><h3 className="font-display text-2xl">Sovereign Museum Edition — Grade V (1 of 1) Complete Command Center</h3></div>
      <p className="mt-3 rounded-xl border border-[#D5C5AA] bg-[#ECE2D0] p-3 text-[11px] leading-5 text-[#51483D]">The Grade V bespoke vendor is managed separately from Photo Stop. Saving these details automatically updates future Grade V Shiprocket pickup registrations, WhatsApp dispatches and production email recipients.</p>
      <div className="mt-4 rounded-2xl border border-[#D5C5AA] bg-white/70 p-4"><p className="eyebrow">Bespoke vendor / master framer · Grade V only</p><div className="mt-3 grid gap-3 md:grid-cols-2"><label className="label">Bespoke Vendor / Master Framer Name<input className="field mt-1" maxLength={100} value={grade5Vendor.name} onChange={(event) => setGrade5Vendor((current) => ({ ...current, name: event.target.value }))}/></label><label className="label">Primary Contact Person<input className="field mt-1" maxLength={120} value={grade5Vendor.contactName} onChange={(event) => setGrade5Vendor((current) => ({ ...current, contactName: event.target.value }))} placeholder="Bespoke production coordinator"/></label><label className="label">Grade V Vendor Email / Gmail<input className="field mt-1" type="email" maxLength={254} value={grade5Vendor.email} onChange={(event) => setGrade5Vendor((current) => ({ ...current, email: event.target.value }))}/></label><label className="label">Primary Phone Number<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" inputMode="numeric" autoComplete="tel-national" maxLength={18} value={grade5Vendor.phone} onChange={(event) => setGrade5Vendor((current) => ({ ...current, phone: normaliseIndianPhone(event.target.value) }))}/></div></label><label className="label">WhatsApp Number<div className="mt-1 flex items-center rounded-xl border border-[#D5C5AA] bg-white px-3"><span className="mr-2 text-sm text-muted">+91</span><input className="w-full bg-transparent py-3 text-sm outline-none" inputMode="numeric" autoComplete="tel-national" maxLength={18} value={grade5Vendor.whatsapp} onChange={(event) => setGrade5Vendor((current) => ({ ...current, whatsapp: normaliseIndianPhone(event.target.value) }))}/></div></label><label className="label md:col-span-2">Grade V Warehouse / Studio Address<textarea className="field mt-1 min-h-20" maxLength={1000} value={grade5Vendor.address} onChange={(event) => setGrade5Vendor((current) => ({ ...current, address: event.target.value }))}/></label><label className="label">Landmark<input className="field mt-1" maxLength={120} value={grade5Vendor.landmark} onChange={(event) => setGrade5Vendor((current) => ({ ...current, landmark: event.target.value }))}/></label><label className="label">Locality<input className="field mt-1" maxLength={120} value={grade5Vendor.locality} onChange={(event) => setGrade5Vendor((current) => ({ ...current, locality: event.target.value }))}/></label><label className="label">City / District<input className="field mt-1" maxLength={100} value={grade5Vendor.city} onChange={(event) => setGrade5Vendor((current) => ({ ...current, city: event.target.value }))}/></label><label className="label">State<input className="field mt-1" maxLength={100} value={grade5Vendor.state} onChange={(event) => setGrade5Vendor((current) => ({ ...current, state: event.target.value }))}/></label><label className="label">Pickup Pincode<input className="field mt-1" inputMode="numeric" maxLength={6} value={grade5Vendor.pincode} onChange={(event) => setGrade5Vendor((current) => ({ ...current, pincode: event.target.value.replace(/\D/g, '').slice(0, 6) }))}/></label><label className="label md:col-span-2">Bespoke Production & Courier Pickup Instructions<textarea className="field mt-1 min-h-20" maxLength={1500} value={grade5Vendor.instructions} onChange={(event) => setGrade5Vendor((current) => ({ ...current, instructions: event.target.value }))} placeholder="Pickup appointment hours, security / entry details, bespoke handling or arrival notes"/></label></div></div>
      <div className="mt-4 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#72583D]">Public price control</p><p className="mt-1 text-xs text-muted">When unpublished, both size prices stay hidden from collectors and checkout is locked.</p></div><label className="inline-flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={grade5.pricesPublished} onChange={(event) => setGrade5((current) => ({ ...current, pricesPublished: event.target.checked }))} className="h-4 w-4 accent-[#A6722E]"/> Published Bespoke Prices</label></div><p className="mt-2 text-[10px] font-bold uppercase tracking-wider">{grade5.pricesPublished ? 'Published prices will display publicly' : 'Bespoke edition · Price yet to be announced'}</p></div>
      <div className="mt-4 grid gap-3 md:grid-cols-3"><label className="label">Collector Scale · 24 × 36 in final price<input className="field mt-1" type="number" min="0" step="100" value={grade5.small} onChange={(event) => setGrade5((current) => ({ ...current, small: event.target.value }))}/></label><label className="label">Monumental Scale · 36 × 54 in final price<input className="field mt-1" type="number" min="0" step="100" value={grade5.large} onChange={(event) => setGrade5((current) => ({ ...current, large: event.target.value }))}/></label><label className="label">Private vendor cost override (optional)<input className="field mt-1" type="number" min="0" step="100" value={grade5.cost} onChange={(event) => setGrade5((current) => ({ ...current, cost: event.target.value }))}/><small className="mt-1 block text-[9px] text-muted">Leave blank to retain the current V26 size-specific production estimates.</small></label></div>
      <label className="label mt-3">Material specification note<textarea className="field mt-1 min-h-20" maxLength={1200} value={grade5.note} onChange={(event) => setGrade5((current) => ({ ...current, note: event.target.value }))}/></label>
      <div className="mt-4 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-4"><div className="flex items-center justify-between gap-3"><div><p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#72583D]">Approved bespoke frame finishes</p><p className="mt-1 text-[10px] text-muted">Add each finish by name and colour. Up to eight finishes.</p></div><span className="pill">{grade5.finishes.length} / 8</span></div><div className="mt-3 grid gap-2">{grade5.finishes.map((finish) => <div key={finish.id} className="flex items-center gap-3 rounded-xl border border-[#D5C5AA] bg-white/80 p-2"><span className="h-9 w-9 shrink-0 rounded-lg border border-black/15 shadow-inner" style={{ background: finish.color }}/><span className="min-w-0 flex-1 text-xs font-semibold">{finish.name}</span><span className="text-[9px] text-muted">{finish.color}</span><button type="button" className="rounded-full p-2 text-[#8B4C39] hover:bg-red-50" aria-label={`Remove ${finish.name}`} onClick={() => setGrade5((current) => ({ ...current, finishes: current.finishes.filter((item) => item.id !== finish.id) }))}><Trash2 size={14}/></button></div>)}{!grade5.finishes.length && <p className="text-xs text-muted">No bespoke finishes added yet.</p>}</div><div className="mt-3 grid gap-2 sm:grid-cols-[1fr_100px_auto]"><label className="label">Finish name<input className="field mt-1" maxLength={80} value={finishDraft.name} onChange={(event) => setFinishDraft((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Burnished Bronze"/></label><label className="label">Colour<input className="mt-1 h-11 w-full cursor-pointer rounded-lg border border-[#D5C5AA] bg-white p-1" type="color" value={finishDraft.color} onChange={(event) => setFinishDraft((current) => ({ ...current, color: event.target.value }))}/></label><button type="button" className="btn-secondary self-end" disabled={grade5.finishes.length >= 8} onClick={addGrade5Finish}><Plus size={14}/> Add Frame Finish</button></div></div>
      <div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => sendTestHoneycomb(5)} aria-busy={busy === 'test-email'}>{busy === 'test-email' ? 'Sending test…' : 'Test Grade V Bespoke Dispatch'}</button><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveGrade5} aria-busy={busy === 'grade5'}>{spin('grade5')} {busy === 'grade5' ? 'Saving…' : 'SAVE & LOCK GRADE V'}</button></div>
      <p className="mt-2 text-[10px] leading-5 text-muted">The two Sovereign sizes share one edition counter. Vendor cost, material notes and finishes remain private to Host APIs.</p>

      </>}
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'discounts'}>
      {collapsedSections.bundle ? savedSummary('bundle', 'Consolidated Discounts & Promo Codes', `${snapshot.bundle_discounts.length} saved offer(s)`) : <>
      <HostCouponManager paintings={paintings} onSaved={(message) => { setError(''); setNotice(message); }} />
      <div className="mt-6 border-t border-[#D5C5AA] pt-5"><p className="eyebrow">Host-controlled multi-work offers</p><h3 className="font-display text-2xl">Curated Series / Bundle Discounts</h3><p className="mt-1 text-xs leading-5 text-muted">Apply discounts to the Host margin only. Original Artist payouts stay guaranteed and unchanged. These automatic offers remain independent of coupon codes.</p></div>
      <div className="mt-4 grid gap-3 md:grid-cols-2"><label className="label">Offer name<input className="field mt-1" maxLength={100} value={bundleDraft.name} onChange={(event) => setBundleDraft((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. The Bengal Monsoon Series"/></label><label className="label">Works category<select className="field mt-1" value={bundleDraft.category} onChange={(event) => setBundleDraft((current) => ({ ...current, category: event.target.value, artwork_ids: [] }))}><option value="Photography">Fine-Art Photography</option><option value="Painting">Original Paintings</option></select></label><label className="label">Bundle type<select className="field mt-1" value={bundleDraft.mode} onChange={(event) => setBundleDraft((current) => ({ ...current, mode: event.target.value, artwork_ids: [] }))}><option value="series">Selected curated series</option><option value="any">Buy any works together</option></select></label><label className="label">Minimum works required<select className="field mt-1" value={bundleDraft.minimum_quantity} onChange={(event) => setBundleDraft((current) => ({ ...current, minimum_quantity: event.target.value }))}><option value="2">Buy any 2+ works together</option><option value="3">Buy any 3+ works together</option><option value="4">Buy any 4+ works together</option><option value="5">Buy any 5+ works together</option></select></label><label className="label">Series / Bundle Discount (%)<input className="field mt-1" type="number" min="0.01" max="100" step="0.5" value={bundleDraft.discount_percent} onChange={(event) => setBundleDraft((current) => ({ ...current, discount_percent: event.target.value }))}/></label><label className="label">Availability<select className="field mt-1" value={bundleDraft.availability_mode} onChange={(event) => setBundleDraft((current) => ({ ...current, availability_mode: event.target.value }))}><option value="individual_and_bundle">Individual + bundled</option><option value="bundle_only">Bundle only · cannot buy alone</option></select></label><label className="inline-flex items-center gap-3 self-end rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-3 text-xs font-semibold"><input type="checkbox" checked={bundleDraft.enabled} onChange={(event) => setBundleDraft((current) => ({ ...current, enabled: event.target.checked }))} className="h-4 w-4 accent-[#A6722E]"/> Offer ON</label></div>
      {bundleDraft.mode === 'series' && <div className="mt-3 rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-3"><p className="text-[9px] font-bold uppercase tracking-wider text-[#72583D]">Select the works in this series</p><div className="mt-2 max-h-56 overflow-y-auto">{snapshot.artworks.filter((item) => item.category === bundleDraft.category).map((item) => <label key={item.id} className="flex cursor-pointer items-center gap-3 border-b border-[#E6DACA] py-2 text-xs"><input type="checkbox" checked={bundleDraft.artwork_ids.includes(item.id)} onChange={(event) => setBundleDraft((current) => ({ ...current, artwork_ids: event.target.checked ? [...new Set([...current.artwork_ids, item.id])] : current.artwork_ids.filter((id) => id !== item.id) }))} className="h-4 w-4 accent-[#A6722E]"/><span className="min-w-0 flex-1">{item.title}</span><small className="text-muted">{item.artist_name}</small></label>)}</div><p className="mt-2 text-[10px] text-muted">{bundleDraft.artwork_ids.length} selected · choose at least two works.</p></div>}
      <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="label">Start date &amp; time (optional)<input className="field mt-1" type="datetime-local" value={bundleDraft.starts} onChange={(event) => setBundleDraft((current) => ({ ...current, starts: event.target.value }))}/></label><label className="label">End date &amp; time (optional)<input className="field mt-1" type="datetime-local" value={bundleDraft.ends} onChange={(event) => setBundleDraft((current) => ({ ...current, ends: event.target.value }))}/></label></div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-[10px] leading-5 text-muted">Reset Form clears only this editor and switches Offer OFF. Previously saved offers remain unchanged; use the delete control on a saved offer to remove it.</p><div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-secondary" onClick={() => { setEditingBundle(''); setBundleDraft(createEmptyBundleDraft()); setError(''); setNotice('Form reset successfully. Offer is OFF; no empty offer was created and no saved offer was changed.'); }}>RESET FORM (OFFER OFF)</button><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveBundle} aria-busy={busy === 'bundle'}>{spin('bundle')} {editingBundle ? 'SAVE & LOCK OFFER' : 'SAVE & LOCK DISCOUNTS & PROMO CODES'}</button></div></div>
      <div className="mt-4 grid gap-2">{snapshot.bundle_discounts.map((rule) => <article key={rule.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-[#D5C5AA] bg-[#F9F4EA] p-3"><div className="min-w-0 flex-1"><p className="text-xs font-semibold">{rule.name || 'Curated bundle'} · {rule.discount_percent}% DISCOUNT</p><p className="mt-1 text-[10px] text-muted">{rule.category} · {rule.artwork_ids?.length ? `${rule.artwork_ids.length} selected works` : 'Any works'} · Buy {rule.minimum_quantity}+ · {rule.availability_mode === 'bundle_only' ? 'Bundle only' : 'Individual + bundled'} · {rule.enabled ? 'ON' : 'OFF'}</p></div><button type="button" className="btn-secondary" onClick={() => editBundle(rule)}>Edit</button><button type="button" className="rounded-full p-2 text-[#8B4C39] hover:bg-red-50" aria-label={`Delete ${rule.name || 'bundle'}`} onClick={() => deleteBundle(rule.id)}><Trash2 size={14}/></button></article>)}{!snapshot.bundle_discounts.length && <p className="text-xs text-muted">No series or bundle offers have been saved.</p>}</div>
      </>}
    </section>

    <section className="rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 md:p-6" hidden={view !== 'discounts'}>
{collapsedSections.occasion ? savedSummary('occasion', 'Floating Occasion Announcement Banner', `${occasion.enabled ? 'ON' : 'OFF'} · ${occasion.message || 'No message saved'}`) : <>
      <div className="flex items-center gap-3"><span className="rounded-full bg-[#ECE2D0] p-2 text-[#C69249]"><Sparkles size={18}/></span><div><p className="eyebrow">Invisible unless active</p><h3 className="font-display text-2xl">Floating Occasion Announcement Banner</h3></div></div>
      <label className="label mt-4">Floating occasion announcement<input className="field mt-1" maxLength={220} value={occasion.message} onChange={(event) => setOccasion((current) => ({ ...current, message: event.target.value }))} placeholder="Museum Season — a private collector offer"/></label>
      <div className="mt-3 grid gap-3 md:grid-cols-2"><label className="label">Start date &amp; time (optional)<input className="field mt-1" type="datetime-local" value={occasion.starts} onChange={(event) => setOccasion((current) => ({ ...current, starts: event.target.value }))}/></label><label className="label">End date &amp; time (optional)<input className="field mt-1" type="datetime-local" value={occasion.ends} onChange={(event) => setOccasion((current) => ({ ...current, ends: event.target.value }))}/></label><label className="label md:col-span-2">Scroll Speed Controller<select className="field mt-1" value={String(occasion.scrollDuration || 14)} onChange={(event) => setOccasion((current) => ({ ...current, scrollDuration: event.target.value }))}><option value="24">Slow · 24s</option><option value="14">Normal (Fast) · 14s</option><option value="11">Brisk · 11s</option><option value="7">Express · 7s</option></select><small className="mt-1 block text-muted">Choose how quickly the champagne-brass announcement ribbon glides across the storefront.</small></label></div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><label className="inline-flex items-center gap-3 text-xs font-semibold"><input type="checkbox" checked={occasion.enabled} onChange={(event) => setOccasion((current) => ({ ...current, enabled: event.target.checked }))} className="h-4 w-4 accent-[#C69249]"/> Floating Occasion Announcement Banner ON</label><button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={saveOccasion} aria-busy={busy === 'occasion'}>{spin('occasion')} {busy === 'occasion' ? 'Saving…' : 'SAVE & LOCK OCCASION BANNER'}</button></div>
      <p className="mt-3 text-[10px] leading-5 text-muted">When OFF, outside its time window, or without a message, no public banner element is rendered.</p>

      </>}
    </section>
    </div>
  </section>;
}
