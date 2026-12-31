import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { calculatePhotographyPricing, calculatePhotographySizePricing, calculateSovereignPhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { PHOTOGRAPHY_SIZE_OPTIONS } from '@/lib/photography-pricing';
import { GRADE_II_FRAME_FINISHES, GRADE_IV_FRAME_FINISHES } from '@/lib/photography-pricing';
import { photographyGrade } from '@/lib/photography-pricing';
import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';
import { calculateInclusiveUnit, loadInclusiveSlabs } from '@/lib/inclusive-slab-pricing';
import { quoteNationalSurfaceReserve } from '@/lib/national-delivery-allowance';
import { photographyPartnerForGrade } from '@/lib/photography-partners';
import { fitPhotographWithinSizeCap } from '@/lib/photography-ratio';
import { calculatePhotographyShipmentParcel } from '@/lib/shipping-parcel-resolution';
import { groupPaintingsByPickup } from '@/lib/shiprocket';
import { resolveMasterSizeVariant, sanitiseMasterGradationMatrix, publicMasterGradationCatalogue, publicFrameCatalogue } from '@/lib/photography-master-gradation';
import { cleanPublicArtworkCopy } from '@/lib/public-copy';
import {
  applyConfiguredPhotographyRetail,
  effectiveDiscountSettings,
  effectiveHostProfitOverrides,
  isDiscountCurrentlyActive,
  loadPhotographyCommerceSettings,
  publicReleaseSettings,
} from '@/lib/photography-commerce';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const paintingId = String(new URL(request.url).searchParams.get('paintingId') || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) {
      return NextResponse.json({ error: 'A valid photography artwork ID is required.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    const { data: painting, error } = await supabase.from('paintings')
      .select('id,artist_id,category,is_approved,artist_fee_grade_1,grade_1_artist_fee,photo_aspect_ratio,high_res_storage_path,master_storage_paths,host_profit_markup_pct')
      .eq('id', paintingId)
      .eq('category', 'Photography')
      .eq('is_approved', true)
      .maybeSingle();
    if (error) throw error;
    if (!painting) return NextResponse.json({ error: 'This photography edition is not available.' }, { status: 404 });

    let experienceYears15Plus = false;
    let artist = null;
    if (painting.artist_id) {
      const { data, error: artistError } = await supabase.from('artists')
        .select('id,experience_years_15_plus,grade_1_artist_fee')
        .eq('id', painting.artist_id)
        .maybeSingle();
      if (artistError) throw artistError;
      artist = data || null;
      experienceYears15Plus = Boolean(artist?.experience_years_15_plus);
    }
    const fee = validateGradeOneArtistFee(
      artist?.grade_1_artist_fee ?? painting.grade_1_artist_fee ?? painting.artist_fee_grade_1 ?? 1000,
      experienceYears15Plus,
    );
    const commerce = await loadPhotographyCommerceSettings(supabase, paintingId);
    const rawMasterPath = String(painting.high_res_storage_path || (Array.isArray(painting.master_storage_paths) ? painting.master_storage_paths[0] : '') || '').trim();
    const masterPath = rawMasterPath.replace(/^\/?artist-masters\//, '').replace(/^\//, '');
    let originalImageUrl = '';
    if (masterPath && !masterPath.split('/').some((segment) => segment === '..')) {
      const { data: signedMaster, error: signedMasterError } = await supabase.storage.from('artist-masters').createSignedUrl(masterPath, 60 * 60);
      if (signedMasterError) console.warn('Could not create a photography preview URL for the original master:', signedMasterError.message);
      else originalImageUrl = signedMaster?.signedUrl || '';
    }
    const discount = effectiveDiscountSettings(commerce);
    const discountActive = isDiscountCurrentlyActive(discount);
    const pricing = calculatePhotographyPricing(fee, {
      hostProfitOverrides: effectiveHostProfitOverrides(commerce),
      discountPercent: discountActive ? discount.percent : 0,
      packingCostsByGradeSize: commerce.global?.photography_packing_costs_by_grade_size || {},
    });
    const release = publicReleaseSettings(commerce);
    const masterMatrix = publicMasterGradationCatalogue({
      matrix: commerce.global?.photography_master_gradation_matrix,
      profit: commerce.global?.photography_profit_engine,
      artistBaseFee: fee,
      experienceYears15Plus,
      discountPercent: discountActive ? discount.percent : 0,
      hostProfitMarkupPercent: painting.host_profit_markup_pct,
    });
    const config = inclusiveCheckoutConfig();
    let domesticSlabs = [];
    if (config.active) {
      const pickupPincode = photographyPartnerForGrade(commerce.global, 1).pincode;
      const slabs = await loadInclusiveSlabs(supabase, 'domestic', 'IN');
      domesticSlabs = slabs;
      const matrix = sanitiseMasterGradationMatrix(commerce.global.photography_master_gradation_matrix);
      for (const substrate of masterMatrix) for (const size of substrate.sizes) for (const format of size.formats) {
        if (!format.available) continue;
        format.delivered_prices = {};
        for (const label of size.variants) {
          const variant = resolveMasterSizeVariant({ matrix, substrateKey: substrate.key, sizeKey: size.key, exactSizeLabel: label, grade: substrate.grade });
          const fitted = fitPhotographWithinSizeCap(painting.photo_aspect_ratio, variant.width, variant.height) || variant;
          const box = calculatePhotographyShipmentParcel({ grade: photographyGrade(substrate.grade), widthIn: fitted.width, heightIn: fitted.height, presentationFormat: format.key, substrateKey: substrate.key });
          const item = { ...box, id: painting.id, category: 'Photography', weight_kg: box.weight, pickup_pincode: pickupPincode, print_lab_managed: true,
            edition_grade: substrate.grade, price: format.collector_price, artwork_price_excluding_packing: format.collector_price };
          const parcel = groupPaintingsByPickup([item])[0].package;
          const base = calculateInclusiveUnit(item, parcel, slabs);
          if (base.quote_required) continue;
          const reserve = await quoteNationalSurfaceReserve(pickupPincode, parcel);
          const priced = calculateInclusiveUnit(item, parcel, slabs.map(slab => slab.id === base.slab_id
            ? { ...slab, courier_buffer_rupees: reserve } : slab));
          format.delivered_prices[label] = Number(priced.final_mrp_rupees);
        }
      }
    }
    const safeMasterMatrix = masterMatrix.map((row) => ({ ...row, name: cleanPublicArtworkCopy(row.name), specs: cleanPublicArtworkCopy(row.specs), framing_specs: cleanPublicArtworkCopy(row.framing_specs), description: cleanPublicArtworkCopy(row.description) }));
    const cleanPublicConfig = (value) => {
      if (typeof value === 'string') return cleanPublicArtworkCopy(value);
      if (Array.isArray(value)) return value.map(cleanPublicConfig);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cleanPublicConfig(entry)]));
      return value;
    };
    const safeGradeConfig = cleanPublicConfig(commerce.global?.photography_grade_config || null);
    const frameCatalogue = publicFrameCatalogue(commerce.global?.photography_frame_catalogue);
    const masterFrameCatalogue = {
      standard: (frameCatalogue.standard || []).map((row) => ({ ...row, name: cleanPublicArtworkCopy(row.name) })),
      floating_canvas: (frameCatalogue.floating_canvas || []).map((row) => ({ ...row, name: cleanPublicArtworkCopy(row.name) })),
    };
    const sizePrices = [1, 2, 3, 4].map((grade) => ({ grade, sizes: PHOTOGRAPHY_SIZE_OPTIONS.map((size) => {
      const settings = { global: commerce.global || {}, artwork: commerce.artwork || {} };
      const row = applyConfiguredPhotographyRetail(calculatePhotographySizePricing(grade, size.key, fee, { hostProfitOverrides: effectiveHostProfitOverrides(commerce), discountPercent: discountActive ? discount.percent : 0, packingCostsByGradeSize: commerce.global?.photography_packing_costs_by_grade_size || {} }), settings, grade, size.key, discountActive ? discount.percent : 0);
      const configured = commerce.global?.photography_grade_config?.grades?.find((entry) => Number(entry.grade) === grade);
      const configuredSize = configured?.sizes?.find((entry) => entry.key === size.key);
      return { key: size.key, size: cleanPublicArtworkCopy(configuredSize?.size || size.size), width_inches: size.width_inches, height_inches: size.height_inches, collector_price: row.collector_price, original_price: row.original_collector_price, discount_percent: row.discount_percent, discount_active: row.discount_amount > 0 };
    }) }));
    const prices = pricing.map((row) => ({
      grade: row.grade,
      collector_price: row.collector_price,
      original_price: row.original_collector_price,
      discount_percent: discountActive ? row.discount_percent : 0,
      discount_active: discountActive && row.discount_amount > 0,
    }));
    const grade5PricesPublished = Boolean(commerce.global?.grade_5_prices_published);
    const sovereignPrice = async (sizeKey) => {
      if (!grade5PricesPublished) return null;
      try {
        const base = calculateSovereignPhotographyPricing(fee, sizeKey, commerce.global, { discountPercent: discountActive ? discount.percent : 0 });
        const row = applyConfiguredPhotographyRetail(base, commerce, 5, sizeKey, discountActive ? discount.percent : 0);
        if (!row) return null;
        if (!config.active) return { collector_price: row.collector_price, original_price: row.original_collector_price, discount_percent: row.discount_percent, discount_active: row.discount_amount > 0 };
        const sovereign = photographyGrade(5);
        const parcel = sovereign.package;
        const item = { id: painting.id, category: 'Photography', print_lab_managed: true, price: row.collector_price,
          artwork_price_excluding_packing: row.collector_price, photographyPricing: row };
        const unreserved = calculateInclusiveUnit(item, parcel, domesticSlabs);
        if (unreserved.quote_required) return null;
        const reserve = await quoteNationalSurfaceReserve(photographyPartnerForGrade(commerce.global, 5).pincode, parcel);
        const pricedSlabs = domesticSlabs.map(slab => slab.id === unreserved.slab_id
          ? { ...slab, courier_buffer_rupees: reserve } : slab);
        const current = calculateInclusiveUnit(item, parcel, pricedSlabs);
        const original = row.discount_amount > 0
          ? calculateInclusiveUnit({ ...item, price: row.original_collector_price,
            artwork_price_excluding_packing: row.original_collector_price }, parcel, pricedSlabs)
          : current;
        return { collector_price: Number(current.final_mrp_rupees), original_price: Number(original.final_mrp_rupees),
          discount_percent: row.discount_percent, discount_active: row.discount_amount > 0 };
      } catch (priceError) {
        console.error('Sovereign grade price configuration is invalid:', priceError.message);
        return null;
      }
    };
    const grade5Finishes = Array.isArray(commerce.global?.grade_5_frame_finishes)
      ? commerce.global.grade_5_frame_finishes.filter((item) => item && /^[a-z0-9_-]{1,60}$/i.test(String(item.id || '')) && String(item.name || '').trim() && /^#[0-9a-f]{6}$/i.test(String(item.color || ''))).map((item) => ({ id: String(item.id), name: cleanPublicArtworkCopy(String(item.name).slice(0, 80)), color: String(item.color), ...( /^#[0-9a-f]{6}$/i.test(String(item.innerLip || '')) ? { innerLip: String(item.innerLip) } : {}) }))
      : [];
    return NextResponse.json({
      shipping_included: config.active,
      prices,
      original_image_url: originalImageUrl,
      photo_aspect_ratio: String(painting.photo_aspect_ratio || ''),
      size_prices: sizePrices,
      size_options: PHOTOGRAPHY_SIZE_OPTIONS,
      grade5_prices: { smaller: await sovereignPrice('smaller'), large: await sovereignPrice('large') },
      grade5_prices_published: grade5PricesPublished,
      grade5_unlocked: Boolean(commerce.global?.grade_5_unlocked),
      grade_config: safeGradeConfig,
      master_matrix: safeMasterMatrix,
      frame_catalogue: masterFrameCatalogue,
      grade5_frame_finishes: grade5Finishes,
      grade5_material_note: cleanPublicArtworkCopy(String(commerce.global?.grade_5_material_note || '').slice(0, 1200)),
      grade2_frame_finishes: GRADE_II_FRAME_FINISHES,
      grade4_frame_finishes: GRADE_IV_FRAME_FINISHES,
      discount_active: discountActive,
      discount_percent: discountActive ? discount.percent : 0,
      ...release,
      edition_release_note: cleanPublicArtworkCopy(release.edition_release_note),
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Photography price calculation failed:', error.message);
    return NextResponse.json({ error: 'Photography edition prices are temporarily unavailable.' }, { status: 500 });
  }
}
