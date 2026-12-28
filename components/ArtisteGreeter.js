'use client';

import { useEffect, useRef, useState } from 'react';
import { getPortalSession, portalFetch, subscribePortalSession } from '@/lib/client-auth';

import StudioFigure, { VISIT_MS } from './StudioFigure';

const characters = {
  host: { animal: 'fox', title: 'Art House Concierge' },
  collective: { animal: 'cat', title: 'Collective Studio Companion' },
  customer: { animal: 'fox', title: 'Your gallery host' },
  artist: { animal: 'cat', title: 'Your studio companion' },
  photographer: { animal: 'owl', title: 'Your photography studio companion' },
  mentor: { animal: 'cat', title: 'Collective Studio Companion' },
};

export default function ArtisteGreeter() {
  const [guest, setGuest] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [wave, setWave] = useState(0);
  const timer = useRef(null);

  function sayHello() {
    clearTimeout(timer.current);
    setExpanded(true);
    setWave((count) => count + 1);
    timer.current = setTimeout(() => setExpanded(false), VISIT_MS);
  }

  useEffect(() => {
    let activeIdentity = '';
    let request;

    function greet() {
      const session = getPortalSession();
      const metadata = session?.user?.user_metadata;
      const role = session?.accountType || metadata?.account_type;
      const creatorRole = session?.creatorRole || metadata?.creator_role;
      const collective = role === 'artist' && (location.pathname.startsWith('/art-o-adda/') ||
        [session?.organization_name,session?.artist?.organization_name,metadata?.organization_name].includes('Art O Adda'));
      const characterRole = collective ? 'collective' : role === 'artist' && creatorRole === 'Photographer' ? 'photographer' : role;
      const identity = (role === 'customer' || role === 'artist') && session?.user?.id
        ? JSON.stringify([characterRole, session.user.id]) : '';
      if (identity === activeIdentity) return;
      activeIdentity = identity;
      request?.abort();
      if (!identity) { setGuest(null); return; }

      const name = (role === 'artist' && metadata?.artist_name) || metadata?.full_name || metadata?.name || '';
      setGuest({ role: characterRole, name });
      sayHello();

      request = new AbortController();
      portalFetch(role === 'artist' ? '/api/artist/profile' : '/api/account', {
        cache: 'no-store', signal: request.signal,
      }).then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        const profileName = role === 'artist' ? data.artist?.artist_name : data.profile?.full_name;
        if (profileName && activeIdentity === identity) setGuest({ role: characterRole, name: profileName });
      }).catch(() => {});
    }

    function greetHost(event) {
      request?.abort();
      activeIdentity = 'host';
      setGuest({ role: 'host', name: typeof event.detail === 'string' && event.detail || 'Host' });
      sayHello();
    }

    function greetMentor() {
      activeIdentity = 'mentor';
      request?.abort();
      setGuest({ role: 'mentor', name: 'Pranab Roy' });
      sayHello();
    }

    function dismissMentor() {
      if (activeIdentity !== 'mentor') return;
      activeIdentity = '';
      setGuest(null);
      greet();
    }

    greet();
    window.addEventListener('artiste:host-login', greetHost);
    const unsubscribe = subscribePortalSession(greet);
    window.addEventListener('artiste:mentor-sign-in', greetMentor);
    window.addEventListener('artiste:mentor-sign-out', dismissMentor);
    return () => {
      activeIdentity = '';
      request?.abort();
      clearTimeout(timer.current);
      window.removeEventListener('artiste:host-login', greetHost);
      unsubscribe();
      window.removeEventListener('artiste:mentor-sign-in', greetMentor);
      window.removeEventListener('artiste:mentor-sign-out', dismissMentor);
    };
  }, []);

  if (!guest || !expanded) return null;
  const character = characters[guest.role];
  const greeting = guest.name ? `Hello, ${guest.name}!` : 'Hello, welcome back!';

  return (
    <aside className="studio-welcome" role="status" key={wave}>
      <StudioFigure animal={character.animal} role={guest.role} />
      <div className="welcome-ribbon">
        <small>{character.title}</small>
        <strong>{greeting}</strong>
      </div>
      <button type="button" aria-label="Dismiss welcome" onClick={() => setExpanded(false)}>&times;</button>
    </aside>
  );
}
