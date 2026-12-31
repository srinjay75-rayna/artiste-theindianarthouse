import { isAdminRequest } from '@/lib/admin-auth';
import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { calculatePhotographySizePricing, calculateSovereignPhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { PHOTOGRAPHY_SIZE_OPTIONS, photographyGrade } from '@/lib/photography-pricing';
import { applyConfiguredPhotographyRetail, effectiveDiscountSettings, effectiveHostProfitOverrides, isDiscountCurrentlyActive, isPhotographyGradePurchasable } from '@/lib/photography-commerce';
import { calculatePaintingDiscountedPrice, effectivePaintingDiscountSettings } from '@/lib/painting-commerce';
import { applyCuratedBundleDiscounts, getBundleOfferProgress, isBundleRuleActive, serializeActiveBundleOffer } from '@/lib/bundle-discounts';
import { applyHostCoupon } from '@/lib/coupon-discounts';
import { calculateMasterGradationPrice, sanitiseMasterGradationMatrix, resolveMasterSizeVariant } from '@/lib/photography-master-gradation';
import { validatePaintingPresentationOptions } from '@/lib/artist-presentation';
import { ART_O_ADDA_NAME, artOAddaOptionPrice, artOAddaSizeKey, internationalExportPrice } from '@/lib/art-o-adda';

import { loadHostOffer, priceHostOffer } from '@/lib/host-offers';
import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';
import { priceInclusiveUnit } from '@/lib/inclusive-domestic-quote';
import { aggregatePackage, groupPaintingsByPickup } from '@/lib/shiprocket';
import { calculatePainterShipmentParcel, calculatePhotographyShipmentParcel } from '@/lib/shipping-parcel-resolution';
import { fitPhotographWithinSizeCap } from '@/lib/photography-ratio';
import { photographyPartnerForGrade } from '@/lib/photography-partners';
import { expandArtOAddaDimensions } from '@/lib/art-o-adda';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

export async function GET() {
  try {
    const supabase = requireServiceRole();
    const { data, error } = await supabase.from('curated_bundle_discounts')
      .select('id,name,category,minimum_quantity,discount_percent,enabled,starts_at,ends_at,artwork_ids,availability_mode,created_at')
      .eq('enabled', true)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const now = new Date();
    const offers = (data || [])
      .filter((rule) => isBundleRuleActive(rule, now))
      .map(serializeActiveBundleOffer);
    let hostOffers = [];
    if (inclusiveCheckoutConfig().active) {
      const result = await supabase.from('host_collaborative_offers').select('id,name,offer_type,discount_percent,discount_rupees,same_artist_and_pickup_only,buy_quantity,reward_quantity,qualifying_artwork_ids,reward_artwork_ids,allow_stacking,starts_at,ends_at,maximum_redemptions,redeemed_count').eq('enabled', true);
      if (result.error) throw result.error;
      hostOffers = (result.data || []).filter((offer) =>
        (!offer.starts_at || now >= new Date(offer.starts_at)) &&
        (!offer.ends_at || now <= new Date(offer.ends_at)) &&
        (offer.maximum_redemptions == null || Number(offer.redeemed_count) < Number(offer.maximum_redemptions)));
    }
    return NextResponse.json({ offers, hostOffers, shipping_included: inclusiveCheckoutConfig().active, server_time: now.toISOString() }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Public bundle offer load failed:', error.message);
    return NextResponse.json({ offers: [], error: 'Current curatorial offers are temporarily unavailable.' }, { status: 200, headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const requested = Array.isArray(body.items) ? body.items : [];
    const ids = [...new Set(requested.map((item) => String(item.paintingId || item.id || '').trim()))];
    if (!ids.length || ids.length > 20 || ids.some((id) => !/^[0-9a-f-]{20,40}$/i.test(id))) {
      return NextResponse.json({ error: 'Cart items are invalid.' }, { status: 400 });
    }
    if (ids.length !== requested.length || requested.some(item => !Number.isSafeInteger(Number(item.quantity ?? 1)) || Number(item.quantity ?? 1) < 1)
      || requested.reduce((sum, item) => sum + Number(item.quantity ?? 1), 0) > 20) {
      throw new Error('Choose up to 20 items with one selection per artwork.');
    }
    const requestMap = new Map(requested.map((item) => [String(item.paintingId || item.id || '').trim(), item]));
    const isInternational = String(body.destinationCountry || 'IN').trim().toUpperCase() !== 'IN';
    const config = inclusiveCheckoutConfig();
    const exportBasis = body.action === 'export_basis';
    if (exportBasis && (!(await isAdminRequest(request)) || isInternational)) {
      return NextResponse.json({ error: 'Host authorisation and Indian pricing are required.' }, { status: 403 });
    }
    const inclusiveActive = config.active && !exportBasis;
    const unframedPhotoFormats = new Set(['', 'only_print', 'gallery_wrap', 'rolled', 'unframed', 'unframed_rolled']);
    const supabase = requireServiceRole();
    const [{ data: paintings, error: paintingsError }, { data: global, error: globalError }, { data: bundles, error: bundlesError }] = await Promise.all([
      supabase.from('paintings').select('id,title,price,is_approved,is_sold,stock_quantity,artist_id,category,artist_fee_grade_1,grade_1_artist_fee,host_profit_markup_pct,presentation_options,framed_status,delivery_format,delivery_format_other,dimensions,artwork_width_in,artwork_height_in,artwork_width_cm,artwork_height_cm,weight_kg,length_cm,breadth_cm,height_cm,photo_aspect_ratio').in('id', ids),
      supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('curated_bundle_discounts').select('*').eq('enabled', true),
    ]);
    if (paintingsError) throw paintingsError;
    if (globalError) throw globalError;
    if (bundlesError) throw bundlesError;
    if (!paintings || paintings.length !== ids.length) return NextResponse.json({ error: 'One or more artworks are unavailable.' }, { status: 409 });

    const artistIds = [...new Set(paintings.map((painting) => painting.artist_id).filter(Boolean))];
    const [{ data: artists, error: artistsError }, { data: photoSettings, error: photoSettingsError }, { data: paintingSettings, error: paintingSettingsError }] = await Promise.all([
      artistIds.length ? supabase.from('artists').select('id,creator_role,is_approved,grade_1_artist_fee,experience_years_15_plus,commission_rate,is_founding_artist,organization_name,organization_commission_rate,pickup_pincode,pickup_location').in('id', artistIds) : Promise.resolve({ data: [], error: null }),
      supabase.from('photography_artwork_settings').select('*').in('painting_id', ids),
      supabase.from('painting_discount_settings').select('*').in('painting_id', ids),
    ]);
    if (artistsError) throw artistsError;
    if (photoSettingsError) throw photoSettingsError;
    if (paintingSettingsError) throw paintingSettingsError;
    const artistMap = new Map((artists || []).map((artist) => [String(artist.id), artist]));
    const photoMap = new Map((photoSettings || []).map((row) => [String(row.painting_id), row]));
    const paintingMap = new Map((paintingSettings || []).map((row) => [String(row.painting_id), row]));
    const enriched = paintings.map((painting) => {
      if (!painting.is_approved || painting.is_sold || Number(painting.stock_quantity || 0) <= 0) {
        throw new Error(`“${painting.title || 'An artwork'}” is no longer available.`);
      }
      const artist = artistMap.get(String(painting.artist_id || ''));
      if (!artist || !artist.is_approved) throw new Error(`The creator for “${painting.title || 'this artwork'}” is not currently approved.`);
      const isPhotographer = artist.creator_role === 'Photographer' && painting.category === 'Photography';
      const count = Number(requestMap.get(painting.id)?.quantity ?? 1);
      if (count > Number(painting.stock_quantity) || (isPhotographer && count !== 1)) throw new Error('The requested quantity is unavailable.');
      if (isPhotographer) {
        const requestItem = requestMap.get(String(painting.id)) || {};
        const grade = photographyGrade(requestItem.edition_grade || 1);
        const artwork = photoMap.get(String(painting.id)) || {};
        const settings = { global: global || {}, artwork };
        const substrateKey = String(requestItem.photography_substrate_key || '');
        if (!substrateKey && grade.grade <= 4) throw new Error(`The saved selection for “${painting.title}” is out of date. Return to the photograph, select its exact size and presentation again, then add it to your basket.`);
        const discount = effectiveDiscountSettings(settings);
        const active = isDiscountCurrentlyActive(discount);
        const fee = validateGradeOneArtistFee(artist.grade_1_artist_fee ?? painting.grade_1_artist_fee ?? painting.artist_fee_grade_1 ?? 1000, Boolean(artist.experience_years_15_plus));
        const sizeKey = String(requestMap.get(String(painting.id))?.edition_size_option || ({ 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48', 5: 'smaller' })[grade.grade]);
        let pricing;
        const presentationFormat = String(requestItem.photography_presentation_format || 'only_print');
        if (substrateKey) {
          const matrix = sanitiseMasterGradationMatrix(global?.photography_master_gradation_matrix);
          resolveMasterSizeVariant({ matrix, substrateKey, sizeKey, exactSizeLabel:requestItem.edition_size, grade:grade.grade });
          pricing = calculateMasterGradationPrice({ matrix, artistBaseFee:fee, substrateKey, sizeKey, formatKey:presentationFormat, discountPercent:active ? discount.percent : 0, experienceYears15Plus:Boolean(artist.experience_years_15_plus) });
          const retailPricing = isInternational ? { ...pricing, collector_price: internationalExportPrice(pricing.collector_price).inr, original_collector_price: internationalExportPrice(pricing.original_collector_price ?? pricing.collector_price).inr } : pricing;
          return { ...painting, category:'Photography', creator_role:'Photographer', price:retailPricing.collector_price, photographyPricing:retailPricing };
        }
        if (grade.grade === 5) {
          if (!global?.grade_5_prices_published) throw new Error('The Sovereign Edition price is yet to be announced by the Host.');
          if (!['smaller', 'large'].includes(sizeKey)) throw new Error('Choose a valid Sovereign Edition size.');
          pricing = applyConfiguredPhotographyRetail(calculateSovereignPhotographyPricing(fee, sizeKey, global, { discountPercent: active ? discount.percent : 0 }), settings, grade.grade, sizeKey, active ? discount.percent : 0);
        } else {
          if (!PHOTOGRAPHY_SIZE_OPTIONS.some((size) => size.key === sizeKey)) throw new Error('Choose an available print size.');
          pricing = applyConfiguredPhotographyRetail(calculatePhotographySizePricing(grade.grade, sizeKey, fee, { hostProfitOverrides: effectiveHostProfitOverrides(settings), discountPercent: active ? discount.percent : 0, packingCostsByGradeSize: global?.photography_packing_costs_by_grade_size || {} }), settings, grade.grade, sizeKey, active ? discount.percent : 0);
        }
        if (!pricing) throw new Error('The selected photography price is unavailable.');
        const retailPricing = isInternational ? { ...pricing, collector_price: internationalExportPrice(pricing.collector_price).inr, original_collector_price: internationalExportPrice(pricing.original_collector_price ?? pricing.collector_price).inr } : pricing;
        return { ...painting, category: 'Photography', creator_role: 'Photographer', price: retailPricing.collector_price, photographyPricing: retailPricing };
      }
      const requestItem = requestMap.get(String(painting.id)) || {};
      let selectedPresentation = null;
      let baseArtworkPrice = Number(painting.price);
      const isArtOAdda = artist.organization_name === ART_O_ADDA_NAME && painting.category !== 'Photography';
      if (isArtOAdda) {
        const optionKey = String(requestItem.art_o_adda_presentation_key || 'unframed');
        if (!['unframed','frame_1','frame_2','margin_2_frame_1'].includes(optionKey)) throw new Error(`Choose a valid Art O Adda presentation for “${painting.title}”.`);
        baseArtworkPrice += artOAddaOptionPrice(global?.art_o_adda_framing_rates, artOAddaSizeKey(painting), optionKey);
      }
      if (!isArtOAdda && painting.presentation_options && Array.isArray(painting.presentation_options.options) && painting.presentation_options.options.length) {
        const available = validatePaintingPresentationOptions(painting.presentation_options, { framed_status: painting.framed_status, delivery_format: painting.delivery_format, delivery_format_other: painting.delivery_format_other, price: painting.price });
        selectedPresentation = available.options.find((option) => option.key === String(requestItem.presentation_key || available.default_key));
        if (!selectedPresentation) throw new Error(`Choose an available presentation for “${painting.title}”.`);
        baseArtworkPrice = selectedPresentation.price;
      }
      const rate = isArtOAdda ? 0.30 : Number(artist.commission_rate ?? (artist.is_founding_artist ? 0.20 : 0.25));
      const settings = effectivePaintingDiscountSettings(global || {}, paintingMap.get(String(painting.id)) || {});
      const pricing = calculatePaintingDiscountedPrice(baseArtworkPrice, rate, settings, new Date(), painting.host_profit_markup_pct);
      let finalPricing = pricing;
      if (String(body.destinationCountry || 'IN').toUpperCase() !== 'IN') finalPricing = { ...pricing, collector_price: internationalExportPrice(pricing.collector_price).inr, original_price: internationalExportPrice(pricing.original_price).inr };
      return { ...painting, ...(selectedPresentation ? { framed_status: selectedPresentation.framed_status, delivery_format: selectedPresentation.delivery_format, delivery_format_other: selectedPresentation.delivery_format_other, presentation_key: selectedPresentation.key, presentation_label: selectedPresentation.label } : {}), ...(isArtOAdda ? { art_o_adda_presentation_key: String(requestItem.art_o_adda_presentation_key || 'unframed') } : {}), category: painting.category || 'Painting', creator_role: artist.creator_role || 'Painter', price: finalPricing.collector_price, paintingPricing: { ...finalPricing, platform_fee: finalPricing.platform_fee } };
    });

    const now = new Date();
    const activeBundleRules = (bundles || []).filter((rule) => isBundleRuleActive(rule, now));
    const bundleProgress = getBundleOfferProgress(enriched, activeBundleRules, now);
    const hostOffer = inclusiveActive ? await loadHostOffer(supabase, body.offerId) : null;
    let priced = applyCuratedBundleDiscounts(enriched, activeBundleRules, now, { enforceBundleOnly: false, hostOffer });
    let couponSummary = null;
    const couponCode = String(body.coupon_code || '').trim().toUpperCase();
    if (couponCode) {
      const { data: coupon, error: couponError } = await supabase.from('host_coupon_codes').select('*').ilike('code', couponCode).maybeSingle();
      if (couponError) throw couponError;
      if (!coupon) throw new Error('This coupon code was not recognised.');
      const applied = applyHostCoupon(priced, coupon, now, hostOffer);
      priced = applied.items;
      couponSummary = { code: applied.code, discount_amount: money(applied.discount), eligible_count: applied.eligible_count, discount_percent: Number(coupon.discount_percent || 0) };
    }
    const offerItems = [];
    const offerParcels = [];
    const result = {};
    let subtotal = 0;
    for (const item of priced) {
      const isPainting = item.category !== 'Photography' && item.creator_role !== 'Photographer';
      const artworkPrice = money(item.price);
      const packingCharge = isPainting ? money(item.presentation_options?.self_packing_cost || 0) : 0;
      let finalPrice = money(artworkPrice + packingCharge);
      if (inclusiveActive) {
        const selection = requestMap.get(item.id);
        const work = { ...item, price: finalPrice, artwork_price_excluding_packing: artworkPrice, self_packing_cost: packingCharge,
          pickup_pincode: artistMap.get(item.artist_id)?.pickup_pincode };
        if (isPainting) {
          if (item.art_o_adda_presentation_key) {
            const dimensions = expandArtOAddaDimensions(item, item.art_o_adda_presentation_key);
            Object.assign(work, { framed_status: dimensions.framed_status, delivery_format: dimensions.delivery_format,
              framed_outer_width_in: dimensions.framedOuterWidthIn, framed_outer_height_in: dimensions.framedOuterHeightIn });
            if (item.presentation_options?.pickup_origin === 'art_o_adda_studio') work.pickup_pincode = global.art_o_adda_studio_pickup?.pincode;
          }
          Object.assign(work, calculatePainterShipmentParcel(work));
        } else {
          const grade = photographyGrade(selection.edition_grade);
          if (grade.grade <= 4 && !selection.photography_substrate_key) throw new Error('Select the exact photography size and presentation again.');
          const variant = grade.grade === 5
            ? grade.sizes.find(size => size.key === selection.edition_size_option)
            : resolveMasterSizeVariant({ matrix: sanitiseMasterGradationMatrix(global.photography_master_gradation_matrix),
              substrateKey: selection.photography_substrate_key, sizeKey: selection.edition_size_option, exactSizeLabel: selection.edition_size, grade: grade.grade });
          if (!variant) throw new Error('Choose an available Sovereign Edition size.');
          const fitted = grade.grade === 5
            ? { width: variant.width_inches, height: variant.height_inches }
            : fitPhotographWithinSizeCap(item.photo_aspect_ratio, variant.width, variant.height) || variant;
          const parcel = calculatePhotographyShipmentParcel({ grade, widthIn: fitted.width, heightIn: fitted.height,
            presentationFormat: selection.photography_presentation_format, substrateKey: selection.photography_substrate_key });
          Object.assign(work, parcel, { weight_kg: parcel.weight, print_lab_managed: true, edition_grade: grade.grade,
            photography_presentation_format: selection.photography_presentation_format, edition_size_option: selection.edition_size_option,
            pickup_pincode: photographyPartnerForGrade(global, grade.grade).pincode });
        }
        const parcel = isPainting && !isInternational ? aggregatePackage([work]) : groupPaintingsByPickup([work])[0].package;
        const unit = await priceInclusiveUnit(supabase, work, parcel, config.feeRate,
          { market: isInternational ? 'international' : 'domestic', destinationGroup: isInternational ? 'GLOBAL' : 'IN' });
        if (!unit) throw new Error(isInternational ? 'The international parcel exceeds the available size tiers.' : 'Shiprocket could not confirm the national delivery price. Please retry.');
        finalPrice = unit.price.customer_total;
        if (hostOffer) {
          const artist = artistMap.get(item.artist_id);
          const quantity = Number(selection.quantity ?? 1);
          if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20 || quantity > Number(item.stock_quantity)) throw new Error('Offer quantity unavailable.');
          offerItems.push({ ...work, quantity, pickup_location: work.print_lab_managed ? 'print_lab' : artist.pickup_location,
            commission_rate: artist.organization_name === ART_O_ADDA_NAME ? .30 : artist.commission_rate,
            organization_commission_rate: artist.organization_name === ART_O_ADDA_NAME ? .15 : 0, is_founding_artist: artist.is_founding_artist });
          for (let i = 0; i < quantity; i++) offerParcels.push({ work_id: item.id, allowance_rupees: unit.allowance.allowance });
        }
      }
      const originalArtworkPrice = isPainting
        ? Number(item.paintingPricing?.original_price ?? item.paintingPricing?.collector_price ?? item.price)
        : Number(item.photographyPricing?.original_collector_price ?? item.photographyPricing?.collector_price ?? item.price);
      const basePrice = money(Number(originalArtworkPrice || 0) + packingCharge);
      result[String(item.id)] = {
        price: finalPrice,
        base_price: basePrice,
        artwork_price: artworkPrice,
        artwork_original_price: money(originalArtworkPrice),
        packing_charge: packingCharge,
        total_mrp: finalPrice,
        self_packing_cost: packingCharge,
        bundle_discount_amount: money(item.bundleDiscountAmount || 0),
        bundle_discount_percent: money(item.bundleDiscountPercent || 0),
        bundle_discount_name: item.bundleDiscountName || '',
        bundle_discount_offer_id: item.bundleDiscountRuleId || '',
        coupon_discount_amount: money(item.couponDiscountAmount || 0),
        coupon_code: item.couponCode || '',
        presentation_key: item.presentation_key || '',
        presentation_label: item.presentation_label || '',
        framed_status: item.framed_status || '',
        delivery_format: item.delivery_format || '',
      };
      subtotal += finalPrice * (inclusiveActive ? Number(requestMap.get(item.id)?.quantity ?? 1) : 1);
    }
    if (hostOffer) {
      const quote = priceHostOffer(hostOffer, offerItems, offerParcels, config.feeRate);
      subtotal = quote.captured_sale;
      for (const allocation of quote.allocations) {
        result[allocation.work_id].price = allocation.gross_allocation;
        result[allocation.work_id].total_mrp = allocation.gross_allocation;
      }
    }
    return NextResponse.json({ shipping_included: inclusiveActive, items: result, subtotal: money(subtotal), coupon: couponSummary, active_bundle_offers: activeBundleRules.map(serializeActiveBundleOffer), bundle_progress: bundleProgress }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not calculate current cart offers.' }, { status: 400, headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }
}
