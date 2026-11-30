import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 1024 * 1024 * 1024;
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
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await getArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Artist profile not found.' }, { status: 404 });
    if (!(await isArtistFoundingApproved(supabase, artist))) return NextResponse.json({ error: 'Artwork listing is locked until your Founding Artist application is approved.' }, { status: 403 });
    if (artist.is_suspended) return NextResponse.json({ error: 'Your Artist account is suspended.' }, { status: 403 });
    const body = await request.json();
    const files = Array.isArray(body.files) ? body.files : [];
    const photographer = artist.creator_role === 'Photographer';
    if ((photographer && files.length !== 1) || (!photographer && (files.length < 1 || files.length > 4))) {
      return NextResponse.json({ error: photographer ? 'Upload exactly 1 high-resolution Fine-Art Photography master image.' : 'Upload 1–4 artwork images.' }, { status: 400 });
    }
    const storage = supabase.storage;
    const masterBucket = await storage.getBucket('painting-masters');
    if (masterBucket.error || !masterBucket.data) {
      const { error } = await storage.createBucket('painting-masters', { public: false, fileSizeLimit: '1GB', allowedMimeTypes: [...IMAGE_TYPES] });
      if (error && !/already exists|duplicate/i.test(error.message || '')) throw error;
    }
    const previewBucket = await storage.getBucket('paintings');
    if (previewBucket.error || !previewBucket.data) throw new Error('The public paintings preview bucket is not configured. Run schema-v23-migration.sql first.');

    const uploads = [];
    for (const file of files) {
      const type = String(file.type || '').toLowerCase();
      const size = Number(file.size || 0);
      const previewSize = Number(file.preview_size || 0);
      if (!IMAGE_TYPES.has(type) || !Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_BYTES) {
        return NextResponse.json({ error: 'Each master artwork file must be JPG, PNG, WebP, AVIF or TIFF and no larger than 1 GB.' }, { status: 400 });
      }
      if (!Number.isFinite(previewSize) || previewSize <= 0 || previewSize > 2 * 1024 * 1024) return NextResponse.json({ error: 'The compressed gallery preview must be under 2 MB.' }, { status: 400 });
      const id = crypto.randomUUID();
      const masterPath = `${artist.id}/${id}/master.${EXTENSIONS[type]}`;
      const previewPath = `${artist.id}/${id}/preview.jpg`;
      const [{ data: master, error: masterError }, { data: preview, error: previewError }] = await Promise.all([
        storage.from('painting-masters').createSignedUploadUrl(masterPath, { upsert: false }),
        storage.from('paintings').createSignedUploadUrl(previewPath, { upsert: false }),
      ]);
      if (masterError) throw masterError;
      if (previewError) throw previewError;
      uploads.push({
        master: { path: masterPath, token: master.token },
        preview: { path: previewPath, token: preview.token, public_url: storage.from('paintings').getPublicUrl(previewPath).data.publicUrl },
      });
    }
    return NextResponse.json({ uploads }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not prepare artwork uploads.' }, { status: 400 });
  }
}
