import Link from 'next/link';

export function ArtisteLogoMark({ size = 46, className = '' }) {
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: `max(${size}px, 2.5vw)`, height: `max(${size}px, 2.5vw)` }} aria-hidden="true">
      <svg viewBox="0 0 72 72" width="100%" height="100%" fill="none">
        <circle cx="36" cy="36" r="33" stroke="#C69249" strokeWidth="1.15" />
        <circle cx="36" cy="36" r="28.5" stroke="#A6722E" strokeOpacity=".62" strokeWidth=".75" />
        <path d="M36 8.5c3.1 5.2 3.1 9.5 0 12.7-3.1-3.2-3.1-7.5 0-12.7Z" fill="#C69249"/>
        <path d="M36 63.5c3.1-5.2 3.1-9.5 0-12.7-3.1 3.2-3.1 7.5 0 12.7Z" fill="#C69249"/>
        <path d="M8.5 36c5.2-3.1 9.5-3.1 12.7 0-3.2 3.1-7.5 3.1-12.7 0Z" fill="#C69249"/>
        <path d="M63.5 36c-5.2-3.1-9.5-3.1-12.7 0 3.2 3.1 7.5 3.1 12.7 0Z" fill="#C69249"/>
        <path d="M17 20c5.6.1 8.9 2.2 9.9 6.4-4.2-1-6.3-4.3-6.4-9.9Z" stroke="#18221D" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M55 20c-5.6.1-8.9 2.2-9.9 6.4 4.2-1 6.3-4.3 6.4-9.9Z" stroke="#18221D" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M17 52c5.6-.1 8.9-2.2 9.9-6.4-4.2 1-6.3 4.3-6.4 9.9Z" stroke="#18221D" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M55 52c-5.6-.1-8.9-2.2-9.9-6.4 4.2 1 6.3 4.3 6.4 9.9Z" stroke="#18221D" strokeWidth="1.2" strokeLinecap="round" />
        <path d="M27 48c4.5-6.1 8.9-11.7 9-23.8 1.3 7.7 3.7 12.6 9 17.9" stroke="#A6722E" strokeWidth="1.35" strokeLinecap="round"/>
        <path d="M31 36c-4.2-1.5-6.6-4.4-7.1-8.5 4.7.6 7.1 3.4 7.1 8.5ZM41 42c4.1-1.6 6.5-4.4 7-8.5-4.7.6-7 3.4-7 8.5Z" fill="#C69249" fillOpacity=".85" stroke="#96744F" strokeWidth=".6"/>
        <path d="M36 22v29" stroke="#18221D" strokeWidth="1.1" strokeLinecap="round"/>
        <path d="M30 52c2.1 1.7 4.1 2.5 6 2.5s3.9-.8 6-2.5" stroke="#A6722E" strokeWidth="1.1" strokeLinecap="round"/>
        <text x="36" y="43.5" textAnchor="middle" fill="#18221D" fontFamily="Georgia,serif" fontSize="18" fontStyle="italic">A</text>
      </svg>
    </span>
  );
}

export default function ArtisteLogo({ size = 46, subtitle = 'THE INDIAN ART HOUSE', href = '/', className = '' }) {
  return (
    <Link href={href} className={`inline-flex min-w-0 flex-col items-center gap-1 ${className}`} aria-label="Artiste™ — The Indian Art House, home">
      <span className="inline-flex items-center gap-2.5">
        <ArtisteLogoMark size={Math.round(size * 1.08)} />
        <b className="block font-serif text-[1.5rem] leading-none tracking-[-.035em] text-[#18221D]">Artiste<sup className="ml-0.5 align-super text-[.70rem] font-semibold tracking-normal">™</sup></b>
      </span>
      {subtitle && <small className="block whitespace-nowrap text-[.72rem] font-medium uppercase tracking-[0.15em] text-[#827666] sm:text-[.76rem] sm:tracking-[0.22em]">{subtitle}</small>}
    </Link>
  );
}
