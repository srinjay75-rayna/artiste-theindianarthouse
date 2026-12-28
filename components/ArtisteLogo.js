import Link from 'next/link';
import { useId } from 'react';

export function ArtisteLogoMark({ size = 46, className = '' }) {
  const maskId = useId().replace(/:/g, '');
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: `max(${size}px, 2.5vw)`, height: `max(${size}px, 2.5vw)` }} aria-hidden="true">
      <img src="/artiste-mark.png" alt="" width={487} height={487}
        className="artiste-logo-mark h-full w-full object-contain" decoding="async" />
      <svg viewBox="0 0 487 487" className="artiste-logo-animation absolute inset-0 h-full w-full" focusable="false">
        <defs>
          <path id={`${maskId}-a`} clipRule="evenodd" fillRule="evenodd" d="M248 202 L260.5 200 L274.5 282 Q276 287 284.5 287.5 L283 297.5 H248.5 L249 287.5 Q259 287 257.5 283 L254 266 H222.5 L215 280 Q211 287 225 287.5 L224 297.5 H189.5 L190 287.5 Q200 287 205 280 Z M246 226 L230.5 254.5 H251.5 Z" />
          <clipPath id={`${maskId}-letter`}><use href={`#${maskId}-a`} /></clipPath>
        </defs>
        <g className="artiste-logo-orbit">
          <image href="/artiste-mark.png" width="487" height="487" />
          <g clipPath={`url(#${maskId}-letter)`}>
            <rect x="188" y="199" width="98" height="100" fill="#f7f3e8" />
            <path d="M231 198 H255 L257 220 L284 284 L279 288 L251 231 L249 300 H245 L245 233 H241 L241 300 H237 L237 234 L210 292 L202 292 L231 225 Z" fill="#a16c4b" />
            <path d="M237 235 H241 V300 H237 Z M245 235 H249 V300 H245 Z" fill="#26302a" />
          </g>
        </g>
        <use href={`#${maskId}-a`} fill="#202b24" fillRule="evenodd" />
      </svg>
    </span>
  );
}

export default function ArtisteLogo({ size = 46, subtitle = 'THE INDIAN ART HOUSE', href = '/', className = '' }) {
  return (
    <Link href={href} className={`inline-flex min-w-0 flex-col items-center gap-1 ${className}`} aria-label="Artiste™ — The Indian Art House, home">
      <span className="inline-flex items-center gap-2.5">
        <ArtisteLogoMark size={Math.round(size * 1.08)} />
        <b className="artiste-logo-wordmark block font-serif leading-none tracking-[-.035em] text-[#18221D]">Artiste<sup className="ml-0.5 align-super text-[.70rem] font-semibold tracking-normal">™</sup></b>
      </span>
      {subtitle && <small className="artiste-logo-subtitle block whitespace-nowrap font-medium uppercase tracking-[0.15em] text-[#827666] sm:tracking-[0.22em]">{subtitle}</small>}
    </Link>
  );
}
