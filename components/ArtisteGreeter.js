'use client';

import { useEffect, useRef, useState } from 'react';
import { getPortalSession, portalFetch, subscribePortalSession } from '@/lib/client-auth';

const characters = {
  customer: { animal: 'fox', title: 'Your gallery host' },
  artist: { animal: 'cat', title: 'Your studio companion' },
  photographer: { animal: 'owl', title: 'Your photography studio companion' },
  mentor: { animal: 'elephant', title: 'Art O Adda mentor studio' },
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
    timer.current = setTimeout(() => setExpanded(false), 12000);
  }

  useEffect(() => {
    let activeIdentity = '';
    let request;

    function greet() {
      const session = getPortalSession();
      const metadata = session?.user?.user_metadata;
      const role = session?.accountType || metadata?.account_type;
      const creatorRole = session?.creatorRole || metadata?.creator_role;
      const characterRole = role === 'artist' && creatorRole === 'Photographer' ? 'photographer' : role;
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
    const unsubscribe = subscribePortalSession(greet);
    window.addEventListener('artiste:mentor-sign-in', greetMentor);
    window.addEventListener('artiste:mentor-sign-out', dismissMentor);
    return () => {
      activeIdentity = '';
      request?.abort();
      clearTimeout(timer.current);
      unsubscribe();
      window.removeEventListener('artiste:mentor-sign-in', greetMentor);
      window.removeEventListener('artiste:mentor-sign-out', dismissMentor);
    };
  }, []);

  if (!guest) return null;
  const character = characters[guest.role];
  const greeting = guest.name ? `Hello, ${guest.name}!` : 'Hello, welcome back!';

  return (
    <aside className="artiste-greeter" data-character={character.animal} data-expanded={expanded}>
      <button type="button" className="artiste-greeter-portrait" aria-label={`Wave to your ${character.animal} host`} aria-expanded={expanded} onClick={sayHello}>
        <span className="artiste-animal" key={wave} aria-hidden="true">
          <span className="animal-ear animal-ear-left" /><span className="animal-ear animal-ear-right" />
          <span className="animal-jacket"><i /><i /></span>
          <span className="animal-wave"><i /></span>
          <span className="animal-head">
            <span className="animal-hat" />
            <span className="animal-eyes"><i /><i /></span>
            <span className="animal-muzzle"><i /></span>
            <span className="animal-cheeks"><i /><i /></span>
          </span>
        </span>
      </button>
      {expanded && <div className="artiste-greeter-ticket">
        <button type="button" className="artiste-greeter-close" aria-label="Close welcome" onClick={() => { clearTimeout(timer.current); setExpanded(false); }}>×</button>
        <span className="artiste-greeter-kicker">{character.title}</span>
        <strong role="status">{greeting}</strong>
      </div>}
    </aside>
  );
}
