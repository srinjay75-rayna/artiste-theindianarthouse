"use client";

import { useState } from 'react';
import dynamic from 'next/dynamic';
import FrameVisualizer from '@/components/FrameVisualizer';

// Loaded only when a collector opens an artwork, so the gallery stays light.
const Interactive3DPaintingViewer = dynamic(() => import('@/components/Interactive3DPaintingViewer'), {
  ssr: false,
  loading: () => <div className="flex h-[340px] items-center justify-center gap-2 rounded-xl bg-[#EDE4D5] text-xs text-[#6E604E] sm:h-[420px]" role="status"><span className="inline-spinner" /> Preparing the 3D studio…</div>,
});

// Mat and moulding widths, in inches, for each presentation a collector can choose.
const FULL_PHOTO = { manual: true };
const FRAME_BUILDS = {
  framed: { mat: 2, moulding: 1 },
  frame_1: { mat: 0, moulding: 1 },
  frame_2: { mat: 0, moulding: 2 },
  margin_2_frame_1: { mat: 2, moulding: 1 },
};

function readDimensions(value) {
  const match = String(value || '').match(/(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)\s*(cm|in)?/i);
  if (!match) return {};
  const unit = /cm/i.test(match[3] || '') ? 2.54 : 1;
  return { width: Number(match[1]) / unit, height: Number(match[2]) / unit };
}

/** Decides which physical object the 3D studio should build. */
function resolveSurface({ mode, medium, deliveryFormat }) {
  const format = String(deliveryFormat || '').toLowerCase();
  const material = String(medium || '').toLowerCase();
  const build = FRAME_BUILDS[mode];
  if (build) {
    return {
      presentation: 'framed',
      matIn: build.mat,
      mouldingIn: build.moulding,
      label: build.mat ? `${build.mat}″ mat with ${build.moulding}″ moulding` : `${build.moulding}″ moulding, no mat`,
    };
  }
  const onPaper = /paper/.test(material)
    || (/paper/.test(format) && !/canvas/.test(material))
    || (!/canvas|board|panel|wood|linen/.test(material) && /water\s?colou?r|gouache|pastel|charcoal|pencil|graphite/.test(material));
  if (onPaper) return { presentation: 'paper', label: 'Work on paper, floated over an ivory backing board' };
  if (/canvas board|rigid panel|wood|metal/.test(format)) return { presentation: 'canvas', depthIn: 0.3, label: 'Rigid board or panel' };
  if (/rolled/.test(format)) return { presentation: 'canvas', depthIn: 1.5, label: 'Shown stretched at 1.5″ deep; supplied rolled and unstretched' };
  return { presentation: 'canvas', depthIn: 1.5, label: 'Gallery-wrapped canvas, 1.5″ deep' };
}

export default function ArtworkPresentationPreview({ image, title, dimensions, mode = 'unframed', frameFinish = null, presentationFormat = '', isOriginalPainting = false, cleanCropBox = null, medium = '', deliveryFormat = '', frameOuterSize = '' }) {
  const [profile,setProfile] = useState(false);
  const [fullPhoto, setFullPhoto] = useState(false);
  const viewCrop = fullPhoto ? FULL_PHOTO : cleanCropBox;
  if (!image) return null;
  const size = readDimensions(dimensions);
  const formats = { unframed: 'only_print', framed: 'print_1_frame', margin_2_frame_1: 'margin_2_frame', photograph: 'only_print' };
  // Keep the studio sample alongside the physical frame simulation.
  const separateFrame = Boolean(frameFinish?.image_url);
  const surface = resolveSurface({ mode: isOriginalPainting && profile && !FRAME_BUILDS[mode] ? 'frame_1' : mode, medium, deliveryFormat });
  const piece = surface.presentation === 'paper' ? 'paper' : (surface.depthIn ?? 1.5) < 1 ? 'board' : 'canvas';
  const renderStudio = isOriginalPainting
    ? (fallback) => (
      <Interactive3DPaintingViewer
        image={image}
        cropBox={viewCrop}
        frameFinish={frameFinish}
        title={title}
        widthIn={size.width || null}
        heightIn={size.height || null}
        presentation={surface.presentation}
        depthIn={surface.depthIn ?? 1.5}
        matIn={surface.matIn ?? 2}
        mouldingIn={profile && !FRAME_BUILDS[mode] ? 0.5 : surface.mouldingIn}
        surfaceLabel={profile ? "Slim gallery profile" : surface.label}
        fallback={fallback}
      />
    )
    : null;

  return (
    <div className="mt-4">
      {isOriginalPainting && <div className="flex flex-wrap items-center gap-3"><button type="button" className="btn-secondary" aria-pressed={fullPhoto} onClick={() => setFullPhoto((full) => !full)}>{fullPhoto ? 'Show isolated painting' : 'Show full photo'}</button><label className="flex items-center gap-2 text-xs font-semibold">
        <input type="checkbox" checked={profile} onChange={event=>setProfile(event.target.checked)}/>
        Add a slim profile in 3D (preview only)
      </label></div>}
      <FrameVisualizer
        image={image}
        title={title}
        grade={2}
        frameFinish={frameFinish}
        presentationFormat={presentationFormat || formats[mode] || 'only_print'}
        substrateLabel={mode === 'photograph' ? 'Fine-art photograph' : 'Original painting'}
        sizeLabel={dimensions || ''}
        customWidth={size.width || null}
        customHeight={size.height || null}
        isOriginalPainting={isOriginalPainting}
        cleanCropBox={viewCrop}
        renderStudio={renderStudio}
        surface={piece}
      />
      {separateFrame && (
        <section data-exhibit-motion className="mt-4 grid grid-cols-[minmax(0,38%)_minmax(0,1fr)] items-center gap-4 rounded-2xl border border-[#D8C7AA] bg-[#F5EDDF] p-3" aria-label="Your chosen frame">
          <img src={frameFinish.image_url} alt={`${frameFinish.name || 'Chosen'} frame sample`} className="max-h-52 w-full rounded-xl bg-white object-contain" />
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-[#8A672E]">Your frame</p>
            <p className="font-display text-2xl leading-tight text-[#231F1E]">{frameFinish.name}</p>
            {frameFinish.finish && <p className="mt-0.5 text-sm text-[#5C5A50]">{frameFinish.finish}</p>}
            {frameOuterSize && <p className="mt-2 text-[13px] leading-5 text-[#5C5A50]">Framed size: <b className="font-semibold text-[#18221D]">{frameOuterSize} in</b></p>}
          </div>
        </section>
      )}
    </div>
  );
}
