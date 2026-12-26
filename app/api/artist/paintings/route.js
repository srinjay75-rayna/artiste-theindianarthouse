import { NextResponse, after } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';
import { calculatePhotographyGrade, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { PAINTING_DELIVERY_FORMATS, validateArtistVideoUrls, validatePaintingPresentationOptions } from '@/lib/artist-presentation';
import { calculatePainterParcel, getDefaultPainterPackagingDepth, getDefaultPainterPackagingMethod, resolveFramedOuterDimensions } from '@/lib/painter-packaging';
import { enrichPhotographyInventory } from '@/lib/photography-inventory';
import { isArtOAddaSessionRequest } from '@/lib/art-o-adda-session';
import { ART_O_ADDA_NAME, ART_O_ADDA_OWNER } from '@/lib/art-o-adda';
import { detectAndSaveCleanCropBox } from '@/lib/clean-crop-box';

export const runtime = 'nodejs';
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/tiff']);
const IMAGE_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/tiff': 'tif' };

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

function imageLimit(category) { return category === 'Photography' ? 1 : 5; }

function normalisePhotoAspectRatio(value) {
  const raw = String(value || '').trim().replace(/\s/g, '');
  const match = raw.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (!match) throw new Error('Enter the photograph aspect ratio as width:height, for example 2:3, 3:2, 4:3 or 1:1.');
  const width = Number(match[1]);
  const height = Number(match[2]);
  const ratio = width / height;
  if (!Number.isFinite(ratio) || width <= 0 || height <= 0 || width > 10000 || height > 10000 || ratio < 0.1 || ratio > 10) {
    throw new Error('The photograph aspect ratio is outside the supported range.');
  }
  return `${match[1]}:${match[2]}`;
}

export async function GET(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await getArtistForPortal(supabase, user);
    if (!artist) return NextResponse.json({ paintings: [], error: 'Create your artist profile first.' }, { status: 404 });
    const paintings = [];
    for (let start = 0; ; start += 1000) {
      const { data, error } = await supabase.from('paintings').select('*').eq('artist_id', artist.id).order('created_at', { ascending: false }).range(start, start + 999);
      if (error) throw error;
      paintings.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const roleTaggedPaintings = paintings.map((painting) => ({
      ...painting,
      category: artist.creator_role === 'Photographer' ? 'Photography' : (painting.category || 'Painting'),
      creator_role: artist.creator_role || 'Painter',
    }));
    return NextResponse.json({ paintings: await enrichPhotographyInventory(supabase, roleTaggedPaintings) });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load your artworks.' }, { status: 401 });
  }
}

export async function POST(request) {
  const uploadedMasterPaths = [];
  const uploadedPreviewPaths = [];
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await getArtistForPortal(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Create your Artist profile before listing an artwork.' }, { status: 403 });
    const isArtOAdda = isArtOAddaSessionRequest(request) || String(artist.organization_name || '').trim() === ART_O_ADDA_NAME;
    if (isArtOAdda && (artist.organization_name !== ART_O_ADDA_NAME || artist.is_approved !== true || Number(artist.commission_rate) !== 0.30 || Number(artist.organization_commission_rate) !== 0.15)) {
      const { data: forcedArtist, error: forceError } = await supabase.from('artists').update({ organization_name: ART_O_ADDA_NAME, organization_owner_name: ART_O_ADDA_OWNER, commission_rate: 0.30, organization_commission_rate: 0.15, is_approved: true, approved: true }).eq('id', artist.id).select('*').single();
      if (forceError) throw forceError;
      artist.organization_name = forcedArtist.organization_name; artist.organization_owner_name = forcedArtist.organization_owner_name; artist.commission_rate = forcedArtist.commission_rate; artist.organization_commission_rate = forcedArtist.organization_commission_rate; artist.is_approved = true;
    }
    if (!isArtOAdda && !(await isArtistFoundingApproved(supabase, artist))) return NextResponse.json({ error: 'Locked — This section will only open once Artiste™ approves your Founding Artist application.' }, { status: 403 });
    if (artist.is_suspended) return NextResponse.json({ error: 'Your Artist account is currently suspended by the Artiste™ owner. Please contact support.' }, { status: 403 });

    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, 'utf8') > 32 * 1024) return NextResponse.json({ error: 'Artwork details are too large. Upload photos directly to Storage and retry.' }, { status: 413 });
    const body = JSON.parse(rawBody || '{}');
    if (body.artist_id && String(body.artist_id) !== String(artist.id)) return NextResponse.json({ error: 'The submitted Artist profile does not match your signed-in account.' }, { status: 403 });

    // A creator's authenticated role is authoritative; the browser cannot switch art forms.
    const photographerStudio = artist.creator_role === 'Photographer';
    const category = photographerStudio ? 'Photography' : 'Painting';
    const files = Array.isArray(body.files) ? body.files : [];
    const limit = 5;
    if ((photographerStudio && files.length !== 1) || (!photographerStudio && (files.length < 1 || files.length > limit))) {
      return NextResponse.json({ error: photographerStudio ? 'Upload exactly 1 high-resolution Fine-Art Photography master image.' : 'Upload 1 master original artwork photo; up to 4 additional views are optional.' }, { status: 400 });
    }
    const galleryImages = [];
    const masterPaths = [];
    for (const file of files) {
      const masterPath = String(file?.master_path || '');
      const previewPath = String(file?.preview_path || '');
      const masterOk = new RegExp(`^artist-masters/${user.id}/[a-f0-9-]{36}/master\\.(jpg|png|webp|avif|tif)$`, 'i').test(masterPath);
      const previewOk = new RegExp(`^${artist.id}/[a-f0-9-]{36}/preview\\.jpg$`, 'i').test(previewPath);
      if (!masterOk || !previewOk) return NextResponse.json({ error: 'An artwork upload path is invalid. Please upload your images again.' }, { status: 400 });
      uploadedMasterPaths.push(masterPath);
      uploadedPreviewPaths.push(previewPath);
      const masterFolder = masterPath.slice(0, masterPath.lastIndexOf('/'));
      const previewFolder = previewPath.slice(0, previewPath.lastIndexOf('/'));
      const [masterList, previewList] = await Promise.all([
        supabase.storage.from('artist-masters').list(masterFolder, { limit: 20 }),
        supabase.storage.from('artworks').list(previewFolder, { limit: 20 }),
      ]);
      if (masterList.error) throw masterList.error;
      if (previewList.error) throw previewList.error;
      const masterName = masterPath.split('/').pop();
      const previewName = previewPath.split('/').pop();
      if (!(masterList.data || []).some((item) => item.name === masterName) || !(previewList.data || []).some((item) => item.name === previewName)) {
        return NextResponse.json({ error: 'One or more artwork files have not finished uploading. Please retry.' }, { status: 400 });
      }
      const originalBytes = Number(file.size_bytes || 0);
      const previewBytes = Number(file.preview_size_bytes || 0);
      if (!Number.isSafeInteger(originalBytes) || originalBytes < 1 || originalBytes > 50 * 1024 * 1024 || !Number.isFinite(previewBytes) || previewBytes < 1 || previewBytes > 5 * 1024 * 1024) {
        return NextResponse.json({ error: 'Each original artwork photo must be 50 MB or smaller, and each compressed preview must be 5 MB or smaller.' }, { status: 400 });
      }
      galleryImages.push(supabase.storage.from('artworks').getPublicUrl(previewPath).data.publicUrl);
      masterPaths.push(masterPath);
    }

    const title = String(body.title || '').trim();
    const medium = photographerStudio ? 'Fine-Art Photography' : String(body.medium || '').trim();
    const description = String(body.description || '').trim().slice(0, 3000);
    const deliveryFormats = PAINTING_DELIVERY_FORMATS;
    let presentationOptions = null;
    let framedStatus = photographerStudio ? 'Unframed' : (body.framed_status === 'Framed' ? 'Framed' : 'Unframed');
    let deliveryFormat = photographerStudio ? 'Rolled Canvas (Unstretched, Shipped in Protective Tube)' : String(body.delivery_format || deliveryFormats[0]).trim();
    let deliveryFormatOther = String(body.delivery_format_other || '').trim().slice(0, 160);
    if (!photographerStudio) {
      try {
        const requestedSelfPackingCost = body.self_packing_cost ?? body.presentation_options?.self_packing_cost;
        if (requestedSelfPackingCost === undefined || requestedSelfPackingCost === null || String(requestedSelfPackingCost).trim() === '' || !Number.isFinite(Number(requestedSelfPackingCost)) || Number(requestedSelfPackingCost) < 0) {
          throw new Error('Enter your Artist Protective Packaging Charge (₹). Use 0 when no separate charge is required.');
        }
        presentationOptions = validatePaintingPresentationOptions(body.presentation_options, {
          framed_status: framedStatus,
          delivery_format: deliveryFormat,
          delivery_format_other: deliveryFormatOther,
          price: body.price,
          self_packing_cost: requestedSelfPackingCost,
        });
      } catch (presentationError) { return NextResponse.json({ error: presentationError.message }, { status: 400 }); }
      if (isArtOAdda) presentationOptions = { ...presentationOptions, pickup_origin: body.presentation_options?.pickup_origin === 'art_o_adda_studio' ? 'art_o_adda_studio' : 'artist_personal' };
      const defaultPresentation = presentationOptions.options.find((option) => option.key === presentationOptions.default_key);
      framedStatus = defaultPresentation.framed_status;
      deliveryFormat = defaultPresentation.delivery_format;
      deliveryFormatOther = defaultPresentation.delivery_format_other;
      body.price = String(defaultPresentation.price);
    }
    const packingMode = 'self';
    if (!deliveryFormats.includes(deliveryFormat)) return NextResponse.json({ error: 'Choose a supported artwork presentation format.' }, { status: 400 });
    if (deliveryFormat === 'Other (Specify exact format)' && !deliveryFormatOther) return NextResponse.json({ error: 'Specify the exact presentation and packing format.' }, { status: 400 });
    // All new Painter listings use Artist Self-Packing; legacy partner settings are not accepted for new work.

    let videoUrls = [];
    let seriesCollection = '';
    let captureLocation = '';
    let captureYear = null;
    let cameraCaptureNotes = '';
    let photoOrientation = '';
    let editionCap = null;
    try {
      videoUrls = validateArtistVideoUrls(body.video_urls);
      if (photographerStudio) {
        seriesCollection = String(body.series_collection || '').trim().slice(0, 160);
        captureLocation = String(body.capture_location || '').trim().slice(0, 180);
        cameraCaptureNotes = String(body.camera_capture_notes || '').trim().slice(0, 1000);
        photoOrientation = String(body.photo_orientation || '').trim().toLowerCase();
        if (photoOrientation && !['portrait', 'landscape', 'square', 'panoramic'].includes(photoOrientation)) throw new Error('Choose Portrait, Landscape, Square or Panoramic orientation.');
        if (body.capture_year !== undefined && String(body.capture_year).trim() !== '') {
          captureYear = Number(body.capture_year);
          if (!Number.isInteger(captureYear) || captureYear < 1800 || captureYear > 3000) throw new Error('Enter a valid capture year.');
        }
        if (body.edition_cap !== undefined && String(body.edition_cap).trim() !== '') {
          editionCap = Number(body.edition_cap);
          if (!Number.isInteger(editionCap) || editionCap < 1 || editionCap > 10000) throw new Error('Edition cap must be a whole number from 1 to 10,000.');
        }
      }
    } catch (metadataError) { return NextResponse.json({ error: metadataError.message }, { status: 400 }); }

    const numeric = {};
    let artistFeeGrade1 = null;
    let photoAspectRatio = null;
    let artworkWidthIn = null;
    let artworkHeightIn = null;
    let dimensions = '';
    let stockQuantity = photographerStudio ? 65 : Number(body.stock_quantity || 1);
    const editionDetails = String(body.edition_details || '').trim().slice(0, 180);
    const printDetails = String(body.print_details || '').trim().slice(0, 240);
    if (!Number.isInteger(stockQuantity) || stockQuantity < 1 || stockQuantity > 10000) return NextResponse.json({ error: 'Stock quantity must be a whole number from 1 to 10,000.' }, { status: 400 });

    if (photographerStudio) {
      try {
        const experienceYears15Plus = Boolean(artist.experience_years_15_plus);
        const requestedArtistFee = Number(body.artist_fee_grade_1);
        if (!experienceYears15Plus && (!Number.isFinite(requestedArtistFee) || requestedArtistFee > 1500)) {
          throw new Error('Under 15 Years photographers may set a Grade I Artist Fee of no more than ₹1,500.');
        }
        artistFeeGrade1 = validateGradeOneArtistFee(body.artist_fee_grade_1, experienceYears15Plus);
        photoAspectRatio = normalisePhotoAspectRatio(body.photo_aspect_ratio);
      } catch (feeError) { return NextResponse.json({ error: feeError.message }, { status: 400 }); }
      const gradeOne = calculatePhotographyGrade(artistFeeGrade1, 1);
      numeric.price = gradeOne.collector_price;
      numeric.weight_kg = 1; numeric.length_cm = 48; numeric.breadth_cm = 36; numeric.height_cm = 6;
      const { error: artistFeeSaveError } = await supabase.from('artists').update({ grade_1_artist_fee: artistFeeGrade1 }).eq('id', artist.id);
      if (artistFeeSaveError) throw artistFeeSaveError;
      dimensions = 'Grades I–IV · Limited Editions (30 / 20 / 10 / 5)';
    } else {
      artworkWidthIn = Number(body.artwork_width_in);
      artworkHeightIn = Number(body.artwork_height_in);
      if (!Number.isFinite(artworkWidthIn) || artworkWidthIn <= 0 || artworkWidthIn > 1000 || !Number.isFinite(artworkHeightIn) || artworkHeightIn <= 0 || artworkHeightIn > 1000) {
        return NextResponse.json({ error: 'Enter the actual artwork width and height in inches.' }, { status: 400 });
      }
      numeric.artwork_width_cm = Number((artworkWidthIn * 2.54).toFixed(2));
      numeric.artwork_height_cm = Number((artworkHeightIn * 2.54).toFixed(2));
      numeric.price = Number(body.price);
      if (!Number.isFinite(numeric.price) || numeric.price <= 0 || numeric.price > 100000000) return NextResponse.json({ error: 'Artwork price must be a positive number.' }, { status: 400 });
      const framedOptionExists = presentationOptions.options.some((option) => option.key === 'framed' || option.framed_status === 'Framed');
      const framedRequired = framedStatus === 'Framed' || framedOptionExists;
      const outerDimensions = framedRequired ? resolveFramedOuterDimensions({
        artwork_width_in: artworkWidthIn,
        artwork_height_in: artworkHeightIn,
        framed_outer_width_in: body.framed_outer_width_in,
        framed_outer_height_in: body.framed_outer_height_in,
        presentation_options: body.presentation_options,
      }) : { framed_outer_width_in: null, framed_outer_height_in: null };
      const outerFramedWidthIn = outerDimensions.framed_outer_width_in;
      const outerFramedHeightIn = outerDimensions.framed_outer_height_in;
      const packagingMethod = framedStatus === 'Framed'
        ? 'reinforced_framed_box'
        : String(body.packaging_method || body.presentation_options?.packaging_method || getDefaultPainterPackagingMethod({ framedStatus, deliveryFormat }));
      const packagingDepth = packagingMethod === 'heavy_duty_rolled_tube'
        ? null
        : (framedStatus === 'Framed' ? 2.2 : (body.packaging_depth_in ?? body.presentation_options?.packaging_depth_in ?? getDefaultPainterPackagingDepth(packagingMethod)));
      const manualPackedWeightKg = body.manual_packed_weight_kg ?? body.presentation_options?.manual_packed_weight_kg ?? null;
      const manualPackedDimensionsCm = {
        length_cm: body.manual_packed_length_cm ?? body.presentation_options?.manual_packed_length_cm ?? null,
        breadth_cm: body.manual_packed_breadth_cm ?? body.presentation_options?.manual_packed_breadth_cm ?? null,
        height_cm: body.manual_packed_height_cm ?? body.presentation_options?.manual_packed_height_cm ?? null,
      };
      try {
        const parcel = calculatePainterParcel({
          artworkWidthIn, artworkHeightIn, framedStatus, outerFramedWidthIn, outerFramedHeightIn,
          packagingMethod, packagingDepthIn: packagingDepth, manualPackedWeightKg, manualPackedDimensionsCm,
        });
        const framedParcel = framedRequired ? calculatePainterParcel({
          artworkWidthIn, artworkHeightIn, framedStatus: 'Framed', outerFramedWidthIn, outerFramedHeightIn,
          packagingMethod: 'reinforced_framed_box', packagingDepthIn: 2.2,
        }) : null;
        numeric.weight_kg = parcel.weight_kg;
        numeric.length_cm = parcel.length_cm;
        numeric.breadth_cm = parcel.breadth_cm;
        numeric.height_cm = parcel.height_cm;
        presentationOptions = {
          ...presentationOptions,
          ...outerDimensions,
          self_packing_cost: Number(presentationOptions.self_packing_cost),
          packaging_method: parcel.packaging_method,
          packaging_method_label: parcel.packaging_method_label,
          packaging_depth_in: parcel.packaging_depth_in,
          manual_packed_weight_kg: parcel.manual_packed_weight_kg,
          manual_packed_length_cm: parcel.manual_packed_length_cm,
          manual_packed_breadth_cm: parcel.manual_packed_breadth_cm,
          manual_packed_height_cm: parcel.manual_packed_height_cm,
          manual_packed_for_key: String(body.presentation_options?.manual_packed_for_key || presentationOptions.default_key || (framedStatus === 'Framed' ? 'framed' : 'unframed')).toLowerCase(),
          dimensions_basis: parcel.dimensions_basis,
          volumetric_weight_kg: parcel.volumetric_weight_kg,
          billable_weight_kg: parcel.billable_weight_kg,
          dead_weight_kg: parcel.dead_weight_kg,
          weight_basis: parcel.weight_basis,
          framed_outer_width_in: framedRequired ? Number(outerFramedWidthIn) : null,
          framed_outer_height_in: framedRequired ? Number(outerFramedHeightIn) : null,
          framed_packaging_method: framedRequired ? 'reinforced_framed_box' : null,
          framed_packaging_depth_in: framedRequired ? 2.2 : null,
          framed_parcel_preview: framedParcel ? { length_cm: framedParcel.length_cm, breadth_cm: framedParcel.breadth_cm, height_cm: framedParcel.height_cm, dead_weight_kg: framedParcel.dead_weight_kg, billable_weight_kg: framedParcel.billable_weight_kg } : null,
        };
      } catch (packagingError) { return NextResponse.json({ error: packagingError.message }, { status: 400 }); }
      dimensions = `${Number(artworkWidthIn.toFixed(2))} × ${Number(artworkHeightIn.toFixed(2))} in`;
    }
    if (!title || title.length > 120 || (!photographerStudio && (!medium || medium.length > 120))) return NextResponse.json({ error: 'Enter a valid artwork title and medium.' }, { status: 400 });

    const { data, error } = await supabase.from('paintings').insert({
      title, medium, dimensions, ...(!photographerStudio ? { artwork_width_in: artworkWidthIn, artwork_height_in: artworkHeightIn } : {}), description, framed_status: framedStatus, delivery_format: deliveryFormat, delivery_format_other: deliveryFormatOther,
      packing_mode: packingMode, gallery_images: galleryImages,
      presentation_options: photographerStudio ? {} : presentationOptions,
      video_urls: videoUrls,
      series_collection: seriesCollection, capture_location: captureLocation, capture_year: captureYear,
      camera_capture_notes: cameraCaptureNotes, photo_orientation: photoOrientation, edition_cap: editionCap,
      framed_image_url: framedStatus === 'Framed' ? galleryImages[1] : null,
      framed_storage_path: framedStatus === 'Framed' ? masterPaths[1] : null,
      certificate_id: photographerStudio ? `ART-COA-${crypto.randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}` : null,
      category, ...numeric, image_url: galleryImages[0], stock_quantity: stockQuantity,
      high_res_storage_path: masterPaths[0], master_storage_paths: masterPaths,
      edition_details: photographerStudio ? 'Limited edition · Grades I–IV · 30 / 20 / 10 / 5 copies' : editionDetails,
      print_details: photographerStudio ? 'Archival fine-art production and museum framing by collector grade' : printDetails,
      artist_fee_grade_1: artistFeeGrade1, grade_1_artist_fee: artistFeeGrade1, photo_aspect_ratio: photoAspectRatio, print_lab_managed: photographerStudio, is_sold: false,
      artist_id: artist.id, artist_name: artist.artist_name, avatar_url: artist.avatar_url || artist.profile_photo_url || '',
      is_approved: true, pickup_pincode: null, pickup_location: 'Primary',
    }).select('*').single();
    if (error) throw error;

    if (photographerStudio) {
      const rows = [{ grade: 1, edition_limit: 30 }, { grade: 2, edition_limit: 20 }, { grade: 3, edition_limit: 10 }, { grade: 4, edition_limit: 5 }].map((grade) => ({ painting_id: data.id, ...grade }));
      const { error: editionError } = await supabase.from('photography_editions').upsert(rows, { onConflict: 'painting_id,grade', ignoreDuplicates: true });
      if (editionError) { await supabase.from('paintings').delete().eq('id', data.id); throw editionError; }
      const { error: sovereignEditionError } = await supabase.from('photography_grade5_editions').upsert({ painting_id: data.id, edition_limit: 3 }, { onConflict: 'painting_id', ignoreDuplicates: true });
      if (sovereignEditionError) { await supabase.from('paintings').delete().eq('id', data.id); throw sovereignEditionError; }
      const { error: v23SovereignEditionError } = await supabase.from('photography_grade5_v23_editions').upsert({ painting_id: data.id, edition_limit: 1 }, { onConflict: 'painting_id', ignoreDuplicates: true });
      if (v23SovereignEditionError) { await supabase.from('paintings').delete().eq('id', data.id); throw v23SovereignEditionError; }
    }
    if (!artist.is_approved) {
      const { error: activateError } = await supabase.from('artists').update({ is_approved: true, approved: true }).eq('id', artist.id).eq('is_suspended', false);
      if (activateError) throw activateError;
    }
    if (!photographerStudio) {
      after(async () => {
        try { await detectAndSaveCleanCropBox(supabase, data.id, data.image_url); }
        catch (cropError) { console.error(`Automatic raw-painting isolation failed for ${data.id}:`, cropError?.message || cropError); }
      });
    }
    return NextResponse.json({ painting: data, message: `Your ${category === 'Photography' ? 'fine-art photograph' : 'original painting'} is now published in the Artiste™ gallery.` }, { status: 201 });
  } catch (error) {
    const supabase = requireServiceRole();
    if (uploadedMasterPaths.length) { try { await supabase.storage.from('artist-masters').remove(uploadedMasterPaths); } catch {} }
    if (uploadedPreviewPaths.length) { try { await supabase.storage.from('artworks').remove(uploadedPreviewPaths); } catch {} }
    return NextResponse.json({ error: error.message || 'Artwork upload failed.' }, { status: 400 });
  }
}
