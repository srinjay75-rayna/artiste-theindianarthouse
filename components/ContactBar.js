'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import siteConfig from '@/lib/siteConfig';
import {
  clearPortalSession,
  getPortalSession,
  subscribePortalSession,
} from '@/lib/client-auth';

const whatsappHref = `https://wa.me/${siteConfig.whatsappNumber}`;

const navigationLinks = [
  { label: 'Home', href: '/' },
  { label: 'Original Paintings', href: '/collection?tab=paintings' },
  { label: 'Fine-Art Photography', href: '/collection?tab=photography' },
  { label: 'View All Collection', href: '/collection?tab=all' },
  { label: 'Our Artists', href: '/artists' },
  { label: 'The Artiste™ Journal', href: '/#journal' },
];

function getCollectorIdentity(session) {
  if (!session?.user) return null;

  const metadata = session.user.user_metadata || {};
  const email = session.user.email || '';
  const name =
    metadata.full_name ||
    metadata.name ||
    metadata.customer_name ||
    email.split('@')[0] ||
    'Collector';

  return { name, email };
}

export default function ContactBar() {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collector, setCollector] = useState(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    const syncCollector = () => {
      const session = getPortalSession('customer');
      setCollector(getCollectorIdentity(session));
      setSessionReady(true);
    };

    syncCollector();
    const unsubscribe = subscribePortalSession(syncCollector);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!menuOpen) return undefined;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleEscape = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };

    document.addEventListener('keydown', handleEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);

    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      });
    } catch {
      // Clear the local session even when the logout endpoint is unreachable.
    } finally {
      clearPortalSession();
      setCollector(null);
      setMenuOpen(false);
      setSigningOut(false);
      router.refresh();
    }
  }

  return (
    <>
      <div className="site-chrome site-contact-bar relative z-30 border-b border-[#2F4239] bg-[#2F4239] text-[#F7F2E7]">
        <div className="site-contact-bar-inner relative mx-auto flex min-h-9 w-[92vw] max-w-none items-center justify-center px-[max(8px,1.2vw)] py-2 font-semibold uppercase tracking-[.10em] sm:py-1.5 sm:tracking-[.16em]">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-controls="artiste-collector-drawer"
            aria-expanded={menuOpen}
            className="absolute left-4 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[#F7F2E7] transition-colors hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F7F2E7] sm:left-8"
          >
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
              <path d="M3.5 6.5h17M3.5 12h17M3.5 17.5h17" />
            </svg>
          </button>

          <span className="max-w-[calc(100%-6.5rem)] whitespace-nowrap text-center text-[.75rem] tracking-[.14em] sm:text-[.8rem] sm:tracking-[.18em]">
            A CONSIDERED INDIAN ART HOUSE
          </span>

          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="WhatsApp Support"
            className="absolute right-4 top-1/2 inline-flex -translate-y-1/2 items-center justify-center rounded-full p-1.5 text-[#F7F2E7] transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F7F2E7] sm:right-8"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" className="h-5 w-5 sm:h-[1.35rem] sm:w-[1.35rem]" fill="none" aria-hidden="true">
              <path d="M20.2 3.8A11.55 11.55 0 0 0 12 0C5.45 0 .12 5.33.12 11.88c0 2.09.55 4.13 1.59 5.94L0 24l6.34-1.66a11.84 11.84 0 0 0 5.66 1.44h.01c6.55 0 11.88-5.33 11.88-11.88 0-3.17-1.23-6.15-3.69-8.1ZM12 21.75h-.01a9.84 9.84 0 0 1-5.01-1.37l-.36-.21-3.76.99 1-3.66-.24-.38a9.84 9.84 0 0 1-1.51-5.24C2.11 6.5 6.62 2 12.01 2a9.81 9.81 0 0 1 6.99 2.9 9.81 9.81 0 0 1 2.89 6.99c0 5.44-4.45 9.86-9.89 9.86Z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
              <path d="M17.16 14.1c-.28-.14-1.64-.81-1.9-.9-.25-.09-.44-.14-.62.14-.19.28-.72.9-.88 1.09-.16.19-.32.21-.6.07-.28-.14-1.18-.43-2.25-1.37-.83-.74-1.39-1.65-1.55-1.93-.16-.28-.02-.43.12-.57.13-.13.28-.32.42-.48.14-.16.19-.28.28-.46.09-.19.05-.35-.02-.49-.07-.14-.62-1.5-.85-2.05-.22-.53-.45-.46-.62-.47h-.53c-.19 0-.49.07-.74.35-.25.28-.97.95-.97 2.31s.99 2.68 1.13 2.86c.14.19 1.95 2.98 4.73 4.18.66.28 1.17.45 1.57.57.66.21 1.26.18 1.74.11.53-.08 1.64-.67 1.87-1.32.23-.65.23-1.21.16-1.32-.07-.12-.25-.19-.53-.33Z" fill="currentColor" />
            </svg>
          </a>
        </div>
      </div>

      <div
        className={`fixed inset-0 z-[100] ${menuOpen ? 'pointer-events-auto' : 'pointer-events-none'}`}
        aria-hidden={!menuOpen}
      >
        <button
          type="button"
          tabIndex={menuOpen ? 0 : -1}
          onClick={() => setMenuOpen(false)}
          aria-label="Close navigation menu"
          className={`absolute inset-0 h-full w-full bg-[#171C18]/50 backdrop-blur-[3px] transition-opacity duration-300 ${menuOpen ? 'opacity-100' : 'opacity-0'}`}
        />

        <aside
          id="artiste-collector-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="artiste-drawer-title"
          className={`absolute inset-y-0 left-0 flex h-[100dvh] w-[min(430px,90vw)] max-w-full flex-col overflow-y-auto border-r border-[#B88746]/35 bg-[#FCFBF7] shadow-[24px_0_70px_-25px_rgba(20,24,20,.45)] transition-transform duration-300 ease-out ${menuOpen ? 'translate-x-0' : '-translate-x-full'}`}
        >
          <div className="border-b border-[#B88746]/35 px-7 pb-6 pt-7 sm:px-9">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[.24em] text-[#9A6B2F]">Artiste™ · The Indian Art House</p>
                <h2 id="artiste-drawer-title" className="mt-3 font-serif text-3xl leading-tight text-[#241C14]">A considered art house.</h2>
                <p className="mt-2 font-serif text-sm italic leading-relaxed text-[#756653]">A quieter way to explore art, artists and stories.</p>
              </div>
              <button
                type="button"
                tabIndex={menuOpen ? 0 : -1}
                onClick={() => setMenuOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#DCCBB1] text-[#514334] transition-colors hover:border-[#B88746] hover:bg-[#F4EBDD]"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
            </div>
          </div>

          <nav aria-label="Curatorial navigation" className="px-7 py-6 sm:px-9">
            <p className="mb-3 text-[9px] font-bold uppercase tracking-[.22em] text-[#9A6B2F]">Explore the house</p>
            <div className="divide-y divide-[#E9DECE] border-y border-[#E9DECE]">
              {navigationLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  tabIndex={menuOpen ? 0 : -1}
                  onClick={() => setMenuOpen(false)}
                  className="group flex items-center justify-between gap-4 py-3.5 font-serif text-lg text-[#241C14] transition-colors hover:pl-1 hover:text-[#9A6B2F]"
                >
                  <span>{item.label}</span>
                  <span className="text-sm text-[#B88746] opacity-70 transition-all group-hover:translate-x-1 group-hover:opacity-100" aria-hidden="true">↗</span>
                </Link>
              ))}
            </div>
          </nav>

          <section className="mx-5 mb-7 mt-auto rounded-[22px] border border-[#B88746]/35 bg-[#F7F1E7] p-5 sm:mx-7 sm:p-6" aria-label="Collector account">
            <p className="text-[9px] font-bold uppercase tracking-[.22em] text-[#9A6B2F]">Collector access</p>
            {!sessionReady ? (
              <p className="mt-3 font-serif text-base italic text-[#756653]">Preparing your private collection access…</p>
            ) : collector ? (
              <>
                <h3 className="mt-3 font-serif text-2xl leading-tight text-[#241C14]">Welcome back, {collector.name}.</h3>
                {collector.email && <p className="mt-1 break-all text-xs text-[#756653]">{collector.email}</p>}
                <div className="mt-5 grid gap-2">
                  <Link href="/account#orders" tabIndex={menuOpen ? 0 : -1} onClick={() => setMenuOpen(false)} className="inline-flex items-center justify-center rounded-xl border border-[#B88746]/45 bg-[#2F4239] px-4 py-3 text-center text-xs font-semibold tracking-wide text-[#F7F1E3] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#B88746] hover:text-[#1A1510]">My Orders &amp; Tracking</Link>
                  <Link href="/account#details" tabIndex={menuOpen ? 0 : -1} onClick={() => setMenuOpen(false)} className="inline-flex items-center justify-center rounded-xl border border-[#D9C8AE] bg-[#FCFBF7] px-4 py-3 text-center text-xs font-semibold tracking-wide text-[#514334] transition-colors hover:border-[#B88746] hover:bg-white">Saved / Account Details</Link>
                  <button type="button" tabIndex={menuOpen ? 0 : -1} onClick={handleSignOut} disabled={signingOut} className="inline-flex items-center justify-center rounded-xl border border-[#D9C8AE] px-4 py-3 text-xs font-semibold tracking-wide text-[#8E553D] transition-colors hover:border-[#B88746] hover:bg-[#F2E6D6] disabled:opacity-60">{signingOut ? 'Signing out…' : 'Sign Out'}</button>
                </div>
              </>
            ) : (
              <>
                <h3 className="mt-3 font-serif text-xl leading-snug text-[#241C14]">A private place for your collection.</h3>
                <p className="mt-2 text-xs leading-6 text-[#6D6256]">Collector Access — Sign in to track orders, view Certificates of Authenticity, and manage your private collection.</p>
                <div className="mt-5 grid gap-2">
                  <Link href="/account" tabIndex={menuOpen ? 0 : -1} onClick={() => setMenuOpen(false)} className="inline-flex items-center justify-center rounded-xl border border-[#B88746]/45 bg-[#2F4239] px-4 py-3 text-center text-xs font-semibold tracking-wide text-[#F7F1E3] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#B88746] hover:text-[#1A1510]">Collector Sign In / Register</Link>
                  <Link href="/artist" tabIndex={menuOpen ? 0 : -1} onClick={() => setMenuOpen(false)} className="inline-flex items-center justify-center rounded-xl border border-[#D9C8AE] bg-[#FCFBF7] px-4 py-3 text-center text-xs font-semibold tracking-wide text-[#514334] transition-colors hover:border-[#B88746] hover:bg-white">Artist Studio Portal</Link>
                </div>
              </>
            )}
          </section>

          <div className="px-7 pb-6 text-[9px] uppercase tracking-[.16em] text-[#A39481] sm:px-9">
            Original works · Carefully packed · Delivered across India
          </div>
        </aside>
      </div>
    </>
  );
}
