import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';
import { calculatePhotographyGrade, validateGradeOneArtistFee } from '@/lib/pricingEngine';

export const runtime = 'nodejs';

const IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/tiff'
]);

const IMAGE_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/tiff': 'tif'
};

async function getArtistForPortal(supabase, user) {
  const role =
    user.user_metadata?.creator_role === 'Photographer'
      ? 'Photographer'
      : 'Painter';

  let { data, error } = await supabase
    .from('artists')
    .select('*')
    .eq('user_id', user.id)
    .eq('creator_role', role)
    .maybeSingle();

  if (error) throw error;

  if (!data && role === 'Painter') {
    const legacy = await supabase
      .from('artists')
      .select('*')
      .eq('user_id', user.id)
      .is('creator_role', null)
      .maybeSingle();

    if (legacy.error) throw legacy.error;

    data = legacy.data || null;
  }

  return data;
}

function imageLimit(category) {
  return category === 'Photography' ? 1 : 4;
}

export async function GET(request) {
  try {
    const user = await getUserFromRequest(request, {
      accountType: 'artist'
    });

    const supabase = requireServiceRole();
    const artist = await getArtistForPortal(supabase, user);

    if (!artist) {
      return NextResponse.json(
        {
          paintings: [],
          error: 'Create your artist profile first.'
        },
        { status: 404 }
      );
    }

    const paintings = [];

    for (let start = 0; ; start += 1000) {
      const { data, error } = await supabase
        .from('paintings')
        .select('*')
        .eq('artist_id', artist.id)
        .order('created_at', { ascending: false })
        .range(start, start + 999);

      if (error) throw error;

      paintings.push(...(data || []));

      if (!data || data.length < 1000) break;
    }

    return NextResponse.json({ paintings });

  } catch (error) {
    return NextResponse.json(
      {
        error: error.message || 'Could not load your artworks.'
      },
      { status: 401 }
    );
  }
}

