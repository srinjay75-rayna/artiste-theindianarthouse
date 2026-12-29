import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { enrichPhotographyInventory } from '@/lib/photography-inventory';
import { getArtistForPortal, publishArtwork } from '@/lib/publish-artwork';

export const runtime = 'nodejs';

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

export function POST(request) {
  return publishArtwork(request);
}
