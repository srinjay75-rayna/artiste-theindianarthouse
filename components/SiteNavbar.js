"use client";

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Pause, Play, CircleUserRound,
  Menu,
  ShoppingBag,
  Heart,
  X,
  LogOut,
  UserRound,
  MapPin,
  FileText,
  ShieldCheck,
  Settings,
} from 'lucide-react';

import {
  clearPortalSession,
  getPortalSession,
  portalFetch,
  subscribePortalSession,
} from '@/lib/client-auth';

import ArtisteLogo from '@/components/ArtisteLogo';

function initials(value) {
  const words = String(value || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return (
    words.length > 1
      ? `${words[0][0]}${words[1][0]}`
      : (words[0] || 'A').slice(0, 2)
  ).toUpperCase();
}

export default function SiteNavbar() {
  const pathname = usePathname();
  const router = useRouter();

  const [paused, setPaused] = useState(false);
  const [install, setInstall] = useState(null);
  const [canInstall, setCanInstall] = useState(false);
  const [playReduced, setPlayReduced] = useState(false);
  const [appleMobile, setAppleMobile] = useState(false);
  useEffect(() => {
    if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) return;
    setCanInstall(true);
    setAppleMobile(/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    function ready(event) {
      event.preventDefault();
      setInstall(event);
    }
    const installed = () => { setInstall(null); setCanInstall(false); };
    window.addEventListener('beforeinstallprompt', ready);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', ready);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);
  useEffect(() => {
    const mobile = matchMedia('(max-width:1023px)');
    const reducedPhone = matchMedia('(prefers-reduced-motion:reduce)');
    function syncMotion() {
      let saved;
      try { saved = localStorage.getItem('artiste-motion'); } catch {}
      setPaused(reducedPhone.matches || (!mobile.matches && saved === 'paused'));
      setPlayReduced(false);
    }
    syncMotion();
    reducedPhone.addEventListener('change',syncMotion);
    mobile.addEventListener('change',syncMotion);
    return () => {
      reducedPhone.removeEventListener('change',syncMotion);
      mobile.removeEventListener('change',syncMotion);
    };
  }, []);
  const motionControl = (
    <button type="button" className="motion-toggle"
      aria-label={paused ? 'Play animations' : 'Pause animations'}
      title={paused ? 'Play animations' : 'Pause animations'}
      onClick={() => {
        setPaused(!paused);
        setPlayReduced(paused && matchMedia('(max-width:1023px) and (prefers-reduced-motion:reduce), (pointer:coarse) and (prefers-reduced-motion:reduce)').matches);
        try { localStorage.setItem('artiste-motion', paused ? 'playing' : 'paused'); } catch {}
      }}>
      {paused ? <Play size={15}/> : <Pause size={15}/>}
      <span className="lg:hidden">{paused ? 'Play animations' : 'Pause animations'}</span>
    </button>
  );
  const [identity, setIdentity] = useState(null);
  const [portalAccountType, setPortalAccountType] = useState('guest');
  const [portalSessionReady, setPortalSessionReady] = useState(false);
  const [isHostAuthenticated, setIsHostAuthenticated] = useState(false);
  const [hostSessionReady, setHostSessionReady] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const [wishlistCount, setWishlistCount] = useState(0);

  const menuRef = useRef(null);
  const lastPortalSessionKeyRef = useRef('');

  useEffect(() => {
    // The Viewing Room is a dynamic data-backed route; eager prefetch reduces
    // the wait on the first Collection click without changing its UI or data.
    router.prefetch('/collection?tab=all');
  }, [router]);

  const isGallerySurface =
    pathname === '/' ||
    pathname === '/photography' ||
    pathname === '/collection' ||
    (
      pathname.startsWith('/artists/') &&
      pathname.split('/').filter(Boolean).length === 2
    );

  useEffect(() => {
    const readStoredCount = () => {
      const customer = getPortalSession('customer');
      const userId = customer?.user?.id;
      if (!userId) {
        setCartCount(0);
        setWishlistCount(0);
        return;
      }
      try {
        const cartItems = JSON.parse(window.localStorage.getItem(`artiste_cart_${userId}`) || '[]');
        const wishlistItems = JSON.parse(window.localStorage.getItem(`artiste_wishlist_${userId}`) || '[]');
        setCartCount(Array.isArray(cartItems) ? cartItems.length : 0);
        setWishlistCount(Array.isArray(wishlistItems) ? wishlistItems.length : 0);
      } catch {
        setCartCount(0);
        setWishlistCount(0);
      }
    };
    const updateCount = (event) => {
      if (event.detail?.loggedOut) {
        setCartCount(0);
        setWishlistCount(0);
        return;
      }
      const count = Number(event.detail?.count);
      if (Number.isFinite(count)) setCartCount(Math.max(0, count));
      const wishlist = Number(event.detail?.wishlistCount);
      if (Number.isFinite(wishlist)) setWishlistCount(Math.max(0, wishlist));
      if (!Number.isFinite(count) && !Number.isFinite(wishlist)) readStoredCount();
    };
    const handleStorage = (event) => {
      if (event.key?.startsWith('artiste_cart_') || event.key?.startsWith('artiste_wishlist_') || event.key === null) readStoredCount();
    };

    readStoredCount();
    const unsubscribeSession = subscribePortalSession(readStoredCount);
    window.addEventListener('artiste:cart-count', updateCount);
    window.addEventListener('artiste:saved-items-count', updateCount);
    window.addEventListener('storage', handleStorage);
    return () => {
      unsubscribeSession();
      window.removeEventListener('artiste:cart-count', updateCount);
      window.removeEventListener('artiste:saved-items-count', updateCount);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const refreshHostSession = async () => {
      try {
        const response = await fetch('/api/admin/session', { cache: 'no-store', credentials: 'include' });
        const data = await response.json().catch(() => ({}));
        if (active) { setIsHostAuthenticated(Boolean(response.ok && data.authenticated)); setHostSessionReady(true); }
      } catch {
        if (active) { setIsHostAuthenticated(false); setHostSessionReady(true); }
      }
    };
    refreshHostSession();
    window.addEventListener('artiste:admin-session', refreshHostSession);
    window.addEventListener('focus', refreshHostSession);
    return () => {
      active = false;
      window.removeEventListener('artiste:admin-session', refreshHostSession);
      window.removeEventListener('focus', refreshHostSession);
    };
  }, []);

  /* ==========================================
     UNIFIED PORTAL SESSION

     - Reads active session on mount.
     - Supports Artist and Customer accounts.
     - Listens to same-tab authentication events.
     - Listens to cross-tab storage events.
     - Displays identity immediately from session metadata.
     - Enriches identity using the relevant profile API.
     - Prevents duplicate hydration for the same session.
  ========================================== */

  useEffect(() => {
    let active = true;
    let revision = 0;

    async function hydratePortalIdentity(session) {
      const currentRevision = ++revision;

      const metadata = session?.user?.user_metadata || {};

      const accountType =
        session?.accountType ||
        metadata.account_type;

      let initialIdentity = null;

      if (accountType === 'artist') {
        initialIdentity = {
          kind: 'creator',

          name:
            metadata.artist_name ||
            metadata.full_name ||
            session?.user?.email?.split('@')[0] ||
            'Creator',

          avatar:
            metadata.avatar_url ||
            metadata.picture ||
            '',

          creatorRole:
            session?.creatorRole ||
            metadata.creator_role ||
            'Painter',
        };
      } else if (accountType === 'customer') {
        initialIdentity = {
          kind: 'customer',

          name:
            metadata.full_name ||
            metadata.name ||
            session?.user?.email?.split('@')[0] ||
            'Customer',

          avatar:
            metadata.avatar_url ||
            metadata.picture ||
            '',
        };
      }

      if (!active) return;

      // Render the active identity immediately.
      setIdentity(initialIdentity);

      if (!initialIdentity) return;

      try {
        const endpoint =
          initialIdentity.kind === 'creator'
            ? '/api/artist/profile'
            : '/api/account';

        const response = await portalFetch(endpoint, {
          cache: 'no-store',
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) return;

        let resolvedIdentity = initialIdentity;

        if (initialIdentity.kind === 'creator') {
          const creator = data.artist || null;

          if (creator) {
            resolvedIdentity = {
              ...initialIdentity,

              name:
                creator.artist_name ||
                initialIdentity.name,

              avatar:
                creator.avatar_url ||
                creator.profile_photo_url ||
                initialIdentity.avatar,

              creatorRole:
                creator.creator_role ||
                initialIdentity.creatorRole,
            };
          }
        } else {
          const profile = data.profile || null;

          if (profile) {
            resolvedIdentity = {
              ...initialIdentity,

              name:
                profile.full_name ||
                initialIdentity.name,

              avatar:
                profile.avatar_url ||
                profile.profile_photo_url ||
                initialIdentity.avatar,
            };
          }
        }

        // A previous request must never overwrite a newer login.
        if (active && currentRevision === revision) {
          setIdentity(resolvedIdentity);
        }
      } catch {
        // Keep the already-rendered session metadata identity.
      }
    }

    const syncPortalSession = () => {
      if (!active) return;

      const session = getPortalSession();
      const metadata = session?.user?.user_metadata || {};
      setPortalAccountType(session ? (session.accountType || metadata.account_type || 'unknown') : 'guest');
      setPortalSessionReady(true);

      const sessionKey = session?.access_token
        ? JSON.stringify([
            session.access_token,
            session.user?.id || '',
            session.accountType || metadata.account_type || '',
            session.creatorRole || metadata.creator_role || '',
            metadata.artist_name || '',
            metadata.full_name || metadata.name || '',
            metadata.avatar_url || metadata.picture || '',
          ])
        : 'signed-out';

      // Ignore duplicate notifications for the same session.
      if (lastPortalSessionKeyRef.current === sessionKey) return;

      lastPortalSessionKeyRef.current = sessionKey;

      hydratePortalIdentity(session);
    };

    // Read current session on mount.
    syncPortalSession();

    // Listen for login/logout, cross-tab session updates and a freshly saved
    // Artist profile photo so the header avatar updates without a page reload.
    const unsubscribe = subscribePortalSession(syncPortalSession);
    const refreshArtistProfile = () => {
      const artistSession = getPortalSession('artist');
      if (artistSession) hydratePortalIdentity(artistSession);
    };
    window.addEventListener('artiste:artist-profile-updated', refreshArtistProfile);

    return () => {
      active = false;
      revision += 1;
      unsubscribe();
      window.removeEventListener('artiste:artist-profile-updated', refreshArtistProfile);
    };
  }, []);

  /* ==========================================
     CLOSE PROFILE / MOBILE MENU
  ========================================== */

  useEffect(() => {
    function closeOnOutside(event) {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target)
      ) {
        setProfileOpen(false);
      }
    }

    function closeOnEscape(event) {
      if (event.key === 'Escape') {
        setProfileOpen(false);
        setMobileOpen(false);
      }
    }

    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);

    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  /* ==========================================
     UNIFIED SIGN OUT
  ========================================== */

  async function signOut() {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      });
    } catch {
      // Local credentials are still cleared if the server cannot be reached.
    } finally {
      clearPortalSession();

      setIdentity(null);
      setProfileOpen(false);
      setMobileOpen(false);

      router.refresh();
    }
  }

  async function signOutHost() {
    try {
      await fetch('/api/admin/logout', { method: 'POST', credentials: 'include', cache: 'no-store' });
    } finally {
      setIsHostAuthenticated(false);
      setProfileOpen(false);
      setMobileOpen(false);
      window.dispatchEvent(new Event('artiste:admin-session'));
      router.refresh();
    }
  }

  /* ==========================================
     CART NAVIGATION
  ========================================== */

  function openCart() {
    setMobileOpen(false);

    if (isGallerySurface) {
      window.dispatchEvent(new Event('artiste:open-cart'));
      return;
    }

    try {
      window.sessionStorage.setItem('artiste:open-cart', '1');
    } catch {
      // Ignore sessionStorage restrictions.
    }

    router.push('/');
  }

  function openWishlist() {
    setMobileOpen(false);
    if (isGallerySurface) {
      window.dispatchEvent(new Event('artiste:open-wishlist'));
      return;
    }
    try {
      window.sessionStorage.setItem('artiste:open-wishlist', '1');
    } catch {
      // Ignore sessionStorage restrictions.
    }
    router.push('/');
  }

  /* ==========================================
     NAVIGATION LINKS
  ========================================== */

  const navLinks = [
    { label: 'Collection', href: '/collection?tab=all' },
    { label: 'Our Artists', href: '/artists' },
    { label: 'Journal', href: '/journal' },
  ];

  const customerLinks = [
    {
      label: 'My Profile',
      href: '/account#details',
      icon: UserRound,
    },
    {
      label: 'Edit Details',
      href: '/account#details',
      icon: MapPin,
    },
    {
      label: 'My Orders',
      href: '/account#orders',
      icon: FileText,
    },
  ];



  /* ==========================================
     NAVBAR UI
  ========================================== */

  return (
    <header data-paused={paused} data-play-reduced={playReduced} className="site-navbar sticky top-0 z-50 border-b border-[#D5C5AA] shadow-[0_5px_22px_rgba(38,56,50,.045)]">

      <div className="site-navbar-inner mx-auto flex min-h-[3.5rem] w-[92vw] max-w-none items-center justify-between gap-1 px-[max(8px,1.2vw)] sm:min-h-[4.5rem] sm:gap-3">

        <ArtisteLogo
          size={48}
          subtitle="THE INDIAN ART HOUSE"
        />

        <nav
          className="site-nav-links hidden items-center gap-8 font-bold uppercase tracking-[.17em] text-[#53615A] lg:flex"
          aria-label="Main navigation"
        >
          {navLinks.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              className="site-nav-link hover:text-[#A6722E]"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-3">
          <div className="hidden lg:block">{motionControl}</div>

          <button
            type="button"
            onClick={() => { setMobileOpen((open) => !open); setProfileOpen(false); }}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#D5C5AA] text-[#18221D] lg:hidden sm:h-10 sm:w-10"
            aria-label={
              mobileOpen
                ? 'Close navigation'
                : 'Open navigation'
            }
            aria-expanded={mobileOpen}
            aria-controls="artiste-mobile-navigation"
          >
            {mobileOpen
              ? <X size={18} />
              : <Menu size={18} />
            }
          </button>

          {portalSessionReady && hostSessionReady && (portalAccountType === 'guest' || portalAccountType === 'customer') && !isHostAuthenticated && (
            <button
              type="button"
              onClick={openWishlist}
              aria-label="Open Wishlist"
              title="Wishlist"
              className="relative hidden h-9 w-9 items-center justify-center rounded-full border border-[#D5C5AA] bg-[#F9F4EA] text-[#18221D] transition-colors duration-200 hover:border-[#C69249] hover:text-[#C69249] lg:inline-flex sm:h-10 sm:w-10"
            >
              <Heart size={16} strokeWidth={1.8}/>
              {wishlistCount > 0 && <span className="absolute -right-1 -top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#2F4239] px-1 text-[9px] font-bold text-white">{wishlistCount}</span>}
            </button>
          )}

          {portalSessionReady && hostSessionReady && (portalAccountType === 'guest' || portalAccountType === 'customer') && !isHostAuthenticated && (
            <button
              type="button"
              onClick={openCart}
              aria-label={`Open cart${cartCount ? `, ${cartCount} items` : ''}`}
              className="house-action nav-cart h-9 w-9 sm:h-auto sm:w-auto"
            >
              <ShoppingBag size={15} strokeWidth={1.8} />
              <span className="hidden sm:inline">Cart</span>
              {cartCount > 0 && <span className="inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-[#F4CF8D] px-1.5 text-[10px] font-bold text-[#18221D]">{cartCount}</span>}
            </button>
          )}

          {/* PROFILE MENU */}

          <div
            className="relative"
            ref={menuRef}
          >

            <button
              type="button"
              onClick={() => { setProfileOpen((open) => !open); setMobileOpen(false); }}
              className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-[#C69249] bg-[#F9F4EA] text-[#18221D] shadow-sm transition hover:ring-4 hover:ring-[#C69249]/20 sm:h-10 sm:w-10"
              aria-label="Open profile menu"
              aria-haspopup="menu"
              aria-expanded={profileOpen}
            >
              {isHostAuthenticated ? (
                <span className="font-serif text-base font-bold">H</span>
              ) : identity?.avatar ? (
                <img
                  src={identity.avatar}
                  alt=""
                  className="h-full w-full object-cover"
                  onError={() => setIdentity((current) => current ? { ...current, avatar: '' } : current)}
                />
              ) : identity ? (
                <span className="font-serif text-sm font-semibold">
                  {initials(identity.name)}
                </span>
              ) : (
                <CircleUserRound
                  size={23}
                  strokeWidth={1.45}
                />
              )}
            </button>

            {profileOpen && (
              <div
                className="profile-menu absolute right-0 top-[calc(100%+12px)] z-[70] w-[min(300px,calc(100vw-28px))] overflow-hidden rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] py-2"
                role="menu"
              >

                {isHostAuthenticated ? (
                  <>
                    <div className="flex items-center gap-3 border-b border-[#D5C5AA]/70 px-4 pb-3 pt-2">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#C69249] bg-[#F9F4EA] font-serif text-base font-bold text-[#18221D]">H</span>
                      <span className="min-w-0">
                        <b className="block truncate text-sm text-[#18221D]">Artiste™ Host</b>
                        <small className="mt-1 block text-[9px] uppercase tracking-[.15em] text-[#8A7864]">Super-admin session</small>
                      </span>
                    </div>
                    <Link
                      href="/studio-vault-owner"
                      role="menuitem"
                      onClick={() => { setProfileOpen(false); setMobileOpen(false); }}
                      className="flex items-center gap-3 px-4 py-3 text-xs font-medium text-[#45534B] transition hover:bg-[#F9F4EA] hover:text-[#A6722E]"
                    >
                      <ShieldCheck size={15} strokeWidth={1.7}/>
                      Studio Vault
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={signOutHost}
                      className="flex w-full items-center gap-3 border-t border-[#D5C5AA]/70 px-4 py-3 text-left text-xs font-semibold text-[#A6722E] transition hover:bg-[#F9F4EA]"
                    >
                      <LogOut size={15}/>
                      Sign Out
                    </button>
                  </>
                ) : identity ? (
                  <>

                    <div className="flex items-center gap-3 border-b border-[#D5C5AA]/70 px-4 pb-3 pt-2">

                      <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#C69249] bg-[#F9F4EA]">

                        {identity.avatar ? (
                          <img
                            src={identity.avatar}
                            alt=""
                            className="h-full w-full object-cover"
                            onError={() => setIdentity((current) => current ? { ...current, avatar: '' } : current)}
                          />
                        ) : (
                          <span className="font-serif text-sm font-semibold">
                            {initials(identity.name)}
                          </span>
                        )}

                      </span>

                      <span className="min-w-0">

                        <b className="block truncate text-sm text-[#18221D]">
                          {identity.name}
                        </b>

                        <small className="mt-1 block text-[9px] uppercase tracking-[.15em] text-[#8A7864]">
                          Customer account
                        </small>

                      </span>

                    </div>

                    <div className="py-1">

                      {customerLinks.map(({ label, href, icon: Icon }) => (
                        <Link
                          key={label}
                          href={href}
                          role="menuitem"
                          onClick={(event) => {
                            setProfileOpen(false);
                            setMobileOpen(false);
                            if (pathname === '/account') {
                              const targetTab = href.endsWith('#orders') ? 'orders' : href.endsWith('#settings') ? 'settings' : 'details';
                              event.preventDefault();
                              const nextUrl = `/account${window.location.search}#${targetTab}`;
                              if (window.location.pathname + window.location.search + window.location.hash !== nextUrl) {
                                window.history.replaceState(window.history.state, '', nextUrl);
                              }
                              window.dispatchEvent(new CustomEvent('artiste:account-tab', { detail: { tab: targetTab } }));
                            } else if (pathname === '/artist' && href.startsWith('/artist#')) {
                              const targetId = href.split('#')[1];
                              event.preventDefault();
                              if (window.location.hash !== `#${targetId}`) {
                                window.location.hash = targetId;
                              } else {
                                document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }
                            } else if (pathname === '/artist' && href === '/artist') {
                              event.preventDefault();
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }
                          }}
                          className="flex items-center gap-3 px-4 py-3 text-xs font-medium text-[#45534B] transition hover:bg-[#F9F4EA] hover:text-[#A6722E]"
                        >
                          <Icon
                            size={15}
                            strokeWidth={1.7}
                          />

                          {label}
                        </Link>
                      ))}

                    </div>
                    <Link href='/account#settings' role="menuitem" onClick={() => { setProfileOpen(false); setMobileOpen(false); }} className="flex items-center gap-3 border-t border-[#D5C5AA]/70 px-4 py-3 text-xs font-medium text-[#45534B] transition hover:bg-[#F9F4EA] hover:text-[#A6722E]">
                      <Settings size={15} strokeWidth={1.7}/> Settings
                    </Link>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={signOut}
                      className="flex w-full items-center gap-3 border-t border-[#D5C5AA]/70 px-4 py-3 text-left text-xs font-semibold text-[#A6722E] transition hover:bg-[#F9F4EA]"
                    >
                      <LogOut size={15} />
                      Log Out
                    </button>

                  </>
                ) : (
                  <>

                    <p className="px-4 pb-2 pt-2 text-[9px] font-bold uppercase tracking-[.18em] text-[#8A7864]">
                      Welcome to Artiste™
                    </p>

                    <Link
                      href="/account"
                      role="menuitem"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-3 px-4 py-3 text-xs font-semibold text-[#45534B] transition hover:bg-[#F9F4EA] hover:text-[#A6722E]"
                    >
                      <UserRound size={15} />
                      Customer Sign In / Sign Up
                    </Link>


                  </>
                )}

              </div>
            )}

          </div>

        </div>
      </div>

      {mobileOpen && (
        <nav
          id="artiste-mobile-navigation"
          className="border-t border-[#D5C5AA]/70 bg-[#F9F4EA] px-5 py-3 lg:hidden"
          aria-label="Mobile navigation"
        >
          <div className="mx-auto grid w-full max-w-none grid-cols-2 gap-1">
            {install ? (
              <button className="col-span-2 rounded-xl bg-[#17382e] px-4 py-3 text-sm font-semibold text-white" type="button"
                onClick={async () => {
                  try {
                    await install.prompt();
                    const choice = await install.userChoice;
                    if (choice?.outcome === 'accepted') setCanInstall(false);
                  } catch {
                    // Browser-menu instructions remain available if the prompt fails.
                  } finally { setInstall(null); }
                }}>
                Install Artiste
              </button>
            ) : canInstall && (
              <details className="col-span-2 px-3 text-xs">
                <summary className="py-4">Add Artiste to Home Screen</summary>
                {appleMobile
                  ? 'On iPhone or iPad, tap Share (or open the browser menu, then Share), then Add to Home Screen. Enable Open as Web App if shown, then tap Add.'
                  : 'In Chrome, open the three-dot menu, choose Add to Home screen or Install app, then confirm.'}
              </details>
            )}

            {portalSessionReady && hostSessionReady && (portalAccountType === 'guest' || portalAccountType === 'customer') && !isHostAuthenticated && (
              <button type="button" className="flex items-center gap-2 rounded-xl px-3 py-3 text-sm text-[#45534B]"
                onClick={() => { setMobileOpen(false); openWishlist(); }}>
                <Heart size={16} /> Wishlist{wishlistCount > 0 ? ` (${wishlistCount})` : ''}
              </button>
            )}

            {[
              ...navLinks,
              { label: 'Paintings', href: '/collection?tab=paintings' },
              { label: 'Photography', href: '/collection?tab=photography' },
              { label: 'Artist Studio', href: '/artist' },
            ].map((link) => (
              <Link
                key={link.label}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-xl px-3 py-3 text-[10px] font-bold uppercase tracking-[.14em] text-[#45534B] transition hover:bg-[#F9F4EA] hover:text-[#A6722E]"
              >
                {link.label}
              </Link>
            ))}

          </div>
        </nav>
      )}

    </header>
  );
}