export async function POST(request) {
  const uploadedMasterPaths = [];
  const uploadedPreviewPaths = [];

  try {
    const user = await getUserFromRequest(request, {
      accountType: 'artist'
    });

    const supabase = requireServiceRole();
    const artist = await getArtistForPortal(supabase, user);

    if (!artist) {
      return NextResponse.json(
        {
          error: 'Create your Artist profile before listing an artwork.'
        },
        { status: 403 }
      );
    }

    if (!(await isArtistFoundingApproved(supabase, artist))) {
      return NextResponse.json(
        {
          error: 'Locked — This section will only open once Artiste approves your Founding Artist application.'
        },
        { status: 403 }
      );
    }

    if (artist.is_suspended) {
      return NextResponse.json(
        {
          error: 'Your Artist account is currently suspended by the Artiste owner. Please contact support.'
        },
        { status: 403 }
      );
    }

    const rawBody = await request.text();

    if (Buffer.byteLength(rawBody, 'utf8') > 32 * 1024) {
      return NextResponse.json(
        {
          error: 'Artwork details are too large. Upload photos directly to Storage and retry.'
        },
        { status: 413 }
      );
    }

    const body = JSON.parse(rawBody || '{}');

    if (
      body.artist_id &&
      String(body.artist_id) !== String(artist.id)
    ) {
      return NextResponse.json(
        {
          error: 'The submitted Artist profile does not match your signed-in account.'
        },
        { status: 403 }
      );
    }

    // The authenticated creator role determines the artwork discipline.
    const photographerStudio =
      artist.creator_role === 'Photographer';

    const category = photographerStudio
      ? 'Photography'
      : 'Painting';

    const files = Array.isArray(body.files)
      ? body.files
      : [];

    const limit = 4;

    if (
      (photographerStudio && files.length !== 1) ||
      (!photographerStudio &&
        (files.length < 1 || files.length > limit))
    ) {
      return NextResponse.json(
        {
          error: photographerStudio
            ? 'Upload exactly 1 high-resolution Fine-Art Photography master image.'
            : 'Upload 1–4 original artwork images.'
        },
        { status: 400 }
      );
    }

    const galleryImages = [];
    const masterPaths = [];

    for (const file of files) {
      const masterPath = String(
        file?.master_path || ''
      );

      const previewPath = String(
        file?.preview_path || ''
      );

      // IMPORTANT:
      // Master storage belongs to the authenticated Supabase user.
      const masterOk = new RegExp(
        `^artist-masters/${user.id}/[a-f0-9-]{36}/master\\.(jpg|png|webp|avif|tif)$`,
        'i'
      ).test(masterPath);

      // Preview storage remains associated with the artist profile.
      const previewOk = new RegExp(
        `^${artist.id}/[a-f0-9-]{36}/preview\\.jpg$`,
        'i'
      ).test(previewPath);

      if (!masterOk || !previewOk) {
        return NextResponse.json(
          {
            error: 'An artwork upload path is invalid. Please upload your images again.'
          },
          { status: 400 }
        );
      }

      uploadedMasterPaths.push(masterPath);
      uploadedPreviewPaths.push(previewPath);

      const masterFolder = masterPath.slice(
        0,
        masterPath.lastIndexOf('/')
      );

      const previewFolder = previewPath.slice(
        0,
        previewPath.lastIndexOf('/')
      );

      const [masterList, previewList] = await Promise.all([
        supabase.storage
          .from('paintings')
          .list(masterFolder, { limit: 20 }),

        supabase.storage
          .from('paintings')
          .list(previewFolder, { limit: 20 })
      ]);

      if (masterList.error) throw masterList.error;
      if (previewList.error) throw previewList.error;

      const masterName = masterPath.split('/').pop();
      const previewName = previewPath.split('/').pop();

      if (
        !(masterList.data || []).some(
          (item) => item.name === masterName
        ) ||
        !(previewList.data || []).some(
          (item) => item.name === previewName
        )
      ) {
        return NextResponse.json(
          {
            error: 'One or more artwork files have not finished uploading. Please retry.'
          },
          { status: 400 }
        );
      }

      const originalBytes = Number(
        file.size_bytes || 0
      );

      const previewBytes = Number(
        file.preview_size_bytes || 0
      );

      if (
        !Number.isSafeInteger(originalBytes) ||
        originalBytes < 1 ||
        originalBytes > 1024 * 1024 * 1024 ||
        !Number.isFinite(previewBytes) ||
        previewBytes < 1 ||
        previewBytes > 1024 * 1024 * 1024
      ) {
        return NextResponse.json(
          {
            error: 'An artwork file exceeds the permitted upload size.'
          },
          { status: 400 }
        );
      }

      galleryImages.push(
        supabase.storage
          .from('paintings')
          .getPublicUrl(previewPath)
          .data.publicUrl
      );

      masterPaths.push(masterPath);
    }

    const title = String(
      body.title || ''
    ).trim();

    const medium = photographerStudio
      ? 'Fine-Art Photography'
      : String(body.medium || '').trim();

    const description = String(
      body.description || ''
    ).trim().slice(0, 3000);

    const framedStatus = photographerStudio
      ? 'Unframed'
      : body.framed_status === 'Framed'
        ? 'Framed'
        : 'Unframed';

    const deliveryFormats = [
      'Stretched Canvas (Gallery-Wrapped, Unframed)',
      'Framed Artwork (Canvas or Paper, Ready to Hang)',
      'Rolled Canvas (Unstretched, Shipped in Protective Tube)',
      'Unframed Fine-Art Paper / Print (Flat or Tube)',
      'Rigid Panel / Canvas Board / Wood / Metal',
      'Other (Specify exact format)'
    ];

    const deliveryFormat = photographerStudio
      ? deliveryFormats[3]
      : String(
          body.delivery_format || deliveryFormats[0]
        ).trim();

    const deliveryFormatOther = String(
      body.delivery_format_other || ''
    ).trim().slice(0, 160);

    const packingMode = photographerStudio
      ? 'self'
      : String(body.packing_mode || 'self').trim();

    if (!deliveryFormats.includes(deliveryFormat)) {
      return NextResponse.json(
        {
          error: 'Choose a supported artwork presentation format.'
        },
        { status: 400 }
      );
    }

    if (
      deliveryFormat === 'Other (Specify exact format)' &&
      !deliveryFormatOther
    ) {
      return NextResponse.json(
        {
          error: 'Specify the exact presentation and packing format.'
        },
        { status: 400 }
      );
    }

    if (!['self', 'partner'].includes(packingMode)) {
      return NextResponse.json(
        {
          error: 'Choose self-packing or Ganesh partner packing.'
        },
        { status: 400 }
      );
    }

    const numeric = {};

    let artistFeeGrade1 = null;
    let dimensions = '';

    let stockQuantity = photographerStudio
      ? 65
      : Number(body.stock_quantity || 1);

    const editionDetails = String(
      body.edition_details || ''
    ).trim().slice(0, 180);

    const printDetails = String(
      body.print_details || ''
    ).trim().slice(0, 240);

    if (
      !Number.isInteger(stockQuantity) ||
      stockQuantity < 1 ||
      stockQuantity > 10000
    ) {
      return NextResponse.json(
        {
          error: 'Stock quantity must be a whole number from 1 to 10,000.'
        },
        { status: 400 }
      );
    }

    if (photographerStudio) {
      try {
        artistFeeGrade1 = validateGradeOneArtistFee(
          body.artist_fee_grade_1,
          Boolean(artist.experience_years_15_plus)
        );

      } catch (feeError) {
        return NextResponse.json(
          { error: feeError.message },
          { status: 400 }
        );
      }

      const gradeOne = calculatePhotographyGrade(
        artistFeeGrade1,
        1
      );

      numeric.price = gradeOne.collector_price;

      numeric.weight_kg = 1;
      numeric.length_cm = 48;
      numeric.breadth_cm = 36;
      numeric.height_cm = 6;

      const { error: artistFeeSaveError } =
        await supabase
          .from('artists')
          .update({
            grade_1_artist_fee: artistFeeGrade1
          })
          .eq('id', artist.id);

      if (artistFeeSaveError) {
        throw artistFeeSaveError;
      }

      dimensions =
        'Grade I · 12 × 18 Inches · Edition of 30';

    } else {
      for (const field of [
        'price',
        'length_cm',
        'breadth_cm',
        'height_cm',
        'weight_kg'
      ]) {
        numeric[field] = Number(body[field]);

        if (
          !Number.isFinite(numeric[field]) ||
          numeric[field] <= 0
        ) {
          return NextResponse.json(
            {
              error: `${field.replaceAll('_', ' ')} must be a positive number.`
            },
            { status: 400 }
          );
        }
      }

      if (numeric.weight_kg < 0.2) {
        return NextResponse.json(
          {
            error: 'Packed weight must be at least 0.2 kg.'
          },
          { status: 400 }
        );
      }

      dimensions =
        `${numeric.length_cm} × ${numeric.breadth_cm} × ${numeric.height_cm} cm`;
    }

    if (
      !title ||
      title.length > 120 ||
      (!photographerStudio &&
        (!medium || medium.length > 120))
    ) {
      return NextResponse.json(
        {
          error: 'Enter a valid artwork title and medium.'
        },
        { status: 400 }
      );
    }

    const { data, error } = await supabase
      .from('paintings')
      .insert({
        title,
        medium,
        dimensions,
        description,
        framed_status: framedStatus,
        delivery_format: deliveryFormat,
        delivery_format_other: deliveryFormatOther,
        packing_mode: packingMode,
        gallery_images: galleryImages,

        certificate_id:
          `ART-COA-${crypto.randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,

        category,
        ...numeric,

        image_url: galleryImages[0],
        stock_quantity: stockQuantity,

        high_res_storage_path: masterPaths[0],
        master_storage_paths: masterPaths,

        edition_details: photographerStudio
          ? 'Limited edition · 30 / 20 / 10 / 5 / 1 copy by grade'
          : editionDetails,

        print_details: photographerStudio
          ? 'Honeycomb archival fine-art production and museum framing by collector grade'
          : printDetails,

        artist_fee_grade_1: artistFeeGrade1,
        grade_1_artist_fee: artistFeeGrade1,

        print_lab_managed: photographerStudio,
        is_sold: false,

        artist_id: artist.id,
        artist_name: artist.artist_name,

        avatar_url:
          artist.avatar_url ||
          artist.profile_photo_url ||
          '',

        is_approved: true,
        pickup_pincode: null,
        pickup_location: 'Primary'
      })
      .select('*')
      .single();

    if (error) throw error;

    if (photographerStudio) {
      const rows = [
        { grade: 1, edition_limit: 30 },
        { grade: 2, edition_limit: 20 },
        { grade: 3, edition_limit: 10 },
        { grade: 4, edition_limit: 5 }
      ].map((grade) => ({
        painting_id: data.id,
        ...grade
      }));

      const { error: editionError } = await supabase
        .from('photography_editions')
        .upsert(rows, {
          onConflict: 'painting_id,grade',
          ignoreDuplicates: true
        });

      if (editionError) {
        await supabase
          .from('paintings')
          .delete()
          .eq('id', data.id);

        throw editionError;
      }

      const { error: sovereignEditionError } =
        await supabase
          .from('photography_grade5_editions')
          .upsert(
            {
              painting_id: data.id,
              edition_limit: 3
            },
            {
              onConflict: 'painting_id',
              ignoreDuplicates: true
            }
          );

      if (sovereignEditionError) {
        await supabase
          .from('paintings')
          .delete()
          .eq('id', data.id);

        throw sovereignEditionError;
      }

      const { error: v23SovereignEditionError } =
        await supabase
          .from('photography_grade5_v23_editions')
          .upsert(
            {
              painting_id: data.id,
              edition_limit: 1
            },
            {
              onConflict: 'painting_id',
              ignoreDuplicates: true
            }
          );

      if (v23SovereignEditionError) {
        await supabase
          .from('paintings')
          .delete()
          .eq('id', data.id);

        throw v23SovereignEditionError;
      }
    }

    if (!artist.is_approved) {
      const { error: activateError } =
        await supabase
          .from('artists')
          .update({
            is_approved: true,
            approved: true
          })
          .eq('id', artist.id)
          .eq('is_suspended', false);

      if (activateError) throw activateError;
    }

    return NextResponse.json(
      {
        painting: data,
        message:
          `Your ${category === 'Photography' ? 'fine-art photograph' : 'original painting'} is now published in the Artiste gallery.`
      },
      { status: 201 }
    );

  } catch (error) {
    const supabase = requireServiceRole();

    if (uploadedMasterPaths.length) {
      try {
        await supabase.storage
          .from('paintings')
          .remove(uploadedMasterPaths);
      } catch {}
    }

    if (uploadedPreviewPaths.length) {
      try {
        await supabase.storage
          .from('paintings')
          .remove(uploadedPreviewPaths);
      } catch {}
    }

    return NextResponse.json(
      {
        error: error.message || 'Artwork upload failed.'
      },
      { status: 400 }
    );
  }
}
