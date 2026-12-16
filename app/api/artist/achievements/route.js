import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isArtistFoundingApproved } from '@/lib/artist-approval';

export const runtime = 'nodejs';
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' };
async function currentArtist(supabase, user) {
  const role = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
  const { data, error } = await supabase.from('artists').select('*').eq('user_id', user.id).eq('creator_role', role).maybeSingle();
  if (error) throw error;
  if (!data && role === 'Painter') {
    const legacy = await supabase.from('artists').select('*').eq('user_id', user.id).is('creator_role', null).maybeSingle();
    if (legacy.error) throw legacy.error;
    return legacy.data || null;
  }
  return data;
}

function achievementPhotoPathFromUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const match = url.pathname.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/artist-achievements\/(.+)$/i);
    return match ? decodeURIComponent(match[1]).replace(/^\/+/, '') : '';
  } catch {
    return '';
  }
}

export async function GET(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await currentArtist(supabase, user);
    if (!artist) return NextResponse.json({ achievements: [] });
    const { data, error } = await supabase.from('artist_achievements').select('*').eq('artist_id', artist.id).order('achievement_year', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw error;
    return NextResponse.json({ achievements: data || [] });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load achievements.' }, { status: 401 });
  }
}
export async function POST(request) {
  const uploaded = [];
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await currentArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Artist profile not found.' }, { status: 404 });
    if (artist.is_suspended || !(await isArtistFoundingApproved(supabase, artist))) return NextResponse.json({ error: 'Achievements are available after Artist Studio approval.' }, { status: 403 });
    let directPaths = [];
    let form;
    const isJson = (request.headers.get('content-type') || '').includes('application/json');
    if (isJson) {
      const payload = await request.json();
      directPaths = Array.isArray(payload.photo_paths) ? payload.photo_paths.map(String) : [];
      form = new FormData();
      for (const key of ['title', 'year', 'description']) form.set(key, String(payload[key] ?? ''));
    } else { form = await request.formData(); }
    const title = String(form.get('title') || '').trim().slice(0, 180);
    const year = Number(form.get('year'));
    const description = String(form.get('description') || '').trim().slice(0, 1600);
    const photos = form.getAll('photos').filter((file) => file && typeof file.arrayBuffer === 'function' && file.size > 0);
    if (title.length < 2 || !Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 1) return NextResponse.json({ error: 'Enter a valid achievement title and year.' }, { status: 400 });
    if (isJson) {
      if (directPaths.length < 1 || directPaths.length > 3 || directPaths.some((path) => !new RegExp(`^${artist.id}/[a-f0-9-]{36}\\.(jpg|png|webp|avif)$`, 'i').test(path))) return NextResponse.json({ error: 'Upload 1–3 valid achievement photos.' }, { status: 400 });
      const { data: stored, error: listError } = await supabase.storage.from('artist-achievements').list(artist.id, { limit: 100 });
      if (listError) throw listError;
      if (directPaths.some((path) => !(stored || []).some((file) => file.name === path.split('/').pop()))) return NextResponse.json({ error: 'One or more achievement photos have not finished uploading.' }, { status: 400 });
      uploaded.push(...directPaths);
    } else {
      if (photos.length < 1 || photos.length > 3 || photos.some((file) => !TYPES.has(file.type) || file.size > 10 * 1024 * 1024)) return NextResponse.json({ error: 'Upload 1–3 JPG, PNG, WEBP or AVIF achievement photos, up to 10 MB each.' }, { status: 400 });
      for (const photo of photos) {
        const path = `${artist.id}/${crypto.randomUUID()}.${EXT[photo.type]}`;
        const { error } = await supabase.storage.from('artist-achievements').upload(path, Buffer.from(await photo.arrayBuffer()), { contentType: photo.type, cacheControl: '31536000', upsert: false });
        if (error) throw error; uploaded.push(path);
      }
    }
    const urls = uploaded.map((path) => supabase.storage.from('artist-achievements').getPublicUrl(path).data.publicUrl);
    const { data, error } = await supabase.from('artist_achievements').insert({ artist_id: artist.id, title, achievement_year: year, description, photo_urls: urls }).select('*').single();
    if (error) throw error;
    return NextResponse.json({ achievement: data, message: 'Achievement added to your Artist Studio.' }, { status: 201 });
  } catch (error) {
    if (uploaded.length) { try { await requireServiceRole().storage.from('artist-achievements').remove(uploaded); } catch {} }
    return NextResponse.json({ error: error.message || 'Could not save achievement.' }, { status: 400 });
  }
}
export async function PUT(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const artist = await currentArtist(supabase, user);
    if (!artist) return NextResponse.json({ error: 'Artist profile not found.' }, { status: 404 });
    if (artist.is_suspended || !(await isArtistFoundingApproved(supabase, artist))) {
      return NextResponse.json({ error: 'Achievements are available after Artist Studio approval.' }, { status: 403 });
    }

    const payload = await request.json();
    const id = String(payload.id || '');
    if (!/^[0-9a-f-]{20,40}$/i.test(id)) return NextResponse.json({ error: 'A valid achievement ID is required.' }, { status: 400 });

    const { data: existing, error: readError } = await supabase.from('artist_achievements')
      .select('*').eq('id', id).eq('artist_id', artist.id).maybeSingle();
    if (readError) throw readError;
    if (!existing) return NextResponse.json({ error: 'Achievement not found.' }, { status: 404 });

    const title = String(payload.title || '').trim().slice(0, 180);
    const year = Number(payload.year);
    const description = String(payload.description || '').trim().slice(0, 1600);
    const photoPaths = Array.isArray(payload.photo_paths) ? payload.photo_paths.map((path) => String(path || '').trim()) : null;
    if (title.length < 2 || !Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 1) {
      return NextResponse.json({ error: 'Enter a valid achievement title and year.' }, { status: 400 });
    }
    if (!photoPaths || photoPaths.length > 3 || new Set(photoPaths).size !== photoPaths.length || photoPaths.some((path) => !new RegExp(`^${artist.id}/[a-f0-9-]{36}\\.(jpg|png|webp|avif)$`, 'i').test(path))) {
      return NextResponse.json({ error: 'Keep no more than 3 valid achievement photos. Remove or re-upload any unsupported image.' }, { status: 400 });
    }

    const currentPaths = (Array.isArray(existing.photo_urls) ? existing.photo_urls : [])
      .map(achievementPhotoPathFromUrl).filter((path) => path.startsWith(`${artist.id}/`));
    const currentPathSet = new Set(currentPaths);
    const newlyUploadedPaths = photoPaths.filter((path) => !currentPathSet.has(path));
    if (newlyUploadedPaths.length) {
      const { data: storedFiles, error: listError } = await supabase.storage.from('artist-achievements').list(artist.id, { limit: 1000 });
      if (listError) throw listError;
      const storedNames = new Set((storedFiles || []).map((file) => file.name));
      const missing = newlyUploadedPaths.find((path) => !storedNames.has(path.split('/').pop()));
      if (missing) return NextResponse.json({ error: 'One or more newly selected achievement photos have not finished uploading.' }, { status: 400 });
    }

    const photoUrls = photoPaths.map((path) => supabase.storage.from('artist-achievements').getPublicUrl(path).data.publicUrl);
    const { data: updated, error: updateError } = await supabase.from('artist_achievements')
      .update({ title, achievement_year: year, description, photo_urls: photoUrls })
      .eq('id', id).eq('artist_id', artist.id).select('*').single();
    if (updateError) throw updateError;

    const removedPaths = currentPaths.filter((path) => !photoPaths.includes(path));
    if (removedPaths.length) {
      const { error: cleanupError } = await supabase.storage.from('artist-achievements').remove(removedPaths);
      if (cleanupError) console.warn('Removed achievement photos need storage cleanup:', cleanupError.message);
    }

    return NextResponse.json({ achievement: updated, message: 'Achievement details and photographs updated.' });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not update achievement.' }, { status: 400 });
  }
}

