"use client";

const WALL_SCALE = { 1: '34%', 2: '45%', 3: '67%', 4: '83%', 5: '96%' };
const GRADE_LABELS = ['Grade I', 'Grade II', 'Grade III', 'Grade IV', 'Grade V'];

function EditionArtwork({ image, title }) {
  return <img src={image} alt={title || 'Selected fine-art photograph'} className="h-full w-full object-cover" draggable="false" />;
}

function BrassCorner({ position }) {
  const pos = {
    tl: 'left-0 top-0', tr: 'right-0 top-0', bl: 'bottom-0 left-0', br: 'bottom-0 right-0',
  }[position];
  return <span aria-hidden="true" className={`absolute z-20 h-[11%] w-[11%] border-[#b88746] ${pos} ${position.includes('t') ? 'border-t-[2px]' : 'border-b-[2px]'} ${position.includes('l') ? 'border-l-[2px]' : 'border-r-[2px]'}`} />;
}

export default function FrameVisualizer({ image, title, grade }) {
  const selected = Math.min(5, Math.max(1, Number(grade || 1)));
  const scale = WALL_SCALE[selected];
  return (
    <section className="mt-5 rounded-2xl border border-[#D9C6A6] bg-[#eee5d9] p-3 sm:p-4" aria-label="Live museum frame visualizer">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8b6847]">Live frame visualizer</p>
          <p className="mt-1 text-xs text-[#6b5b4b]">{GRADE_LABELS[selected - 1]} · proportional gallery-wall scale</p>
        </div>
        <span className="text-[9px] font-semibold uppercase tracking-wider text-[#7b634a]">3:2 artwork ratio</span>
      </div>
      <div className="relative flex min-h-[270px] items-center justify-center overflow-hidden rounded-xl border border-[#d7c6b3]" style={{ background: 'linear-gradient(180deg,#e2d7ca 0%,#eee5d9 78%,#cdb9a3 79%,#b89e83 100%)' }}>
        <div className="pointer-events-none absolute left-0 right-0 top-[79%] h-px bg-[#a98a6c]/45" />
        <div className="relative flex shrink-0 items-center justify-center transition-[width] duration-300 ease-out" style={{ width: scale, maxWidth: '96%', aspectRatio: '3 / 2' }}>
          {selected === 1 && (
            <div className="h-full w-full bg-[#f5f0e7] p-[10%] shadow-[0_18px_28px_rgba(45,35,25,.26)] ring-1 ring-[#d8cdbd]">
              <div className="h-full w-full bg-white p-[1.5%] shadow-[0_1px_5px_rgba(40,30,20,.12)]"><EditionArtwork image={image} title={title} /></div>
            </div>
          )}
          {selected === 2 && (
            <div className="h-full w-full bg-gradient-to-br from-[#363432] via-[#171716] to-[#080808] p-[3.4%] shadow-[0_20px_32px_rgba(25,20,16,.42)] ring-1 ring-[#080808]">
              <div className="h-full w-full bg-[#eee9df] p-[10%] shadow-[inset_0_1px_8px_rgba(40,30,20,.12)]">
                <div className="h-full w-full bg-white p-[1.2%] shadow-[0_2px_7px_rgba(0,0,0,.2)]"><EditionArtwork image={image} title={title} /></div>
              </div>
              <div className="pointer-events-none absolute inset-[4%] border border-white/10" />
            </div>
          )}
          {selected === 3 && (
            <div className="h-full w-full bg-gradient-to-br from-[#8a6243] via-[#553923] to-[#26180f] p-[4%] shadow-[0_23px_36px_rgba(34,24,16,.48)] ring-1 ring-[#a77c4d]">
              <div className="h-full w-full bg-[#17120f] p-[2.4%] shadow-[inset_0_0_0_1px_rgba(215,184,143,.38)]">
                <div className="h-full w-full bg-[#30251b] p-[1.5%] shadow-[0_0_13px_rgba(0,0,0,.75)]"><EditionArtwork image={image} title={title} /></div>
              </div>
              <div className="pointer-events-none absolute inset-[4.5%] border border-[#d2b38c]/35" />
            </div>
          )}
          {selected === 4 && (
            <div className="relative h-full w-full bg-gradient-to-br from-[#a27b4c] via-[#614326] to-[#28190f] p-[5.3%] shadow-[0_25px_40px_rgba(30,20,12,.55)] ring-1 ring-[#b58b57]">
              <div className="h-full w-full bg-[#342a20] p-[8%] shadow-[inset_0_2px_13px_rgba(0,0,0,.7)]">
                <div className="h-full w-full bg-[#4a3b2c] p-[5%] shadow-[0_9px_18px_rgba(0,0,0,.55)]">
                  <div className="h-full w-full bg-[#d2c4ae] p-[2.5%]"><EditionArtwork image={image} title={title} /></div>
                </div>
              </div>
              <div className="pointer-events-none absolute inset-[5.5%] border border-[#d3b48b]/45" />
            </div>
          )}
          {selected === 5 && (
            <div className="relative h-full w-full bg-gradient-to-br from-[#3b3027] via-[#100f0e] to-[#050505] p-[5.5%] shadow-[0_28px_44px_rgba(15,12,10,.62)] ring-1 ring-[#b88746]">
              <div className="relative h-full w-full bg-[#5b4431] p-[7%] shadow-[inset_0_0_16px_rgba(0,0,0,.8)]">
                <div className="relative h-full w-full bg-[#211d19] p-[2.2%] shadow-[0_8px_18px_rgba(0,0,0,.55)]">
                  <EditionArtwork image={image} title={title} />
                  <BrassCorner position="tl" /><BrassCorner position="tr" /><BrassCorner position="bl" /><BrassCorner position="br" />
                </div>
              </div>
              <div className="pointer-events-none absolute inset-[5.5%] border border-[#c49b5f]/70" />
            </div>
          )}
        </div>
        <div className="absolute bottom-2 left-3 text-[8px] font-semibold uppercase tracking-[.16em] text-[#75604d]/80">Artiste gallery wall · {GRADE_LABELS[selected - 1]}</div>
      </div>
      <p className="mt-2 text-[10px] leading-5 text-[#766756]">The raw photograph is automatically presented in a grade-specific framing mockup. Choose another edition to update the wall preview instantly.</p>
    </section>
  );
}
