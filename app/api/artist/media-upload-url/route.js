import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };
const CONFIG = {
  profile: { bucket: 'artist-profiles', public: true, maxFiles: 1 },
  achievement: { bucket: 'artist-achievements', public: true, maxFiles: 3 },
};

async function context(request) {
  const user = await getUserFromRequest(request, { accountType: 'artist' });
  const supabase = requireServiceRole();
  const role = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
  let { data: artist, error } = await supabase.from('artists').select('id,is_suspended,creator_role').eq('user_id', user.id).eq('creator_role', role).maybeSingle();
  if (!artist && role === 'Painter' && !error) {
    const legacy = await supabase.from('artists').select('id,is_suspended,creator_role').eq('user_id', user.id).is('creator_role', null).maybeSingle();
    artist = legacy.data || null; error = legacy.error;
  }
  if (error) throw error;
  if (!artist) throw new Error('Artist profile not found.');
  if (artist.is_suspended) throw new Error('Your Artist account is suspended.');
  return { user, supabase, artist };
}

async function ensureBucket(supabase, bucket) {
  const { data, error } = await supabase.storage.getBucket(bucket);
  if (data && !error) return;
  const { error: createError } = await supabase.storage.createBucket(bucket, { public: true, fileSizeLimit: '10MB', allowedMimeTypes: [...TYPES] });
  if (createError && !/already exists|duplicate/i.test(createError.message || '')) throw createError;
}

export async function POST(request) {
  try {
    const { user, supabase, artist } = await context(request);
    const body = await request.json();
    const kind = String(body.kind || '');
    const config = CONFIG[kind];
    if (!config) return NextResponse.json({ error: 'Choose a supported Artist photo upload type.' }, { status: 400 });
    if (!(await isArtistFoundingApproved(supabase, artist))) return NextResponse.json({ error: 'Photo uploads are available after Artist Studio approval.' }, { status: 403 });
    const files = Array.isArray(body.files) ? body.files : [];
    if (!files.length || files.length > config.maxFiles) return NextResponse.json({ error: `Choose 1–${config.maxFiles} photo(s).` }, { status: 400 });
    const normalized = files.map((file) => ({ type: String(file?.type || '').toLowerCase(), size: Number(file?.size || 0) }));
    const total = normalized.reduce((sum, file) => sum + file.size, 0);
    if (normalized.some((file) => !TYPES.has(file.type) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_FILE_BYTES) || total > MAX_TOTAL_BYTES) {
      return NextResponse.json({ error: 'Photos must be JPG, PNG, WEBP or AVIF, up to 10 MB each and 50 MB total.' }, { status: 413 });
    }
    await ensureBucket(supabase, config.bucket);
    const folder = kind === 'profile' ? user.id : artist.id;
    const uploads = [];
    for (const file of normalized) {
      const path = `${folder}/${crypto.randomUUID()}.${EXT[file.type]}`;
      const { data, error } = await supabase.storage.from(config.bucket).createSignedUploadUrl(path, { upsert: false });
      if (error) throw error;
      uploads.push({ path, token: data.token, public_url: supabase.storage.from(config.bucket).getPublicUrl(path).data.publicUrl });
    }
    return NextResponse.json({ uploads }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not prepare photo upload.' }, { status: 400 });
  }
}

export async function DELETE(request) {
  try {
    const { user, supabase, artist } = await context(request);
    const body = await request.json();
    const kind = String(body.kind || '');
    const config = CONFIG[kind];
    if (!config) return NextResponse.json({ error: 'Choose a supported photo upload type.' }, { status: 400 });
    const prefix = `${kind === 'profile' ? user.id : artist.id}/`;
    const paths = (Array.isArray(body.paths) ? body.paths : []).map(String).filter((path) => path.startsWith(prefix) && path.length <= 220);
    if (paths.length) {
      const { error } = await supabase.storage.from(config.bucket).remove(paths);
      if (error) throw error;
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not clean up uploaded photos.' }, { status: 400 });
  }
}