export async function DELETE(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const id = String(new URL(request.url).searchParams.get('id') || '');
    if (!/^[0-9a-f-]{20,40}$/i.test(id)) return NextResponse.json({ error: 'A valid achievement ID is required.' }, { status: 400 });
    const supabase = requireServiceRole();
    const artist = await currentArtist(supabase, user);
    const { data: row, error: readError } = await supabase.from('artist_achievements').select('*').eq('id', id).eq('artist_id', artist?.id || '').maybeSingle();
    if (readError) throw readError;
    if (!row) return NextResponse.json({ error: 'Achievement not found.' }, { status: 404 });
    const { error } = await supabase.from('artist_achievements').delete().eq('id', id).eq('artist_id', artist.id);
    if (error) throw error;
    const paths = (Array.isArray(row.photo_urls) ? row.photo_urls : []).map((url) => { const marker = '/artist-achievements/'; const index = String(url).indexOf(marker); return index >= 0 ? decodeURIComponent(String(url).slice(index + marker.length)) : null; }).filter(Boolean);
    if (paths.length) { const { error: storageError } = await supabase.storage.from('artist-achievements').remove(paths); if (storageError) console.warn('Achievement image cleanup needs attention:', storageError.message); }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not remove achievement.' }, { status: 400 });
  }
}
