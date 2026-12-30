import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { ensureShiprocketPickupLocation, getCourierRatesByPickup, groupPaintingsByPickup } from '@/lib/shiprocket';
import { photographyPartnerForGrade, validatePhotographyPartner } from '@/lib/photography-partners';
import { getUserFromRequest } from '@/lib/auth-server';
import { normaliseIndianPhone } from '@/lib/india-address';
import { calculatePhotographyShipmentParcel, calculatePainterShipmentParcel } from '@/lib/shipping-parcel-resolution';
import { GRADE_II_FRAME_FINISHES, GRADE_IV_FRAME_FINISHES, PHOTOGRAPHY_SIZE_OPTIONS, photographyGrade } from '@/lib/photography-pricing';
import { calculatePhotographySizePricing, calculateSovereignPhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { applyConfiguredPhotographyRetail, configuredPhotographyGrade, effectiveDiscountSettings, effectiveHostProfitOverrides, isDiscountCurrentlyActive, isPhotographyGradePurchasable } from '@/lib/photography-commerce';
import { calculateMasterGradationPrice, sanitiseMasterGradationMatrix, sanitisePhotographyFrameCatalogue, resolveMasterSizeVariant } from '@/lib/photography-master-gradation';
import { calculatePaintingDiscountedPrice, effectivePaintingDiscountSettings } from '@/lib/painting-commerce';
import { validatePaintingPresentationOptions } from '@/lib/artist-presentation';
import { applyCuratedBundleDiscounts } from '@/lib/bundle-discounts';
import { applyHostCoupon } from '@/lib/coupon-discounts';
import { fitPhotographWithinSizeCap, formatPrintDimensions } from '@/lib/photography-ratio';
import { findCheckoutTotalMismatch } from '@/lib/checkout-totals';
import { loadPhotographyEditionAvailability, photographyEditionIsUnavailable } from '@/lib/photography-edition-availability';
import { ART_O_ADDA_NAME, ART_O_ADDA_OWNER, ART_O_ADDA_PRESENTATIONS, artOAddaOptionPrice, expandArtOAddaDimensions, internationalExportPrice, internationalShippingRate, artOAddaSizeKey } from '@/lib/art-o-adda';
import { registerArtOAddaStudioPickup } from '@/lib/art-o-adda-pickup';
import { freezeParcelAccounts } from '@/lib/inclusive-refund.mjs';
import { allocateProRata } from '@/lib/inclusive-order-economics.mjs';
import { loadHostOffer, priceHostOffer } from '@/lib/host-offers';
import { quoteInclusiveDomestic } from '@/lib/inclusive-domestic-quote';
import { signCheckoutPrice, verifyCheckoutPrice } from '@/lib/checkout-pricing-signature.mjs';
import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';

export const runtime = 'nodejs';

function parseExactPhotographyDimensions(value) {
  const label = String(value || '').trim();
  if (/^A4$/i.test(label)) return { width: 8.27, height: 11.69 };
  const match = label.match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/i);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}
const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const COPYRIGHT_CONSENT_STATEMENT = 'I confirm that this artwork is being acquired for my personal collection or private display. I understand that buying the physical artwork does not transfer copyright or reproduction rights. I will not reproduce, publish, distribute, license, or commercially exploit the artwork without the rights holder’s prior written permission, except where applicable law permits.';

function validateProfile(profile, { international = false } = {}) {
  if (!profile) return 'Save your Customer shipping details before checkout.';
  const required = ['full_name', 'phone', 'address', 'landmark', 'locality', 'city', 'state', 'pincode'];
  for (const key of required) if (!String(profile[key] || '').trim()) return `Please complete your ${key.replaceAll('_', ' ')} in My Details before checkout.`;
  if (!international && !/^\d{6}$/.test(String(profile.pincode))) return 'Enter a valid 6-digit delivery PIN code in My Details.';
  if (international) { if (String(profile.phone || '').replace(/[^0-9]/g, '').length < 7) return 'Enter a valid international contact number.'; }
  else if (!/^\d{10}$/.test(normaliseIndianPhone(profile.phone))) return 'Enter a valid 10-digit +91 mobile number in My Details.';
  return null;
}

async function createRazorpayOrder({ keyId, keySecret, amountPaise, merchantRef, ids, artworkPrice, shippingAmount, insuredPackingAmount }) {
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: merchantRef,
      notes: { painting_ids: ids.join(','), item_count: String(ids.length), artwork_total_inr: money(artworkPrice).toFixed(2), courier_shipping_inr: money(shippingAmount).toFixed(2), insured_studio_packing_inr: money(insuredPackingAmount).toFixed(2) },
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.id) throw new Error(data.error?.description || 'Razorpay could not create the payment order.');
  return data;
}

