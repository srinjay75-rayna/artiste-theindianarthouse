import { projectedWindow, PAINTING_DISPLAY_VERSION } from '@/lib/painting-window';
import { completeSurface, surfaceFiles } from '@/lib/painting-surface';
import { NextResponse, after } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';
import { PAINTING_DELIVERY_FORMATS, validateArtistVideoUrls, validatePaintingPresentationOptions } from '@/lib/artist-presentation';
import { validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { calculatePainterParcel, getArtworkDimensionsIn, getDefaultPainterPackagingDepth, getDefaultPainterPackagingMethod, resolveFramedOuterDimensions } from '@/lib/painter-packaging';
import { ART_O_ADDA_NAME } from '@/lib/art-o-adda';
import { detectAndSaveCleanCropBox } from '@/lib/clean-crop-box';

export const runtime = 'nodejs';
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const IMAGE_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };

async function getArtistForPortal(supabase, user) {
  const role = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
  let { data, error } = await supabase.from('artists').select('*').eq('user_id', user.id).eq('creator_role', role).maybeSingle();
  if (error) throw error;
  if (!data && role === 'Painter') {
    const legacy = await supabase.from('artists').select('*').eq('user_id', user.id).is('creator_role', null).maybeSingle();
    if (legacy.error) throw legacy.error;
    data = legacy.data || null;
  }
  return data;
}

function normalisePhotoAspectRatio(value) {
  const raw = String(value || '').trim().replace(/\s/g, '');
  const match = raw.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (!match) throw new Error('Enter the photograph aspect ratio as width:height, for example 2:3, 3:2, 4:3 or 1:1.');
  const width = Number(match[1]);
  const height = Number(match[2]);
  const ratio = width / height;
  if (!Number.isFinite(ratio) || width <= 0 || height <= 0 || width > 10000 || height > 10000 || ratio < 0.1 || ratio > 10) throw new Error('The photograph aspect ratio is outside the supported range.');
  return `${match[1]}:${match[2]}`;
}

function storagePathFromUrl(url) {
  const marker = '/storage/v1/object/public/artworks/';
  const position = String(url || '').indexOf(marker);
  return position >= 0 ? decodeURIComponent(String(url).slice(position + marker.length)) : null;
}

