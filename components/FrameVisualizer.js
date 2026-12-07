'use client';

import { useEffect, useState } from 'react';

const PRESENTATIONS = {
  only_print: 'Only Print',
  print_1_frame: 'Print + 1" Frame',
  margin_2_frame: '2" Margin + 1" Frame',
  gallery_wrap: 'Gallery Wrap',
  floating_frame: 'Floating Frame',
};

function ArtworkImage({ image, title, onNaturalRatio }) {
  return <img
    src={image}
    alt={title || 'Selected fine-art photograph'}
    className="block h-full w-full select-none object-contain"
    draggable="false"
    decoding="async"
    loading="eager"
    onLoad={(event) => {
      const img = event.currentTarget;
      if (img.naturalWidth > 0 && img.naturalHeight > 0) onNaturalRatio?.(img.naturalWidth / img.naturalHeight);
    }}
  />;
}

function referenceFrameStyle(frameFinish) {
  if (frameFinish?.image_url) {
    return {
      backgroundImage: `url("${String(frameFinish.image_url).replaceAll('"', '%22')}")`,
      backgroundPosition: 'center',
      backgroundSize: 'cover',
      backgroundRepeat: 'no-repeat',
    };
  }
  return { background: 'linear-gradient(135deg, #40362B, #171B17 52%, #6F593D)' };
}

export default function FrameVisualizer({
  image,
  title,
  grade = 2,
  frameFinish = null,
  presentationFormat = 'only_print',
  substrateLabel = '',
  sizeLabel = '',
  customWidth = null,
  customHeight = null,
}) {
  const [naturalRatio, setNaturalRatio] = useState(null);
  useEffect(() => setNaturalRatio(null), [image]);

  const suppliedWidth = Number(customWidth);
  const suppliedHeight = Number(customHeight);
  const fallbackRatio = suppliedWidth > 0 && suppliedHeight > 0 ? suppliedWidth / suppliedHeight : 2 / 3;
  const aspectRatio = naturalRatio || fallbackRatio;
  const previewWidth = Math.max(180, Math.min(480, 390 * aspectRatio));
  const formatName = PRESENTATIONS[presentationFormat] || 'Only Print';
  const exactSize = suppliedWidth > 0 && suppliedHeight > 0
    ? `${suppliedWidth} × ${suppliedHeight} in`
    : sizeLabel || 'Original dimensions';
  const frameStyle = referenceFrameStyle(frameFinish);
  const imageNode = <ArtworkImage image={image} title={title} onNaturalRatio={setNaturalRatio} />;

  return <section className="rounded-xl bg-[#F5EDDF] p-3 sm:p-4" aria-label="Live gallery presentation">
    <div className="mb-3 rounded-lg border border-[#D8C7AA] bg-[#FFFCF6] px-3 py-2.5">
      <p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8A672E]">EXACT ARTWORK DIMENSIONS</p>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <p className="font-display text-base text-[#231F1E]">{exactSize}</p>
        <p className="text-right text-[9px] font-semibold uppercase tracking-wider text-[#526057]">{substrateLabel || `Grade ${Number(grade) || 2}`} · {formatName}</p>
      </div>
    </div>

    <div className="relative flex min-h-[310px] items-center justify-center overflow-hidden rounded-lg px-3 py-6 sm:min-h-[360px]" style={{ background: 'linear-gradient(180deg, #E8DFD2 0%, #F1E8DC 78%, #D5C5B2 79%, #C0AA91 100%)' }}>
      <div className="pointer-events-none absolute inset-x-0 top-[79%] h-px bg-[#A98A6C]/45" />
      <div className="relative flex shrink-0 items-center justify-center" style={{ width: `${previewWidth}px`, maxWidth: '100%', aspectRatio }}>
        {presentationFormat === 'only_print' && <div className="relative h-full w-full overflow-hidden bg-[#FFFDF8] shadow-[0_16px_26px_rgba(47,38,29,.25)]" style={{ padding: '1.2%' }}>{imageNode}</div>}

        {presentationFormat === 'print_1_frame' && <div className="relative h-full w-full shadow-[0_20px_32px_rgba(30,24,18,.42)]" style={{ ...frameStyle, padding: '3.6%' }}><div className="h-full w-full overflow-hidden bg-white shadow-[0_1px_5px_rgba(0,0,0,.24)]">{imageNode}</div></div>}

        {presentationFormat === 'margin_2_frame' && <div className="relative h-full w-full shadow-[0_22px_34px_rgba(30,24,18,.44)]" style={{ ...frameStyle, padding: '3.6%' }}><div className="h-full w-full bg-[#F7F0E3] p-[7.2%] shadow-[inset_0_1px_5px_rgba(74,60,42,.16)]"><div className="h-full w-full overflow-hidden bg-white shadow-[0_2px_7px_rgba(48,38,28,.18)]">{imageNode}</div></div></div>}

        {presentationFormat === 'gallery_wrap' && <div className="relative h-full w-full" style={{ padding: '0 2.4% 3.2% 2.4%', background: 'linear-gradient(90deg, #777064 0%, #E5DCCB 2.5%, #FFFDF8 4%, #FFFDF8 96%, #B9AD9C 98%), linear-gradient(180deg, #FFFDF8 0%, #E3D9C8 96%, #70665A 100%)', boxShadow: '0 22px 30px rgba(28,25,21,.34), 9px 12px 0 rgba(50,45,38,.16)' }}><div className="h-full w-full overflow-hidden bg-white shadow-[inset_0_0_8px_rgba(0,0,0,.10)]">{imageNode}</div><span className="pointer-events-none absolute inset-x-0 bottom-0 h-[3.2%] bg-gradient-to-b from-[#B8AD9C] to-[#625B52]"/></div>}

        {presentationFormat === 'floating_frame' && <div className="relative h-full w-full shadow-[0_24px_38px_rgba(24,28,24,.46)]" style={{ ...frameStyle, padding: '4.6%' }}><div className="h-full w-full bg-[#D9D1C4] p-[4.2%] shadow-[inset_0_0_12px_rgba(0,0,0,.24)]"><div className="h-full w-full overflow-hidden bg-[#FFFDF8] shadow-[0_5px_13px_rgba(20,20,17,.48)]">{imageNode}</div></div></div>}
      </div>
    </div>

    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <div><p className="text-[9px] font-bold uppercase tracking-[.17em] text-[#8A672E]">LIVE GALLERY PRESENTATION</p><p className="mt-1 text-xs font-semibold text-[#24332C]">{formatName}{frameFinish && ['print_1_frame', 'margin_2_frame', 'floating_frame'].includes(presentationFormat) ? ` · ${frameFinish.name}` : ''}</p></div>
      <span className="text-[9px] font-semibold uppercase tracking-wider text-[#756756]">Original pixels · true proportions</span>
    </div>
    <p className="mt-2 text-[10px] leading-5 text-[#766756]">Preview updates with your selected substrate, exact size, presentation format and Host-approved frame finish. The source photograph is never cropped, stretched or filtered.</p>
  </section>;
}
