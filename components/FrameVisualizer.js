"use client";

import { PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';

const WALL_WIDTH = { 1: '39%', 2: '50%', 3: '62%', 4: '76%', 5: '86%' };

function ArtworkImage({ image, title }) {
  return (
    <img
      src={image}
      alt={title || 'Selected fine-art photograph'}
      className="h-full w-full object-contain select-none"
      draggable="false"
      decoding="async"
    />
  );
}

export default function FrameVisualizer({ image, title, grade = 2, frameFinish = null, grade5Size = 'smaller', customWidth = null, customHeight = null }) {
  const selectedGrade = Math.min(5, Math.max(1, Number(grade || 2)));
  const spec = PHOTOGRAPHY_GRADES.find((entry) => entry.grade === selectedGrade) || PHOTOGRAPHY_GRADES[1];
  const finishColor = frameFinish?.color || '#1C1C1E';
  const innerLip = frameFinish?.innerLip || 'rgba(255,255,255,.16)';
  const grade5Aspect = grade5Size === 'large' ? '2 / 3' : '2 / 3';
  const aspectRatio = selectedGrade === 5 ? grade5Aspect : (selectedGrade <= 4 && Number(customWidth) > 0 && Number(customHeight) > 0 ? `${Number(customWidth)} / ${Number(customHeight)}` : (selectedGrade === 4 ? '3 / 4' : '2 / 3'));
  const width = WALL_WIDTH[selectedGrade];
  const isUnframed = selectedGrade === 1 || selectedGrade === 3;

  return (
    <section className="mt-5 rounded-2xl border border-[#D9C6A6] bg-[#eee5d9] p-3 sm:p-4" aria-label="Live museum presentation viewer">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8b6847]">Live gallery presentation</p>
          <p className="mt-1 text-xs text-[#6b5b4b]">{spec.label} · {selectedGrade === 5 ? spec.size : `${customWidth || spec.width_inches} × ${customHeight || spec.height_inches} Inches`}</p>
        </div>
        <span className="text-[9px] font-semibold uppercase tracking-wider text-[#7b634a]">Artwork pixels preserved</span>
      </div>
      <div className="relative flex min-h-[310px] items-center justify-center overflow-hidden rounded-xl border border-[#d7c6b3] px-3 py-5 sm:min-h-[360px]" style={{ background: 'linear-gradient(180deg,#e2d7ca 0%,#eee5d9 78%,#cdb9a3 79%,#b89e83 100%)' }}>
        <div className="pointer-events-none absolute left-0 right-0 top-[79%] h-px bg-[#a98a6c]/45" />
        <div className="relative flex shrink-0 items-center justify-center transition-[width,aspect-ratio] duration-200 ease-out" style={{ width, maxWidth: '88%', aspectRatio }}>
          {selectedGrade === 1 && (
            <div className="h-full w-full bg-[#F4EFE5] shadow-[0_18px_28px_rgba(45,35,25,.26)] ring-1 ring-[#d8cdbd]" style={{ padding: '11.11% 16.67%' }}>
              <div className="h-full w-full bg-white p-[1.2%] shadow-[0_1px_5px_rgba(40,30,20,.12)]">
                <ArtworkImage image={image} title={title} />
              </div>
            </div>
          )}
          {selectedGrade === 2 && (
            <div className="relative h-full w-full p-[3.8%] shadow-[0_22px_34px_rgba(25,20,16,.48)] ring-1 ring-black/25" style={{ background: `repeating-linear-gradient(8deg, transparent 0 7px, rgba(255,255,255,.045) 8px, rgba(0,0,0,.08) 10px), linear-gradient(135deg, ${finishColor} 0%, ${finishColor} 58%, rgba(0,0,0,.58) 100%)` }}>
              <div className="relative h-full w-full bg-[#EEE9DF] p-[9%] shadow-[inset_0_1px_8px_rgba(40,30,20,.12),0_0_0_1px_rgba(255,255,255,.22)]">
                <div className="h-full w-full bg-white p-[1.2%] shadow-[0_2px_7px_rgba(0,0,0,.2)]">
                  <ArtworkImage image={image} title={title} />
                </div>
              </div>
              {frameFinish?.innerLip && <div className="pointer-events-none absolute inset-[4.2%] border border-[var(--lip)]" style={{ '--lip': innerLip }} />}
            </div>
          )}
          {selectedGrade === 3 && (
            <div className="relative h-full w-full bg-[#B69B7B] p-[3.5%] shadow-[0_21px_34px_rgba(34,24,16,.38)] ring-1 ring-[#9C7955]">
              <div className="relative h-full w-full overflow-hidden bg-[#E8DDCD] p-[1%] shadow-[inset_0_0_0_1px_rgba(255,255,255,.38)]">
                <ArtworkImage image={image} title={title} />
              </div>
              <span className="pointer-events-none absolute inset-x-0 top-0 h-[3.5%] bg-white/12" />
              <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[3.5%] bg-black/25" />
              <span className="pointer-events-none absolute inset-y-0 left-0 w-[3.5%] bg-black/18" />
              <span className="pointer-events-none absolute inset-y-0 right-0 w-[3.5%] bg-white/10" />
              <span className="pointer-events-none absolute inset-x-[3.5%] bottom-0 h-[1.2%] bg-black/35" />
            </div>
          )}
          {selectedGrade === 4 && (
            <div className="relative h-full w-full bg-gradient-to-br from-[#4A3425] via-[#211912] to-[#090807] p-[5.5%] shadow-[0_25px_40px_rgba(30,20,12,.55)] ring-1 ring-[#b58b57]">
              <div className="h-full w-full bg-[#EEE6D9] p-[7%] shadow-[inset_0_2px_13px_rgba(0,0,0,.25),0_0_0_1px_rgba(255,255,255,.25)]">
                <div className="h-full w-full bg-[#241D18] p-[1.8%] shadow-[0_9px_18px_rgba(0,0,0,.55)]">
                  <ArtworkImage image={image} title={title} />
                </div>
              </div>
              <div className="pointer-events-none absolute inset-[5.8%] border border-[#D4B98B]/45" />
            </div>
          )}
          {selectedGrade === 5 && (
            <div className="relative h-full w-full p-[5.5%] shadow-[0_28px_44px_rgba(15,12,10,.62)] ring-1 ring-[#B88746]" style={{ background: `linear-gradient(135deg, ${finishColor}, ${finishColor} 68%, rgba(0,0,0,.5))` }}>
              <div className="relative h-full w-full p-[7%] shadow-[inset_0_0_16px_rgba(0,0,0,.8)]" style={{ background: finishColor }}>
                <div className="relative h-full w-full bg-[#211D19] p-[2.2%] shadow-[0_8px_18px_rgba(0,0,0,.55)]">
                  <ArtworkImage image={image} title={title} />
                </div>
              </div>
              <div className="pointer-events-none absolute inset-[5.5%] border" style={{ borderColor: innerLip }} />
            </div>
          )}
        </div>
        <div className="absolute bottom-2 left-3 text-[8px] font-semibold uppercase tracking-[.16em] text-[#75604d]/80">
          {isUnframed ? (selectedGrade === 1 ? 'Cotton handling sheet' : 'Stretched canvas gallery wrap') : (frameFinish?.name || (selectedGrade === 2 ? 'Museum frame finish' : selectedGrade === 4 ? 'Deep L-profile floating frame' : 'Bespoke museum shadow box'))}
        </div>
      </div>
      <p className="mt-2 text-[10px] leading-5 text-[#766756]">A scale-aware presentation preview. The source photograph remains untouched; final physical finish and colour may vary slightly with the selected material.</p>
    </section>
  );
}
