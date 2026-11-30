import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 1024 * 1024 * 1024;
const FREE_TIER_MAX_FILE_BYTES = 50 * 1024 * 1024;
const FREE_TIER_LIMIT_MESSAGE = 'This file is larger than Supabase Storage’s 50 MB per-file limit on the Free plan. Please choose a file under 50 MB or upgrade your Supabase Storage plan to upload files up to 1 GB.';
const STORAGE_SIZE_LIMIT_PATTERN = /maximum allowed size|exceeded.{0,40}(maximum|allowed).{0,20}size|file.{0,30}size.{0,20}limit|size limit|file too large|entity too large|\b413\b/i;

function isStorageSizeLimitError(error) {
  const status = Number(error?.status || error?.statusCode || error?.originalResponse?.status || 0);
  return status === 413 || STORAGE_SIZE_LIMIT_PATTERN.test(String(error?.message || error || ''));
}

const PAINTINGS_BUCKET = 'paintings';

const IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/tiff'
]);

const EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/tiff': 'tif'
};

async function getArtist(supabase, user) {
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

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, {
      accountType: 'artist'
    });

    const supabase = requireServiceRole();
    const artist = await getArtist(supabase, user);

    if (!artist) {
      return NextResponse.json(
        { error: 'Artist profile not found.' },
        { status: 404 }
      );
    }

    if (!(await isArtistFoundingApproved(supabase, artist))) {
      return NextResponse.json(
        {
          error: 'Artwork listing is locked until your Founding Artist application is approved.'
        },
        { status: 403 }
      );
    }

    if (artist.is_suspended) {
      return NextResponse.json(
        { error: 'Your Artist account is suspended.' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const files = Array.isArray(body.files) ? body.files : [];

    const photographer = artist.creator_role === 'Photographer';

    if (
      (photographer && files.length !== 1) ||
      (!photographer && (files.length < 1 || files.length > 4))
    ) {
      return NextResponse.json(
        {
          error: photographer
            ? 'Upload exactly 1 high-resolution Fine-Art Photography master image.'
            : 'Upload 1–4 artwork images.'
        },
        { status: 400 }
      );
    }

    const storage = supabase.storage;

    const paintingsBucket = await storage.getBucket(PAINTINGS_BUCKET);

    if (paintingsBucket.error || !paintingsBucket.data) {
      throw new Error(
        'The existing paintings Storage bucket is not configured. Please check Supabase Storage settings.'
      );
    }

    const uploads = [];

    for (const file of files) {
      const type = String(file.type || '').toLowerCase();
      const size = Number(file.size || 0);
      const previewSize = Number(file.preview_size || 0);

      if (
        !IMAGE_TYPES.has(type) ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > MAX_FILE_BYTES
      ) {
        return NextResponse.json(
          {
            error: 'Each master artwork file must be JPG, PNG, WebP, AVIF or TIFF and no larger than 1 GB.'
          },
          { status: 400 }
        );
      }

      if (
        !Number.isSafeInteger(previewSize) ||
        previewSize <= 0 ||
        previewSize > MAX_FILE_BYTES
      ) {
        return NextResponse.json(
          { error: 'The gallery preview size is invalid or exceeds 1 GB.' },
          { status: 400 }
        );
      }

      const artworkId = crypto.randomUUID();

      // Existing Supabase "paintings" bucket.
      // Master and preview files are separated by their storage paths.

      const masterPath =
        `artist-masters/${user.id}/${artworkId}/master.${EXTENSIONS[type]}`;

      const previewPath =
        `${artist.id}/${artworkId}/preview.jpg`;

      const { data: signedMaster, error: masterError } =
        await storage
          .from(PAINTINGS_BUCKET)
          .createSignedUploadUrl(masterPath, {
            upsert: false
          });

      if (masterError) {
        if (
          isStorageSizeLimitError(masterError) &&
          size > FREE_TIER_MAX_FILE_BYTES
        ) {
          return NextResponse.json(
            { error: FREE_TIER_LIMIT_MESSAGE },
            { status: 413 }
          );
        }

        throw masterError;
      }

      if (!signedMaster?.token) {
        throw new Error(
          'Supabase did not return a signed master upload token.'
        );
      }

      const { data: preview, error: previewError } =
        await storage
          .from(PAINTINGS_BUCKET)
          .createSignedUploadUrl(previewPath, {
            upsert: false
          });

      if (previewError) throw previewError;

      if (!preview?.token) {
        throw new Error(
          'Supabase did not return a signed preview upload token.'
        );
      }

      uploads.push({
        master: {
          bucket: 'paintings',
          path: masterPath,
          token: signedMaster.token
        },

        preview: {
          bucket: 'paintings',
          path: previewPath,
          token: preview.token,
          public_url: storage
            .from('paintings')
            .getPublicUrl(previewPath)
            .data.publicUrl
        }
      });
    }

    return NextResponse.json(
      { uploads },
      {
        headers: {
          'Cache-Control': 'no-store, max-age=0'
        }
      }
    );

  } catch (error) {
    const status =
      Number(error?.statusCode || error?.status) === 413
        ? 413
        : 400;

    const message = isStorageSizeLimitError(error)
      ? FREE_TIER_LIMIT_MESSAGE
      : (error.message || 'Could not prepare artwork uploads.');

    return NextResponse.json(
      { error: message },
      { status }
    );
  }
}