export async function PATCH(request, { params }) {
  const uploadedMasterPaths = [];
  const uploadedPreviewPaths = [];
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const { id } = await params;
    const supabase = requireServiceRole();
    const artist = await getArtistForPortal(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Artist profile not found.' }, { status: 404 });
    const isArtOAdda = artist.creator_role !== 'Photographer' && String(artist.organization_name || '').trim() === ART_O_ADDA_NAME;
    if (!isArtOAdda && !(await isArtistFoundingApproved(supabase, artist))) {
      return NextResponse.json({ error: 'Locked — This section will only open once Artiste™ approves your Founding Artist application.' }, { status: 403 });
    }
    if (artist.is_suspended) return NextResponse.json({ error: 'Your Artist account is suspended by the Artiste™ owner.' }, { status: 403 });
    const { data: existing, error: existingError } = await supabase.from('paintings').select('*').eq('id', id).eq('artist_id', artist.id).maybeSingle();
    if (existingError) throw existingError;
    if (!existing) return NextResponse.json({ error: 'Artwork not found.' }, { status: 404 });
    if (artist.creator_role === 'Photographer') {
      try {
        validateGradeOneArtistFee(
          artist.grade_1_artist_fee ?? existing.grade_1_artist_fee ?? existing.artist_fee_grade_1 ?? 1000,
          Boolean(artist.experience_years_15_plus),
        );
      } catch (feeError) {
        return NextResponse.json({ error: feeError.message || 'The saved Grade I Artist Fee exceeds the selected experience-band cap. Update your photography fee before editing this artwork.' }, { status: 400 });
      }
    }

    const contentType = request.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return NextResponse.json({ error: 'Artwork files must be uploaded directly to Storage before saving listing details.' }, { status: 415 });
    const body = await request.json();
    if (artist.creator_role === 'Photographer' && (body.stock_quantity !== undefined || body.is_sold !== undefined)) {
      return NextResponse.json({ error: 'Fine-Art Photography stock is managed automatically from Grade I–IV edition sales and cannot be edited manually.' }, { status: 400 });
    }
    if (isArtOAdda) {
      const saved = existing.presentation_options || {};
      if (body.price !== undefined) body.price = existing.price;
      if (body.self_packing_cost !== undefined) body.self_packing_cost = saved.self_packing_cost ?? 0;
      if (body.presentation_options) {
        const options = body.presentation_options.options?.map(option => ({
          ...option, price: saved.options?.find(row => row.key === option.key)?.price ?? existing.price,
        }));
        body.presentation_options = { ...body.presentation_options, options, self_packing_cost: saved.self_packing_cost ?? 0 };
      }
    }
    let uploads = Array.isArray(body.uploads) ? body.uploads : [];
    let requestedGalleryImages = body.gallery_images ?? null;
    if (requestedGalleryImages !== null && !Array.isArray(requestedGalleryImages)) return NextResponse.json({ error: 'The photo gallery selection is invalid.' }, { status: 400 });

    if (artist.creator_role === 'Photographer' && body.price !== undefined) {
      return NextResponse.json({ error: 'Photography edition retail prices are calculated from your Grade I Artist Fee and cannot be edited directly.' }, { status: 400 });
    }
    let resizedBox;
    if (body.resize !== undefined) {
      if (artist.creator_role === 'Photographer' || existing.category === 'Photography' ||
          !projectedWindow(body.resize, 1, null)) {
        return NextResponse.json({ error: 'Select four valid painting corners.' }, { status: 400 });
      }
      if (existing.image_url !== body.resize_image_url || (requestedGalleryImages && requestedGalleryImages[0] !== existing.image_url) || body.replace_primary_photo) {
        return NextResponse.json({ error: 'The main photo changed. Reopen Resize for the current photo.' }, { status: 409 });
      }
      resizedBox = { version: 2, displayVersion: PAINTING_DISPLAY_VERSION, manual: true, resize: true, points: body.resize.map(({x,y}) => ({x,y})) };
    }
    const allowed = ['title', 'medium', 'dimensions', 'description', 'framed_status', 'video_urls', ...(artist.creator_role === 'Photographer' ? ['photo_aspect_ratio', 'series_collection', 'capture_location', 'capture_year', 'camera_capture_notes', 'photo_orientation', 'edition_cap'] : ['price', 'artwork_width_in', 'artwork_height_in', 'artwork_width_cm', 'artwork_height_cm', 'presentation_options', 'self_packing_cost', 'framed_outer_width_in', 'framed_outer_height_in', 'packaging_method', 'packaging_depth_in', 'manual_packed_weight_kg', 'manual_packed_length_cm', 'manual_packed_breadth_cm', 'manual_packed_height_cm']), 'weight_kg', 'length_cm', 'breadth_cm', 'height_cm', 'category', 'edition_details', 'print_details', 'delivery_format', 'delivery_format_other'];
    const update = resizedBox ? { clean_crop_box: resizedBox } : {};
    for (const key of allowed) if (body[key] !== undefined) update[key] = body[key];
    const painterDetailsRequested = artist.creator_role !== 'Photographer' && (
      ['title', 'medium', 'dimensions', 'description', 'framed_status', 'artwork_width_in', 'artwork_height_in', 'artwork_width_cm', 'artwork_height_cm', 'presentation_options', 'self_packing_cost', 'framed_outer_width_in', 'framed_outer_height_in', 'packaging_method', 'packaging_depth_in', 'manual_packed_weight_kg', 'manual_packed_length_cm', 'manual_packed_breadth_cm', 'manual_packed_height_cm', 'delivery_format', 'delivery_format_other'].some((key) => body[key] !== undefined)
      || uploads.length > 0 || requestedGalleryImages !== null
    );
    if (update.photo_aspect_ratio !== undefined) {
      try { update.photo_aspect_ratio = normalisePhotoAspectRatio(update.photo_aspect_ratio); }
      catch (ratioError) { return NextResponse.json({ error: ratioError.message }, { status: 400 }); }
    }
    if (update.video_urls !== undefined) {
      try { update.video_urls = validateArtistVideoUrls(update.video_urls); }
      catch (videoError) { return NextResponse.json({ error: videoError.message }, { status: 400 }); }
    }
    if (artist.creator_role === 'Photographer') {
      for (const [key, maxLength] of [['series_collection', 160], ['capture_location', 180], ['camera_capture_notes', 1000]]) {
        if (update[key] !== undefined) update[key] = String(update[key] || '').trim().slice(0, maxLength);
      }
      if (update.photo_orientation !== undefined) {
        update.photo_orientation = String(update.photo_orientation || '').trim().toLowerCase();
        if (update.photo_orientation && !['portrait', 'landscape', 'square', 'panoramic'].includes(update.photo_orientation)) return NextResponse.json({ error: 'Choose Portrait, Landscape, Square or Panoramic orientation.' }, { status: 400 });
      }
      if (update.capture_year !== undefined) {
        update.capture_year = update.capture_year === '' || update.capture_year === null ? null : Number(update.capture_year);
        if (update.capture_year !== null && (!Number.isInteger(update.capture_year) || update.capture_year < 1800 || update.capture_year > 3000)) return NextResponse.json({ error: 'Enter a valid capture year.' }, { status: 400 });
      }
      if (update.edition_cap !== undefined) {
        update.edition_cap = update.edition_cap === '' || update.edition_cap === null ? null : Number(update.edition_cap);
        if (update.edition_cap !== null && (!Number.isInteger(update.edition_cap) || update.edition_cap < 1 || update.edition_cap > 10000)) return NextResponse.json({ error: 'Edition cap must be a whole number from 1 to 10,000.' }, { status: 400 });
      }
    }
    if (painterDetailsRequested) {
      const currentPresentation = update.presentation_options ?? existing.presentation_options ?? {};
      const requestedSelfPackingCost = body.self_packing_cost ?? currentPresentation.self_packing_cost;
      if (requestedSelfPackingCost === undefined || requestedSelfPackingCost === null || String(requestedSelfPackingCost).trim() === '' || !Number.isFinite(Number(requestedSelfPackingCost)) || Number(requestedSelfPackingCost) < 0) {
        return NextResponse.json({ error: 'Enter your Artist Protective Packaging Charge (₹). Use 0 when no separate charge is required.' }, { status: 400 });
      }
      try {
        const validated = validatePaintingPresentationOptions(currentPresentation, {
          framed_status: body.framed_status || existing.framed_status,
          delivery_format: body.delivery_format || existing.delivery_format,
          delivery_format_other: body.delivery_format_other || existing.delivery_format_other,
          price: body.price ?? existing.price,
          self_packing_cost: requestedSelfPackingCost,
        }, existing.collective_pricing_pending === true);
        update.presentation_options = {
          ...currentPresentation,
          ...validated,
          delivered_price_on_request: body.delivered_price_on_request ?? currentPresentation.delivered_price_on_request ?? false,
          ...(isArtOAdda ? { pickup_origin: body.presentation_options?.pickup_origin === 'art_o_adda_studio' ? 'art_o_adda_studio' : (currentPresentation.pickup_origin === 'art_o_adda_studio' ? 'art_o_adda_studio' : 'artist_personal') } : {}),
          framed_outer_width_in: body.framed_outer_width_in ?? body.presentation_options?.framed_outer_width_in ?? currentPresentation.framed_outer_width_in ?? null,
          framed_outer_height_in: body.framed_outer_height_in ?? body.presentation_options?.framed_outer_height_in ?? currentPresentation.framed_outer_height_in ?? null,
          manual_packed_weight_kg: body.manual_packed_weight_kg ?? body.presentation_options?.manual_packed_weight_kg ?? currentPresentation.manual_packed_weight_kg ?? null,
          manual_packed_length_cm: body.manual_packed_length_cm ?? body.presentation_options?.manual_packed_length_cm ?? currentPresentation.manual_packed_length_cm ?? null,
          manual_packed_breadth_cm: body.manual_packed_breadth_cm ?? body.presentation_options?.manual_packed_breadth_cm ?? currentPresentation.manual_packed_breadth_cm ?? null,
          manual_packed_height_cm: body.manual_packed_height_cm ?? body.presentation_options?.manual_packed_height_cm ?? currentPresentation.manual_packed_height_cm ?? null,
          manual_packed_for_key: body.presentation_options?.manual_packed_for_key ?? currentPresentation.manual_packed_for_key ?? null,
          packaging_method: body.packaging_method ?? body.presentation_options?.packaging_method ?? currentPresentation.packaging_method ?? null,
          packaging_depth_in: body.packaging_depth_in ?? body.presentation_options?.packaging_depth_in ?? currentPresentation.packaging_depth_in ?? null,
        };
      } catch (presentationError) { return NextResponse.json({ error: presentationError.message }, { status: 400 }); }
      delete update.self_packing_cost;
      delete update.framed_outer_width_in;
      delete update.framed_outer_height_in;
      const selected = update.presentation_options.options.find((option) => option.key === update.presentation_options.default_key);
      update.price = selected.price;
      update.framed_status = selected.framed_status;
      update.delivery_format = selected.delivery_format;
      update.delivery_format_other = selected.delivery_format_other;
      // Painter listings are always self-packed; ignore legacy/client partner flags.
      update.packing_mode = 'self';
    }
    if (update.framed_status !== undefined && !['Framed', 'Unframed'].includes(update.framed_status)) return NextResponse.json({ error: 'Choose Framed or Unframed.' }, { status: 400 });
    if (update.delivery_format !== undefined && !PAINTING_DELIVERY_FORMATS.includes(update.delivery_format)) return NextResponse.json({ error: 'Choose a supported artwork presentation format.' }, { status: 400 });
    if (update.delivery_format_other !== undefined) update.delivery_format_other = String(update.delivery_format_other).trim().slice(0, 160);
    if (update.delivery_format === 'Other (Specify exact format)' && !String(update.delivery_format_other ?? existing.delivery_format_other ?? '').trim()) return NextResponse.json({ error: 'Specify the exact presentation and packing format.' }, { status: 400 });
    if (painterDetailsRequested) update.packing_mode = 'self';

    if (body.stock_quantity !== undefined) {
      const quantity = Number(body.stock_quantity);
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > 10000) return NextResponse.json({ error: 'Stock quantity must be a whole number from 0 to 10,000.' }, { status: 400 });
      update.stock_quantity = quantity;
      update.is_sold = quantity <= 0;
    }
    if (body.is_sold !== undefined) {
      if (body.is_sold !== true) return NextResponse.json({ error: 'Use the stock controls to restock an item.' }, { status: 400 });
      update.stock_quantity = 0;
      update.is_sold = true;
    }
    if (existing.is_sold && update.is_sold !== false && Object.keys(update).some((key) => !['stock_quantity', 'is_sold'].includes(key))) return NextResponse.json({ error: 'Restock this sold-out item before editing its details.' }, { status: 409 });
    for (const key of ['price', 'weight_kg', 'length_cm', 'breadth_cm', 'height_cm']) {
      if (key === 'price' && isArtOAdda) continue;
      if (update[key] !== undefined && (!Number.isFinite(Number(update[key])) || Number(update[key]) <= 0)) return NextResponse.json({ error: `${key.replaceAll('_', ' ')} must be a positive number.` }, { status: 400 });
    }
    if (update.weight_kg !== undefined && Number(update.weight_kg) < 0.2) return NextResponse.json({ error: 'Packed weight must be at least 0.2 kg.' }, { status: 400 });
    for (const key of ['artwork_width_in', 'artwork_height_in']) {
      if (update[key] !== undefined && (!Number.isFinite(Number(update[key])) || Number(update[key]) <= 0 || Number(update[key]) > 1000)) return NextResponse.json({ error: 'Artwork width and height must be between 0 and 1,000 inches.' }, { status: 400 });
      if (update[key] !== undefined) update[key] = Math.round(Number(update[key]) * 100) / 100;
    }
    if (artist.creator_role !== 'Photographer' && (update.artwork_width_in !== undefined || update.artwork_height_in !== undefined)) {
      const widthIn = Number(update.artwork_width_in ?? existing.artwork_width_in ?? (existing.artwork_width_cm ? Number(existing.artwork_width_cm) / 2.54 : 0));
      const heightIn = Number(update.artwork_height_in ?? existing.artwork_height_in ?? (existing.artwork_height_cm ? Number(existing.artwork_height_cm) / 2.54 : 0));
      if (!Number.isFinite(widthIn) || widthIn <= 0 || !Number.isFinite(heightIn) || heightIn <= 0) return NextResponse.json({ error: 'Enter both painting dimensions in inches.' }, { status: 400 });
      update.artwork_width_in = Math.round(widthIn * 100) / 100;
      update.artwork_height_in = Math.round(heightIn * 100) / 100;
      update.artwork_width_cm = Math.round(widthIn * 2.54 * 100) / 100;
      update.artwork_height_cm = Math.round(heightIn * 2.54 * 100) / 100;
      update.dimensions = `${update.artwork_width_in} × ${update.artwork_height_in} in`;
    } else if (artist.creator_role !== 'Photographer' && (update.artwork_width_cm !== undefined || update.artwork_height_cm !== undefined)) {
      const widthIn = Number(update.artwork_width_cm ?? existing.artwork_width_cm) / 2.54;
      const heightIn = Number(update.artwork_height_cm ?? existing.artwork_height_cm) / 2.54;
      if (!Number.isFinite(widthIn) || widthIn <= 0 || !Number.isFinite(heightIn) || heightIn <= 0) return NextResponse.json({ error: 'Enter both painting dimensions in inches.' }, { status: 400 });
      update.artwork_width_in = Math.round(widthIn * 100) / 100;
      update.artwork_height_in = Math.round(heightIn * 100) / 100;
      update.artwork_width_cm = Math.round(widthIn * 2.54 * 100) / 100;
      update.artwork_height_cm = Math.round(heightIn * 2.54 * 100) / 100;
      update.dimensions = `${update.artwork_width_in} × ${update.artwork_height_in} in`;
    }
    if (painterDetailsRequested) {
      const savedOptions = update.presentation_options || existing.presentation_options || {};
      const framedRequired = (savedOptions.options || []).some((option) => option.key === 'framed' || option.framed_status === 'Framed')
        || update.framed_status === 'Framed' || existing.framed_status === 'Framed';
      const artworkDimensions = getArtworkDimensionsIn({ ...existing, ...update });
      const artworkWidth = artworkDimensions.widthIn;
      const artworkHeight = artworkDimensions.heightIn;
      if (!Number.isFinite(artworkWidth) || artworkWidth <= 0 || !Number.isFinite(artworkHeight) || artworkHeight <= 0) {
        return NextResponse.json({ error: 'Enter or confirm both actual artwork dimensions in inches before saving courier packaging details. Legacy artwork sizes are read automatically when they are stored as “width × height in”.' }, { status: 400 });
      }
      // Old listings did not always have outside frame dimensions saved. Resolve
      // them from the artwork size so a legacy framed listing remains editable
      // and cannot fail checkout solely because its frame metadata is missing.
      const frameDimensions = framedRequired ? resolveFramedOuterDimensions({
        ...existing,
        ...update,
        artwork_width_in: artworkWidth,
        artwork_height_in: artworkHeight,
        presentation_options: savedOptions,
        framed_outer_width_in: body.framed_outer_width_in ?? savedOptions.framed_outer_width_in,
        framed_outer_height_in: body.framed_outer_height_in ?? savedOptions.framed_outer_height_in,
      }) : { framed_outer_width_in: null, framed_outer_height_in: null };
      const outerFramedWidthIn = frameDimensions.framed_outer_width_in;
      const outerFramedHeightIn = frameDimensions.framed_outer_height_in;
      const selectedStatus = update.framed_status || existing.framed_status || 'Unframed';
      const isFramed = selectedStatus === 'Framed';
      const requestedMethod = body.packaging_method ?? savedOptions.packaging_method;
      const packagingMethod = isFramed
        ? 'reinforced_framed_box'
        : String(requestedMethod || getDefaultPainterPackagingMethod({ framedStatus: selectedStatus, deliveryFormat: update.delivery_format || existing.delivery_format }));
      const requestedDepth = body.packaging_depth_in ?? savedOptions.packaging_depth_in;
      const packagingDepth = packagingMethod === 'heavy_duty_rolled_tube'
        ? null
        : (isFramed ? 2.2 : (requestedDepth ?? getDefaultPainterPackagingDepth(packagingMethod)));
      const manualPackedWeightKg = body.manual_packed_weight_kg ?? body.presentation_options?.manual_packed_weight_kg ?? savedOptions.manual_packed_weight_kg ?? null;
      const manualPackedDimensionsCm = {
        length_cm: body.manual_packed_length_cm ?? body.presentation_options?.manual_packed_length_cm ?? savedOptions.manual_packed_length_cm ?? null,
        breadth_cm: body.manual_packed_breadth_cm ?? body.presentation_options?.manual_packed_breadth_cm ?? savedOptions.manual_packed_breadth_cm ?? null,
        height_cm: body.manual_packed_height_cm ?? body.presentation_options?.manual_packed_height_cm ?? savedOptions.manual_packed_height_cm ?? null,
      };
      try {
        const parcel = calculatePainterParcel({
          artworkWidthIn: artworkWidth,
          artworkHeightIn: artworkHeight,
          framedStatus: selectedStatus,
          outerFramedWidthIn,
          outerFramedHeightIn,
          packagingMethod,
          packagingDepthIn: packagingDepth,
          manualPackedWeightKg,
          manualPackedDimensionsCm,
          legacyPackedWeightKg: !savedOptions.weight_basis && Number(existing.weight_kg) >= 0.2 ? existing.weight_kg : null,
        });
        const framedParcel = framedRequired ? calculatePainterParcel({
          artworkWidthIn: artworkWidth,
          artworkHeightIn: artworkHeight,
          framedStatus: 'Framed',
          outerFramedWidthIn,
          outerFramedHeightIn,
          packagingMethod: 'reinforced_framed_box',
          packagingDepthIn: 2.2,
        }) : null;
        update.artwork_width_in = Math.round(artworkWidth * 100) / 100;
        update.artwork_height_in = Math.round(artworkHeight * 100) / 100;
        update.artwork_width_cm = Math.round(artworkWidth * 2.54 * 100) / 100;
        update.artwork_height_cm = Math.round(artworkHeight * 2.54 * 100) / 100;
        // Keep the public size callout consistent with the saved inch values.
        if (body.artwork_width_in !== undefined || body.artwork_height_in !== undefined || body.artwork_width_cm !== undefined || body.artwork_height_cm !== undefined || !String(existing.dimensions || '').trim()) {
          update.dimensions = `${update.artwork_width_in} × ${update.artwork_height_in} in`;
        }
        update.presentation_options = {
          ...savedOptions,
          ...frameDimensions,
          packaging_method: parcel.packaging_method,
          packaging_method_label: parcel.packaging_method_label,
          packaging_depth_in: parcel.packaging_depth_in,
          manual_packed_weight_kg: parcel.manual_packed_weight_kg,
          manual_packed_length_cm: parcel.manual_packed_length_cm,
          manual_packed_breadth_cm: parcel.manual_packed_breadth_cm,
          manual_packed_height_cm: parcel.manual_packed_height_cm,
          dimensions_basis: parcel.dimensions_basis,
          volumetric_weight_kg: parcel.volumetric_weight_kg,
          billable_weight_kg: parcel.billable_weight_kg,
          dead_weight_kg: parcel.dead_weight_kg,
          weight_basis: parcel.weight_basis,
          self_packing_cost: Number(savedOptions.self_packing_cost || 0),
          framed_outer_width_in: framedRequired ? Number(outerFramedWidthIn) : null,
          framed_outer_height_in: framedRequired ? Number(outerFramedHeightIn) : null,
          framed_packaging_method: framedRequired ? 'reinforced_framed_box' : null,
          framed_packaging_depth_in: framedRequired ? 2.2 : null,
          framed_parcel_preview: framedParcel ? {
            length_cm: framedParcel.length_cm,
            breadth_cm: framedParcel.breadth_cm,
            height_cm: framedParcel.height_cm,
            dead_weight_kg: framedParcel.dead_weight_kg,
            billable_weight_kg: framedParcel.billable_weight_kg,
          } : null,
        };
        update.weight_kg = parcel.weight_kg;
        update.length_cm = parcel.length_cm;
        update.breadth_cm = parcel.breadth_cm;
        update.height_cm = parcel.height_cm;
        delete update.self_packing_cost;
        delete update.framed_outer_width_in;
        delete update.framed_outer_height_in;
        delete update.packaging_method;
        delete update.packaging_depth_in;
        delete update.manual_packed_weight_kg;
        delete update.manual_packed_length_cm;
        delete update.manual_packed_breadth_cm;
        delete update.manual_packed_height_cm;
      } catch (packagingError) { return NextResponse.json({ error: packagingError.message }, { status: 400 }); }
    }
    if (update.category !== undefined && !['Painting', 'Photography'].includes(update.category)) return NextResponse.json({ error: 'Choose Painting or Photography as the art form.' }, { status: 400 });
    if (['title', 'medium', 'dimensions'].some((key) => update[key] !== undefined && !String(update[key]).trim())) return NextResponse.json({ error: 'Title, medium and dimensions cannot be blank.' }, { status: 400 });

    const limit = artist.creator_role === 'Photographer' ? 1 : 5;
    const previous = Array.isArray(existing.gallery_images) && existing.gallery_images.length ? existing.gallery_images : [existing.image_url].filter(Boolean);
    const existingMasterPaths = Array.isArray(existing.master_storage_paths) ? existing.master_storage_paths : [];
    const previousMasterPaths = previous.map((_, index) => existingMasterPaths[index] || (index === 0 ? existing.high_res_storage_path : index === 1 ? existing.framed_storage_path : '') || '');
    const replacePrimary = artist.creator_role !== 'Photographer' && body.approved_crop === true && body.replace_primary_photo !== undefined;
    if (replacePrimary && (!uploads.length || body.replace_primary_photo !== previous[0])) {
      return NextResponse.json({ error: 'The main artwork photo changed. Reopen Edit Details and select it again.' }, { status: 409 });
    }
    let redundantMaster = null;
    let retained = previous;
    let retainedMasterPaths = previousMasterPaths;
    if (requestedGalleryImages !== null) {
      if (!Array.isArray(requestedGalleryImages) || requestedGalleryImages.some((url) => typeof url !== 'string' || !previous.includes(url))) {
        return NextResponse.json({ error: 'Only photos already attached to this artwork can be retained.' }, { status: 400 });
      }
      retained = [...new Set(requestedGalleryImages)];
      retainedMasterPaths = retained.map((url) => {
        const previousIndex = previous.indexOf(url);
        return previousMasterPaths[previousIndex] || '';
      });
      if (!retained.length && !uploads.length) return NextResponse.json({ error: 'Keep at least one artwork photo.' }, { status: 400 });
      update.gallery_images = retained;
      update.master_storage_paths = retainedMasterPaths;
      update.high_res_storage_path = retainedMasterPaths[0] || null;
    }
    if (replacePrimary) {
      const oldPrimary = previous[0];
      retainedMasterPaths = retainedMasterPaths.filter((_, index) => retained[index] !== oldPrimary);
      retained = retained.filter((url) => url !== oldPrimary);
    }

    if (uploads.length) {
      if (retained.length + uploads.length > limit) return NextResponse.json({ error: `This studio may store up to ${limit} photos per artwork.` }, { status: 400 });
      const appended = [];
      const appendedMasters = [];
      for (const file of uploads) {
        const masterPath = String(file?.master_path || '');
        const previewPath = String(file?.preview_path || '');
        const masterOk = new RegExp(`^artist-masters/${user.id}/[a-f0-9-]{36}/master\.(jpg|png|webp|avif|tif)$`, 'i').test(masterPath);
        const previewOk = new RegExp(`^${artist.id}/[a-f0-9-]{36}/(?:preview\\.(jpg|png)|preview-native-(?:[1-9]|[12][0-9]|3[0-2])\\.png)$`, 'i').test(previewPath);
        if (!masterOk || !previewOk) return NextResponse.json({ error: 'An artwork upload path is invalid. Please upload your images again.' }, { status: 400 });
        const originalBytes = Number(file.size_bytes || 0);
        const previewBytes = Number(file.preview_size_bytes || 0);
        if (!Number.isSafeInteger(originalBytes) || originalBytes < 1 || originalBytes > 50 * 1024 * 1024 || !Number.isFinite(previewBytes) || previewBytes < 1 || previewBytes > 5 * 1024 * 1024) {
          return NextResponse.json({ error: 'Each original artwork photo must be 50 MB or smaller, and each compressed preview must be 5 MB or smaller.' }, { status: 400 });
        }
        const masterFolder = masterPath.slice(0, masterPath.lastIndexOf('/'));
        const previewFolder = previewPath.slice(0, previewPath.lastIndexOf('/'));
        const [masterList, previewList] = await Promise.all([
          supabase.storage.from('artist-masters').list(masterFolder, { limit: 20 }),
          supabase.storage.from('artworks').list(previewFolder, { limit: 40 }),
        ]);
        if (masterList.error) throw masterList.error;
        if (previewList.error) throw previewList.error;
        if (!(masterList.data || []).some((row) => row.name === masterPath.split('/').pop()) || !completeSurface(previewPath, previewList.data)) return NextResponse.json({ error: 'One or more artwork files have not finished uploading. Please retry.' }, { status: 400 });
        uploadedMasterPaths.push(masterPath);
        uploadedPreviewPaths.push(...surfaceFiles(previewPath));
        appendedMasters.push(masterPath);
        appended.push(supabase.storage.from('artworks').getPublicUrl(previewPath).data.publicUrl);
      }
      if (replacePrimary && body.reuse_primary_master === true && previousMasterPaths[0]) {
        redundantMaster = appendedMasters[0];
        appendedMasters[0] = previousMasterPaths[0];
      }
      update.gallery_images = replacePrimary ? [appended[0], ...retained, ...appended.slice(1)] : [...retained, ...appended];
      update.master_storage_paths = replacePrimary ? [appendedMasters[0], ...retainedMasterPaths, ...appendedMasters.slice(1)] : [...retainedMasterPaths, ...appendedMasters];
      update.high_res_storage_path = update.master_storage_paths[0] || null;
    }

    const nextFramedStatus = artist.creator_role === 'Photographer' ? 'Unframed' : (update.framed_status || existing.framed_status || 'Unframed');
    const finalGalleryImages = update.gallery_images !== undefined ? update.gallery_images : previous;
    const finalMasterPaths = update.master_storage_paths !== undefined ? update.master_storage_paths : previousMasterPaths;
    if (update.gallery_images !== undefined) {
      if (!update.gallery_images.length) return NextResponse.json({ error: 'Keep at least one artwork photo.' }, { status: 400 });
      if (artist.creator_role === 'Photographer' && update.gallery_images.length !== 1) return NextResponse.json({ error: 'A Fine-Art Photography listing must keep exactly one master photograph.' }, { status: 400 });
      if (update.gallery_images.length > limit) return NextResponse.json({ error: artist.creator_role === 'Photographer' ? 'A Fine-Art Photography listing must contain exactly one master photograph.' : 'An Original Painting may keep one master photo and up to four optional supporting views.' }, { status: 400 });
      update.image_url = update.gallery_images[0];
      if (artist.creator_role !== 'Photographer' && existing.image_url !== update.image_url) update.clean_crop_box = body.approved_crop === true
        ? {version:2,displayVersion:PAINTING_DISPLAY_VERSION,manual:true,xmin:0,ymin:0,xmax:1000,ymax:1000} : null;
    }
    if (artist.creator_role !== 'Photographer') {
      if (nextFramedStatus === 'Framed') {
        update.framed_image_url = finalGalleryImages[1] || null;
        update.framed_storage_path = finalMasterPaths[1] || null;
      } else {
        update.framed_image_url = null;
        update.framed_storage_path = null;
      }
    }
    if (!Object.keys(update).length) return NextResponse.json({ error: 'No changes supplied.' }, { status: 400 });
    let save = supabase.from('paintings').update(update).eq('id', id).eq('artist_id', artist.id);
    if (isArtOAdda) save = save.eq('collective_pricing_pending', Boolean(existing.collective_pricing_pending));
    if (resizedBox) save = save.eq('image_url', body.resize_image_url);
    if (replacePrimary) save = save.eq('image_url', body.replace_primary_photo);
    const { data, error } = await save.select('*').single();
    if (error) throw error;
    if (artist.creator_role !== 'Photographer' && !data.clean_crop_box?.manual && String(data.image_url || '') !== String(existing.image_url || '')) {
      after(async () => {
        try { await detectAndSaveCleanCropBox(supabase, data.id, data.image_url); }
        catch (cropError) { console.error(`Automatic raw-painting isolation failed for ${data.id}:`, cropError?.message || cropError); }
      });
    }
    const removedPaths = previous.filter((url) => !data.gallery_images?.includes(url)).map(storagePathFromUrl).filter(Boolean).flatMap(surfaceFiles);
    if (removedPaths.length) { try { await supabase.storage.from('artworks').remove(removedPaths); } catch {} }
    const retainedMasterSet = new Set(Array.isArray(data.master_storage_paths) ? data.master_storage_paths.filter(Boolean) : []);
    const removedMasterPaths = [...new Set([redundantMaster, ...previousMasterPaths].filter((path) => path && path.startsWith('artist-masters/') && !retainedMasterSet.has(path)))];
    if (removedMasterPaths.length) { try { await supabase.storage.from('artist-masters').remove(removedMasterPaths); } catch {} }
    return NextResponse.json({ painting: data });
  } catch (error) {
    const supabase = requireServiceRole();
    if (uploadedMasterPaths.length) { try { await supabase.storage.from('artist-masters').remove(uploadedMasterPaths); } catch {} }
    if (uploadedPreviewPaths.length) { try { await supabase.storage.from('artworks').remove(uploadedPreviewPaths); } catch {} }
    return NextResponse.json({ error: error.message || 'Could not update artwork.' }, { status: 400 });
  }
}

