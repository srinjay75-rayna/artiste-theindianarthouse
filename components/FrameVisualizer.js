"use client";

import { useEffect, useState } from 'react';
import { PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';

function ArtworkImage({ image, title, className = '', onNaturalRatio }) {
  return (
    <img
      src={image}
      alt={title || 'Selected fine-art photograph'}
      className={`h-full w-full object-contain select-none ${className}`}
      draggable="false"
      decoding="async"
      loading="eager"
      onLoad={(event) => { const imageElement = event.currentTarget; if (imageElement.naturalWidth > 0 && imageElement.naturalHeight > 0) onNaturalRatio?.(imageElement.naturalWidth / imageElement.naturalHeight); }}
    />
  );
}

function frameSurface(finish, fallback = '#33251D') {
  const color = finish?.color || fallback;
  const profile = finish?.profile || 'wood';
  if (profile === 'metal') {
    return `linear-gradient(112deg, rgba(255,255,255,.34), transparent 16%, rgba(0,0,0,.18) 32%, rgba(255,255,255,.18) 48%, transparent 64%, rgba(0,0,0,.24)), linear-gradient(145deg, ${color}, ${color} 55%, #171513)`;
  }
  if (profile === 'matte') {
    return `linear-gradient(180deg, rgba(255,255,255,.12), transparent 18%, rgba(0,0,0,.12) 88%), linear-gradient(90deg, rgba(255,255,255,.1), transparent 18%, rgba(0,0,0,.16)), ${color}`;
  }
  if (profile === 'painted') {
    return `linear-gradient(135deg, rgba(255,255,255,.48), transparent 38%, rgba(0,0,0,.13)), ${color}`;
  }
  if (profile === 'ornate') {
    return `repeating-linear-gradient(135deg, rgba(255,255,255,.14) 0 2px, transparent 2px 7px), linear-gradient(135deg, ${color}, ${color} 50%, #241811)`;
  }
  return `repeating-linear-gradient(8deg, rgba(255,255,255,.09) 0 1px, transparent 1px 7px, rgba(0,0,0,.10) 8px 9px), linear-gradient(135deg, rgba(255,255,255,.18), transparent 28%, rgba(0,0,0,.22) 76%), ${color}`;
}

export default function FrameVisualizer({ image, title, grade = 2, frameFinish = null, grade5Size = 'smaller', customWidth = null, customHeight = null }) {
  const selectedGrade = Math.min(5, Math.max(1, Number(grade || 2)));
  const [naturalRatio, setNaturalRatio] = useState(null);
  useEffect(() => setNaturalRatio(null), [image]);
  const spec = PHOTOGRAPHY_GRADES.find((entry) => entry.grade === selectedGrade) || PHOTOGRAPHY_GRADES[1];
  const finishColor = frameFinish?.color || '#1C1C1E';
  const innerLip = frameFinish?.innerLip || 'rgba(255,255,255,.16)';
  const fallbackRatio = selectedGrade === 4 ? 3 / 4 : 2 / 3;
  const aspectRatio = naturalRatio || fallbackRatio;
  const width = `${Math.max(1, Math.min(470, 420 * aspectRatio))}px`;
  const finishBackground = frameSurface(frameFinish, finishColor);
  const presentationSize = selectedGrade === 5
    ? (spec.sizes?.find((size) => size.key === grade5Size)?.size || spec.size)
    : `${customWidth || spec.width_inches} × ${customHeight || spec.height_inches} Inches`;

  return (
    <section className="mt-5 rounded-2xl border border-[#D5C5AA] bg-[#eee5d9] p-3 sm:p-4" aria-label="Live museum presentation viewer">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8b6847]">Live gallery presentation</p>
          <p className="mt-1 text-xs text-[#6b5b4b]">{spec.label} · {presentationSize}</p>
        </div>
        <span className="text-[9px] font-semibold uppercase tracking-wider text-[#7b634a]">Original artwork preserved</span>
      </div>

      <div className="relative flex min-h-[310px] items-center justify-center overflow-hidden rounded-xl border border-[#d7c6b3] px-3 py-5 sm:min-h-[360px]" style={{ background: 'linear-gradient(180deg,#e2d7ca 0%,#eee5d9 78%,#cdb9a3 79%,#b89e83 100%)' }}>
        <div className="pointer-events-none absolute left-0 right-0 top-[79%] h-px bg-[#a98a6c]/45" />
        <div className="relative flex shrink-0 items-center justify-center transition-[width,aspect-ratio] duration-200 ease-out" style={{ width, maxWidth: '100%', aspectRatio }}>
          {selectedGrade === 1 && (
            <div className="relative h-full w-full bg-[#F4EFE5] p-[5.2%] shadow-[0_18px_28px_rgba(45,35,25,.26)] ring-1 ring-[#d8cdbd]">
              <div className="h-full w-full bg-[#F4EFE5] p-[4.2%] shadow-[inset_0_1px_5px_rgba(120,95,65,.08)]">
                <ArtworkImage image={image} title={title} onNaturalRatio={setNaturalRatio} />
              </div>
            </div>
          )}

          {selectedGrade === 2 && (
            <div className="relative h-full w-full p-[4.8%] shadow-[0_22px_34px_rgba(25,20,16,.48)] ring-1 ring-black/30" style={{ background: finishBackground }}>
              <div className="pointer-events-none absolute inset-[1.2%] border border-white/20 shadow-[inset_0_1px_3px_rgba(255,255,255,.2)]" />
              {frameFinish?.innerLip && <div className="pointer-events-none absolute inset-[6.3%] border-[2px] shadow-[0_0_2px_rgba(0,0,0,.3)]" style={{ borderColor: frameFinish.innerLip }} />}
              <div className="relative h-full w-full bg-[#F8F7F2] p-[8.2%] shadow-[inset_0_2px_7px_rgba(40,30,20,.16),0_0_0_1px_rgba(60,45,30,.16)]">
                <ArtworkImage image={image} title={title} onNaturalRatio={setNaturalRatio} />
              </div>
            </div>
          )}

          {selectedGrade === 3 && (
            <div className="relative h-full w-full overflow-hidden shadow-[0_18px_28px_rgba(34,24,16,.38)]" style={{ padding: '1.9%', transform: 'perspective(1100px) rotateY(-.7deg)' }}>
              <div className="absolute inset-0 overflow-hidden" style={{ background: '#26221E' }} />
              <div className="relative h-full w-full overflow-hidden" style={{ background: '#26221E' }}>
                <ArtworkImage image={image} title={title} onNaturalRatio={setNaturalRatio} />
              </div>
              <span className="pointer-events-none absolute inset-x-[1.9%] top-0 h-[1.9%] bg-gradient-to-b from-white/10 to-transparent" />
              <span className="pointer-events-none absolute inset-x-[1.9%] bottom-0 h-[1.9%] bg-gradient-to-b from-transparent to-black/40" />
              <span className="pointer-events-none absolute inset-y-[1.9%] left-0 w-[1.9%] bg-gradient-to-r from-black/28 to-transparent" />
              <span className="pointer-events-none absolute inset-y-[1.9%] right-0 w-[1.9%] bg-gradient-to-l from-black/12 to-transparent" />
            </div>
          )}

          {selectedGrade === 4 && (
            <div className="relative h-full w-full p-[5.2%] shadow-[0_25px_40px_rgba(30,20,12,.56)] ring-1 ring-black/35" style={{ background: finishBackground }}>
              <div className="relative h-full w-full p-[5.6%] shadow-[inset_0_3px_9px_rgba(0,0,0,.65)]" style={{ background: innerLip }}>
                <div className="h-full w-full bg-[#D8CBB8] p-[1.2%] shadow-[0_6px_12px_rgba(0,0,0,.3)]">
                  <ArtworkImage image={image} title={title} onNaturalRatio={setNaturalRatio} />
                </div>
              </div>
            </div>
          )}

          {selectedGrade === 5 && (
            <div className="relative h-full w-full p-[5.5%] shadow-[0_28px_44px_rgba(15,12,10,.62)] ring-1 ring-[#C69249]" style={{ background: `linear-gradient(135deg, ${finishColor}, ${finishColor} 68%, rgba(0,0,0,.5))` }}>
              <div className="relative h-full w-full p-[7%] shadow-[inset_0_0_16px_rgba(0,0,0,.8)]" style={{ background: finishColor }}>
                <div className="relative h-full w-full bg-[#211D19] p-[2.2%] shadow-[0_8px_18px_rgba(0,0,0,.55)]">
                  <ArtworkImage image={image} title={title} onNaturalRatio={setNaturalRatio} />
                </div>
              </div>
              <div className="pointer-events-none absolute inset-[5.5%] border" style={{ borderColor: innerLip }} />
            </div>
          )}
        </div>

        <div className="absolute bottom-2 left-3 text-[8px] font-semibold uppercase tracking-[.16em] text-[#75604d]/80">
          {selectedGrade === 1 ? 'Unframed archival sheet · handling border' : selectedGrade === 2 ? (frameFinish?.name || 'Conservation mount · gallery frame') : selectedGrade === 3 ? 'Stretched canvas · gallery wrap · no frame' : selectedGrade === 4 ? `${frameFinish?.name || 'Deep L-profile floating frame'} · 2-inch floating margin` : (frameFinish?.name || 'Bespoke museum shadow box')}
        </div>
      </div>
      <p className="mt-2 text-[10px] leading-5 text-[#766756]">Scale-aware presentation preview. The original photograph’s natural aspect ratio is retained; the uploaded source pixels are not modified.</p>
    </section>
  );
}
