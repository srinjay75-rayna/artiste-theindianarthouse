"use client";

import { useEffect, useState } from 'react';
import { Share2 } from 'lucide-react';

const PRODUCTION_ORIGIN = 'https://artiste-theindianarthouse.vercel.app';

function formatPrice(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return '';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
}

function buildArtworkUrl(artworkId, origin, pathname) {
  const safeOrigin = origin || PRODUCTION_ORIGIN;
  const safePath = pathname || '/';
  const url = new URL(safePath, safeOrigin);
  url.searchParams.set('artwork', String(artworkId || ''));
  url.hash = '';
  return url.toString();
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Fall through to the legacy clipboard method when permission is denied.
    }
  }
  const field = document.createElement('textarea');
  field.value = value;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  if (!copied) throw new Error('Clipboard copy is unavailable.');
}

export default function ArtworkShareButtons({ artworkId, title, artistName, price, className = '' }) {
  const [shareUrl, setShareUrl] = useState(() => buildArtworkUrl(artworkId, PRODUCTION_ORIGIN, '/'));
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setShareUrl(buildArtworkUrl(artworkId, window.location.origin, window.location.pathname));
  }, [artworkId]);

  const artist = String(artistName || 'Artiste™ Artist').trim();
  const artworkTitle = String(title || 'Original artwork').trim();
  const priceText = formatPrice(price);
  const shareText = `${artworkTitle} by ${artist} on Artiste™ — The Indian Art House${priceText ? ` · ${priceText}` : ''}. Discover this artwork:`;
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(`${shareText} ${shareUrl}`)}`;

  async function shareArtwork(event) {
    event.preventDefault();
    event.stopPropagation();
    const payload = { title: artworkTitle, text: shareText, url: shareUrl };
    setCopied(false);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share(payload);
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    try {
      await copyText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className={`artwork-share-actions relative flex flex-col items-end gap-1 ${className}`}>
      <div className="flex items-center gap-1.5">
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => event.stopPropagation()}
          aria-label={`Share ${artworkTitle} on WhatsApp`}
          title="Share on WhatsApp"
          className="artwork-share-button inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border shadow-sm transition-colors"
        >
          <svg viewBox="0 0 32 32" width="1.1rem" height="1.1rem" aria-hidden="true">
            <path fill="#25D366" d="M16.04 3.2A12.72 12.72 0 0 0 5.1 22.4L3.3 28.9l6.65-1.74A12.72 12.72 0 1 0 16.04 3.2Z"/>
            <path fill="#fff" d="M16.04 5.25a10.66 10.66 0 0 0-9.14 16.15l.25.4-1.07 3.9 4-1.05.38.23a10.66 10.66 0 1 0 5.58-19.63Zm5.98 15.16c-.25.7-1.47 1.35-2.04 1.4-.53.05-1.2.07-1.93-.16-.45-.14-1.02-.33-1.75-.65-3.08-1.33-5.1-4.44-5.25-4.64-.15-.2-1.25-1.67-1.25-3.18 0-1.5.79-2.25 1.07-2.56.28-.3.61-.38.82-.38h.59c.19 0 .44-.07.68.52.25.6.84 2.08.92 2.23.08.15.13.33.02.53-.1.2-.15.33-.3.5-.15.18-.32.39-.45.52-.15.15-.31.32-.13.62.18.3.8 1.32 1.72 2.14 1.18 1.05 2.17 1.37 2.48 1.53.3.15.48.13.66-.08.18-.2.76-.88.97-1.18.2-.3.4-.25.68-.15.28.1 1.76.83 2.06.98.3.15.5.23.58.35.08.13.08.73-.17 1.43Z"/>
          </svg>
        </a>
        <button
          type="button"
          onClick={shareArtwork}
          aria-label={`Share ${artworkTitle}`}
          title="Share artwork"
          className="artwork-share-button inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border shadow-sm transition-colors"
        >
          <Share2 className="h-[1.1rem] w-[1.1rem]" strokeWidth={1.8}/>
        </button>
      </div>
      {copied && <span role="status" aria-live="polite" className="rounded-full bg-[#1F1B18]/90 px-2.5 py-1 text-[9px] font-medium text-[#F7F2E7] shadow">Artwork link copied!</span>}
    </div>
  );
}
