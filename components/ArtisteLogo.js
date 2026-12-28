import Link from 'next/link';

export function ArtisteLogoMark({ size = 46, className = '' }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: `max(${size}px, 2.5vw)`, height: `max(${size}px, 2.5vw)` }} aria-hidden="true">
      <img src="/artiste-mark.png" alt="" width={487} height={487}
        className="artiste-logo-mark h-full w-full object-contain" decoding="async" />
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
