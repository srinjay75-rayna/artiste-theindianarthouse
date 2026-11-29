"use client";

const scaleByGrade = { 1: 12 / 30, 2: 16 / 30, 3: 24 / 30, 4: 1 };

export default function FrameVisualizer({ image, title, grade }) {
  const selected = Number(grade || 1);
  const proportion = scaleByGrade[selected] || 0.4;
  return <section className="mt-5 rounded-2xl border border-[#D9C6A6] bg-[#eee5d9] p-3 sm:p-4" aria-label="Live museum frame visualizer">
    <div className="mb-3 flex items-center justify-between gap-3"><div><p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8b6847]">Live frame visualizer</p><p className="mt-1 text-xs text-[#6b5b4b]">Proportional gallery-wall preview · Grade {['I','II','III','IV'][selected-1]}</p></div><span className="text-[9px] font-semibold uppercase tracking-wider text-[#7b634a]">3:2 artwork ratio</span></div>
    <div className="relative flex min-h-[260px] items-center justify-center overflow-hidden rounded-xl border border-[#d7c6b3]" style={{ background: 'linear-gradient(180deg,#ddd0c1 0%,#eee5d9 80%,#cdb9a3 81%,#b89e83 100%)' }}>
      <div className="pointer-events-none absolute left-0 right-0 top-[80%] h-px bg-[#a98a6c]/40" />
      <div className="relative flex items-center justify-center transition-all duration-300 ease-out" style={{ width: `${Math.round(proportion * 100)}%`, maxWidth: '96%', aspectRatio: '3 / 2' }}>
        {selected === 1 && <div className="h-full w-full bg-[#f6f1e8] p-[12%] shadow-[0_16px_28px_rgba(45,35,25,.28)] ring-1 ring-[#d8cdbd]"><img src={image} alt={title} className="h-full w-full object-cover" /></div>}
        {selected === 2 && <div className="h-full w-full bg-[#181817] p-[3.2%] shadow-[0_18px_30px_rgba(34,27,20,.4)]"><div className="h-full w-full bg-[#ede8dd] p-[10%] shadow-inner"><img src={image} alt={title} className="h-full w-full object-cover shadow-[0_2px_6px_rgba(0,0,0,.18)]" /></div></div>}
        {selected === 3 && <div className="h-full w-full bg-gradient-to-br from-[#6b452d] via-[#3e281b] to-[#24170f] p-[3.2%] shadow-[0_20px_34px_rgba(34,24,16,.5)]"><div className="h-full w-full bg-[#171310] p-[2.5%] shadow-[inset_0_0_0_1px_rgba(214,182,139,.32)]"><img src={image} alt={title} className="h-full w-full object-cover shadow-[0_0_12px_rgba(0,0,0,.8)]" /></div></div>}
        {selected === 4 && <div className="h-full w-full bg-gradient-to-br from-[#805a36] via-[#4c321e] to-[#25180f] p-[4.5%] shadow-[0_22px_36px_rgba(34,24,16,.55)] ring-1 ring-[#a77c4d]"><div className="h-full w-full bg-[#342b21] p-[9%] shadow-inner"><div className="h-full w-full bg-[#d2c4ae] p-[5%] shadow-[0_10px_16px_rgba(0,0,0,.42)]"><img src={image} alt={title} className="h-full w-full object-cover" /></div></div></div>}
      </div>
      <div className="absolute bottom-2 left-3 text-[8px] font-semibold uppercase tracking-[.16em] text-[#75604d]/80">Artiste gallery wall</div>
    </div>
    <p className="mt-2 text-[10px] leading-5 text-[#766756]">The frame, mat, floating mount and backing preview changes instantly when you select another grade.</p>
  </section>;
}
