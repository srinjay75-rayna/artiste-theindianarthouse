import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';

export const runtime = 'nodejs';

const IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif'
]);

const IMAGE_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif'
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

function storagePathFromUrl(url) {
  const marker = '/storage/v1/object/public/paintings/';
  const position = String(url || '').indexOf(marker);

  return position >= 0
    ? decodeURIComponent(
        String(url).slice(position + marker.length)
      )
    : null;
}

export async function PATCH(request, { params }) {
  const uploadedMasterPaths = [];
  const uploadedPreviewPaths = [];

  try {
    const user = await getUserFromRequest(request, {
      accountType: 'artist'
    });

    const { id } = await params;

    const supabase = requireServiceRole();

    const artist = await getArtistForPortal(
      supabase,
      user
    );

    if (!artist) {
      return NextResponse.json(
        { error: 'Artist profile not found.' },
        { status: 404 }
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
          error: 'Your Artist account is suspended by the Artiste owner.'
        },
        { status: 403 }
      );
    }

    const { data: existing, error: existingError } =
      await supabase
        .from('paintings')
        .select('*')
        .eq('id', id)
        .eq('artist_id', artist.id)
        .maybeSingle();

    if (existingError) throw existingError;

    if (!existing) {
      return NextResponse.json(
        { error: 'Artwork not found.' },
        { status: 404 }
      );
    }

    const contentType =
      request.headers.get('content-type') || '';

    if (!contentType.includes('application/json')) {
      return NextResponse.json(
        {
          error: 'Artwork files must be uploaded directly to Storage before saving listing details.'
        },
        { status: 415 }
      );
    }

    const body = await request.json();

    let uploads = Array.isArray(body.uploads)
      ? body.uploads
      : [];

    let requestedGalleryImages =
      body.gallery_images ?? null;

    if (
      requestedGalleryImages !== null &&
      !Array.isArray(requestedGalleryImages)
    ) {
      return NextResponse.json(
        { error: 'The photo gallery selection is invalid.' },
        { status: 400 }
      );
    }

    if (
      artist.creator_role === 'Photographer' &&
      body.price !== undefined
    ) {
      return NextResponse.json(
        {
          error: 'Photography edition retail prices are calculated from your Grade I Artist Fee and cannot be edited directly.'
        },
        { status: 400 }
      );
    }

    const allowed = [
      'title',
      'medium',
      'dimensions',
      'description',
      'framed_status',
      ...(artist.creator_role === 'Photographer'
        ? []
        : ['price']),
      'weight_kg',
      'length_cm',
      'breadth_cm',
      'height_cm',
      'category',
      'edition_details',
      'print_details',
      'delivery_format',
      'delivery_format_other',
      'packing_mode'
    ];

    const update = {};

    for (const key of allowed) {
      if (body[key] !== undefined) {
        update[key] = body[key];
      }
    }

    if (
      update.framed_status !== undefined &&
      !['Framed', 'Unframed'].includes(update.framed_status)
    ) {
      return NextResponse.json(
        { error: 'Choose Framed or Unframed.' },
        { status: 400 }
      );
    }

    const deliveryFormats = [
      'Stretched Canvas (Gallery-Wrapped, Unframed)',
      'Framed Artwork (Canvas or Paper, Ready to Hang)',
      'Rolled Canvas (Unstretched, Shipped in Protective Tube)',
      'Unframed Fine-Art Paper / Print (Flat or Tube)',
      'Rigid Panel / Canvas Board / Wood / Metal',
      'Other (Specify exact format)'
    ];

    if (
      update.delivery_format !== undefined &&
      !deliveryFormats.includes(update.delivery_format)
    ) {
      return NextResponse.json(
        {
          error: 'Choose a supported artwork presentation format.'
        },
        { status: 400 }
      );
    }

    if (update.delivery_format_other !== undefined) {
      update.delivery_format_other = String(
        update.delivery_format_other
      ).trim().slice(0, 160);
    }

    if (
      update.delivery_format ===
        'Other (Specify exact format)' &&
      !String(
        update.delivery_format_other ??
        existing.delivery_format_other ??
        ''
      ).trim()
    ) {
      return NextResponse.json(
        {
          error: 'Specify the exact presentation and packing format.'
        },
        { status: 400 }
      );
    }

    if (
      update.packing_mode !== undefined &&
      !['self', 'partner'].includes(update.packing_mode)
    ) {
      return NextResponse.json(
        {
          error: 'Choose self-packing or Ganesh partner packing.'
        },
        { status: 400 }
      );
    }

    if (body.stock_quantity !== undefined) {
      const quantity = Number(body.stock_quantity);

      if (
        !Number.isInteger(quantity) ||
        quantity < 0 ||
        quantity > 10000
      ) {
        return NextResponse.json(
          {
            error: 'Stock quantity must be a whole number from 0 to 10,000.'
          },
          { status: 400 }
        );
      }

      update.stock_quantity = quantity;
      update.is_sold = quantity <= 0;
    }

    if (body.is_sold !== undefined) {
      if (body.is_sold !== true) {
        return NextResponse.json(
          {
            error: 'Use the stock controls to restock an item.'
          },
          { status: 400 }
        );
      }

      update.stock_quantity = 0;
      update.is_sold = true;
    }

    if (
      existing.is_sold &&
      Object.keys(update).some(
        (key) => !['stock_quantity', 'is_sold'].includes(key)
      )
    ) {
      return NextResponse.json(
        {
          error: 'Restock this sold-out item before editing its details.'
        },
        { status: 409 }
      );
    }

    for (const key of [
      'price',
      'weight_kg',
      'length_cm',
      'breadth_cm',
      'height_cm'
    ]) {
      if (
        update[key] !== undefined &&
        (
          !Number.isFinite(Number(update[key])) ||
          Number(update[key]) <= 0
        )
      ) {
        return NextResponse.json(
          { error: `${key} must be a positive number.` },
          { status: 400 }
        );
      }
    }

    if (
      update.weight_kg !== undefined &&
      Number(update.weight_kg) < 0.2
    ) {
      return NextResponse.json(
        {
          error: 'Packed weight must be at least 0.2 kg.'
        },
        { status: 400 }
      );
    }

    if (
      update.category !== undefined &&
      !['Painting', 'Photography'].includes(update.category)
    ) {
      return NextResponse.json(
        { error: 'Choose Painting or Photography as the art form.' },
        { status: 400 }
      );
    }

    if (
      ['title', 'medium', 'dimensions'].some(
        (key) =>
          update[key] !== undefined &&
          !String(update[key]).trim()
      )
    ) {
      return NextResponse.json(
        {
          error: 'Title, medium and dimensions cannot be blank.'
        },
        { status: 400 }
      );
    }

    const limit =
      artist.creator_role === 'Photographer' ? 1 : 4;

    const previous =
      Array.isArray(existing.gallery_images) &&
      existing.gallery_images.length
        ? existing.gallery_images
        : [existing.image_url].filter(Boolean);

    let retained = previous;

    if (requestedGalleryImages !== null) {
      if (
        requestedGalleryImages.some(
          (url) =>
            typeof url !== 'string' ||
            !previous.includes(url)
        )
      ) {
        return NextResponse.json(
          {
            error: 'Only photos already attached to this artwork can be retained.'
          },
          { status: 400 }
        );
      }

      retained = [...new Set(requestedGalleryImages)];

      if (!retained.length && !uploads.length) {
        return NextResponse.json(
          { error: 'Keep at least one artwork photo.' },
          { status: 400 }
        );
      }

      update.gallery_images = retained;
    }

    if (uploads.length) {
      if (retained.length + uploads.length > limit) {
        return NextResponse.json(
          {
            error: `This studio may store up to ${limit} photos per artwork.`
          },
          { status: 400 }
        );
      }

      const appended = [];
      const appendedMasters = [];

      for (const file of uploads) {
        const masterPath = String(
          file?.master_path || ''
        );

        const previewPath = String(
          file?.preview_path || ''
        );

        // IMPORTANT:
        // Master path uses authenticated Supabase user ID.
        const masterOk = new RegExp(
          `^artist-masters/${user.id}/[a-f0-9-]{36}/master\\.(jpg|png|webp|avif|tif)$`,
          'i'
        ).test(masterPath);

        // Preview path continues to use artist profile ID.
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

        const masterFolder = masterPath.slice(
          0,
          masterPath.lastIndexOf('/')
        );

        const previewFolder = previewPath.slice(
          0,
          previewPath.lastIndexOf('/')
        );

        const [
          masterList,
          previewList
        ] = await Promise.all([
          supabase.storage
            .from('paintings')
            .list(masterFolder, { limit: 20 }),

          supabase.storage
            .from('paintings')
            .list(previewFolder, { limit: 20 })
        ]);

        if (masterList.error) throw masterList.error;
        if (previewList.error) throw previewList.error;

        if (
          !(masterList.data || []).some(
            (row) =>
              row.name === masterPath.split('/').pop()
          ) ||
          !(previewList.data || []).some(
            (row) =>
              row.name === previewPath.split('/').pop()
          )
        ) {
          return NextResponse.json(
            {
              error: 'One or more artwork files have not finished uploading. Please retry.'
            },
            { status: 400 }
          );
        }

        uploadedMasterPaths.push(masterPath);
        uploadedPreviewPaths.push(previewPath);

        appendedMasters.push(masterPath);

        appended.push(
          supabase.storage
            .from('paintings')
            .getPublicUrl(previewPath)
            .data.publicUrl
        );
      }

      update.gallery_images = [
        ...retained,
        ...appended
      ];

      update.master_storage_paths = [
        ...(
          Array.isArray(existing.master_storage_paths)
            ? existing.master_storage_paths
            : []
        ),
        ...appendedMasters
      ];

      update.high_res_storage_path =
        existing.high_res_storage_path ||
        appendedMasters[0] ||
        null;
    }

    if (update.gallery_images !== undefined) {
      if (!update.gallery_images.length) {
        return NextResponse.json(
          { error: 'Keep at least one artwork photo.' },
          { status: 400 }
        );
      }

      if (
        artist.creator_role === 'Photographer' &&
        update.gallery_images.length !== 1
      ) {
        return NextResponse.json(
          {
            error: 'A Fine-Art Photography listing must keep exactly one master photograph.'
          },
          { status: 400 }
        );
      }

      if (update.gallery_images.length > limit) {
        return NextResponse.json(
          {
            error:
              artist.creator_role === 'Photographer'
                ? 'A Fine-Art Photography listing must contain exactly one master photograph.'
                : 'An Original Painting may keep no more than four photos.'
          },
          { status: 400 }
        );
      }

      update.image_url = update.gallery_images[0];
    }

    if (!Object.keys(update).length) {
      return NextResponse.json(
        { error: 'No changes supplied.' },
        { status: 400 }
      );
    }

    const { data, error } = await supabase
      .from('paintings')
      .update(update)
      .eq('id', id)
      .eq('artist_id', artist.id)
      .select('*')
      .single();

    if (error) throw error;

    const removedPaths = previous
      .filter((url) => !data.gallery_images?.includes(url))
      .map(storagePathFromUrl)
      .filter(Boolean);

    if (removedPaths.length) {
      try {
        await supabase.storage
          .from('paintings')
          .remove(removedPaths);
      } catch {}
    }

    return NextResponse.json({ painting: data });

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
        error: error.message || 'Could not update artwork.'
      },
      { status: 400 }
    );
  }
}

