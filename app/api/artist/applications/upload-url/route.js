import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BUCKET = 'artist-portfolios';
const MAX_FILES = 5;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const PORTFOLIO_BUCKET_OPTIONS = { public: true, fileSizeLimit: '1MB', allowedMimeTypes: ['image/jpeg'] };

async function getArtist(supabase, user) {
  const role = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
  const { data, error } = await supabase.from('artists')
    .select('id,is_founding_artist,creator_role')
    .eq('user_id', user.id)
    .eq('creator_role', role)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function assertApplicationIsOpen(supabase, artist) {
  if (artist.is_founding_artist === true) {
    return 'Your Founding Artist application is already approved. Duplicate applications are locked.';
  }
  const { data, error } = await supabase.from('artist_applications')
    .select('application_status')
    .eq('artist_id', artist.id)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  const status = String(data?.[0]?.application_status || '').trim().toLowerCase().replaceAll(' ', '_');
  if (['pending', 'submitted', 'under_review', 'approved'].includes(status)) {
    return status === 'approved'
      ? 'Your Founding Artist application is already approved. Duplicate applications are locked.'
      : 'Your Founding Artist application has already been submitted and is under review.';
  }
  return '';
}

async function ensurePublicBucket(supabase) {
  const storage = supabase.storage;
  const { data: bucket, error: getError } = await storage.getBucket(BUCKET);
  if (getError || !bucket) {
    const { error: createError } = await storage.createBucket(BUCKET, PORTFOLIO_BUCKET_OPTIONS);
    if (createError && !/already exists|duplicate/i.test(createError.message || '')) throw createError;
    return;
  }
  if (bucket.public !== true) {
    const { error: updateError } = await storage.updateBucket(BUCKET, PORTFOLIO_BUCKET_OPTIONS);
    if (updateError) throw updateError;
  }
}

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await getArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Create your Creator profile before submitting the application.' }, { status: 404 });

    const duplicateMessage = await assertApplicationIsOpen(supabase, artist);
    if (duplicateMessage) return NextResponse.json({ error: duplicateMessage }, { status: 409 });

    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, 'utf8') > 12 * 1024) {
      return NextResponse.json({ error: 'Upload details are too large. Please try again.' }, { status: 413 });
    }
    const body = JSON.parse(rawBody || '{}');
    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length < 3 || files.length > MAX_FILES) {
      return NextResponse.json({ error: 'Please prepare 3–5 portfolio photographs.' }, { status: 400 });
    }

    const normalizedFiles = files.map((file) => ({
      name: String(file?.name || 'portfolio-photo.jpg').replace(/[\\/]/g, '_').slice(0, 160),
      type: String(file?.type || ''),
      size: Number(file?.size || 0),
    }));
    const totalBytes = normalizedFiles.reduce((sum, file) => sum + file.size, 0);
    if (normalizedFiles.some((file) => file.type !== 'image/jpeg' || !Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_FILE_BYTES) || totalBytes > MAX_TOTAL_BYTES) {
      return NextResponse.json({ error: 'Your selected photos are too large—please upload slightly smaller images (under 10 MB per photo and 50 MB total)' }, { status: 413 });
    }

    await ensurePublicBucket(supabase);
    const storage = supabase.storage.from(BUCKET);
    const uploads = [];
    for (const file of normalizedFiles) {
      const path = `applications/${artist.id}/${crypto.randomUUID()}.jpg`;
      const { data, error } = await storage.createSignedUploadUrl(path, { upsert: false });
      if (error) throw error;
      uploads.push({
        path,
        token: data.token,
        publicUrl: storage.getPublicUrl(path).data.publicUrl,
      });
    }
    return NextResponse.json({ uploads }, { status: 200 });
  } catch (error) {
    const message = String(error?.message || 'Could not prepare portfolio uploads.');
    const isLarge = /payload|too large|too big|file.?size|size limit|maximum.*size|413/i.test(message);
    return NextResponse.json({
      error: isLarge ? 'Your selected photos are too large—please upload slightly smaller images (under 10 MB per photo and 50 MB total)' : message,
    }, { status: isLarge ? 413 : 400 });
  }
}

export async function DELETE(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await getArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Creator profile not found.' }, { status: 404 });
    const body = await request.json();
    const paths = Array.isArray(body.paths) ? body.paths.map((path) => String(path || '')) : [];
    const validPaths = paths.filter((path) => new RegExp(`^applications/${artist.id}/[a-f0-9-]{20,40}\\.jpg$`, 'i').test(path));
    if (!validPaths.length) return NextResponse.json({ ok: true });
    const { error } = await supabase.storage.from(BUCKET).remove(validPaths);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not clean up portfolio uploads.' }, { status: 400 });
  }
}
