import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { ensureShiprocketPickupLocation, getCourierRatesByPickup, groupPaintingsByPickup } from '@/lib/shiprocket';
import { photographyPartnerForGrade, validatePhotographyPartner } from '@/lib/photography-partners';
import { calculatePartnerPackingCharge, calculateSelfPackingRecovery, requiresManualPartnerPackingQuote } from '@/lib/packing';
import { getUserFromRequest } from '@/lib/auth-server';
import { PHOTOGRAPHY_SIZE_OPTIONS, photographyGrade } from '@/lib/photography-pricing';
import { calculatePhotographySizePricing, calculateSovereignPhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { applyConfiguredPhotographyRetail, effectiveDiscountSettings, effectiveHostProfitOverrides, isDiscountCurrentlyActive, isPhotographyGradePurchasable } from '@/lib/photography-commerce';
import { calculateMasterGradationPrice, sanitiseMasterGradationMatrix } from '@/lib/photography-master-gradation';
import { enforceRateLimit, rateLimitJsonResponse, readJsonBody } from '@/lib/request-guard';
import { validatePaintingPresentationOptions } from '@/lib/artist-presentation';

export const runtime = 'nodejs';

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'customer' });
    const rate = await enforceRateLimit(request, { scope: `shipping-rates:${user.id}`, limit: 24, windowSeconds: 5 * 60 });
    if (!rate.allowed) return rateLimitJsonResponse(NextResponse, rate, 'You have requested delivery quotes too frequently. Please try again in a few minutes.');
    const body = await readJsonBody(request, 16 * 1024);
    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 21) : [];
    const ids = [...new Set(rawItems.map((item) => String(item?.paintingId || item?.id || '').trim()))];
    const gradeById = new Map(rawItems.map((item) => [String(item?.paintingId || item?.id || '').trim(), Number(item?.edition_grade || 1)]));
    const sizeById = new Map(rawItems.map((item) => [String(item?.paintingId || item?.id || '').trim(), String(item?.edition_size_option || '')]));
    const exactSizeById = new Map(rawItems.map((item) => [String(item?.paintingId || item?.id || '').trim(), String(item?.edition_size || '')]));
    const substrateById = new Map(rawItems.map((item) => [String(item?.paintingId || item?.id || '').trim(), String(item?.photography_substrate_key || '')]));
    const formatById = new Map(rawItems.map((item) => [String(item?.paintingId || item?.id || '').trim(), String(item?.photography_presentation_format || '')]));
    const presentationKeyById = new Map(rawItems.map((item) => [String(item?.paintingId || item?.id || '').trim(), String(item?.presentation_key || '').trim().toLowerCase()]));
    const deliveryPincode = String(body.deliveryPincode || '').trim();
    const deliveryCity = String(body.deliveryCity || '').trim();
    const deliveryState = String(body.deliveryState || '').trim();
    if (!ids.length || ids.length > 20 || ids.some((id) => !/^[0-9a-f-]{20,40}$/i.test(id))) return NextResponse.json({ error: 'Your cart is empty or contains an invalid artwork.' }, { status: 400 });
    if (!/^\d{6}$/.test(deliveryPincode)) return NextResponse.json({ error: 'Enter a valid 6-digit delivery PIN code.' }, { status: 400 });

    const supabase = requireServiceRole();
    const { data: paintings, error } = await supabase.from('paintings')
      .select('id,title,price,weight_kg,length_cm,breadth_cm,height_cm,artist_id,artist_name,category,artist_fee_grade_1,grade_1_artist_fee,print_lab_managed,is_sold,is_approved,stock_quantity,delivery_format,delivery_format_other,packing_mode,self_packing_cost,host_profit_markup_pct,presentation_options')
      .in('id', ids).eq('is_sold', false).eq('is_approved', true).gt('stock_quantity', 0);
    if (error) throw error;
    if (!paintings || paintings.length !== ids.length) return NextResponse.json({ error: 'One or more artworks are sold or no longer available.' }, { status: 409 });

    const artistIds = [...new Set(paintings.map((painting) => painting.artist_id).filter(Boolean))];
    const [{ data: artists, error: artistError }, { data: accounts, error: accountError }, { data: legacyOrigins, error: originError }] = await Promise.all([
      artistIds.length ? supabase.from('artists').select('id,artist_name,creator_role,is_approved,pickup_pincode,pickup_location,city,state,experience_years_15_plus,grade_1_artist_fee').in('id', artistIds) : Promise.resolve({ data: [], error: null }),
      artistIds.length ? supabase.from('artist_payout_accounts').select('artist_id,verified_at').in('artist_id', artistIds) : Promise.resolve({ data: [], error: null }),
      supabase.from('painting_shipping_origins').select('painting_id,pickup_pincode,pickup_location').in('painting_id', ids),
    ]);
    if (artistError) throw artistError;
    if (accountError) throw accountError;
    if (originError) throw originError;
    const artistMap = new Map((artists || []).map((artist) => [artist.id, artist]));
    const accountMap = new Map((accounts || []).map((account) => [account.artist_id, account]));
    const originMap = new Map((legacyOrigins || []).map((origin) => [origin.painting_id, origin]));
    const photographyPaintingIds = paintings
      .filter((painting) => artistMap.get(painting.artist_id)?.creator_role === 'Photographer' && painting.category === 'Photography')
      .map((painting) => painting.id);
    let globalCommerce = null;
    let artworkCommerceMap = new Map();
    if (photographyPaintingIds.length) {
      const [{ data: globalRow, error: globalError }, { data: artworkRows, error: artworkSettingsError }] = await Promise.all([
        supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('photography_artwork_settings').select('*').in('painting_id', photographyPaintingIds),
      ]);
      if (globalError) throw globalError;
      if (artworkSettingsError) throw artworkSettingsError;
      globalCommerce = globalRow || {};
      artworkCommerceMap = new Map((artworkRows || []).map((row) => [String(row.painting_id), row]));
    }

    const enriched = await Promise.all(paintings.map(async (painting) => {
      const parsedWeight = painting.weight_kg === null || painting.weight_kg === undefined || painting.weight_kg === '' ? NaN : Number(painting.weight_kg);
      const actualWeight = Number.isFinite(parsedWeight) && parsedWeight > 0 ? parsedWeight : 0.5;
      if (painting.artist_id) {
        const artist = artistMap.get(painting.artist_id);
        if (!artist?.is_approved) throw new Error(`The Artist profile for “${painting.title}” is not approved.`);
        if (!accountMap.get(painting.artist_id)?.verified_at) throw new Error(`The Artist “${artist.artist_name}” must complete verified payout details before checkout.`);
        const isPhotographerPrint = artist.creator_role === 'Photographer' && painting.category === 'Photography';
        if (isPhotographerPrint) {
          const grade = photographyGrade(gradeById.get(String(painting.id)));
          const gradeOneFee = validateGradeOneArtistFee(artist.grade_1_artist_fee ?? painting.grade_1_artist_fee ?? painting.artist_fee_grade_1 ?? 1000, Boolean(artist.experience_years_15_plus));
          const artworkSettings = artworkCommerceMap.get(String(painting.id)) || {};
          const commerceSettings = { global: globalCommerce || {}, artwork: artworkSettings };
          const substrateKey = substrateById.get(String(painting.id)) || '';
          const discount = effectiveDiscountSettings(commerceSettings);
          const activeDiscountPercent = isDiscountCurrentlyActive(discount) ? discount.percent : 0;
          const sizeOption = sizeById.get(String(painting.id)) || (grade.grade === 5 ? 'smaller' : ({ 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' })[grade.grade]);
          let photographyPrice = null;
          let selectedPackage = null;
          if (substrateKey) {
            const matrix = sanitiseMasterGradationMatrix(globalCommerce?.photography_master_gradation_matrix);
            const masterSize = matrix.find((row) => row.key === substrateKey)?.sizes?.find((row) => row.key === sizeOption);
            if (!masterSize) throw new Error('Choose an available photography size.');
            photographyPrice = calculateMasterGradationPrice({ matrix, profit:globalCommerce?.photography_profit_engine, artistBaseFee:gradeOneFee, substrateKey, sizeKey:sizeOption, formatKey:formatById.get(String(painting.id)) || 'only_print', discountPercent:activeDiscountPercent, experienceYears15Plus:Boolean(artist.experience_years_15_plus), hostProfitMarkupPercent:painting.host_profit_markup_pct });
            const exactLabel = exactSizeById.get(String(painting.id)) || masterSize.variants?.[0] || masterSize.label;
            const dimensions = exactLabel.match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/i);
            if (!dimensions) throw new Error('Choose exact artwork dimensions before calculating courier rates.');
            const width = Number(dimensions[1]); const height = Number(dimensions[2]);
            const canvas = substrateKey === 'grade_2_canvas';
            const basePackageGrade = substrateKey === 'grade_2_canvas' ? 3 : (grade.grade === 3 ? 2 : grade.grade);
            const packageGrade = photographyGrade(basePackageGrade);
            const baseAreaByGrade = { 1:12*18, 2:16*24, 3:24*36, 4:36*48 };
            const baseArea = baseAreaByGrade[basePackageGrade] || 12*18;
            const formatKey = formatById.get(String(painting.id)) || 'only_print';
            const framed = ['print_1_frame','margin_2_frame','floating_frame'].includes(formatKey);
            selectedPackage = { ...packageGrade.package, weight:Math.max(1, Math.round(packageGrade.package.weight * Math.sqrt((width*height)/baseArea) * 1000)/1000), length_cm:Math.ceil(Math.max(width,height)*2.54 + (framed ? 18 : (canvas ? 10 : 8))), breadth_cm:Math.ceil(Math.min(width,height)*2.54 + (framed ? 18 : (canvas ? 10 : 8))) };
          } else {
            if (!isPhotographyGradePurchasable(commerceSettings, grade.grade)) {
              throw new Error(`This artwork is currently released only in ${(artworkSettings.edition_release_mode_v23 ?? artworkSettings.edition_release_mode) === 'sovereign_single' ? 'Grade V' : 'Grade IV and Grade V'} formats.`);
            }
            if (grade.grade === 5) {
              if (!globalCommerce?.grade_5_prices_published) throw new Error('The Sovereign Edition price is yet to be announced by the Host.');
              if (!['smaller', 'large'].includes(sizeOption)) throw new Error('Choose a valid Sovereign Edition size.');
              photographyPrice = applyConfiguredPhotographyRetail(calculateSovereignPhotographyPricing(gradeOneFee, sizeOption, globalCommerce, { discountPercent: activeDiscountPercent }), commerceSettings, grade.grade, sizeOption, activeDiscountPercent);
              selectedPackage = grade.package;
            } else {
              if (!PHOTOGRAPHY_SIZE_OPTIONS.some((size) => size.key === sizeOption)) throw new Error('Choose an available photography print size.');
              photographyPrice = applyConfiguredPhotographyRetail(calculatePhotographySizePricing(grade.grade, sizeOption, gradeOneFee, {
                hostProfitOverrides: effectiveHostProfitOverrides(commerceSettings),
                discountPercent: activeDiscountPercent,
                packingCostsByGradeSize: globalCommerce?.photography_packing_costs_by_grade_size || {},
              }), commerceSettings, grade.grade, sizeOption, activeDiscountPercent);
              const selectedSize = PHOTOGRAPHY_SIZE_OPTIONS.find((size) => size.key === sizeOption);
              const baseArea = ({ 1: 12 * 18, 2: 16 * 24, 3: 24 * 36, 4: 36 * 48 })[grade.grade];
              const framed = grade.grade === 2 || grade.grade === 4;
              selectedPackage = { ...grade.package, weight: Math.max(1, Math.round(grade.package.weight * Math.sqrt((selectedSize.width_inches * selectedSize.height_inches) / baseArea) * 1000) / 1000), length_cm: Math.ceil(Math.max(selectedSize.width_inches, selectedSize.height_inches) * 2.54 + (framed ? 18 : 8)), breadth_cm: Math.ceil(Math.min(selectedSize.width_inches, selectedSize.height_inches) * 2.54 + (framed ? 18 : 8)) };
            }
          }
          if (!photographyPrice) throw new Error(`The Photographer has not configured a valid price for “${painting.title}”.`);
          const partner = validatePhotographyPartner(photographyPartnerForGrade(globalCommerce || {}, grade.grade));
          const pickup = await ensureShiprocketPickupLocation(partner);
          return {
            ...painting,
            price: photographyPrice.collector_price,
            print_lab_managed: true,
            weight_kg: selectedPackage.weight,
            length_cm: selectedPackage.length_cm,
            breadth_cm: selectedPackage.breadth_cm,
            height_cm: selectedPackage.height_cm,
            artist_name: artist.artist_name,
            pickup_pincode: partner.pincode,
            pickup_location: pickup.pickupLocation,
            pickup_city: partner.city,
            pickup_state: partner.state,
          };
        }
        let selectedPresentation = null;
        if (painting.presentation_options && Array.isArray(painting.presentation_options.options) && painting.presentation_options.options.length) {
          const available = validatePaintingPresentationOptions(painting.presentation_options, { framed_status: painting.framed_status, delivery_format: painting.delivery_format, delivery_format_other: painting.delivery_format_other, price: painting.price });
          selectedPresentation = available.options.find((option) => option.key === (presentationKeyById.get(String(painting.id)) || available.default_key));
          if (!selectedPresentation) throw new Error(`Choose an available presentation for “${painting.title}”.`);
        }
        return {
          ...painting,
          ...(selectedPresentation ? { framed_status: selectedPresentation.framed_status, delivery_format: selectedPresentation.delivery_format, delivery_format_other: selectedPresentation.delivery_format_other, presentation_key: selectedPresentation.key, presentation_label: selectedPresentation.label } : {}),
          weight_kg: actualWeight, artist_name: artist.artist_name, pickup_pincode: artist.pickup_pincode,
          pickup_location: artist.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary', pickup_city: artist.city || '', pickup_state: artist.state || ''
        };
      }
      const origin = originMap.get(painting.id);
      return { ...painting, weight_kg: actualWeight, pickup_pincode: origin?.pickup_pincode || process.env.PICKUP_PINCODE, pickup_location: origin?.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary' };
    }));

    const quoteOnlyItems = enriched.filter((item) => !item.print_lab_managed && item.packing_mode === 'partner' && requiresManualPartnerPackingQuote(item));
    if (quoteOnlyItems.length) return NextResponse.json({ error: `A custom-crate quotation is required before checkout for: ${quoteOnlyItems.map((item) => item.title).join(', ')}. One packed side is 48 inches (121.92 cm) or larger, or packed dimensions are missing. Please choose Artist self-packing or contact Artiste™ for a confirmed partner quote.` }, { status: 409 });

    const groupedItems = groupPaintingsByPickup(enriched);
    const groups = await getCourierRatesByPickup(enriched, deliveryPincode, { city: deliveryCity, state: deliveryState });
    const partnerPackingByGroup = new Map(groupedItems.map((group) => [group.groupKey, group.print_lab_managed ? 0 : group.items.reduce((sum, item) => sum + calculatePartnerPackingCharge(item), 0)]));
    const selfPackingByGroup = new Map(groupedItems.map((group) => [group.groupKey, group.print_lab_managed ? 0 : group.items.reduce((sum, item) => sum + calculateSelfPackingRecovery(item), 0)]));
    const enrichedGroups = groups.map((group) => ({
      ...group,
      partnerPackingAmount: Math.round((partnerPackingByGroup.get(group.groupKey) || 0) * 100) / 100,
      selfPackingAmount: Math.round((selfPackingByGroup.get(group.groupKey) || 0) * 100) / 100,
      hasPartnerPacking: (partnerPackingByGroup.get(group.groupKey) || 0) > 0,
    }));
    if (enrichedGroups.some((group) => !group.couriers.length)) {
      const unavailable = enrichedGroups.filter((group) => !group.couriers.length).map((group) => group.artistName);
      return NextResponse.json({ error: `No courier options are available from: ${unavailable.join(', ')}.`, groups: enrichedGroups }, { status: 409 });
    }
    return NextResponse.json({ groups: enrichedGroups, deliveryPincode, shippingTotal: enrichedGroups.reduce((sum, group) => sum + Math.min(...group.couriers.map((courier) => courier.rate)), 0), packingTotal: enrichedGroups.reduce((sum, group) => sum + group.partnerPackingAmount + group.selfPackingAmount, 0), selfPackingTotal: enrichedGroups.reduce((sum, group) => sum + group.selfPackingAmount, 0), partnerPackingTotal: enrichedGroups.reduce((sum, group) => sum + group.partnerPackingAmount, 0) });
  } catch (error) {
    console.error('Shiprocket rates failed:', error.message);
    return NextResponse.json({ error: error.message || 'Could not fetch live courier rates.' }, { status: Number(error?.status) || (error?.message?.includes('sign in') ? 401 : 400) });
  }
}