export async function POST(request) {
  try {
    const body = await request.json();
    const destinationZone = String(body.destinationCountry || 'IN').trim().toUpperCase();
    const config = inclusiveCheckoutConfig();
    const quoteOnly = config.active && body.action === 'inclusive_quote';
    const user = await getUserFromRequest(request, { accountType: 'customer' });
    let deliveredQuote = null;
    if (config.active && body.deliveredQuoteId) {
      const result = await requireServiceRole().from('international_delivered_quotes').select('*')
        .eq('id', body.deliveredQuoteId).eq('customer_id', user.id).eq('status', 'accepted').eq('dap_accepted', true)
        .gt('expires_at', new Date().toISOString()).single();
      if (result.error) throw new Error('Request or accept a current delivered quote.');
      deliveredQuote = result.data;
      body.items = deliveredQuote.selections;
      body.offerId = null;
      body.coupon_code = '';
    }
    const isInternational = destinationZone !== 'IN' && !deliveredQuote;
    if (config.active && isInternational) return NextResponse.json({ error: 'Request a delivered quote before payment.', quoteRequired: true }, { status: 409 });
    const overseas = Boolean(deliveredQuote || isInternational);
    const internationalAddress = deliveredQuote?.destination || (body.internationalAddress && typeof body.internationalAddress === 'object' ? body.internationalAddress : {});
    const internationalPostalCode = String(internationalAddress.postalCode || '').trim();
    const internationalCountryName = String(internationalAddress.country || '').trim();
    if (isInternational && (!internationalCountryName || !String(internationalAddress.address || '').trim() || !String(internationalAddress.city || '').trim() || !internationalPostalCode || !String(internationalAddress.phone || '').trim())) {
      return NextResponse.json({ error: 'Complete the international street address, city, postal code, country and contact number.' }, { status: 400 });
    }
    if (isInternational && !internationalShippingRate(destinationZone)) return NextResponse.json({ error: 'Choose a supported international shipping zone.' }, { status: 400 });
    if ((!quoteOnly || deliveredQuote) && body?.copyrightConsent !== true) {
      return NextResponse.json({ error: 'Accept the Collector Copyright & Personal Acquisition Consent before proceeding to Razorpay.' }, { status: 400 });
    }
    const copyrightConsentAcceptedAt = new Date().toISOString();
    const requestedItems = Array.isArray(body.items) ? body.items : [{ paintingId: body.paintingId || '' }];
    const requestedQuantityById = new Map();
    for (const item of requestedItems) {
      const itemId = String(item?.paintingId || item?.id || '').trim();
      if (!itemId) continue;
      const rawQuantity = item.quantity ?? item.qty ?? 1;
      const quantity = Number(rawQuantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) {
        return NextResponse.json({ error: 'Each Original Painting quantity must be a whole number from 1 to 10,000.' }, { status: 400 });
      }
      const totalQuantity = (requestedQuantityById.get(itemId) || 0) + quantity;
      if (totalQuantity > 10000) return NextResponse.json({ error: 'The requested quantity for an artwork exceeds the supported limit of 10,000.' }, { status: 400 });
      requestedQuantityById.set(itemId, totalQuantity);
    }
    const ids = [...new Set(requestedItems.map((item) => String(item.paintingId || item.id || '').trim()))];
    const archivalPrintById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), Boolean(item.archival_print_requested)]));
    const photographyGradeById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), Number(item.edition_grade || 1)]));
    const photographySizeById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), String(item.edition_size_option || '')]));
    const photographySubstrateById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), String(item.photography_substrate_key || '')]));
    const photographyFormatById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), String(item.photography_presentation_format || '')]));
    const photographyFrameMetaById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), { id:String(item.frame_finish_id || ''), category:String(item.frame_catalogue_category || ''), imageUrl:String(item.frame_finish_image_url || ''), sizeLabel:String(item.edition_size || '') }]));
    const photographyFrameById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), { id:String(item.frame_finish_id || ''), category:String(item.frame_catalogue_category || ''), imageUrl:String(item.frame_finish_image_url || ''), name: String(item.frame_finish_name || '').trim(), color: String(item.frame_finish_color || '').trim(), innerLip: String(item.frame_finish_inner_lip || '').trim(), profile: String(item.frame_finish_profile || '').trim() }]));
    const presentationKeyById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), String(item.presentation_key || '').trim().toLowerCase()]));
    const artOAddaFrameById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), { id: String(item.art_o_adda_frame_id || ''), name: String(item.art_o_adda_frame_name || ''), finish: String(item.art_o_adda_frame_finish || ''), color: String(item.art_o_adda_frame_color || ''), imageUrl: String(item.art_o_adda_frame_image_url || '') }]));
    const artOAddaPresentationById = new Map(requestedItems.map((item) => [String(item.paintingId || item.id || '').trim(), String(item.art_o_adda_presentation_key || '').trim().toLowerCase()]));
    if (!ids.length || ids.length > 20 || ids.some((id) => !/^[0-9a-f-]{20,40}$/i.test(id))) {
      return NextResponse.json({ error: 'Your cart is empty or contains an invalid artwork.' }, { status: 400 });
    }

    const supabase = requireServiceRole();
    const [{ data: profile, error: profileError }, { data: paintings, error: paintingError }] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('paintings')
        .select('id,title,medium,dimensions,artwork_width_in,artwork_height_in,artwork_width_cm,artwork_height_cm,price,weight_kg,length_cm,breadth_cm,height_cm,image_url,is_sold,is_approved,stock_quantity,artist_id,artist_name,category,edition_details,print_details,description,framed_status,certificate_id,photo_aspect_ratio,capture_year,gallery_images,high_res_storage_path,master_storage_paths,delivery_format,delivery_format_other,artist_fee_grade_1,grade_1_artist_fee,print_lab_managed,host_profit_markup_pct,presentation_options')
        .in('id', ids).eq('is_sold', false).gt('stock_quantity', 0).eq('is_approved', true),
    ]);
    if (profileError) throw profileError;
    if (paintingError) throw paintingError;
    const requestedDeliveryPincode = overseas ? internationalPostalCode : (body.deliveryPincode === undefined ? '' : String(body.deliveryPincode || '').trim());
    if (!overseas && body.deliveryPincode !== undefined && !/^\d{6}$/.test(requestedDeliveryPincode)) {
      return NextResponse.json({ error: 'Enter a valid 6-digit delivery PIN code.' }, { status: 400 });
    }
    // The Cart Drawer may supply an order-specific delivery PIN without
    // overwriting the customer's default address saved in My Details.
    const destinationPincode = requestedDeliveryPincode || String(profile?.pincode || '').trim();
    const internationalProfile = overseas ? { ...(profile || {}), full_name: String(internationalAddress.fullName || profile?.full_name || ''), phone: String(internationalAddress.phone || ''), address: String(internationalAddress.address || ''), landmark: String(internationalAddress.landmark || 'N/A'), locality: String(internationalAddress.locality || internationalAddress.city || ''), city: String(internationalAddress.city || ''), state: String(internationalAddress.state || ''), pincode: destinationPincode } : profile ? { ...profile, pincode: destinationPincode } : profile;
    const profileErrorText = validateProfile(internationalProfile, { international: overseas });
    if (profileErrorText) return NextResponse.json({ error: profileErrorText }, { status: 400 });
    if (!paintings || paintings.length !== ids.length) return NextResponse.json({ error: 'One or more artworks have already sold or are unavailable.' }, { status: 409 });
    // Resolve each work's private pickup origin from the Artist profile or migrated legacy-origin table.
    const artistIds = [...new Set(paintings.map((painting) => painting.artist_id).filter(Boolean))];
    const paintingIds = paintings.map((painting) => painting.id);
    const [{ data: artists, error: artistsError }, { data: payoutAccounts, error: payoutError }, { data: legacyOrigins, error: originError }] = await Promise.all([
      artistIds.length ? supabase.from('artists').select('id,user_id,artist_name,creator_role,is_approved,is_founding_artist,commission_rate,organization_name,organization_owner_name,organization_commission_rate,pickup_contact_name,pickup_phone,pickup_address,pickup_landmark,pickup_locality,city,state,pickup_pincode,pickup_location,experience_years_15_plus,grade_1_artist_fee').in('id', artistIds) : Promise.resolve({ data: [], error: null }),
      artistIds.length ? supabase.from('artist_payout_accounts').select('artist_id,account_holder_name,bank_account_number_encrypted,bank_account_number_masked,ifsc_code,bank_name,branch_name,upi_id,verified_at').in('artist_id', artistIds) : Promise.resolve({ data: [], error: null }),
      supabase.from('painting_shipping_origins').select('painting_id,pickup_pincode,pickup_location').in('painting_id', paintingIds),
    ]);
    if (artistsError) throw artistsError;
    if (payoutError) throw payoutError;
    if (originError) throw originError;

    // Private host pricing and release settings are resolved only on the server.
    const [{ data: globalCommerce, error: globalCommerceError }, { data: artworkCommerceRows, error: artworkCommerceError }, { data: paintingDiscountRows, error: paintingDiscountError }, { data: bundleRules, error: bundleRulesError }] = await Promise.all([
      supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('photography_artwork_settings').select('*').in('painting_id', paintingIds),
      supabase.from('painting_discount_settings').select('*').in('painting_id', paintingIds),
      supabase.from('curated_bundle_discounts').select('*').eq('enabled', true),
    ]);
    if (globalCommerceError) throw globalCommerceError;
    if (artworkCommerceError) throw artworkCommerceError;
    if (paintingDiscountError) throw paintingDiscountError;
    if (bundleRulesError) throw bundleRulesError;
    const artworkCommerceMap = new Map((artworkCommerceRows || []).map((row) => [String(row.painting_id), row]));
    const paintingDiscountMap = new Map((paintingDiscountRows || []).map((row) => [String(row.painting_id), row]));

    const artistMap = new Map((artists || []).map((artist) => [artist.id, artist]));
    const payoutMap = new Map((payoutAccounts || []).map((account) => [account.artist_id, account]));
    const originMap = new Map((legacyOrigins || []).map((origin) => [origin.painting_id, origin]));
    const photographerSelections = paintings
      .filter((painting) => artistMap.get(painting.artist_id)?.creator_role === 'Photographer' && painting.category === 'Photography')
      .map((painting) => ({ paintingId: painting.id, edition_grade: photographyGradeById.get(String(painting.id)) || 1 }));
    const editionAvailability = await loadPhotographyEditionAvailability(supabase, photographerSelections);
    const unavailableEdition = photographerSelections.find((item) => photographyEditionIsUnavailable(editionAvailability, item.paintingId, item.edition_grade));
    if (unavailableEdition) {
      return NextResponse.json({ error: 'The selected Fine-Art Photography edition has sold out. Remove it from your cart and choose an available edition.' }, { status: 409 });
    }

    const enrichedPaintings = await Promise.all(paintings.map(async (painting) => {
      if (painting.artist_id) {
        const artist = artistMap.get(painting.artist_id);
        if (!artist || !artist.is_approved) throw new Error(`The Artist “${painting.title}” is not currently approved.`);
        const payout = payoutMap.get(painting.artist_id) || null;
        const isPhotographer = artist.creator_role === 'Photographer' && painting.category === 'Photography';
        const requestedQuantity = requestedQuantityById.get(String(painting.id)) || 1;
        if (isPhotographer && requestedQuantity !== 1) throw new Error('Fine-Art Photography quantity is managed by its Grade I–IV edition counters. Select one edition at a time.');
        if (!isPhotographer && requestedQuantity > Number(painting.stock_quantity ?? 1)) throw new Error(`Only ${Number(painting.stock_quantity ?? 1)} unit(s) of “${painting.title}” remain in stock.`);
        if (isPhotographer) {
          const captureYear = Number(painting.capture_year);
          if (!Number.isInteger(captureYear) || captureYear < 1800 || captureYear > 3000) {
            throw new Error(`The photograph “${painting.title}” has no valid Year Captured saved in its Artist record. Please ask the Artist to complete the capture year before purchasing; Artiste™ will not issue a certificate with an invented year.`);
          }
          if (!payout?.verified_at) throw new Error(`The Photographer “${artist.artist_name}” must complete verified payout details before checkout.`);
          const grade = photographyGrade(photographyGradeById.get(String(painting.id)));
          const gradeOneFee = validateGradeOneArtistFee(artist.grade_1_artist_fee ?? painting.grade_1_artist_fee ?? painting.artist_fee_grade_1 ?? 1000, Boolean(artist.experience_years_15_plus));
          const artworkSettings = artworkCommerceMap.get(String(painting.id)) || {};
          const commerceSettings = { global: globalCommerce || {}, artwork: artworkSettings };
          const requestedSubstrateKey = photographySubstrateById.get(String(painting.id)) || '';
          if (!requestedSubstrateKey && grade.grade <= 4) throw new Error(`The saved photography selection for “${painting.title}” is out of date. Return to the photograph, select its exact size and presentation again, then restart checkout.`);
          const discountSettings = effectiveDiscountSettings(commerceSettings);
          const discountActive = isDiscountCurrentlyActive(discountSettings);
          const sizeOption = photographySizeById.get(String(painting.id)) || (grade.grade === 5 ? 'smaller' : ({ 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' })[grade.grade]);
          const substrateKey = requestedSubstrateKey;
          const requestedPresentationFormat = photographyFormatById.get(String(painting.id)) || '';
          const presentationFormat = requestedPresentationFormat === 'floating_frame' ? (substrateKey === 'grade_2_canvas' ? 'gallery_wrap_floating_frame' : 'gallery_wrap') : requestedPresentationFormat;
          const internationalPhotoFormats = new Set(['', 'only_print', 'gallery_wrap', 'rolled', 'unframed', 'unframed_rolled']);
          if (isInternational && !internationalPhotoFormats.has(presentationFormat)) throw new Error(`International checkout is available for unframed / rolled Fine-Art Photography prints only. Please change “${painting.title}” to Only Print or Gallery Wrap.`);
          const frameMeta = photographyFrameMetaById.get(String(painting.id)) || {};
          if (grade.grade === 5 && !globalCommerce?.grade_5_prices_published) throw new Error('The Sovereign Edition price is yet to be announced by the Host.');
          const matrix = sanitiseMasterGradationMatrix(globalCommerce?.photography_master_gradation_matrix);
          let masterSelection = null;
          let masterSubstrate = null;
          let basePricing;
          if (substrateKey) {
            masterSelection = resolveMasterSizeVariant({ matrix, substrateKey, sizeKey:sizeOption, exactSizeLabel:frameMeta.sizeLabel, grade:grade.grade });
            masterSubstrate = masterSelection.substrate;
            basePricing = calculateMasterGradationPrice({ matrix, artistBaseFee:gradeOneFee, substrateKey, sizeKey:sizeOption, formatKey:presentationFormat, discountPercent:discountActive ? discountSettings.percent : 0, experienceYears15Plus: Boolean(artist.experience_years_15_plus) });
          } else {
            basePricing = grade.grade === 5
              ? calculateSovereignPhotographyPricing(gradeOneFee, sizeOption === 'large' ? 'large' : 'smaller', globalCommerce || {}, { discountPercent: discountActive ? discountSettings.percent : 0 })
              : calculatePhotographySizePricing(grade.grade, sizeOption, gradeOneFee, { hostProfitOverrides: effectiveHostProfitOverrides(commerceSettings), discountPercent: discountActive ? discountSettings.percent : 0, packingCostsByGradeSize: globalCommerce?.photography_packing_costs_by_grade_size || {} });
          }
          const domesticPhotographyPricing = substrateKey ? basePricing : applyConfiguredPhotographyRetail(basePricing, commerceSettings, grade.grade, sizeOption, discountActive ? discountSettings.percent : 0);
          const pricing = isInternational ? (() => {
            const exportCollector = internationalExportPrice(domesticPhotographyPricing.collector_price).inr;
            const exportOriginal = internationalExportPrice(domesticPhotographyPricing.original_collector_price ?? domesticPhotographyPricing.collector_price).inr;
            return { ...domesticPhotographyPricing, domestic_collector_price: money(domesticPhotographyPricing.collector_price), domestic_original_collector_price: money(domesticPhotographyPricing.original_collector_price ?? domesticPhotographyPricing.collector_price), collector_price: money(exportCollector), original_collector_price: money(exportOriginal), host_profit: money(exportCollector - Number(domesticPhotographyPricing.lab_cost || 0) - Number(domesticPhotographyPricing.artist_payout || 0)), host_profit_before_discount: money(exportOriginal - Number(domesticPhotographyPricing.lab_cost || 0) - Number(domesticPhotographyPricing.artist_payout || 0)), discount_amount: money(exportOriginal - exportCollector) };
          })() : domesticPhotographyPricing;
          const gradeConfig = configuredPhotographyGrade(commerceSettings, grade.grade);
          if (!pricing) throw new Error(grade.grade === 5 ? 'The Sovereign Edition has not yet been configured by the Host.' : 'The selected photography edition price is unavailable.');
          let selectedWidth = masterSelection?.width || null;
          let selectedHeight = masterSelection?.height || null;
          if (!substrateKey && grade.grade <= 4) {
            const approvedSize = PHOTOGRAPHY_SIZE_OPTIONS.find((item) => item.key === sizeOption);
            if (!approvedSize) throw new Error('Choose an approved size from the current photography rate card.');
            selectedWidth = approvedSize.width_inches;
            selectedHeight = approvedSize.height_inches;
          }
          const selectedSizeCapLabel = frameMeta.sizeLabel || (selectedWidth && selectedHeight ? formatPrintDimensions(selectedWidth, selectedHeight) : '');
          const fittedPrintDimensions = selectedWidth && selectedHeight
            ? fitPhotographWithinSizeCap(painting.photo_aspect_ratio, selectedWidth, selectedHeight)
            : null;
          if (fittedPrintDimensions) {
            selectedWidth = fittedPrintDimensions.width;
            selectedHeight = fittedPrintDimensions.height;
          }
          const finalPrintSizeLabel = selectedWidth && selectedHeight ? formatPrintDimensions(selectedWidth, selectedHeight) : selectedSizeCapLabel;
          const requestedFrame = photographyFrameById.get(String(painting.id)) || {};
          let approvedFinishes = [];
          if (substrateKey) {
            const frameCatalogue = sanitisePhotographyFrameCatalogue(globalCommerce?.photography_frame_catalogue);
            approvedFinishes = presentationFormat === 'gallery_wrap_floating_frame' ? frameCatalogue.floating_canvas : frameCatalogue.standard;
          } else {
            if (grade.grade === 2) approvedFinishes = GRADE_II_FRAME_FINISHES;
            if (grade.grade === 4) approvedFinishes = GRADE_IV_FRAME_FINISHES;
            if (grade.grade === 5 && Array.isArray(globalCommerce?.grade_5_frame_finishes)) approvedFinishes = globalCommerce.grade_5_frame_finishes;
          }
          const selectedFrame = substrateKey
            ? approvedFinishes.find((finish) => finish.id === requestedFrame.id && finish.name === requestedFrame.name && finish.image_url === requestedFrame.imageUrl && finish.category === requestedFrame.category && String(finish.color || '').toLowerCase() === String(requestedFrame.color || '').toLowerCase())
            : approvedFinishes.find((finish) => String(finish.name || '') === String(requestedFrame.name || '') && String(finish.color || '').toLowerCase() === String(requestedFrame.color || '').toLowerCase());
          const needsFrame = isInternational ? false : (substrateKey ? ['print_1_frame','margin_2_frame','gallery_wrap_floating_frame'].includes(presentationFormat) : [2,4,5].includes(grade.grade));
          if (needsFrame && (!selectedFrame || selectedFrame.active === false)) throw new Error('Choose an active Host-approved frame finish with a reference photo before checkout.');
          const selectedGrade = substrateKey
            ? { ...grade, grade:masterSubstrate.grade, name:masterSubstrate.name, label:masterSubstrate.label, substrate:masterSubstrate.specs, framing:presentationFormat, size:finalPrintSizeLabel || '', size_cap:selectedSizeCapLabel || '', copy:masterSubstrate.specs, edition:grade.edition }
            : { ...grade, ...(gradeConfig || {}), copy:gradeConfig?.description || grade.copy, substrate:gradeConfig?.substrate || grade.substrate, framing:gradeConfig?.framing || grade.framing, name:gradeConfig?.name || grade.name, size:gradeConfig?.sizes?.find((size) => String(size.key) === String(sizeOption))?.size || (grade.grade === 5 ? (sizeOption === 'large' ? '36 × 54 Inches' : '24 × 36 Inches') : `${selectedWidth} × ${selectedHeight} Inches`) };
          let selectedPackage = grade.package;
          if (grade.grade <= 4 && selectedWidth && selectedHeight) {
            selectedPackage = calculatePhotographyShipmentParcel({
              grade,
              widthIn: selectedWidth,
              heightIn: selectedHeight,
              presentationFormat,
              substrateKey,
            });
          }
          const photoPartner = photographyPartnerForGrade(globalCommerce || {}, grade.grade);
          const partner = validatePhotographyPartner({ ...photoPartner, shiprocketPickupLocation: grade.grade <= 4 ? process.env.PHOTOSTOP_HUB : '' });
          const shiprocketPickup = await ensureShiprocketPickupLocation(partner);
          const printPin = partner.pincode;
          const pickupSnapshot = {
            pickup_contact_name: partner.name,
            pickup_phone: partner.phone,
            pickup_address: partner.address,
            pickup_landmark: '',
            pickup_locality: '',
            pickup_city: partner.city,
            pickup_state: partner.state,
            pickup_pincode: partner.pincode,
            pickup_location: shiprocketPickup.pickupLocation,
            partner_type: partner.type,
          };
          return {
            ...painting, price: pricing.collector_price, weight_kg: selectedPackage.weight,
            length_cm: selectedPackage.length_cm, breadth_cm: selectedPackage.breadth_cm, height_cm: selectedPackage.height_cm,
            artist_name: artist.artist_name, creator_role: 'Photographer', is_founding_artist: false,
            commission_rate: 0, print_lab_managed: true, packing_mode: 'self', photographyPricing: pricing, selectedPhotographyGrade: selectedGrade,
            photographySizeOption: sizeOption, photographyWidth: selectedWidth, photographyHeight: selectedHeight, photographyFrameFinish: selectedFrame || null, photographySubstrateKey: substrateKey, photographyPresentationFormat: presentationFormat, photographyExactSizeLabel: finalPrintSizeLabel || selectedSizeCapLabel || '', photographySizeCapLabel: selectedSizeCapLabel || '',
            pickup_pincode: printPin, pickup_location: shiprocketPickup.pickupLocation,
            pickup_city: partner.city, pickup_state: partner.state,
            dispatchSnapshot: {
              dispatch_type: 'print_lab', artist_id: null, artist_name: partner.name || 'Artiste™ Print Partner', creator_role: 'Photographer',
              ...pickupSnapshot, payout_info: {},
            },
          };
        }
        if (!isInternational && !/^\d{6}$/.test(String(artist.pickup_pincode || ''))) throw new Error(`The Artist “${artist.artist_name}” has not completed a valid studio / home pickup PIN code. The courier collects the self-packed artwork from this address.`);
        const isArtOAdda = String(artist.organization_name || '') === ART_O_ADDA_NAME && painting.category !== 'Photography';
        const commissionRate = isArtOAdda ? 0.30 : Number(artist.commission_rate ?? (artist.is_founding_artist ? 0.20 : 0.25));
        let selectedPresentation = null;
        let baseArtworkPrice = Number(painting.price);
        let artOAddaFrame = null;
        let artOAddaPresentation = null;
        let artOAddaDimensions = null;
        if (isArtOAdda) {
          const key = artOAddaPresentationById.get(String(painting.id)) || 'unframed';
          artOAddaPresentation = ART_O_ADDA_PRESENTATIONS.find((option) => option.key === key);
          if (!artOAddaPresentation) throw new Error(`Choose a valid Art O Adda presentation for “${painting.title}”.`);
          if (isInternational && artOAddaPresentation.framed) throw new Error('Framed Art O Adda paintings ship domestically only. Choose Unframed / Rolled for international delivery.');
          if (artOAddaPresentation.framed) {
            const catalogue = Array.isArray(globalCommerce?.art_o_adda_painting_frame_catalogue) ? globalCommerce.art_o_adda_painting_frame_catalogue : [];
            const requestedFrame = artOAddaFrameById.get(String(painting.id)) || {};
            artOAddaFrame = catalogue.find((frame) => String(frame.id) === requestedFrame.id && frame.active !== false);
            if (!artOAddaFrame || String(artOAddaFrame.name || '') !== requestedFrame.name || String(artOAddaFrame.image_url || '') !== requestedFrame.imageUrl) throw new Error('Choose an active Host-approved Art O Adda painting frame with its reference photo.');
          }
          artOAddaDimensions = expandArtOAddaDimensions(painting, key);
          const sizeKey = artOAddaSizeKey(painting);
          const addOn = artOAddaOptionPrice(globalCommerce?.art_o_adda_framing_rates, sizeKey, key);
          baseArtworkPrice = Number(painting.price) + addOn;
        } else if (isInternational) {
          const selectedKey = presentationKeyById.get(String(painting.id));
          if ((selectedKey && !['unframed', 'rolled', 'unframed_rolled'].includes(selectedKey)) || String(painting.framed_status || '').toLowerCase() === 'framed') throw new Error('International delivery is available for Unframed / Rolled original artworks only. Framed works ship domestically only.');
        }
        if (!isArtOAdda && painting.category !== 'Photography' && painting.presentation_options && Array.isArray(painting.presentation_options.options) && painting.presentation_options.options.length) {
          const available = validatePaintingPresentationOptions(painting.presentation_options, { framed_status: painting.framed_status, delivery_format: painting.delivery_format, delivery_format_other: painting.delivery_format_other, price: painting.price });
          selectedPresentation = available.options.find((option) => option.key === (presentationKeyById.get(String(painting.id)) || available.default_key));
          if (!selectedPresentation) return NextResponse.json({ error: `The selected presentation for “${painting.title}” is no longer available. Refresh your cart.` }, { status: 409 });
          if (isInternational && String(selectedPresentation.framed_status || '').toLowerCase() === 'framed') throw new Error('International delivery is available for Unframed / Rolled original artworks only. Framed works ship domestically only.');
          baseArtworkPrice = selectedPresentation.price;
        }
        const discountSettings = effectivePaintingDiscountSettings(globalCommerce || {}, paintingDiscountMap.get(String(painting.id)) || {});
        let paintingPricing = painting.category === 'Photography' ? null : calculatePaintingDiscountedPrice(baseArtworkPrice, commissionRate, discountSettings, new Date(), painting.host_profit_markup_pct);
        if (paintingPricing && isInternational) {
          const domesticCollector = money(paintingPricing.collector_price);
          const domesticOriginal = money(paintingPricing.original_price);
          const exportCollector = money(internationalExportPrice(domesticCollector).inr);
          const exportOriginal = money(internationalExportPrice(domesticOriginal).inr);
          paintingPricing = { ...paintingPricing, domestic_collector_price: domesticCollector, domestic_original_price: domesticOriginal, collector_price: exportCollector, original_price: exportOriginal, discount_amount: money(exportOriginal - exportCollector) };
        }
        const usesArtOAddaStudioPickup = Boolean(isArtOAdda && painting.presentation_options?.pickup_origin === 'art_o_adda_studio');
        const personalArtistPickupSnapshot = {
          pickup_pincode: artist.pickup_pincode,
          pickup_location: artist.pickup_location,
          pickup_address: artist.pickup_address,
          pickup_landmark: artist.pickup_landmark,
          pickup_locality: artist.pickup_locality,
          pickup_city: artist.city,
          pickup_state: artist.state,
        };
        let resolvedArtistPickup = { contact_name: artist.pickup_contact_name, phone: artist.pickup_phone, address: artist.pickup_address, landmark: artist.pickup_landmark, locality: artist.pickup_locality, city: artist.city, state: artist.state, pincode: artist.pickup_pincode, pickup_location: artist.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary' };
        if (usesArtOAddaStudioPickup) {
          const studioPickup = globalCommerce?.art_o_adda_studio_pickup || {};
          if (!/^\d{6}$/.test(String(studioPickup.pincode || ''))) throw new Error('The Art O Adda Studio Pickup Address has not been saved with a valid 6-digit PIN code. Save it in the Art O Adda portal or choose My Personal Studio Address for this painting.');
          const registeredStudio = await registerArtOAddaStudioPickup(studioPickup);
          resolvedArtistPickup = { contact_name: registeredStudio.contact_name, phone: registeredStudio.phone, address: registeredStudio.address, landmark: registeredStudio.landmark, locality: registeredStudio.locality, city: registeredStudio.city, state: registeredStudio.state, pincode: registeredStudio.pincode, pickup_location: registeredStudio.pickup_location };
        }
        return {
          ...painting,
          ...(isArtOAdda ? { organization_name: ART_O_ADDA_NAME, organization_owner_name: ART_O_ADDA_OWNER, organization_commission_rate: 0.15, art_o_adda_presentation_key: artOAddaPresentation.key, art_o_adda_presentation_label: artOAddaPresentation.label, art_o_adda_frame: artOAddaFrame ? { id: artOAddaFrame.id, name: artOAddaFrame.name, finish: artOAddaFrame.finish || '', color: artOAddaFrame.color || '', image_url: artOAddaFrame.image_url || '' } : null, framed_status: artOAddaDimensions.framed_status, delivery_format: isInternational ? 'Unframed original painting · rolled in protective tube' : artOAddaDimensions.delivery_format, delivery_format_other: '', presentation_key: artOAddaDimensions.option.framed ? 'framed' : 'unframed', presentation_label: artOAddaPresentation.label, framed_outer_width_in: artOAddaDimensions.framedOuterWidthIn, framed_outer_height_in: artOAddaDimensions.framedOuterHeightIn, framed_outer_dimensions_in: `${artOAddaDimensions.framedOuterWidthIn} × ${artOAddaDimensions.framedOuterHeightIn}`, art_o_adda_framing_addon: money(baseArtworkPrice - Number(painting.price)) } : {}),
          ...(isInternational ? { international_export: true, international_packaging: 'heavy_duty_rolled_tube', international_destination_zone: destinationZone } : {}),
          quantity: requestedQuantity,
          ...(selectedPresentation ? { framed_status: selectedPresentation.framed_status, delivery_format: selectedPresentation.delivery_format, delivery_format_other: selectedPresentation.delivery_format_other, presentation_key: selectedPresentation.key, presentation_label: selectedPresentation.label } : {}),
          ...(paintingPricing ? {
            // Discounts and Artist/Platform shares apply only to the base artwork.
            // Artist protective packaging is added after all discounts below.
            price: money(paintingPricing.collector_price),
            self_packing_cost: money(painting.presentation_options?.self_packing_cost || 0),
            packing_mode: 'self',
            paintingPricing,
          } : {}),
          artist_name: artist.artist_name, creator_role: artist.creator_role || 'Painter',
          is_founding_artist: Boolean(artist.is_founding_artist), commission_rate: commissionRate,
          pickup_pincode: isInternational ? (resolvedArtistPickup.pincode || '000000') : (usesArtOAddaStudioPickup ? resolvedArtistPickup.pincode : artist.pickup_pincode),
          pickup_location: isInternational ? `International-${String(artist.id).slice(0, 12)}` : (usesArtOAddaStudioPickup ? resolvedArtistPickup.pickup_location : (artist.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary')),
          pickup_city: resolvedArtistPickup.city || '',
          pickup_state: resolvedArtistPickup.state || '',
          dispatchSnapshot: {
            artist_id: artist.id, artist_name: artist.artist_name, creator_role: artist.creator_role || 'Painter',
            is_founding_artist: Boolean(artist.is_founding_artist), commission_rate: commissionRate,
            pickup_contact_name: resolvedArtistPickup.contact_name, pickup_phone: resolvedArtistPickup.phone,
            ...personalArtistPickupSnapshot,
            ...(usesArtOAddaStudioPickup ? {
              pickup_address: resolvedArtistPickup.address,
              pickup_landmark: resolvedArtistPickup.landmark,
              pickup_locality: resolvedArtistPickup.locality,
              pickup_city: resolvedArtistPickup.city,
              pickup_state: resolvedArtistPickup.state,
              pickup_pincode: resolvedArtistPickup.pincode,
              pickup_location: resolvedArtistPickup.pickup_location,
            } : {}),
            payout_info: payout?.verified_at ? {
              account_holder_name: payout.account_holder_name, bank_account_number_encrypted: payout.bank_account_number_encrypted,
              bank_account_number_masked: payout.bank_account_number_masked, ifsc_code: payout.ifsc_code, bank_name: payout.bank_name,
              branch_name: payout.branch_name, upi_id: payout.upi_id, verified_at: payout.verified_at,
            } : {},
          },
        };
      }
      const legacy = originMap.get(painting.id);
      const pickupPincode = isInternational ? '000000' : (legacy?.pickup_pincode || process.env.PICKUP_PINCODE || '');
      const pickupLocation = isInternational ? 'International-Artiste-Studio' : (legacy?.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary');
      if (!isInternational && !/^\d{6}$/.test(String(pickupPincode))) throw new Error(`No valid pickup PIN code is configured for “${painting.title}”.`);
      if (isInternational && String(painting.framed_status || '').toLowerCase() === 'framed') throw new Error('International delivery is available for Unframed / Rolled original artworks only. Framed works ship domestically only.');
      const requestedQuantity = requestedQuantityById.get(String(painting.id)) || 1;
      if (requestedQuantity > Number(painting.stock_quantity ?? 1)) throw new Error(`Only ${Number(painting.stock_quantity ?? 1)} unit(s) of “${painting.title}” remain in stock.`);
      return { ...painting, quantity: requestedQuantity, creator_role: 'Painter', artist_name: painting.artist_name || 'Artiste™ Studio', pickup_pincode: pickupPincode, pickup_location: pickupLocation, dispatchSnapshot: { artist_id: null, artist_name: 'Artiste™ Studio', pickup_contact_name: 'Artiste™ Studio', pickup_phone: process.env.PICKUP_PHONE || '', pickup_address: process.env.PICKUP_ADDRESS || '', pickup_landmark: '', pickup_locality: process.env.PICKUP_LOCALITY || '', pickup_city: process.env.PICKUP_CITY || '', pickup_state: process.env.PICKUP_STATE || '', pickup_pincode: pickupPincode, pickup_location: pickupLocation, payout_info: null } };
    }));
    const hostOffer = config.active ? await loadHostOffer(supabase, body.offerId) : null;
    const bundleAdjusted = applyCuratedBundleDiscounts(enrichedPaintings, bundleRules || [], new Date(), { hostOffer });
    enrichedPaintings.splice(0, enrichedPaintings.length, ...bundleAdjusted);
    const couponCode = String(body.coupon_code || '').trim().toUpperCase();
    let couponDiscountTotal = 0;
    if (couponCode) {
      const { data: coupon, error: couponError } = await supabase.from('host_coupon_codes').select('*').ilike('code', couponCode).maybeSingle();
      if (couponError) throw couponError;
      if (!coupon) throw new Error('This coupon code was not recognised.');
      const applied = applyHostCoupon(enrichedPaintings, coupon, new Date(), hostOffer);
      enrichedPaintings.splice(0, enrichedPaintings.length, ...applied.items);
      couponDiscountTotal = money(applied.discount);
    }
    for (const painting of enrichedPaintings) {
      if (painting.print_lab_managed || painting.category === 'Photography') {
        // Keep the exact photography parcel dimensions selected from the live rate-card calculation above.
        painting.partner_packing_amount = 0;
        painting.packing_mode = 'print_lab';
        continue;
      }
      const savedPackaging = painting.presentation_options || {};
      const parcel = calculatePainterShipmentParcel(painting);
      Object.assign(painting, parcel, {
        packing_mode: 'self',
        partner_packing_amount: 0,
        self_packing_cost: money(savedPackaging.self_packing_cost ?? painting.self_packing_cost ?? 0),
      });
      // Add Artist-protective packaging only after individual, bundle and coupon discounts.
      painting.price = money(painting.price + painting.self_packing_cost);
    }

    let inclusive = null;
    let parcelGroups;
    if (deliveredQuote) {
      const costs = deliveredQuote.cost_allocation;
      const works = costs.works;
      const parcels = deliveredQuote.measured_parcels;
      const byId = new Map(enrichedPaintings.map(item => [item.id, item]));
      const shares = allocateProRata(deliveredQuote.customer_total_rupees, works.map(work => Number(work.artworkPrice) + Number(work.artistPackingPayout || 0)));
      const lines = works.map((work, i) => {
        const item = byId.get(work.id);
        if (!item || Number(item.quantity || 1) !== 1 || money(item.price) !== money(Number(work.artworkPrice) + Number(work.artistPackingPayout || 0))) throw new Error('Selection price changed. Request a refreshed delivered quote.');
        return { work_id: work.id, customer_allocation_rupees: shares[i] };
      });
      inclusive = { public: { customer_total: Number(deliveredQuote.customer_total_rupees) }, private: {
        parcels: lines, artwork_amount: costs.artwork_amount, artist_packing_payout: costs.artist_packing_payout,
        delivery_allowance: costs.insured_carrier_cost, courier_quote: costs.insured_carrier_cost,
        gateway_provision: costs.gateway_provision, fee_rate: costs.fee_rate, host_logistics_reserve: 0 } };
      parcelGroups = parcels.map((parcel, i) => {
        const members = parcel.workIds.map(id => byId.get(id));
        const origins = groupPaintingsByPickup(members);
        if (origins.length !== 1) throw new Error('A measured parcel must have one dispatch origin.');
        return { ...origins[0], groupKey: 'export-' + (i+1), groupIndex: i+1,
          package: { weight: parcel.weightKg, length_cm: parcel.lengthCm, breadth_cm: parcel.breadthCm, height_cm: parcel.heightCm },
          parcel: { courier_id: -200, courier_name: 'Insured international delivery', courier_quote_rupees: parcel.insuredCarrierCost } };
      });
    } else if (config.active) {
      enrichedPaintings.sort((a, b) => a.id.localeCompare(b.id));
      const items = enrichedPaintings.map(item => ({ ...item,
        artwork_price_excluding_packing: money(item.price - (item.print_lab_managed ? 0 : item.self_packing_cost || 0)) }));
      inclusive = await quoteInclusiveDomestic(supabase, items, destinationPincode, config.feeRate);
      if (inclusive.status !== 'priced') return NextResponse.json({ error: inclusive.reason }, { status: 409 });
      if (hostOffer) {
        const promo = priceHostOffer(hostOffer, items, inclusive.private.parcels, config.feeRate);
        inclusive.promotion = promo;
        inclusive.public.customer_total = promo.captured_sale;
        inclusive.private.gateway_provision = promo.gateway_provision;
        for (const allocation of promo.allocations) {
          const parcels = inclusive.private.parcels.filter(parcel => parcel.work_id === allocation.work_id);
          const shares = allocateProRata(allocation.gross_allocation, parcels.map(() => 1));
          parcels.forEach((parcel, index) => { parcel.customer_allocation_rupees = shares[index]; });
        }
      }
      const binding = [hostOffer?.id, hostOffer?.version, user.id, destinationPincode, couponCode, config.feeRate,
        items.map(item => [item.id, item.quantity, item.presentation_key, item.art_o_adda_presentation_key,
          item.photographySubstrateKey, item.photographyPresentationFormat, item.photographySizeOption,
          item.photographyFrameFinish?.id, item.art_o_adda_frame?.id, item.artwork_price_excluding_packing, item.self_packing_cost]),
        inclusive.private.parcels.map(parcel => [parcel.work_id, parcel.allowance_id, parcel.package, parcel.pickup_pincode,
          parcel.allowance_rupees, parcel.customer_allocation_rupees])];
      const secret = process.env.ARTISTE_CHECKOUT_SIGNING_SECRET;
      if (quoteOnly) return NextResponse.json({ ...inclusive.public, token: signCheckoutPrice(binding, secret) },
        { headers: { 'Cache-Control': 'private, no-store' } });
      if (!verifyCheckoutPrice(body.pricingToken, binding, secret)) return NextResponse.json({ error: 'Review the current delivered price before payment.', refreshRequired: true }, { status: 409 });
      const byId = new Map(items.map(item => [item.id, item]));
      parcelGroups = inclusive.private.parcels.map((parcel, index) => {
        const group = groupPaintingsByPickup([{ ...byId.get(parcel.work_id), quantity: 1 }])[0];
        return { ...group, groupIndex: index + 1, groupKey: group.groupKey + '-' + (index + 1), parcel };
      });
    }
    const groups = parcelGroups || groupPaintingsByPickup(enrichedPaintings);
    const rawLiveRateGroups = inclusive ? groups.map(group => ({ groupKey: group.groupKey, couriers: [{ courier_company_id: group.parcel.courier_id, courier_name: group.parcel.courier_name, rate: group.parcel.courier_quote_rupees }] })) : isInternational
      ? groups.map((group) => ({ groupKey: group.groupKey, artistId: group.artist_id || null, artistName: group.artist_name || 'Artist Studio', dispatchType: 'international_export', pickupPincode: '', pickupLocation: '', printLabManaged: false, itemCount: group.items.length, package: group.package, couriers: [{ courier_company_id: -200, courier_name: 'International Air Courier · DDU', rate: internationalShippingRate(destinationZone), description: 'Flat zone-based international air-courier rate; customs and import duties payable by recipient (DDU).' }] }))
      : await getCourierRatesByPickup(enrichedPaintings, destinationPincode);
    const liveRateGroups = rawLiveRateGroups.map((rateGroup, index) => {
      // getCourierRatesByPickup preserves group order. Pair by the exact key
      // first, then by that stable position so fallback matching still has the
      // source Artist ID and normalized pickup details when a key ever differs.
      const pickupGroup = groups.find((candidate) => candidate.groupKey === rateGroup.groupKey) || groups[index] || null;
      return {
        ...rateGroup,
        artistId: pickupGroup?.artist_id || null,
        printLabManaged: Boolean(pickupGroup?.print_lab_managed ?? (rateGroup.dispatchType === 'photography')),
        pickupLocation: pickupGroup?.pickupLocation || '',
      };
    });
    const requestedSelections = Array.isArray(body.couriers) ? body.couriers : [];

    const shipmentRows = [];
    let shippingAmount = 0;
    for (const group of groups) {
      const available = liveRateGroups.find((rateGroup) => rateGroup.groupKey === group.groupKey)
        || liveRateGroups.find((rateGroup) =>
          String(rateGroup.pickupPincode || '') === String(group.pickupPincode || '')
          && Boolean(rateGroup.printLabManaged ?? (rateGroup.dispatchType === 'photography')) === Boolean(group.print_lab_managed)
          && (group.print_lab_managed || String(rateGroup.artistId || '') === String(group.artist_id || ''))
          && (!rateGroup.pickupLocation || !group.pickupLocation || String(rateGroup.pickupLocation).trim().toLowerCase() === String(group.pickupLocation).trim().toLowerCase())
        );
      const selected = inclusive ? { courierId: group.parcel.courier_id } : requestedSelections.find((choice) => choice.groupKey === group.groupKey)
        || requestedSelections.find((choice) =>
          String(choice.pickupPincode || '') === String(group.pickupPincode || '')
          && Boolean(choice.printLabManaged ?? (choice.dispatchType === 'photography')) === Boolean(group.print_lab_managed)
          && (group.print_lab_managed || String(choice.artistId || '') === String(group.artist_id || ''))
          && (!choice.pickupLocation || !group.pickupLocation || String(choice.pickupLocation).trim().toLowerCase() === String(group.pickupLocation).trim().toLowerCase())
        );

      if (!selected) return NextResponse.json({ error: `Select a delivery option for ${group.print_lab_managed ? 'Fine-Art Photography' : group.artist_name} and refresh delivery rates if this dispatch location has changed.` }, { status: 409 });
      if (!available?.couriers?.length) return NextResponse.json({ error: `No live courier quote is available for ${group.print_lab_managed ? 'Fine-Art Photography' : group.artist_name}. Refresh delivery rates or contact Artiste™ support.` }, { status: 409 });
      const quotedRate = Number(selected.quotedRate);
      const selectedCourierName = String(selected.courierName || selected.courier_name || '').trim().toLowerCase();
      const courier = available.couriers.find((option) => Number(option.courier_company_id) === Number(selected.courierId))
        || available.couriers.find((option) => selectedCourierName && String(option.courier_name || '').trim().toLowerCase() === selectedCourierName)
        || available.couriers.find((option) => Number.isFinite(quotedRate) && Math.abs(Number(option.rate) - quotedRate) <= 5)
        || available.couriers[0];
      if (!courier) return NextResponse.json({ error: `No fresh courier option is available for ${group.print_lab_managed ? 'Fine-Art Photography' : group.artist_name}. Refresh delivery options and choose again.` }, { status: 409 });
      // Use the just-fetched live rate even when an individual carrier slab
      // changed by more than ₹5. The complete fresh shipping and payable totals
      // are checked against the collector's expected totals below; differences
      // up to ₹5 are accepted, larger overall changes are safely rejected.
      if (!inclusive) shippingAmount = money(shippingAmount + Number(courier.rate));
      const snapshot = group.items[0].dispatchSnapshot || {};
      shipmentRows.push({
        group_key: group.groupKey,
        group_index: group.groupIndex,
        artist_id: group.artist_id,
        artist_name: group.print_lab_managed ? 'Fine-Art Photography' : group.artist_name,
        dispatch_type: overseas ? 'international_export' : (group.print_lab_managed ? 'print_lab' : 'artist'),
        pickup_contact_name: snapshot.shiprocket_pickup_contact_name || snapshot.pickup_contact_name || '',
        pickup_phone: snapshot.shiprocket_pickup_phone || snapshot.pickup_phone || '',
        pickup_address: snapshot.shiprocket_pickup_address || snapshot.pickup_address || '',
        pickup_landmark: snapshot.shiprocket_pickup_landmark || snapshot.pickup_landmark || '',
        pickup_locality: snapshot.shiprocket_pickup_locality || snapshot.pickup_locality || '',
        pickup_city: snapshot.shiprocket_pickup_city || snapshot.pickup_city || '',
        pickup_state: snapshot.shiprocket_pickup_state || snapshot.pickup_state || '',
        pickup_pincode: group.pickupPincode,
        pickup_location: group.pickupLocation,
        pickup_instructions: deliveredQuote ? `Use approved glazing and the measured carrier quote. ${deliveredQuote.cost_allocation.incoterm === 'DDP' ? 'DDP: duties prepaid by the seller.' : 'DAP: recipient pays destination duties.'}` : isInternational ? 'International export dispatch: original unframed painting packed rolled in a heavy-duty protective tube. DDU: recipient pays applicable import customs and duties.' : inclusive ? 'Pack for the assigned courier and confirm pickup using the dispatch email.' : (group.print_lab_managed ? 'Print partner dispatch. Customer collection from the Artist studio is not available for photography.' : 'Please contact the Artist / studio using the details below to agree a private collection appointment. Bring your order reference and handle the artwork with care.'),
        payout_info: snapshot.payout_info || {},
        items: group.items.map((item) => ({
          id: item.id, title: item.title, category: item.category || 'Painting', quantity: Number(item.quantity || 1), capture_year: item.capture_year ?? null,
          artist_id: item.artist_id || null, artist_name: item.artist_name || 'Artiste™ Studio',
          creator_role: item.creator_role || 'Painter', image_url: item.image_url || '',
          high_res_image_url: (Array.isArray(item.gallery_images) && item.gallery_images[0]) || item.image_url || '',
          dimensions: item.dimensions || '', weight_kg: Number(item.weight_kg || 0),
          length_cm: Number(item.length_cm || 0), breadth_cm: Number(item.breadth_cm || 0), height_cm: Number(item.height_cm || 0),
          edition_grade: item.selectedPhotographyGrade?.grade || null,
          edition_grade_name: item.selectedPhotographyGrade?.label || item.selectedPhotographyGrade?.name || '', photography_substrate_label: item.selectedPhotographyGrade?.label || '', photography_material_label: item.selectedPhotographyGrade?.name || '', edition_size: item.photographyExactSizeLabel || item.selectedPhotographyGrade?.size || '', edition_size_cap: item.photographySizeCapLabel || item.selectedPhotographyGrade?.size_cap || '',
          edition_size_option: item.photographySizeOption || null,
          frame_finish_id: item.photographyFrameFinish?.id || '', frame_finish_name: item.photographyFrameFinish?.name || '', frame_finish_color: item.photographyFrameFinish?.color || '', frame_finish_image_url: item.photographyFrameFinish?.image_url || '', frame_catalogue_category: item.photographyFrameFinish?.category || '', photography_substrate_key: item.photographySubstrateKey || '', photography_presentation_format: item.photographyPresentationFormat || '',
          edition_limit: item.selectedPhotographyGrade?.edition || null,
          substrate_specs: [item.selectedPhotographyGrade?.name, item.selectedPhotographyGrade?.substrate].filter(Boolean).join(' · '),
          framing_specs: item.selectedPhotographyGrade?.framing || '',
          photography_artist_fee: item.photographyPricing?.artist_payout || null,
          print_lab_managed: Boolean(item.print_lab_managed),
          delivery_format: item.delivery_format || '', delivery_format_other: item.delivery_format_other || '', presentation_key: item.presentation_key || '', presentation_label: item.presentation_label || '',
          pickup_origin: item.presentation_options?.pickup_origin || 'artist_personal',
          organization_name: item.organization_name || '', organization_owner_name: item.organization_owner_name || '', organization_commission_rate: Number(item.organization_commission_rate || 0), organization_fee: 0,
          art_o_adda_presentation_key: item.art_o_adda_presentation_key || '', art_o_adda_presentation_label: item.art_o_adda_presentation_label || '', art_o_adda_frame: item.art_o_adda_frame || null, art_o_adda_framing_addon: money(item.art_o_adda_framing_addon || 0),
          international_export: Boolean(item.international_export), international_packaging: item.international_packaging || '',
          packing_mode: item.print_lab_managed ? 'print_lab' : 'self',
          packaging_method: item.print_lab_managed ? '' : (item.packaging_method || ''),
          packaging_method_label: item.print_lab_managed ? '' : (item.packaging_method_label || ''),
          packaging_depth_in: item.print_lab_managed ? null : (item.packaging_depth_in || null),
          partner_packing_amount: 0, price: (deliveredQuote ? inclusive.private.parcels.find(line => line.work_id === item.id)?.customer_allocation_rupees : group.parcel?.customer_allocation_rupees) ?? money(item.price),
          bundle_discount_amount: money(item.bundleDiscountAmount), bundle_discount_percent: money(item.bundleDiscountPercent), bundle_discount_rule_id: item.bundleDiscountRuleId || null, bundle_discount_name: item.bundleDiscountName || '', coupon_discount_amount: money(item.couponDiscountAmount || 0), coupon_code: item.couponCode || '',
        })),
        partner_packing_amount: money(group.items.reduce((sum, item) => sum + Number(item.partner_packing_amount || 0), 0)),
        package_weight_kg: group.package.weight,
        package_length_cm: group.package.length_cm,
        package_breadth_cm: group.package.breadth_cm,
        package_height_cm: group.package.height_cm,
        courier_id: courier.courier_company_id,
        courier_name: courier.courier_name,
        shipping_amount: money(courier.rate),
        shipment_status: 'Pending',
        shipment_note: null,
      });
    }

    const artworkPrice = inclusive?.public.customer_total ?? money(enrichedPaintings.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity || 1), 0));
    const orderItems = enrichedPaintings.map((painting) => {
      const price = money(painting.price);
      const creatorRole = painting.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
      const isPhotographerPrint = painting.creator_role === 'Photographer' && painting.print_lab_managed && painting.photographyPricing;
      const quantity = isPhotographerPrint ? 1 : Number(painting.quantity || 1);
      const commissionRate = isPhotographerPrint ? 0 : Number(painting.commission_rate ?? (painting.is_founding_artist ? 0.20 : 0.25));
      const selfPackingCost = !isPhotographerPrint && painting.packing_mode === 'self'
        ? money(painting.self_packing_cost || 0)
        : 0;
      const domesticBasePrice = painting.paintingPricing?.domestic_collector_price ?? (isInternational && painting.paintingPricing ? money((price - selfPackingCost) / 2.25) : money(price - selfPackingCost));
      const organizationFee = !isPhotographerPrint && painting.organization_name === ART_O_ADDA_NAME
        ? money((isInternational ? domesticBasePrice : (price - selfPackingCost)) * 0.15) : 0;
      const artistPayout = isPhotographerPrint
        ? money(painting.photographyPricing.artist_payout)
        : (isInternational && painting.organization_name !== ART_O_ADDA_NAME
          ? money(domesticBasePrice * 0.80 + selfPackingCost)
          : (painting.paintingPricing
            ? money(painting.paintingPricing.artist_payout + selfPackingCost)
            : (painting.organization_name === ART_O_ADDA_NAME ? money(domesticBasePrice * 0.70 + selfPackingCost) : money(domesticBasePrice * (1 - commissionRate) + selfPackingCost))));
      const platformFee = isPhotographerPrint ? 0 : (isInternational
        ? money(price - selfPackingCost - organizationFee - artistPayout)
        : (painting.organization_name === ART_O_ADDA_NAME ? money((price - selfPackingCost) * 0.15) : (painting.paintingPricing ? money(painting.paintingPricing.platform_fee) : money((price - selfPackingCost) * commissionRate))));
      return {
        id: painting.id,
        title: painting.title,
        medium: painting.medium,
        dimensions: painting.dimensions,
        length_cm: Number(painting.length_cm || 0),
        breadth_cm: Number(painting.breadth_cm || 0),
        height_cm: Number(painting.height_cm || 0),
        description: painting.description || '',
        framed_status: painting.framed_status || 'Unframed',
        delivery_format: painting.delivery_format || 'Stretched Canvas (Gallery-Wrapped, Unframed)',
        delivery_format_other: painting.delivery_format_other || '',
        presentation_key: painting.presentation_key || '',
        presentation_label: painting.presentation_label || '',
        packing_mode: isPhotographerPrint ? 'print_lab' : 'self',
        partner_packing_amount: 0,
        pickup_snapshot: { pickup_contact_name: painting.dispatchSnapshot?.pickup_contact_name || painting.artist_name || 'Artiste™ Studio', artist_name: painting.artist_name || 'Artiste™ Studio', pickup_phone: painting.dispatchSnapshot?.pickup_phone || '', pickup_address: painting.dispatchSnapshot?.pickup_address || '', pickup_landmark: painting.dispatchSnapshot?.pickup_landmark || '', pickup_locality: painting.dispatchSnapshot?.pickup_locality || '', pickup_city: painting.dispatchSnapshot?.pickup_city || '', pickup_state: painting.dispatchSnapshot?.pickup_state || '', pickup_pincode: painting.pickup_pincode, pickup_location: painting.pickup_location || '', partner_type: painting.dispatchSnapshot?.partner_type || '' },
        certificate_id: isPhotographerPrint ? (painting.certificate_id || '') : '',
        price: inclusive ? money(inclusive.private.parcels.filter(parcel => parcel.work_id === painting.id).reduce((sum, parcel) => sum + parcel.customer_allocation_rupees, 0)) : money(price * quantity),
        self_packing_cost: money(selfPackingCost * quantity),
        platform_fee: money(platformFee * quantity),
        organization_name: painting.organization_name || '',
        pickup_origin: painting.presentation_options?.pickup_origin || 'artist_personal',
        presentation_options: painting.presentation_options || {},
        organization_owner_name: painting.organization_owner_name || '',
        organization_commission_rate: painting.organization_name === ART_O_ADDA_NAME ? 0.15 : 0,
        organization_fee: money(organizationFee * quantity),
        artist_payout: money(artistPayout * quantity),
        painting_original_price: painting.paintingPricing ? money((painting.paintingPricing.original_price + selfPackingCost) * quantity) : null,
        painting_discount_amount: painting.paintingPricing ? money(painting.paintingPricing.discount_amount * quantity) : null,
        painting_discount_percent: painting.paintingPricing ? money(painting.paintingPricing.discount_percent) : null,
        bundle_discount_amount: money(Number(painting.bundleDiscountAmount || 0) * quantity),
        bundle_discount_percent: money(painting.bundleDiscountPercent),
        bundle_discount_rule_id: painting.bundleDiscountRuleId || null,
        bundle_discount_name: painting.bundleDiscountName || '',
        coupon_discount_amount: money(Number(painting.couponDiscountAmount || 0) * quantity),
        coupon_code: painting.couponCode || '',
        photography_artist_fee: isPhotographerPrint ? money(painting.photographyPricing.artist_payout) : null,
        photography_lab_cost: isPhotographerPrint ? money(painting.photographyPricing.lab_cost) : null,
        photography_host_profit: isPhotographerPrint ? money(painting.photographyPricing.host_profit) : null,
        photography_host_profit_before_discount: isPhotographerPrint ? money(painting.photographyPricing.host_profit_before_discount) : null,
        photography_original_price: isPhotographerPrint ? money(painting.photographyPricing.original_collector_price) : null,
        photography_discount_amount: isPhotographerPrint ? money(painting.photographyPricing.discount_amount) : null,
        photography_discount_percent: isPhotographerPrint ? money(painting.photographyPricing.discount_percent) : null,
        photography_lab_cost_is_estimate: isPhotographerPrint ? Boolean(painting.photographyPricing.lab_cost_is_estimate) : false,
        photography_pricing_mode: isPhotographerPrint ? painting.photographyPricing.pricing_mode : null,
        capture_year: isPhotographerPrint ? Number(painting.capture_year) : null,
        edition_grade: isPhotographerPrint ? painting.selectedPhotographyGrade.grade : null,
        edition_grade_name: isPhotographerPrint ? (painting.selectedPhotographyGrade.label || painting.selectedPhotographyGrade.name) : '',
        photography_substrate_label: isPhotographerPrint ? (painting.selectedPhotographyGrade.label || '') : '',
        photography_material_label: isPhotographerPrint ? (painting.selectedPhotographyGrade.name || '') : '',
        edition_size: isPhotographerPrint ? (painting.photographyExactSizeLabel || painting.selectedPhotographyGrade.size) : '',
        edition_size_cap: isPhotographerPrint ? (painting.photographySizeCapLabel || painting.selectedPhotographyGrade.size_cap || '') : '',
        edition_size_option: isPhotographerPrint ? (painting.photographySizeOption || null) : null,
        edition_width_inches: isPhotographerPrint ? (painting.photographyWidth || null) : null,
        edition_height_inches: isPhotographerPrint ? (painting.photographyHeight || null) : null,
        photography_substrate_key: isPhotographerPrint ? (painting.photographySubstrateKey || '') : '',
        photography_presentation_format: isPhotographerPrint ? (painting.photographyPresentationFormat || '') : '',
        frame_finish_id: isPhotographerPrint ? (painting.photographyFrameFinish?.id || '') : '',
        frame_catalogue_category: isPhotographerPrint ? (painting.photographyFrameFinish?.category || '') : '',
        frame_finish_image_url: isPhotographerPrint ? (painting.photographyFrameFinish?.image_url || '') : '',
        frame_finish_name: isPhotographerPrint ? (painting.photographyFrameFinish?.name || '') : '',
        frame_finish_color: isPhotographerPrint ? (painting.photographyFrameFinish?.color || '') : '',
        frame_finish_inner_lip: isPhotographerPrint ? (painting.photographyFrameFinish?.innerLip || '') : '',
        frame_finish_profile: isPhotographerPrint ? (painting.photographyFrameFinish?.profile || '') : '',
        edition_limit: isPhotographerPrint ? painting.selectedPhotographyGrade.edition : null,
        edition_number: null,
        substrate_specs: isPhotographerPrint ? [painting.selectedPhotographyGrade.name, painting.selectedPhotographyGrade.substrate].filter(Boolean).join(' · ') : '',
        framing_specs: isPhotographerPrint ? painting.selectedPhotographyGrade.framing : '',
        print_lab_managed: Boolean(isPhotographerPrint),
        image_url: painting.image_url,
        high_res_image_url: (Array.isArray(painting.gallery_images) && painting.gallery_images[0]) || painting.image_url || '',
        high_res_storage_path: painting.high_res_storage_path || (Array.isArray(painting.master_storage_paths) ? painting.master_storage_paths[0] : '') || '',
        photography_grade_one_artist_fee: isPhotographerPrint ? money(painting.artist_fee_grade_1) : null,
        print_lab_pickup_pincode: isPhotographerPrint ? String(painting.pickup_pincode || '') : '',
        artist_id: painting.artist_id,
        artist_name: painting.artist_name || 'Artiste™ Studio',
        creator_role: creatorRole,
        is_founding_artist: Boolean(painting.is_founding_artist),
        commission_rate: commissionRate,
        category: painting.category || 'Painting',
        edition_details: painting.edition_details || '',
        print_details: painting.print_details || '',
        archival_print_requested: Boolean(archivalPrintById.get(String(painting.id))),
        quantity,
      };
    });
    if (inclusive?.promotion) {
      for (const item of orderItems) {
        const share = inclusive.promotion.allocations.find(row => row.work_id === item.id);
        Object.assign(item, { artist_payout: share.artist_payout, organization_fee: share.mentor_payout, platform_fee: share.host_share });
      }
    }
    const platformFee = money(orderItems.reduce((sum, item) => sum + item.platform_fee, 0));
    const artistPayout = money(orderItems.reduce((sum, item) => sum + item.artist_payout, 0));
    const insuredPackingAmount = money(orderItems.reduce((sum, item) => sum + Number(item.partner_packing_amount || 0), 0));
    // Painter self-packing is included in the MRP and paid 100% to its Artist. Only live courier shipping is added separately.
    const totalAmount = money(artworkPrice + shippingAmount + insuredPackingAmount);
    const expectedTotals = body.expectedTotals && typeof body.expectedTotals === 'object' ? body.expectedTotals : null;
    if (!expectedTotals) {
      return NextResponse.json({ error: 'Checkout totals must be verified against the current cart and live courier quote before payment can be created. Refresh your basket and delivery rates.', refreshRequired: true }, { status: 409 });
    }
    if (inclusive && (Math.round(Number(expectedTotals.totalPayable) * 100) !== Math.round(totalAmount * 100)
      || Math.round(Number(expectedTotals.artworkSubtotal) * 100) !== Math.round(artworkPrice * 100)
      || expectedTotals.shippingTotal !== 0 || expectedTotals.packingTotal !== 0)) return NextResponse.json({ error: 'Review the updated delivered price.', refreshRequired: true }, { status: 409 });
    const expectedTotalsForComparison = { ...expectedTotals };
    const expectedShipping = Number(expectedTotals.shippingTotal);
    const expectedPayable = Number(expectedTotals.totalPayable);
    if (!inclusive && Number.isFinite(expectedShipping) && Math.abs(money(expectedShipping) - shippingAmount) <= 5) {
      expectedTotalsForComparison.shippingTotal = shippingAmount;
    }
    if (!inclusive && Number.isFinite(expectedPayable) && Math.abs(money(expectedPayable) - totalAmount) <= 5) {
      expectedTotalsForComparison.totalPayable = totalAmount;
    }
    const mismatch = findCheckoutTotalMismatch(expectedTotalsForComparison, {
      artworkSubtotal: artworkPrice,
      shippingTotal: shippingAmount,
      packingTotal: insuredPackingAmount,
      totalPayable: totalAmount,
    });
    if (mismatch) {
      return NextResponse.json({ error: `The ${mismatch.label} changed while checkout was being verified. Your payment has not been created. Recalculate delivery rates and review the updated cart total before trying again.`, refreshRequired: true, currentTotals: { artworkSubtotal: artworkPrice, shippingTotal: shippingAmount, packingTotal: insuredPackingAmount, totalPayable: totalAmount } }, { status: 409 });
    }
    const amountPaise = Math.round(totalAmount * 100);
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 100 || amountPaise > 100000000) return NextResponse.json({ error: 'The payable amount is invalid.' }, { status: 400 });

    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) throw new Error('Razorpay keys are missing from the server environment.');
    const merchantRef = `AR${Date.now()}${crypto.randomInt(1000, 9999)}`.slice(0, 20);


    const customerName = String(overseas ? (internationalAddress.fullName || profile?.full_name || '') : (profile?.full_name || '')).trim();
    const customerEmail = String(user.email || '').trim().toLowerCase();
    const customerPhone = overseas ? String(internationalAddress.phone || profile.phone).trim() : `+91${normaliseIndianPhone(profile.phone)}`;
    const orderAddress = overseas ? [internationalAddress.address, internationalAddress.locality, internationalAddress.city, internationalAddress.state, internationalPostalCode, internationalCountryName].filter(Boolean).join(', ') : String(profile.address).trim();
    const primaryShipment = shipmentRows[0];
    const orderRow = {
      merchant_order_ref: merchantRef,
      user_id: user.id,
      painting_id: String(enrichedPaintings[0].id),
      painting_title: enrichedPaintings.map((painting) => painting.title).join(', '),
      items: orderItems,
      buyer_name: customerName,
      buyer_email: customerEmail,
      buyer_phone: customerPhone,
      buyer_address: orderAddress,
      buyer_city: overseas ? String(internationalAddress.city || '') : profile.city,
      buyer_state: overseas ? String(internationalAddress.state || '') : profile.state,
      buyer_pincode: destinationPincode,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone,
      shipping_address: orderAddress,
      landmark: overseas ? String(internationalAddress.landmark || '') : String(profile.landmark).trim(),
      locality: overseas ? String(internationalAddress.locality || internationalAddress.city || '') : String(profile.locality).trim(),
      city: overseas ? String(internationalAddress.city || '') : profile.city,
      state: overseas ? String(internationalAddress.state || '') : profile.state,
      pincode: destinationPincode,
      artwork_price: artworkPrice,
      coupon_code: couponCode || null,
      coupon_discount_amount: couponDiscountTotal,
      shipping_price: shippingAmount,
      shipping_amount: shippingAmount,
      insured_packing_amount: insuredPackingAmount,
      courier_cost: inclusive?.private.courier_quote ?? shippingAmount,
      shipping_included: Boolean(inclusive),
      total_amount: totalAmount,
      platform_fee: platformFee,
      artist_payout: artistPayout,
      payout_status: 'Pending',
      copyright_consent_accepted: true,
      copyright_consent_accepted_at: copyrightConsentAcceptedAt,
      copyright_consent_statement: COPYRIGHT_CONSENT_STATEMENT,
      amount_paise: amountPaise,
      currency: 'INR',
      courier_id: primaryShipment.courier_id,
      courier_name: isInternational ? 'International Air Courier · DDU' : (shipmentRows.length > 1 ? `Multiple couriers (${shipmentRows.length} Artist studios)` : primaryShipment.courier_name),

      status: 'Pending',
      shipment_status: 'Pending',
      pickup_pincode: shipmentRows.length === 1 ? primaryShipment.pickup_pincode : '',
      pickup_location: shipmentRows.length === 1 ? primaryShipment.pickup_location : 'Multiple',
      package_weight_kg: shipmentRows.length === 1 ? primaryShipment.package_weight_kg : null,
      package_length_cm: shipmentRows.length === 1 ? primaryShipment.package_length_cm : null,
      package_breadth_cm: shipmentRows.length === 1 ? primaryShipment.package_breadth_cm : null,
      package_height_cm: shipmentRows.length === 1 ? primaryShipment.package_height_cm : null,
    };

    let frozenSnapshot;
    if (inclusive) {
      const economics = inclusive.private;
      const otherCosts = deliveredQuote ? money(Number(deliveredQuote.cost_allocation.fx_cost) + Number(deliveredQuote.cost_allocation.export_handling) + Number(deliveredQuote.cost_allocation.import_charges || 0)) : 0;
      const mentor = money(orderItems.reduce((sum, item) => sum + item.organization_fee, 0));
      const lab = money(orderItems.reduce((sum, item) => sum + Number(item.photography_lab_cost || 0), 0));
      frozenSnapshot = {
        other_direct_costs_rupees: otherCosts, customer_total_rupees: totalAmount, artwork_amount_rupees: economics.artwork_amount,
        artist_packing_rupees: economics.artist_packing_payout, photography_lab_rupees: lab,
        delivery_allowance_rupees: economics.delivery_allowance, courier_quote_rupees: economics.courier_quote,
        gateway_provision_rupees: economics.gateway_provision, fee_rate: economics.fee_rate,
        promotion_snapshot: inclusive.promotion || {}, allocation: orderItems, shipment_allocation: economics.parcels,
        logistics_reserve_rupees: economics.host_logistics_reserve,
        artist_payout_rupees: money(artistPayout - economics.artist_packing_payout), mentor_payout_rupees: mentor,
        host_profit_rupees: money(totalAmount - otherCosts - artistPayout - mentor - lab - economics.courier_quote - economics.gateway_provision),
      };
      frozenSnapshot.parcel_accounts = freezeParcelAccounts(shipmentRows, orderItems, frozenSnapshot);
      if (money(frozenSnapshot.host_profit_rupees - economics.host_logistics_reserve) < 0) throw new Error('Delivered order margin needs Host review.');
    }
    const razorpayOrder = await createRazorpayOrder({ keyId, keySecret, amountPaise, merchantRef, ids, artworkPrice, shippingAmount, insuredPackingAmount });
    orderRow.razorpay_order_id = razorpayOrder.id;
    if (frozenSnapshot) {
      const { error } = await supabase.rpc('save_inclusive_checkout', { p_order: orderRow, p_shipments: shipmentRows, p_snapshot: frozenSnapshot, p_quote: deliveredQuote?.id || null });
      if (error) throw error;
    } else {
      const { data: savedOrder, error: insertError } = await supabase.from('orders').insert(orderRow).select('id').single();
      if (insertError) throw new Error(`Razorpay order was created, but Artiste™ could not save the pending order: ${insertError.message}. Please do not retry payment; contact support with reference ${merchantRef}.`);
      const rowsToInsert = shipmentRows.map((row) => ({ ...row, order_id: savedOrder.id }));
      const { error: shipmentsError } = await supabase.from('order_shipments').insert(rowsToInsert);
      if (shipmentsError) {
        await supabase.from('orders').update({ status: 'Setup failed', shipment_status: 'Needs owner review', shipment_note: `Dispatch records could not be saved: ${shipmentsError.message}` }).eq('id', savedOrder.id);
        throw new Error(`Artiste™ saved the order but could not prepare its dispatch records (${merchantRef}). Contact support before paying.`);
      }
    }

    return NextResponse.json({
      orderId: razorpayOrder.id,
      amount: amountPaise,
      currency: 'INR',
      keyId,
      artworkPrice,
      shippingAmount,
      totalAmount,
      shipmentCount: shipmentRows.length,
    });
  } catch (error) {
    console.error('Create payment order failed:', error.message);
    return NextResponse.json({ error: error.message || 'Could not create payment order.' }, { status: 400 });
  }
}