export async function DELETE(request, { params }) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const { id } = await params;
    const supabase = requireServiceRole();
    const artist = await getArtistForPortal(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Artist profile not found.' }, { status: 404 });
    const isArtOAdda = artist.creator_role !== 'Photographer' && String(artist.organization_name || '').trim() === ART_O_ADDA_NAME;
    if (!isArtOAdda && !(await isArtistFoundingApproved(supabase, artist))) {
      return NextResponse.json({ error: 'Locked — This section will only open once Artiste™ approves your Founding Artist application.' }, { status: 403 });
    }
    if (artist.is_suspended) return NextResponse.json({ error: 'Your Artist account is suspended by the Artiste™ owner.' }, { status: 403 });
    const { data: painting, error: readError } = await supabase.from('paintings').select('id,image_url,gallery_images,master_storage_paths,high_res_storage_path').eq('id', id).eq('artist_id', artist.id).single();
    if (readError) throw readError;
    const { error } = await supabase.from('paintings').delete().eq('id', id).eq('artist_id', artist.id);
    if (error) throw error;
    const urls = [...new Set([painting.image_url, ...(Array.isArray(painting.gallery_images) ? painting.gallery_images.map((image) => typeof image === 'string' ? image : image?.url) : [])].filter(Boolean))];
    const paths = urls.map(storagePathFromUrl).filter(Boolean).flatMap(surfaceFiles);
    if (paths.length) await supabase.storage.from('artworks').remove(paths);
    const masterPaths = [...new Set([...(Array.isArray(painting.master_storage_paths) ? painting.master_storage_paths : []), painting.high_res_storage_path].filter(Boolean))];
    const newMasterPaths = masterPaths.filter((path) => path.startsWith('artist-masters/'));
    const legacyMasterPaths = masterPaths.filter((path) => !path.startsWith('artist-masters/'));
    if (newMasterPaths.length) await supabase.storage.from('artist-masters').remove(newMasterPaths);
    if (legacyMasterPaths.length) await supabase.storage.from('painting-masters').remove(legacyMasterPaths);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not delete artwork.' }, { status: 400 });
  }
}
