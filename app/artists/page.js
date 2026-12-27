import Link from 'next/link';
import { getPublicServerSupabaseClient } from '@/lib/supabase';
import { resolveArtistProfilePhotoUrl } from '@/lib/artist-photo';
import AchievementShowcase from '@/components/AchievementShowcase';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Our Artists — Painters & Photographers | Artiste™', description: 'Meet independent Indian artists and fine-art photographers and explore their original collections.' };

function toArtistSlug(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function InlineArrow() {
  return <svg aria-hidden="true" width="11" height="11" viewBox="0 0 11 11" fill="none" className="inline-block"><path d="M2 9 9 2M3 2h6v6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}
export default async function ArtistsPage() {
  let visible = [];
  let loadError = '';
  try {
    const supabase = getPublicServerSupabaseClient();
    const projections = [
      'id,artist_name,full_name,name,avatar_url,profile_photo_url,city,state,bio,creator_role,discipline,organization_name,is_approved,is_suspended',
      'id,artist_name,full_name,name,avatar_url,profile_photo_url,city,state,bio,creator_role,discipline,organization_name,is_approved,is_suspended',
      'id,artist_name,profile_photo_url,avatar_url,city,state,bio,is_approved,is_suspended',
      'id,artist_name,avatar_url,city,state,bio,creator_role,is_approved,is_suspended',
      'id,full_name,name,profile_photo_url,city,state,bio,discipline,is_approved,is_suspended',
      'id,artist_name,full_name,avatar_url,profile_photo_url,city,state,bio,creator_role,is_approved',
      'id,artist_name,avatar_url,city,state,bio,is_approved',
    ];
    let result = null;
    let lastError = null;
    for (const projection of projections) {
      const attempt = await supabase.from('artists').select(projection).eq('is_approved', true).eq('is_suspended', false);
      if (!attempt.error) { result = attempt; break; }
      lastError = attempt.error;
    }
    if (!result) {
      // Last-resort projections omit optional columns one by one. Public RLS
      // remains authoritative for which artists can be read by this route.
      const safeFallbacks = [
        'id,artist_name,full_name,avatar_url,city,state,bio,creator_role',
        'id,artist_name,avatar_url,city,state,bio',
        'id,full_name,avatar_url,city,state,bio,discipline',
        'id,name,profile_photo_url,city,state,bio,discipline',
      ];
      for (const projection of safeFallbacks) {
        const attempt = await supabase.from('artists').select(projection);
        if (!attempt.error) { result = attempt; break; }
        lastError = attempt.error;
      }
      if (!result) throw lastError || new Error('No compatible public artist profile fields were found.');
    }
    const approvedArtists = (result.data || [])
      .filter((artist) => artist.is_approved !== false && artist.is_suspended !== true);
    const photographerArtistIds = new Set();
    if (approvedArtists.length) {
      try {
        const { data: artworkRows, error: artworkError } = await supabase
          .from('paintings')
          .select('artist_id,category')
          .in('artist_id', approvedArtists.map((artist) => artist.id));
        if (artworkError) throw artworkError;
        for (const artwork of artworkRows || []) {
          if (artwork.category === 'Photography' && artwork.artist_id != null) {
            photographerArtistIds.add(String(artwork.artist_id));
          }
        }
      } catch (artworkError) {
        console.error('Artist directory artwork categories unavailable:', artworkError.message);
      }
    }
    visible = await Promise.all(approvedArtists
      .map(async (artist) => {
        const artistName = artist.artist_name || artist.full_name || artist.name || 'Artiste™ Artist';
        const declaredRole = String(artist.creator_role || artist.discipline || '').trim();
        const role = declaredRole || (photographerArtistIds.has(String(artist.id)) ? 'Photographer' : 'Painter');
        return {
          ...artist,
          artist_name: artistName,
          avatar_url: await resolveArtistProfilePhotoUrl(supabase, artist),
          discipline: artist.discipline || role || 'Painter',
          creator_role: String(role).toLowerCase().includes('photo') ? 'Photographer' : 'Painter',
          bio: artist.bio || '',
          achievements: [],
        };
      }))
      .then((artists) => artists.sort((a, b) => String(a.artist_name).localeCompare(String(b.artist_name))));
    if (visible.length) {
      try {
        const { data: rows, error: achievementError } = await supabase.from('artist_achievements').select('id,artist_id,title,achievement_year,description,photo_urls').in('artist_id', visible.map((artist) => artist.id));
        if (achievementError) throw achievementError;
        for (const row of rows || []) { const owner = visible.find((artist) => artist.id === row.artist_id); if (owner) owner.achievements.push(row); }
      } catch (achievementError) { console.error('Artist directory achievements unavailable:', achievementError.message); }
    }
  } catch (error) {
    console.error('Public Artist directory unavailable:', error?.message || error);
    // Fail soft rather than turning the public Meet All Artists route into a 500.
    visible = [];
    loadError = 'Artist profiles are temporarily unavailable. Please refresh the page shortly.';
  }
  const collectiveArtists = visible.filter((artist) => String(artist.organization_name || '') === 'Art O Adda');
  const soloArtists = visible.filter((artist) => String(artist.organization_name || '') !== 'Art O Adda');
  const artistCard = (a) => <Link href={`/artists/${toArtistSlug(a.artist_name) || a.id}`} key={a.id} className="portrait-card group rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-8 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-soft"><span className="portrait-ring mx-auto flex h-44 w-44 items-center justify-center overflow-hidden rounded-full border-[6px] border-[#f0e5d8] bg-[#eadbca] font-display text-6xl text-clay">{a.avatar_url ? <img src={a.avatar_url} alt={a.artist_name} className="h-full w-full object-cover"/> : (a.artist_name || 'A').slice(0,1).toUpperCase()}</span><p className="mt-5 text-[9px] font-bold uppercase tracking-[.18em] text-clay">{a.creator_role === 'Photographer' ? 'Photographer' : 'Painter'}</p><h2 className="mt-2 font-display text-3xl group-hover:text-clay">{a.artist_name}</h2><p className="mt-1 text-[10px] uppercase tracking-widest text-muted">{[a.city,a.state].filter(Boolean).join(', ') || 'India'}</p><p className="mx-auto mt-4 line-clamp-3 max-w-sm text-sm leading-6 text-muted">{a.bio || 'Explore this creator’s original works and creative practice.'}</p><AchievementShowcase achievements={a.achievements || []} compact /><span className="portrait-link mt-5 inline-block text-[10px] font-bold uppercase tracking-widest text-clay">View artist profile <InlineArrow /></span></Link>;
  return <main className="paper-grain min-h-screen px-5 py-14 md:px-10"><div className="mx-auto max-w-7xl"><Link href="/" className="text-xs font-bold uppercase tracking-widest text-clay">← Back to Gallery</Link><p className="eyebrow mt-10">Independent Indian studios</p><h1 className="mt-3 font-display text-6xl">Our <em className="font-normal text-clay">Artists.</em></h1><p className="mt-4 max-w-2xl text-sm leading-7 text-muted">Meet independent Painters and Fine-Art Photographers behind the original works in the Artiste™ collection.</p>{loadError && <p role="status" className="mt-10 rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 text-sm text-muted">{loadError}</p>}<section className="mt-12" aria-labelledby="independent-artists"><div className="mb-5"><p className="eyebrow">Independent Indian Studios</p><h2 id="independent-artists" className="mt-2 font-display text-3xl">Independent Artists</h2></div><div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">{soloArtists.map(artistCard)}</div></section>{collectiveArtists.length > 0 && <section className="mt-16 border-t border-[#D5C5AA] pt-10" aria-labelledby="art-o-adda-collective"><p className="eyebrow">A curated creative collective</p><h2 id="art-o-adda-collective" className="mt-2 font-display text-3xl">Art O Adda Collective · Kolkata (Mentored by Sri Pranab Roy)</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-muted">Meet the artists of Art O Adda, presented as a dedicated Kolkata collective within the Artiste™ gallery.</p><div className="mt-6 grid gap-7 sm:grid-cols-2 lg:grid-cols-3">{collectiveArtists.map(artistCard)}</div></section>}{!loadError && !visible.length && <p className="mt-12 rounded-2xl border border-dashed p-10 text-center text-sm text-muted">Artist collections are being prepared. Please visit again soon.</p>}</div></main>;
}
