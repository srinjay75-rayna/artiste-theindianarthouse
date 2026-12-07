'use client';

/**
 * Collector-facing presentation preview. The original source is never cropped,
 * stretched, filtered or transformed; both views use intrinsic image proportions.
 */
export default function ArtworkPresentationPreview({ image, title, dimensions, mode = 'unframed' }) {
  if (!image) return null;
  return <section className="mt-4 overflow-hidden rounded-2xl border border-[#D5C5AA] bg-[#ECE2D0]" aria-label="Artwork presentation and dimension guide">
    <div className="border-b border-[#D5C5AA] px-4 py-3"><p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8B6847]">{mode === 'photograph' ? 'Gallery wall presentation' : 'Unframed gallery presentation'}</p><p className="mt-1 text-xs text-muted">True-to-source artwork proportions · original pixels preserved</p></div>
    <div className="bg-[linear-gradient(145deg,#eee5d8,#e1d5c5)] p-4 md:p-5">
      <div className="flex min-h-[180px] items-center justify-center rounded-xl bg-white/20 p-3 shadow-inner">
        <img src={image} alt={`${title} — gallery wall presentation`} loading="lazy" decoding="async" className="block h-auto max-h-[420px] w-auto max-w-full object-contain shadow-[0_12px_28px_rgba(48,38,29,.18)]" />
      </div>
    </div>
    <div className="border-t border-[#D5C5AA] bg-white/55 p-4">
      <p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8B6847]">Exact artwork dimensions</p>
      <div className="mt-3 flex items-center gap-3">
        <div className="relative flex h-14 min-w-0 flex-1 items-center justify-center rounded-lg border border-[#D5C5AA] bg-[#F9F4EA] px-3">
          <span className="absolute -top-2 left-3 bg-[#F9F4EA] px-1 text-[8px] uppercase tracking-wider text-muted">Width × Height</span>
          <b className="text-center text-sm text-[#2F4239]">{dimensions || 'Dimensions supplied by the Artist'}</b>
        </div>
        <div className="flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-lg border border-[#D5C5AA] bg-[#F9F4EA] text-[#8B6847]" aria-hidden="true"><span className="text-lg leading-none">↔</span><span className="text-lg leading-none">↕</span></div>
      </div>
      <p className="mt-2 text-[9px] leading-4 text-muted">The guide presents the Artist’s exact saved measurements. The displayed artwork itself is not altered to fit a template.</p>
    </div>
  </section>;
}
