'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArtistStudioWorkspace } from '@/app/artist/page';
import IndianAddressForm from '@/components/IndianAddressForm';

export default function ArtOAddaPortalClient() {
  const [passcode, setPasscode] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [artists, setArtists] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioMember, setStudioMember] = useState(null);
  const [studioPickup, setStudioPickup] = useState({ full_name: '', phone: '', address: '', landmark: '', locality: '', city: 'Kolkata', state: 'West Bengal', pincode: '' });
  const [pickupBusy, setPickupBusy] = useState(false);
  const [pickupNotice, setPickupNotice] = useState('');

  async function loadRoster() {
    const response = await fetch('/api/art-o-adda/verify', { credentials: 'same-origin', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not load collective members.');
    setArtists(data.artists || []);
    setUnlocked(true);
    const pickupResponse = await fetch('/api/art-o-adda/studio-pickup', { credentials: 'same-origin', cache: 'no-store' });
    const pickupData = await pickupResponse.json().catch(() => ({}));
    if (pickupResponse.ok && pickupData.pickup) setStudioPickup({ full_name: pickupData.pickup.contact_name || pickupData.pickup.full_name || '', phone: String(pickupData.pickup.phone || '').replace(/^\+91/, ''), address: pickupData.pickup.address || '', landmark: pickupData.pickup.landmark || '', locality: pickupData.pickup.locality || '', city: pickupData.pickup.city || 'Kolkata', state: pickupData.pickup.state || 'West Bengal', pincode: pickupData.pickup.pincode || '' });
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

  async function saveStudioPickup(event) {
    event.preventDefault(); setPickupBusy(true); setPickupNotice(''); setError('');
    try {
      const response = await fetch('/api/art-o-adda/studio-pickup', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pickup: studioPickup }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save the studio pickup address.');
      setPickupNotice(data.message || 'Studio pickup address saved and registered.');
      setStudioPickup({ full_name: data.pickup?.contact_name || studioPickup.full_name, phone: String(data.pickup?.phone || studioPickup.phone).replace(/^\+91/, ''), address: data.pickup?.address || studioPickup.address, landmark: data.pickup?.landmark || studioPickup.landmark, locality: data.pickup?.locality || studioPickup.locality, city: data.pickup?.city || studioPickup.city, state: data.pickup?.state || studioPickup.state, pincode: data.pickup?.pincode || studioPickup.pincode });
    } catch (saveError) { setError(saveError.message || 'Could not save the studio pickup address.'); }
    finally { setPickupBusy(false); }
  }

  function openStudio(member = null) {
    setStudioMember(member);
    setStudioOpen(true);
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
            <section className="mb-10 rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 shadow-sm md:p-7">
              <p className="eyebrow">Collective dispatch origin</p><h2 className="mt-2 font-display text-3xl">Art O Adda Studio Pickup Address</h2>
              <p className="mt-2 max-w-3xl text-xs leading-6 text-muted">Register the Kolkata studio address once. Each Art O Adda painter can then choose this collective pickup point or their own personal studio for each painting.</p>
              <form onSubmit={saveStudioPickup} className="mt-5">
                <IndianAddressForm value={studioPickup} onChange={(patch) => setStudioPickup((current) => ({ ...current, ...patch }))} showContact addressLabel="Full studio street address"/>
                {pickupNotice && <p role="status" className="mt-3 rounded-xl bg-[#EAF1E9] p-3 text-xs leading-5 text-[#365B48]">{pickupNotice}</p>}
                <div className="mt-4 flex justify-end"><button type="submit" disabled={pickupBusy} className="btn-primary min-h-12 w-full sm:w-auto">{pickupBusy ? 'Saving & registering…' : 'Save & Register Studio Pickup'}</button></div>
              </form>
            </section>

            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="eyebrow">The roster</p>
                <h2 className="mt-2 font-display text-4xl">Our Collective Artists</h2>
              </div>
              <button type="button" onClick={() => openStudio(null)} className="btn-primary">Join Art O Adda Collective ↗</button>
            </div>

            <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {artists.map((artist) => (
                <button
                  key={artist.id}
                  type="button"
                  onClick={() => openStudio(artist)}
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

            {studioOpen && (
              <section className="mt-14 scroll-mt-8 border-t border-[#D5C5AA] pt-10">
                <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="eyebrow">Art O Adda · Member Studio</p>
                    <h2 className="mt-2 font-display text-3xl">{studioMember ? `Welcome, ${studioMember.artist_name}` : 'Join the Art O Adda Collective'}</h2>
                    <p className="mt-2 max-w-2xl text-xs leading-6 text-muted">Sign in with your normal Artist email and password or email OTP. New members can create their Artist account and complete the collective application here without leaving this portal.</p>
                  </div>
                  <button type="button" onClick={() => { setStudioOpen(false); setStudioMember(null); }} className="btn-secondary">← Back to Collective Roster</button>
                </div>
                <ArtistStudioWorkspace embeddedOrganization="Art O Adda" />
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
