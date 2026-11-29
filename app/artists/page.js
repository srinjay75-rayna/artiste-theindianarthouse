import Link from 'next/link';
import { getPublicServerSupabaseClient } from '@/lib/supabase';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Our Artists — Painters & Photographers | Artiste', description: 'Meet independent Indian artists and fine-art photographers and explore their original collections.' };
export default async function ArtistsPage() {
  let visible = [];
  let loadError = '';
  try {
    const supabase = getPublicServerSupabaseClient();
    let result = await supabase.from('artists')
      .select('id,artist_name,avatar_url,city,state,bio,creator_role,is_approved,is_suspended')
      .eq('is_approved', true)
      .eq('is_suspended', false)
      .order('artist_name');
    if (result.error && /creator_role|schema cache|does not exist/i.test(result.error.message || '')) {
      result = await supabase.from('artists')
        .select('id,artist_name,avatar_url,city,state,bio,is_approved,is_suspended')
        .eq('is_approved', true)
        .eq('is_suspended', false)
        .order('artist_name');
    }
    if (result.error) throw result.error;
    visible = (result.data || []).map((artist) => ({ ...artist, creator_role: artist.creator_role === 'Photographer' ? 'Photographer' : 'Painter', achievements: [] }));
    if (visible.length) {
      try {
        const { data: rows, error: achievementError } = await supabase.from('artist_achievements').select('id,artist_id,title,achievement_year,description,photo_urls').in('artist_id', visible.map((artist) => artist.id));
        if (achievementError) throw achievementError;
        for (const row of rows || []) { const owner = visible.find((artist) => artist.id === row.artist_id); if (owner) owner.achievements.push(row); }
      } catch (achievementError) { console.error('Artist directory achievements unavailable:', achievementError.message); }
    }
  } catch (error) {
    console.error('Public Artist directory unavailable:', error?.message || error);
    loadError = 'Artist profiles are temporarily unavailable. Please refresh the page shortly.';
  }
  return <main className="paper-grain min-h-screen px-5 py-14 md:px-10"><div className="mx-auto max-w-7xl"><Link href="/" className="text-xs font-bold uppercase tracking-widest text-clay">← Back to Gallery</Link><p className="eyebrow mt-10">Independent Indian studios</p><h1 className="mt-3 font-display text-6xl">Our <em className="font-normal text-clay">Artists.</em></h1><p className="mt-4 max-w-2xl text-sm leading-7 text-muted">Meet independent Painters and Fine-Art Photographers behind the original works in the Artiste collection.</p>{loadError && <p role="status" className="mt-10 rounded-2xl border border-[#D9C6A6] bg-[#F3ECE1] p-5 text-sm text-muted">{loadError}</p>}<div className="mt-12 grid gap-7 sm:grid-cols-2 lg:grid-cols-3">{visible.map(a => <Link href={`/artists/${a.id}`} key={a.id} className="group rounded-3xl border border-[#D9C6A6] bg-[#F3ECE1] p-8 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-soft"><span className="mx-auto flex h-44 w-44 items-center justify-center overflow-hidden rounded-full border-[6px] border-[#f0e5d8] bg-[#eadbca] font-display text-6xl text-clay">{a.avatar_url ? <img src={a.avatar_url} alt={a.artist_name} className="h-full w-full object-cover"/> : (a.artist_name || 'A').slice(0,1).toUpperCase()}</span><p className="mt-5 text-[9px] font-bold uppercase tracking-[.18em] text-clay">{a.creator_role === 'Photographer' ? 'Photographer' : 'Painter'}</p><h2 className="mt-2 font-display text-3xl group-hover:text-clay">{a.artist_name}</h2><p className="mt-1 text-[10px] uppercase tracking-widest text-muted">{[a.city,a.state].filter(Boolean).join(', ') || 'India'}</p><p className="mx-auto mt-4 line-clamp-3 max-w-sm text-sm leading-6 text-muted">{a.bio || 'Explore this creator’s original works and creative practice.'}</p>{a.achievements?.length > 0 && <div className="mt-4 border-t border-[#D9C6A6] pt-3 text-left"><p className="text-[9px] font-bold uppercase tracking-widest text-clay">Awards &amp; Exhibitions</p>{a.achievements.slice(0,2).map((award) => <p key={award.id} className="mt-1 text-xs text-muted">{award.title} · {award.achievement_year}</p>)}</div>}<span className="mt-5 inline-block text-[10px] font-bold uppercase tracking-widest text-clay">View collection <InlineArrow /></span></Link>)}</div>{!loadError && !visible.length && <p className="mt-12 rounded-2xl border border-dashed p-10 text-center text-sm text-muted">Artist collections are being prepared. Please visit again soon.</p>}</div></main>;
}
