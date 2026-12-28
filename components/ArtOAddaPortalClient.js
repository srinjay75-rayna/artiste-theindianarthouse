'use client';
import { AtelierScene } from '@/components/ArtHouse3DStage';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

export default function ArtOAddaPortalClient() {
  const router = useRouter();
  const [passcode, setPasscode] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [artists, setArtists] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function loadRoster() {
    const response = await fetch('/api/art-o-adda/verify', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not load collective members.');
    setArtists(data.artists || []);
    setUnlocked(true);
  }

  useEffect(() => { loadRoster().catch(() => {}); }, []);

  async function unlock(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/art-o-adda/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ passcode }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Passcode verification failed.');
      await loadRoster();
    } catch (e) {
      setError(e.message || 'Unable to unlock the portal.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="paper-grain min-h-screen px-5 py-14 md:px-10">
      <div className="mx-auto max-w-6xl">
        <Link href="/" className="text-[10px] font-bold uppercase tracking-[.2em] text-clay">← Artiste™</Link>

        <header className="mx-auto max-w-3xl py-16 text-center">
          <p className="eyebrow">Official Digital Collective</p>
          <h1 className="mt-4 font-display text-5xl leading-tight md:text-7xl">Art O Adda <em className="text-clay">· Kolkata</em></h1>
          <p className="mx-auto mt-5 max-w-2xl text-sm leading-7 text-muted">
            Official Digital Collective on Artiste™<br />Founder &amp; Mentor: Sri Pranab Roy
          </p>
          <div className="mx-auto mt-7 h-px w-24 bg-[#B88746]" />
        </header>

        {!unlocked ? (
          <form onSubmit={unlock} className="mx-auto max-w-md rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-7 shadow-soft">
          <AtelierScene />
          <p className="eyebrow">Collective access</p>
            <h2 className="mt-2 font-display text-3xl">Members’ Portal</h2>
            <label className="label mt-6 block">
              Access passcode
              <input className="field mt-2" type="password" autoComplete="current-password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
            </label>
            {error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
            <button className="btn-primary mt-5 w-full" disabled={busy}>{busy ? 'Verifying…' : 'Unlock Collective Portal'}</button>
          </form>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="eyebrow">The roster</p>
                <h2 className="mt-2 font-display text-4xl">Our Collective Artists</h2>
              </div>
              <button type="button" onClick={() => router.push('/art-o-adda/artist')} className="inline-flex items-center justify-center gap-2 rounded-full border border-[#B88746] bg-[#18221D] px-7 py-3.5 text-xs font-bold uppercase tracking-[0.2em] text-[#F7F1E3] shadow-md transition-all duration-200 hover:bg-[#2F4239] hover:shadow-lg">Join Art O Adda Collective ↗</button>
            </div>

            <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {artists.map((artist) => (
                <button
                  key={artist.id}
                  type="button"
                  onClick={() => router.push(`/art-o-adda/artist?artistId=${encodeURIComponent(artist.id)}`)}
                  className="group rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 text-center shadow-sm transition hover:-translate-y-1 hover:shadow-soft"
                  aria-label={`Enter the Art O Adda studio for ${artist.artist_name}`}
                >
                  <span className="mx-auto flex h-28 w-28 items-center justify-center overflow-hidden rounded-full bg-[#E9DDCB] text-3xl font-display text-clay">
                    {artist.profile_photo_url || artist.avatar_url
                      ? <img src={artist.profile_photo_url || artist.avatar_url} alt={artist.artist_name} className="h-full w-full object-cover" />
                      : (artist.artist_name || 'A').slice(0, 1)}
                  </span>
                  <span className="mt-4 block text-[9px] font-bold uppercase tracking-[.18em] text-clay">{artist.creator_role === 'Photographer' ? 'Photographer' : 'Painter'}</span>
                  <span className="mt-2 block font-display text-2xl">{artist.artist_name}</span>
                  <span className="mt-2 block text-xs text-muted">{[artist.city, artist.state].filter(Boolean).join(', ') || 'Kolkata, India'}</span>
                  <span className="mt-4 block text-[10px] font-bold uppercase tracking-widest text-clay">Enter Artist Studio ↗</span>
                </button>
              ))}
            </div>

            {!artists.length && <p className="mt-8 rounded-2xl border border-dashed border-[#D5C5AA] p-8 text-center text-sm text-muted">The approved member roster is being prepared.</p>}

          </>
        )}
      </div>
    </div>
  );
}
