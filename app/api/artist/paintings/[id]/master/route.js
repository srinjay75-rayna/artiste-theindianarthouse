import sharp from 'sharp';
import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/lib/auth-server';
import { requireServiceRole } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store, max-age=0' };

/** Short-lived link to the artist's own full-resolution master, for re-cropping. */
export async function GET(request, { params }) {
  try {
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return NextResponse.json({ error: 'Choose a valid painting.' }, { status: 400, headers });
    const user = await getUserFromRequest(request, { accountType: 'artist' });
    const supabase = requireServiceRole();
    const { data: painting, error } = await supabase.from('paintings')
      .select('id,artist_id,category,master_storage_paths,high_res_storage_path').eq('id', id).maybeSingle();
    if (error) throw error;
    const { data: artist, error: artistError } = painting?.artist_id
      ? await supabase.from('artists').select('id,user_id').eq('id', painting.artist_id).maybeSingle()
      : { data: null, error: null };
    if (artistError) throw artistError;
    if (!artist || String(artist.user_id) !== String(user.id)) return NextResponse.json({ error: 'This painting is not in your studio.' }, { status: 404, headers });
    const saved = (Array.isArray(painting.master_storage_paths) && painting.master_storage_paths[0]) || painting.high_res_storage_path || '';
    const path = String(saved).replace(/^\/+/, '').replace(/^artist-masters\/(?=artist-masters\/)/, '');
    if (!path || path.split('/').includes('..')) return NextResponse.json({ url: '' }, { headers });
    if (/\.tiff?$/i.test(path)) {
      if (new URL(request.url).searchParams.get('format') !== 'png') {
        return NextResponse.json({ url: `/api/artist/paintings/${id}/master?format=png`, convertTiff: true }, { headers });
      }
      const { data: original, error: downloadError } = await supabase.storage.from('artist-masters').download(path);
      if (downloadError) throw downloadError;
      const png = await sharp(Buffer.from(await original.arrayBuffer())).autoOrient().png().toBuffer();
      return new Response(png, { headers: { ...headers, 'Content-Type': 'image/png' } });
    }
    const { data: signed, error: signedError } = await supabase.storage.from('artist-masters').createSignedUrl(path, 15 * 60);
    if (signedError) throw signedError;
    return NextResponse.json({ url: signed?.signedUrl || '' }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error?.message || 'The master photo is unavailable.' }, { status: 401, headers });
  }
}
