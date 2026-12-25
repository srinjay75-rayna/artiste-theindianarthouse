'use client';

/**
 * Lightweight, client-side deterrent for public artwork previews.
 * This does not alter or replace the high-resolution master stored privately.
 */
export default function ArtworkProtectionOverlay({ children, className = '', watermark = true, onContextMenu = true }) {
  return (
    <div
      className={`group/artwork-protected relative isolate overflow-hidden select-none ${className}`}
      style={{ WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' }}
      onContextMenu={onContextMenu ? (event) => event.preventDefault() : undefined}
      onDragStart={(event) => event.preventDefault()}
    >
      {children}
      {watermark && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-hidden select-none">
          <div className="absolute -inset-[35%] flex rotate-[-27deg] flex-col justify-around opacity-25">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="whitespace-nowrap text-center text-[clamp(11px,1.5vw,18px)] font-semibold tracking-[.42em] text-[#8A704D] [text-shadow:0_1px_2px_rgba(255,255,255,.42)]">
                ARTISTE™ · THE INDIAN ART HOUSE · ARTISTE™ · THE INDIAN ART HOUSE
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
