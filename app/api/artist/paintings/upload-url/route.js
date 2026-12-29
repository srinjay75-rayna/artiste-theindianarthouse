import { mentorUploadIdentity, otpHash } from '@/lib/mentor-verification';
import { MAX_STRIPS, stripPaths } from '@/lib/painting-surface';
import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;
const FILE_SIZE_MESSAGE = 'Each original artwork photo must be 50 MB or smaller. Please choose a smaller photo.';
const STORAGE_SIZE_LIMIT_PATTERN = /maximum allowed size|exceeded.{0,40}(maximum|allowed).{0,20}size|file.{0,30}size.{0,20}limit|size limit|file too large|entity too large|\b413\b/i;

function isStorageSizeLimitError(error) {
  const status = Number(error?.status || error?.statusCode || error?.originalResponse?.status || 0);
  return status === 413 || STORAGE_SIZE_LIMIT_PATTERN.test(String(error?.message || error || ''));
}
const MASTER_BUCKET = 'artist-masters';
const PREVIEW_BUCKET = 'artworks';
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/tiff']);
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/tiff': 'tif' };

async function getArtist(supabase, user) {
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

export async function POST(request) {
  try {
    const body = await request.json();
    const mentor = body.mentor ? mentorUploadIdentity(request, body.mentor) : null;
    const user = mentor || await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = mentor || await getArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Artist profile not found.' }, { status: 404 });
    if (!(await isArtistFoundingApproved(supabase, artist))) return NextResponse.json({ error: 'Artwork listing is locked until your Founding Artist application is approved.' }, { status: 403 });
    if (artist.is_suspended) return NextResponse.json({ error: 'Your Artist account is suspended.' }, { status: 403 });
    const files = Array.isArray(body.files) ? body.files : [];
    const photographer = artist.creator_role === 'Photographer';
    if ((photographer && files.length !== 1) || (!photographer && (files.length < 1 || files.length > 5))) {
      return NextResponse.json({ error: photographer ? 'Upload exactly 1 high-resolution Fine-Art Photography master image.' : 'Upload 1–5 artwork images.' }, { status: 400 });
    }
    if (mentor) {
      const code = String(body.mentor.code || '');
      if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit upload approval code.');
      const approval = await supabase.rpc('consume_email_otp', {
        p_email: mentor.email, p_account_type: 'artist', p_purpose: 'mentor_upload',
        p_otp_hash: otpHash({ email: mentor.email, accountType: 'artist', purpose: 'mentor_upload', code }),
      });
      if (approval.error) throw approval.error;
      const row = approval.data?.[0];
      if (!row?.is_valid || row.payload?.artist_name !== mentor.name) throw new Error('Request a new upload code for this artist name and email.');
      const grant = await supabase.from('mentor_painting_uploads').insert({ scope: mentor.id });
      if (grant.error) throw grant.error;
    }
    const storage = supabase.storage;
    const [masterBucket, previewBucket] = await Promise.all([
      storage.getBucket(MASTER_BUCKET),
      storage.getBucket(PREVIEW_BUCKET),
    ]);
    if (masterBucket.error || !masterBucket.data) throw new Error('The existing artist-masters Storage bucket is not configured.');
    if (previewBucket.error || !previewBucket.data) throw new Error('The existing artworks Storage bucket is not configured.');

    const uploads = [];
    for (const file of files) {
      const type = String(file.type || '').toLowerCase();
      const size = Number(file.size || 0);
      const previewSize = Number(file.preview_size || 0);
      if (!IMAGE_TYPES.has(type) || !Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_BYTES) {
        return NextResponse.json({ error: FILE_SIZE_MESSAGE }, { status: 413 });
      }
      if (!Number.isSafeInteger(previewSize) || previewSize <= 0 || previewSize > MAX_PREVIEW_BYTES) return NextResponse.json({ error: 'The compressed gallery preview must be 5 MB or smaller.' }, { status: 400 });
      const artworkId = crypto.randomUUID();
      // Store originals and public previews in their existing, separate Storage buckets.
      const masterPath = `artist-masters/${user.id}/${artworkId}/master.${EXTENSIONS[type]}`;
      const previewExtension = !photographer && file.preview_type === 'image/png' ? 'png' : 'jpg';
      const count = Number(file.strip_count || 0);
      if (!Number.isInteger(count) || count < 0 || count > MAX_STRIPS ||
          (count && (photographer || uploads.length || previewExtension !== 'png'))) {
        return NextResponse.json({ error: 'Invalid painting surface.' }, { status: 400 });
      }
      const name = count ? 'preview-native-' + count : 'preview';
      const previewPath = [artist.id, artworkId, name + '.' + previewExtension].join('/');
      const strips = await Promise.all(stripPaths(previewPath).map(async path => {
        const { data, error } = await storage.from(PREVIEW_BUCKET).createSignedUploadUrl(path, { upsert: false });
        if (error || !data?.token) throw error || new Error('Missing painting surface token.');
        return { bucket: PREVIEW_BUCKET, path, token: data.token };
      }));
      const { data: signedMaster, error: masterError } = await storage
        .from(MASTER_BUCKET)
        .createSignedUploadUrl(masterPath, { upsert: false });
      if (masterError) {
        if (isStorageSizeLimitError(masterError)) {
          return NextResponse.json({ error: FILE_SIZE_MESSAGE }, { status: 413 });
        }
        throw masterError;
      }
      if (!signedMaster?.token) throw new Error('Supabase did not return a signed master upload token.');

      const { data: preview, error: previewError } = await storage
        .from(PREVIEW_BUCKET)
        .createSignedUploadUrl(previewPath, { upsert: false });
      if (previewError) throw previewError;
      if (!preview?.token) throw new Error('Supabase did not return a signed preview upload token.');

      uploads.push({
        strips,
        master: {
          bucket: MASTER_BUCKET,
          path: masterPath,
          token: signedMaster.token,
        },
        preview: {
          bucket: PREVIEW_BUCKET,
          path: previewPath,
          token: preview.token,
          public_url: storage.from(PREVIEW_BUCKET).getPublicUrl(previewPath).data.publicUrl,
        },
      });
    }
    return NextResponse.json({ uploads }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    const status = Number(error?.statusCode || error?.status) === 413 ? 413 : 400;
    const message = isStorageSizeLimitError(error) ? FILE_SIZE_MESSAGE : (error.message || 'Could not prepare artwork uploads.');
    return NextResponse.json({ error: message }, { status });
  }
}