export async function DELETE(request, { params }) {
  try {
    const user = await getUserFromRequest(request, {
      accountType: 'artist'
    });

    const { id } = await params;

    const supabase = requireServiceRole();

    const artist = await getArtistForPortal(
      supabase,
      user
    );

    if (!artist) {
      return NextResponse.json(
        { error: 'Artist profile not found.' },
        { status: 404 }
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
          error: 'Your Artist account is suspended by the Artiste owner.'
        },
        { status: 403 }
      );
    }

    const { data: painting, error: readError } =
      await supabase
        .from('paintings')
        .select(
          'id,image_url,gallery_images,master_storage_paths,high_res_storage_path'
        )
        .eq('id', id)
        .eq('artist_id', artist.id)
        .single();

    if (readError) throw readError;

    const { error } = await supabase
      .from('paintings')
      .delete()
      .eq('id', id)
      .eq('artist_id', artist.id);

    if (error) throw error;

    const urls = [
      ...new Set([
        painting.image_url,
        ...(
          Array.isArray(painting.gallery_images)
            ? painting.gallery_images.map((image) =>
                typeof image === 'string'
                  ? image
                  : image?.url
              )
            : []
        )
      ].filter(Boolean))
    ];

    const paths = urls
      .map(storagePathFromUrl)
      .filter(Boolean);

    if (paths.length) {
      await supabase.storage
        .from('paintings')
        .remove(paths);
    }

    const masterPaths = [
      ...new Set([
        ...(
          Array.isArray(painting.master_storage_paths)
            ? painting.master_storage_paths
            : []
        ),
        painting.high_res_storage_path
      ].filter(Boolean))
    ];

    const newMasterPaths = masterPaths.filter(
      (path) => path.startsWith('artist-masters/')
    );

    const legacyMasterPaths = masterPaths.filter(
      (path) => !path.startsWith('artist-masters/')
    );

    if (newMasterPaths.length) {
      await supabase.storage
        .from('paintings')
        .remove(newMasterPaths);
    }

    if (legacyMasterPaths.length) {
      await supabase.storage
        .from('painting-masters')
        .remove(legacyMasterPaths);
    }

    return NextResponse.json({ ok: true });

  } catch (error) {
    return NextResponse.json(
      {
        error: error.message || 'Could not delete artwork.'
      },
      { status: 400 }
    );
  }
}
