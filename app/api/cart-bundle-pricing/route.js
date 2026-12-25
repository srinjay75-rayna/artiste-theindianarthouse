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
    return NextResponse.json({ offers, server_time: now.toISOString() }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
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
    const requestMap = new Map(requested.map((item) => [String(item.paintingId || item.id || '').trim(), item]));
    const isInternational = String(body.destinationCountry || 'IN').trim().toUpperCase() !== 'IN';
    const unframedPhotoFormats = new Set(['', 'only_print', 'gallery_wrap', 'rolled', 'unframed', 'unframed_rolled']);
    const supabase = requireServiceRole();
    const [{ data: paintings, error: paintingsError }, { data: global, error: globalError }, { data: bundles, error: bundlesError }] = await Promise.all([
      supabase.from('paintings').select('id,title,price,is_approved,is_sold,stock_quantity,artist_id,category,artist_fee_grade_1,grade_1_artist_fee,host_profit_markup_pct,presentation_options,framed_status,delivery_format,delivery_format_other').in('id', ids),
      supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('curated_bundle_discounts').select('*').eq('enabled', true),
    ]);
    if (paintingsError) throw paintingsError;
    if (globalError) throw globalError;
    if (bundlesError) throw bundlesError;
    if (!paintings || paintings.length !== ids.length) return NextResponse.json({ error: 'One or more artworks are unavailable.' }, { status: 409 });

    const artistIds = [...new Set(paintings.map((painting) => painting.artist_id).filter(Boolean))];
    const [{ data: artists, error: artistsError }, { data: photoSettings, error: photoSettingsError }, { data: paintingSettings, error: paintingSettingsError }] = await Promise.all([
      artistIds.length ? supabase.from('artists').select('id,creator_role,is_approved,grade_1_artist_fee,experience_years_15_plus,commission_rate,is_founding_artist,organization_name').in('id', artistIds) : Promise.resolve({ data: [], error: null }),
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
        if (isInternational && !unframedPhotoFormats.has(presentationFormat)) throw new Error(`International checkout is available for unframed / rolled Fine-Art Photography prints only. The selected framed format for “${painting.title}” must be changed to Only Print or Gallery Wrap.`);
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
        if (isInternational && optionKey !== 'unframed') throw new Error('International checkout is available for unframed / rolled original paintings only. Please choose Unframed.');
        if (!['unframed','frame_1','frame_2','margin_2_frame_1'].includes(optionKey)) throw new Error(`Choose a valid Art O Adda presentation for “${painting.title}”.`);
        baseArtworkPrice += artOAddaOptionPrice(global?.art_o_adda_framing_rates, artOAddaSizeKey(painting), optionKey);
      }
      if (!isArtOAdda && isInternational && String(requestItem.presentation_key || '').toLowerCase() && !['unframed', 'rolled', 'unframed_rolled'].includes(String(requestItem.presentation_key || '').toLowerCase())) throw new Error('International checkout is available for unframed / rolled original paintings only. Please choose an Unframed presentation.');
      if (!isArtOAdda && isInternational && String(painting.framed_status || '').toLowerCase() === 'framed') throw new Error('International checkout is available for unframed / rolled original paintings only. Framed works ship domestically only.');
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
    let priced = applyCuratedBundleDiscounts(enriched, activeBundleRules, now, { enforceBundleOnly: false });
    let couponSummary = null;
    const couponCode = String(body.coupon_code || '').trim().toUpperCase();
    if (couponCode) {
      const { data: coupon, error: couponError } = await supabase.from('host_coupon_codes').select('*').ilike('code', couponCode).maybeSingle();
      if (couponError) throw couponError;
      if (!coupon) throw new Error('This coupon code was not recognised.');
      const applied = applyHostCoupon(priced, coupon, now);
      priced = applied.items;
      couponSummary = { code: applied.code, discount_amount: money(applied.discount), eligible_count: applied.eligible_count, discount_percent: Number(coupon.discount_percent || 0) };
    }
    const result = {};
    let subtotal = 0;
    for (const item of priced) {
      const isPainting = item.category !== 'Photography' && item.creator_role !== 'Photographer';
      const artworkPrice = money(item.price);
      const packingCharge = isPainting ? money(item.presentation_options?.self_packing_cost || 0) : 0;
      const finalPrice = money(artworkPrice + packingCharge);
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
      subtotal += finalPrice;
    }
    return NextResponse.json({ items: result, subtotal: money(subtotal), coupon: couponSummary, active_bundle_offers: activeBundleRules.map(serializeActiveBundleOffer), bundle_progress: bundleProgress }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not calculate current cart offers.' }, { status: 400, headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }
}
