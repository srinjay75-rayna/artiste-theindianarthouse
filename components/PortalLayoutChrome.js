"use client";

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';
import ContactBar from '@/components/ContactBar';
import EditorialFooter from '@/components/EditorialFooter';
import ChatWidget from '@/components/ChatWidget';
import SiteNavbar from '@/components/SiteNavbar';
import StorefrontRibbon from '@/components/StorefrontRibbon';
import ArtisteLogo from '@/components/ArtisteLogo';
import siteConfig from '@/lib/siteConfig';
import { clearPortalSession, getPortalSession, portalFetch, subscribePortalSession } from '@/lib/client-auth';

function initials(value) {
  const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (parts[0] || 'A').slice(0, 2).toUpperCase();
}

function artistAllowedPath(pathname) {
  return pathname === '/artist'
    || pathname.startsWith('/artist/')
    || pathname.startsWith('/art-o-adda/artist')
    || pathname.startsWith('/packing-slip/');
}

export default function PortalLayoutChrome({ children }) {
  const path = usePathname() || '';
  const [supportPhones, setSupportPhones] = useState([siteConfig.phoneNumber]);
  useEffect(() => {
    let active = true;
    const refreshSupportPhones = () => {
      fetch('/api/public/support-contacts', { cache: 'no-store' })
        .then((response) => response.ok ? response.json() : null)
        .then((data) => {
          if (active && Array.isArray(data?.support_phones) && data.support_phones.length) setSupportPhones(data.support_phones);
        })
        .catch(() => {});
    };
    refreshSupportPhones();
    window.addEventListener('artiste:support-contacts-updated', refreshSupportPhones);
    return () => {
      active = false;
      window.removeEventListener('artiste:support-contacts-updated', refreshSupportPhones);
    };
  }, []);
  if (/^\/journal\/[^/]+\/?$/.test(path)) return children;
  return <>
    <PortalContent supportPhones={supportPhones}>{children}</PortalContent>
    <ChatWidget supportPhones={supportPhones} />
  </>;
}

function PortalContent({ children, supportPhones }) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const [sessionResolved, setSessionResolved] = useState(false);
  const [artistSession, setArtistSession] = useState(null);
  const [signingOut, setSigningOut] = useState(false);
  const [artistOrganizationName, setArtistOrganizationName] = useState('');
  const [artistOrganizationResolved, setArtistOrganizationResolved] = useState(false);
  const artistMetadata = artistSession?.user?.user_metadata || {};
  const isArtOAddaArtist = pathname.startsWith('/art-o-adda')
    || String(artistSession?.organization_name || artistSession?.artist?.organization_name || artistOrganizationName || artistMetadata.organization_name || '').trim() === 'Art O Adda';
  const studioHref = isArtOAddaArtist ? '/art-o-adda/artist' : '/artist';



  useEffect(() => {
    const syncSession = () => {
      const session = getPortalSession();
      const accountType = session?.accountType || session?.user?.user_metadata?.account_type || '';
      setArtistSession(accountType === 'artist' ? session : null);
      setArtistOrganizationName(String(session?.organization_name || session?.artist?.organization_name || session?.user?.user_metadata?.organization_name || '').trim());
      setArtistOrganizationResolved(accountType !== 'artist');
      setSessionResolved(true);
    };

    syncSession();
    const unsubscribe = subscribePortalSession(syncSession);
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;
    if (!artistSession) {
      setArtistOrganizationResolved(true);
      return () => { active = false; };
    }

    const sessionOrganization = String(
      artistSession?.organization_name
      || artistSession?.artist?.organization_name
      || artistSession?.user?.user_metadata?.organization_name
      || '',
    ).trim();
    if (sessionOrganization) setArtistOrganizationName(sessionOrganization);

    portalFetch('/api/artist/profile', { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (active && data?.artist?.organization_name) {
          setArtistOrganizationName(String(data.artist.organization_name).trim());
        }
      })
      .catch(() => {})
      .finally(() => { if (active) setArtistOrganizationResolved(true); });

    return () => { active = false; };
  }, [artistSession]);

  useEffect(() => {
    if (!sessionResolved || !artistSession || !artistOrganizationResolved) return;
    if (isArtOAddaArtist && pathname === '/artist') {
      router.replace('/art-o-adda/artist');
      return;
    }
    if (artistAllowedPath(pathname)) return;
    router.replace(isArtOAddaArtist ? '/art-o-adda/artist' : '/artist');
  }, [artistOrganizationResolved, artistSession, isArtOAddaArtist, pathname, router, sessionResolved]);

  async function signOutArtist() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      });
    } catch {
      // The signed browser session is still cleared locally below.
    } finally {
      clearPortalSession();
      setArtistSession(null);
      setArtistOrganizationName('');
      setArtistOrganizationResolved(true);
      setSigningOut(false);
      router.replace(isArtOAddaArtist ? '/art-o-adda' : '/artist');
      router.refresh();
    }
  }

  if (!sessionResolved) {
    return <div className="min-h-screen bg-[#ECE2D0]" aria-busy="true" />;
  }

  if (artistSession) {
    if (!artistAllowedPath(pathname)) {
      return <div className="min-h-screen bg-[#ECE2D0]" aria-busy="true" />;
    }

    const metadata = artistSession.user?.user_metadata || {};
    const artistName = metadata.artist_name || metadata.full_name || artistSession.user?.email || 'Artist';

    return (
      <div className="flex min-h-screen flex-col text-[#18221D]">
        <header className="sticky top-0 z-50 border-b border-[#D5C5AA] bg-[rgba(236,226,208,.98)] shadow-[0_5px_22px_rgba(38,56,50,.045)]">
          <div className="mx-auto flex min-h-[76px] max-w-7xl flex-wrap items-center justify-between gap-2 px-3 py-2 sm:gap-3 sm:px-5 md:px-10">
            <ArtisteLogo size={46} subtitle="THE INDIAN ART HOUSE" href={studioHref} />
            <div className="ml-auto flex items-center gap-3">
              <span className="inline-flex rounded-full border border-[#C69249] bg-[#F9F4EA] px-2.5 py-2 text-[8px] font-bold uppercase tracking-[.12em] text-[#53615A] sm:px-3 sm:text-[9px] sm:tracking-[.16em]">
                ARTIST STUDIO PORTAL
              </span>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#C69249] bg-[#F9F4EA] font-serif text-sm font-semibold text-[#18221D]" aria-label={`${artistName} initials`} title={artistName}>
                {initials(artistName)}
              </span>
              <button
                type="button"
                onClick={signOutArtist}
                disabled={signingOut}
                className="inline-flex items-center gap-2 rounded-full border border-[#C69249] bg-[#F9F4EA] px-4 py-2.5 text-[9px] font-bold uppercase tracking-[.13em] text-[#18221D] transition-colors hover:bg-[#ECE2D0] disabled:opacity-60"
              >
                <LogOut size={14} /> {signingOut ? 'Signing Out…' : 'Sign Out'}
              </button>
            </div>
          </div>
        </header>
        <div className="flex-1">{children}</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col" data-home={pathname === '/' || undefined}>
      <ContactBar supportPhones={supportPhones} />
      <SiteNavbar />
      <StorefrontRibbon />
      <div className="flex-1">{children}</div>
      <EditorialFooter supportPhones={supportPhones} />
    </div>
  );
}
