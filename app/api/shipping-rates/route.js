import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { ensureShiprocketPickupLocation, getCourierRatesByPickup, groupPaintingsByPickup } from '@/lib/shiprocket';
import { photographyPartnerForGrade, validatePhotographyPartner } from '@/lib/photography-partners';
import { loadPhotographyEditionAvailability, photographyEditionIsUnavailable } from '@/lib/photography-edition-availability';
import { calculatePhotographyShipmentParcel, calculatePainterShipmentParcel } from '@/lib/shipping-parcel-resolution';
import { getUserFromRequest } from '@/lib/auth-server';
import { PHOTOGRAPHY_SIZE_OPTIONS, photographyGrade } from '@/lib/photography-pricing';
import { fitPhotographWithinSizeCap } from '@/lib/photography-ratio';
import { calculatePhotographySizePricing, calculateSovereignPhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { applyConfiguredPhotographyRetail, effectiveDiscountSettings, effectiveHostProfitOverrides, isDiscountCurrentlyActive, isPhotographyGradePurchasable } from '@/lib/photography-commerce';
import { calculateMasterGradationPrice, sanitiseMasterGradationMatrix, resolveMasterSizeVariant } from '@/lib/photography-master-gradation';
import { enforceRateLimit, rateLimitJsonResponse, readJsonBody } from '@/lib/request-guard';
import { validatePaintingPresentationOptions } from '@/lib/artist-presentation';
import { ART_O_ADDA_NAME, ART_O_ADDA_PRESENTATIONS, expandArtOAddaDimensions, internationalShippingRate, artOAddaSizeKey } from '@/lib/art-o-adda';
import { registerArtOAddaStudioPickup } from '@/lib/art-o-adda-pickup';
import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';

// Shared parcel resolution calls calculatePainterParcel for paintings and
// applies the explicit photography dead-weight scale Math.sqrt((width*height)/baseArea).
// This is an internal declared-weight estimate, NOT a PhotoStop physical weigh-in.
// create-order uses the same helper, so parcel dimensions and charged weight stay aligned.

export const runtime = 'nodejs';

function parseExactPhotographyDimensions(value) {
  const label = String(value || '').trim();
  if (/^A4\b/i.test(label)) return { width: 8.27, height: 11.69 };
  if (/^A3\b/i.test(label)) return { width: 11.69, height: 16.54 };
  const match = label.match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/i);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { optional: true, accountType: 'customer' });
    const rate = await enforceRateLimit(request, { scope: 'shipping-rates', ...(user?.id ? { identifier: user.id } : {}), limit: 24, windowSeconds: 5 * 60 });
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
    const artOAddaPresentationById = new Map(rawItems.map((item) => [String(item?.paintingId || item?.id || '').trim(), String(item?.art_o_adda_presentation_key || '').trim().toLowerCase()]));
    const artOAddaFrameById = new Map(rawItems.map((item) => [String(item?.paintingId || item?.id || '').trim(), { id: String(item?.art_o_adda_frame_id || ''), name: String(item?.art_o_adda_frame_name || ''), imageUrl: String(item?.art_o_adda_frame_image_url || '') }]));
    const destinationZone = String(body.destinationCountry || 'IN').trim().toUpperCase();
    const isInternational = destinationZone !== 'IN';
    if (inclusiveCheckoutConfig().active && isInternational) {
      return NextResponse.json({ error: 'International delivery requires a confirmed delivered quote before payment.', quoteRequired: true }, { status: 409 });
    }
    if (inclusiveCheckoutConfig().active) {
      const { POST: resolveCheckout } = await import('@/app/api/create-order/route');
      return resolveCheckout(new Request(request.url, { method: 'POST', headers: request.headers,
        body: JSON.stringify({ ...body, action: 'inclusive_quote' }) }));
    }
    const deliveryPincode = String(body.deliveryPincode || '').trim();
    if (!ids.length || ids.length > 20 || ids.some((id) => !/^[0-9a-f-]{20,40}$/i.test(id))) return NextResponse.json({ error: 'Your cart is empty or contains an invalid artwork.' }, { status: 400 });
    if (!isInternational && !/^\d{6}$/.test(deliveryPincode)) return NextResponse.json({ error: 'Enter a valid 6-digit delivery PIN code.' }, { status: 400 });
    if (isInternational && !internationalShippingRate(destinationZone)) return NextResponse.json({ error: 'Choose a supported international shipping zone.' }, { status: 400 });

    const supabase = requireServiceRole();
    const { data: paintings, error } = await supabase.from('paintings')
      .select('id,title,price,dimensions,artwork_width_in,artwork_height_in,artwork_width_cm,artwork_height_cm,framed_status,weight_kg,length_cm,breadth_cm,height_cm,artist_id,artist_name,category,artist_fee_grade_1,grade_1_artist_fee,photo_aspect_ratio,print_lab_managed,is_sold,is_approved,stock_quantity,delivery_format,delivery_format_other,host_profit_markup_pct,presentation_options')
      .in('id', ids).eq('is_sold', false).eq('is_approved', true).gt('stock_quantity', 0);
    if (error) throw error;
    if (!paintings || paintings.length !== ids.length) return NextResponse.json({ error: 'One or more artworks are sold or no longer available.' }, { status: 409 });

    const artistIds = [...new Set(paintings.map((painting) => painting.artist_id).filter(Boolean))];
    const [{ data: artists, error: artistError }, { data: accounts, error: accountError }, { data: legacyOrigins, error: originError }] = await Promise.all([
      artistIds.length ? supabase.from('artists').select('id,artist_name,creator_role,is_approved,organization_name,pickup_contact_name,pickup_phone,pickup_address,pickup_landmark,pickup_locality,pickup_pincode,pickup_location,city,state,experience_years_15_plus,grade_1_artist_fee').in('id', artistIds) : Promise.resolve({ data: [], error: null }),
      artistIds.length ? supabase.from('artist_payout_accounts').select('artist_id,verified_at').in('artist_id', artistIds) : Promise.resolve({ data: [], error: null }),
      supabase.from('painting_shipping_origins').select('painting_id,pickup_pincode,pickup_location').in('painting_id', ids),
    ]);
    if (artistError) throw artistError;
    if (accountError) throw accountError;
    if (originError) throw originError;
    const artistMap = new Map((artists || []).map((artist) => [artist.id, artist]));
    const accountMap = new Map((accounts || []).map((account) => [account.artist_id, account]));
    const originMap = new Map((legacyOrigins || []).map((origin) => [origin.painting_id, origin]));
    const photographerSelections = paintings
      .filter((painting) => artistMap.get(painting.artist_id)?.creator_role === 'Photographer' && painting.category === 'Photography')
      .map((painting) => ({ paintingId: painting.id, edition_grade: gradeById.get(String(painting.id)) || 1 }));
    const editionAvailability = await loadPhotographyEditionAvailability(supabase, photographerSelections);
    const unavailableEdition = photographerSelections.find((item) => photographyEditionIsUnavailable(editionAvailability, item.paintingId, item.edition_grade));
    if (unavailableEdition) return NextResponse.json({ error: 'The selected Fine-Art Photography edition has sold out. Remove it from your cart and choose an available edition.' }, { status: 409 });
    const photographyPaintingIds = paintings
      .filter((painting) => artistMap.get(painting.artist_id)?.creator_role === 'Photographer' && painting.category === 'Photography')
      .map((painting) => painting.id);
    let globalCommerce = null;
    let artworkCommerceMap = new Map();
    const hasArtOAddaPaintings = paintings.some((painting) => painting.category !== 'Photography' && artistMap.get(painting.artist_id)?.organization_name === ART_O_ADDA_NAME);
    if (photographyPaintingIds.length || hasArtOAddaPaintings) {
      const [{ data: globalRow, error: globalError }, { data: artworkRows, error: artworkSettingsError }] = await Promise.all([
        supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('photography_artwork_settings').select('*').in('painting_id', photographyPaintingIds),
      ]);
      if (globalError) throw globalError;
      if (artworkSettingsError) throw artworkSettingsError;
      globalCommerce = globalRow || {};
      artworkCommerceMap = new Map((artworkRows || []).map((row) => [String(row.painting_id), row]));
    }

    if (isInternational) {
      const invalidInternational = paintings.find((painting) => {
        const artist = artistMap.get(painting.artist_id);
        const key = artist?.organization_name === ART_O_ADDA_NAME ? (artOAddaPresentationById.get(String(painting.id)) || 'unframed') : presentationKeyById.get(String(painting.id));
        const selectedArtO = ART_O_ADDA_PRESENTATIONS.find((option) => option.key === key);
        const isPhoto = painting.category === 'Photography' || artist?.creator_role === 'Photographer';
        const photoFormat = formatById.get(String(painting.id)) || '';
        const allowedPhotoFormats = new Set(['', 'only_print', 'gallery_wrap', 'rolled', 'unframed', 'unframed_rolled']);
        if (isPhoto) return !allowedPhotoFormats.has(photoFormat);
        return (artist?.organization_name === ART_O_ADDA_NAME && selectedArtO?.framed) || (artist?.organization_name !== ART_O_ADDA_NAME && (['framed','frame_1','frame_2','margin_2_frame_1'].includes(key) || String(painting.framed_status || '').toLowerCase() === 'framed'));
      });
      if (invalidInternational) return NextResponse.json({ error: 'International checkout is available only for Unframed / Rolled original artworks and unframed Fine-Art Photography prints. Framed works ship domestically only.' }, { status: 400 });
      const pickupGroups = groupPaintingsByPickup(paintings.map((painting) => ({ ...painting, pickup_pincode: '000000', pickup_location: `International-${String(painting.artist_id || 'studio').slice(0, 12)}`, weight_kg: painting.weight_kg || 0.5 }))); 
      const groups = pickupGroups.map((group) => ({ groupKey: group.groupKey, artistId: group.artist_id || null, artistName: group.artist_name || 'Artist Studio', dispatchType: 'international_export', pickupPincode: '', pickupLocation: 'International export', printLabManaged: false, itemCount: group.items.length, package: group.package, couriers: [{ courier_company_id: -200, courier_name: 'International Air Courier · DDU', rate: internationalShippingRate(destinationZone), description: 'Flat zone-based international air courier; duties and customs payable by recipient (DDU).' }] }));
      return NextResponse.json({ international: true, destinationCountry: destinationZone, groups, deliveryPincode: '', shippingTotal: groups.reduce((sum, group) => sum + Number(group.couriers[0]?.rate || 0), 0), note: 'Unframed originals ship rolled in heavy-duty protective tubes. Import customs and duties are payable by the recipient (DDU).' });
    }

    const enriched = await Promise.all(paintings.map(async (painting) => {
      const parsedWeight = painting.weight_kg === null || painting.weight_kg === undefined || painting.weight_kg === '' ? NaN : Number(painting.weight_kg);
      const actualWeight = Number.isFinite(parsedWeight) && parsedWeight > 0 ? parsedWeight : 0.5;
      if (painting.artist_id) {
        const artist = artistMap.get(painting.artist_id);
        if (!artist?.is_approved) throw new Error(`The Artist profile for “${painting.title}” is not approved.`);
        if (!accountMap.get(painting.artist_id)?.verified_at) throw new Error(`The Artist “${artist.artist_name}” must complete verified payout details before checkout.`);
        const isPhotographerPrint = artist.creator_role === 'Photographer' && painting.category === 'Photography';
        const isArtOAddaPainting = artist.organization_name === ART_O_ADDA_NAME && painting.category !== 'Photography';
        if (isArtOAddaPainting) {
          const key = artOAddaPresentationById.get(String(painting.id)) || 'unframed';
          const dimensions = expandArtOAddaDimensions(painting, key);
          let frame = null;
          if (dimensions.option.framed) {
            const catalogue = Array.isArray(globalCommerce?.art_o_adda_painting_frame_catalogue) ? globalCommerce.art_o_adda_painting_frame_catalogue : [];
            const requestedFrame = artOAddaFrameById.get(String(painting.id)) || {};
            frame = catalogue.find((entry) => String(entry.id) === requestedFrame.id && entry.active !== false && String(entry.name || '') === requestedFrame.name && String(entry.image_url || '') === requestedFrame.imageUrl);
            if (!frame) throw new Error('Choose an active Host-approved Art O Adda painting frame with its reference photo.');
          }
          const parcel = calculatePainterShipmentParcel({ ...painting, presentation_key: dimensions.option.framed ? 'framed' : 'unframed', framed_status: dimensions.framed_status, delivery_format: dimensions.delivery_format, framed_outer_width_in: dimensions.framedOuterWidthIn, framed_outer_height_in: dimensions.framedOuterHeightIn });
          let pickup = { contact_name: artist.pickup_contact_name || artist.artist_name, phone: artist.pickup_phone || '', address: artist.pickup_address || '', landmark: artist.pickup_landmark || '', locality: artist.pickup_locality || '', city: artist.city || '', state: artist.state || '', pincode: artist.pickup_pincode || '', pickup_location: artist.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary' };
          if (painting.presentation_options?.pickup_origin === 'art_o_adda_studio') {
            const studio = globalCommerce?.art_o_adda_studio_pickup || {};
            if (!/^\d{6}$/.test(String(studio.pincode || ''))) {
              throw new Error('The Art O Adda Studio Pickup Address has not been saved with a valid 6-digit PIN code. Save it in the Art O Adda portal or choose My Personal Studio Address for this painting.');
            }
            const registered = await registerArtOAddaStudioPickup(studio);
            pickup = { contact_name: registered.contact_name, phone: registered.phone, address: registered.address, landmark: registered.landmark, locality: registered.locality, city: registered.city, state: registered.state, pincode: registered.pincode, pickup_location: registered.pickup_location };
          }
          return { ...painting, ...parcel, framed_status: dimensions.framed_status, delivery_format: dimensions.delivery_format, presentation_key: dimensions.option.framed ? 'framed' : 'unframed', presentation_label: dimensions.option.label, art_o_adda_presentation_key: key, art_o_adda_frame: frame ? { id: frame.id, name: frame.name, finish: frame.finish || '', color: frame.color || '', image_url: frame.image_url || '' } : null, framed_outer_width_in: dimensions.framedOuterWidthIn, framed_outer_height_in: dimensions.framedOuterHeightIn, packing_mode: 'self', self_packing_cost: 0, artist_name: artist.artist_name, pickup_pincode: pickup.pincode, pickup_location: pickup.pickup_location, pickup_city: pickup.city, pickup_state: pickup.state, pickup_contact_name: pickup.contact_name, pickup_phone: pickup.phone, pickup_address: pickup.address, pickup_landmark: pickup.landmark, pickup_locality: pickup.locality };
        }
        if (isPhotographerPrint) {
          const grade = photographyGrade(gradeById.get(String(painting.id)));
          const gradeOneFee = validateGradeOneArtistFee(artist.grade_1_artist_fee ?? painting.grade_1_artist_fee ?? painting.artist_fee_grade_1 ?? 1000, Boolean(artist.experience_years_15_plus));
          const artworkSettings = artworkCommerceMap.get(String(painting.id)) || {};
          const commerceSettings = { global: globalCommerce || {}, artwork: artworkSettings };
          const substrateKey = substrateById.get(String(painting.id)) || '';
          const requestedPresentationFormat = formatById.get(String(painting.id)) || '';
          const presentationFormat = requestedPresentationFormat === 'floating_frame'
            ? (substrateKey === 'grade_2_canvas' ? 'gallery_wrap_floating_frame' : 'gallery_wrap')
            : requestedPresentationFormat;
          const discount = effectiveDiscountSettings(commerceSettings);
          const activeDiscountPercent = isDiscountCurrentlyActive(discount) ? discount.percent : 0;
          const sizeOption = sizeById.get(String(painting.id)) || (grade.grade === 5 ? 'smaller' : ({ 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' })[grade.grade]);
          let photographyPrice = null;
          let selectedPackage = null;
          if (substrateKey) {
            const matrix = sanitiseMasterGradationMatrix(globalCommerce?.photography_master_gradation_matrix);
            const masterSelection = resolveMasterSizeVariant({ matrix, substrateKey, sizeKey:sizeOption, exactSizeLabel:exactSizeById.get(String(painting.id)), grade:grade.grade });
            photographyPrice = calculateMasterGradationPrice({ matrix, artistBaseFee:gradeOneFee, substrateKey, sizeKey:sizeOption, formatKey:presentationFormat || 'only_print', discountPercent:activeDiscountPercent, experienceYears15Plus:Boolean(artist.experience_years_15_plus) });
            const dimensions = { width:masterSelection.width, height:masterSelection.height };
            const fittedDimensions = fitPhotographWithinSizeCap(painting.photo_aspect_ratio, dimensions.width, dimensions.height);
            const width = fittedDimensions?.width || dimensions.width; const height = fittedDimensions?.height || dimensions.height;
            // Shared with create-order: the identical grade/package mapping,
            // scaled dead weight and presentation-specific parcel dimensions.
            selectedPackage = calculatePhotographyShipmentParcel({
              grade,
              widthIn: width,
              heightIn: height,
              presentationFormat,
              substrateKey,
            });
          } else {
            if (grade.grade <= 4) throw new Error(`The saved selection for “${painting.title}” is out of date. Return to the photograph, select its exact size and presentation again, then recalculate delivery.`);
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
              const fittedDimensions = fitPhotographWithinSizeCap(painting.photo_aspect_ratio, selectedSize.width_inches, selectedSize.height_inches);
              const printWidth = fittedDimensions?.width || selectedSize.width_inches;
              const printHeight = fittedDimensions?.height || selectedSize.height_inches;
              selectedPackage = calculatePhotographyShipmentParcel({
                grade,
                widthIn: printWidth,
                heightIn: printHeight,
                presentationFormat,
                basePackage: grade.package,
              });
            }
          }
          if (!photographyPrice) throw new Error(`The Photographer has not configured a valid price for “${painting.title}”.`);
          const photoPartner = photographyPartnerForGrade(globalCommerce || {}, grade.grade);
          const pickupPincode = String(photoPartner.pincode || '').trim();
          if (!/^\d{6}$/.test(pickupPincode)) {
            throw new Error('The photography dispatch origin is not fully configured. Please contact Artiste™ support.');
          }
          // Resolve the same registered pickup nickname used by create-order.
          // This keeps the courier group identity and pickup origin identical
          // between the displayed quote and the final fresh-rate check.
          const partner = validatePhotographyPartner({
            ...photoPartner,
            shiprocketPickupLocation: grade.grade <= 4 ? process.env.PHOTOSTOP_HUB : '',
          });
          const pickupResolution = await ensureShiprocketPickupLocation(partner);
          const pickupLocation = pickupResolution.pickupLocation;
          return {
            ...painting,
            price: photographyPrice.collector_price,
            print_lab_managed: true,
            weight_kg: selectedPackage.weight,
            length_cm: selectedPackage.length_cm,
            breadth_cm: selectedPackage.breadth_cm,
            height_cm: selectedPackage.height_cm,
            artist_name: artist.artist_name,
            pickup_pincode: pickupPincode,
            pickup_location: pickupLocation,
            pickup_city: photoPartner.city,
            pickup_state: photoPartner.state,
          };
        }
        let selectedPresentation = null;
        if (painting.presentation_options && Array.isArray(painting.presentation_options.options) && painting.presentation_options.options.length) {
          const available = validatePaintingPresentationOptions(painting.presentation_options, { framed_status: painting.framed_status, delivery_format: painting.delivery_format, delivery_format_other: painting.delivery_format_other, price: painting.price });
          selectedPresentation = available.options.find((option) => option.key === (presentationKeyById.get(String(painting.id)) || available.default_key));
          if (!selectedPresentation) throw new Error(`Choose an available presentation for “${painting.title}”.`);
        }
        const parcelSource = {
          ...painting,
          ...(selectedPresentation ? {
            framed_status: selectedPresentation.framed_status,
            delivery_format: selectedPresentation.delivery_format,
            delivery_format_other: selectedPresentation.delivery_format_other,
            presentation_key: selectedPresentation.key,
          } : {}),
        };
        const parcel = calculatePainterShipmentParcel(parcelSource);
        return {
          ...painting,
          ...(selectedPresentation ? { framed_status: selectedPresentation.framed_status, delivery_format: selectedPresentation.delivery_format, delivery_format_other: selectedPresentation.delivery_format_other, presentation_key: selectedPresentation.key, presentation_label: selectedPresentation.label } : {}),
          ...parcel,
          packing_mode: 'self',
          self_packing_cost: Math.max(0, Number(painting.presentation_options?.self_packing_cost || 0)),
          artist_name: artist.artist_name,
          pickup_pincode: artist.pickup_pincode,
          pickup_location: artist.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary',
          pickup_city: artist.city || '',
          pickup_state: artist.state || ''
        };
      }
      const origin = originMap.get(painting.id);
      if (painting.category !== 'Photography' && painting.print_lab_managed !== true) {
        const savedPackaging = painting.presentation_options || {};
        const parcel = calculatePainterShipmentParcel(painting);
        return { ...painting, ...parcel, packing_mode: 'self', self_packing_cost: Math.max(0, Number(savedPackaging.self_packing_cost || 0)), pickup_pincode: origin?.pickup_pincode || process.env.PICKUP_PINCODE, pickup_location: origin?.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary' };
      }
      return { ...painting, weight_kg: actualWeight, pickup_pincode: origin?.pickup_pincode || process.env.PICKUP_PINCODE, pickup_location: origin?.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary' };
    }));

    // Painting parcel dimensions/weight were calculated from the Artist's
    // selected packaging method. Photography retains its existing parcel path.
    // The photography packing branch remains painting.print_lab_managed || painting.category === 'Photography'.
    const courierReadyPaintings = enriched;
    const groups = await getCourierRatesByPickup(courierReadyPaintings, deliveryPincode);
    const pickupGroups = groupPaintingsByPickup(courierReadyPaintings);
    const responseGroups = groups.map((group, index) => {
      const pickupGroup = pickupGroups.find((candidate) => candidate.groupKey === group.groupKey) || pickupGroups[index] || null;
      return {
        ...group,
        artistId: pickupGroup?.artist_id || null,
        printLabManaged: Boolean(pickupGroup?.print_lab_managed ?? (group.dispatchType === 'photography')),
        pickupLocation: pickupGroup?.pickupLocation || '',
      };
    });
    if (groups.some((group) => !group.couriers.length)) {
      const unavailable = groups.filter((group) => !group.couriers.length).map((group) => group.artistName);
      return NextResponse.json({
        error: `No live courier quote is currently available for ${unavailable.join(', ')} at PIN ${deliveryPincode}. Check the PIN and try again later. No estimated or placeholder price has been added.`,
        groups: responseGroups,
      }, { status: 409 });
    }
    const shippingTotal = groups.reduce((sum, group) => {
      const liveCouriers = group.couriers.filter((courier) => courier.delivery_mode === 'shiprocket');
      const pricedOptions = liveCouriers.length ? liveCouriers : group.couriers;
      return sum + (pricedOptions.length ? Math.min(...pricedOptions.map((courier) => Number(courier.rate))) : 0);
    }, 0);
    return NextResponse.json({ groups: responseGroups, deliveryPincode, shippingTotal });
  } catch (error) {
    console.error('Shiprocket rates failed:', error.message);
    return NextResponse.json({ error: error.message || 'Could not fetch live courier rates.' }, { status: Number(error?.status) || (error?.message?.includes('sign in') ? 401 : 400) });
  }
}
