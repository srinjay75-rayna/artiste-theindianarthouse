'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

const PRESENTATIONS = {
  only_print: 'Only Print',
  print_1_frame: 'Print + 1" Frame',
  margin_2_frame: '2" Margin + 1" Frame',
  art_o_adda_frame_2: '2" Frame',
  art_o_adda_margin_2_frame_1: '2" Margin + 1" Frame',
  gallery_wrap: 'Gallery Wrap',
  gallery_wrap_floating_frame: 'Gallery Wrap + Floating Frame',
  floating_frame: 'Floating Frame',
};

const FRAME_FALLBACK = '#5B5145';
const WALL_TOP = '#E9E0D4';
const WALL_BOTTOM = '#D0BCA6';

function ArtworkImage({ image, title, width, height, onNaturalRatio }) {
  return (
    <img
      src={image}
      alt={title || 'Selected fine-art photograph'}
      width={Math.round(width)}
      height={Math.round(height)}
      className="block h-full w-full select-none object-contain"
      draggable="false"
      decoding="async"
      loading="eager"
      onLoad={(event) => {
        const img = event.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          onNaturalRatio?.(img.naturalWidth / img.naturalHeight);
        }
      }}
    />
  );
}

function isSafeHex(value) {
  return typeof value === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

function inchPx(value, scale) {
  return Math.max(0, Number(value || 0)) * scale;
}

function FrameSurface({ children, width, height, thickness, color, label }) {
  const borderColor = isSafeHex(color) ? color.trim() : FRAME_FALLBACK;

  return (
    <div
      role="img"
      aria-label={label}
      className="relative shrink-0"
      style={{
        width,
        height,
        padding: `${thickness}px`,
        boxSizing: 'border-box',
        backgroundColor: borderColor,
        border: '1px solid rgba(30, 25, 19, .34)',
        boxShadow: '0 18px 28px rgba(28, 25, 21, .30), 0 3px 8px rgba(28, 25, 21, .17)',
      }}
    >
      <div
        className="pointer-events-none absolute inset-[2px]"
        style={{ border: '1px solid rgba(255,255,255,.30)' }}
      />

      <div className="relative h-full w-full overflow-hidden bg-[#FFFDF8]">
        {children}
      </div>
    </div>
  );
}

function ReferencePhoto({ frameFinish }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [frameFinish?.image_url]);

  if (!frameFinish?.image_url) return null;

  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg border border-[#D8C7AA] bg-[#FFFCF6] p-2.5">
      <div className="flex h-[76px] w-[112px] shrink-0 items-center justify-center overflow-hidden rounded bg-[#EEE6DA]">
        {!failed ? (
          <img
            src={frameFinish.image_url}
            alt={`${frameFinish.name || 'Selected frame'} actual uploaded corner reference`}
            className="block max-h-full max-w-full object-contain"
            loading="eager"
            decoding="async"
            onError={() => setFailed(true)}
          />
        ) : (
          <span className="px-2 text-center text-[9px] text-[#766756]">
            Reference photo unavailable
          </span>
        )}
      </div>

      <div className="min-w-0">
        <p className="text-[9px] font-bold uppercase tracking-[.16em] text-[#8A672E]">
          Actual selected frame reference
        </p>

        <p className="mt-1 truncate text-xs font-semibold text-[#24332C]">
          {frameFinish.name || 'Host frame finish'}
        </p>

        <p className="mt-1 text-[10px] leading-4 text-[#766756]">
          Original Host-uploaded photo · shown without cropping or stretching
        </p>
      </div>
    </div>
  );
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
  const [wallMode, setWallMode] = useState('studio');
  const [wallPhotoUrl, setWallPhotoUrl] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [previewScale, setPreviewScale] = useState(100);
  const [wallOffset, setWallOffset] = useState({ x: 0, y: 0 });
  const [dragOrigin, setDragOrigin] = useState(null);
  const cameraVideoRef = useRef(null);
  const cameraStreamRef = useRef(null);

  function stopCamera() {
    const stream = cameraStreamRef.current;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    if (cameraVideoRef.current) cameraVideoRef.current.srcObject = null;
    setCameraActive(false);
  }

  async function startCamera() {
    setCameraError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Live camera preview is not supported in this browser. Try uploading a wall photo instead.');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      cameraStreamRef.current = stream;
      setWallMode('camera');
      setCameraActive(true);
      requestAnimationFrame(async () => { if (cameraVideoRef.current) { cameraVideoRef.current.srcObject = stream; await cameraVideoRef.current.play().catch(() => {}); } });
    } catch (error) {
      stopCamera();
      setCameraError(error?.name === 'NotAllowedError' || error?.name === 'SecurityError'
        ? 'Camera permission was not granted. Allow camera access or upload a wall photo.'
        : (error?.message || 'The camera could not be started.'));
    }
  }

  function chooseWallPhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { setCameraError('Choose an image file for your wall photo.'); return; }
    stopCamera();
    const nextUrl = URL.createObjectURL(file);
    setWallPhotoUrl((current) => { if (current.startsWith('blob:')) URL.revokeObjectURL(current); return nextUrl; });
    setWallMode('photo');
    setCameraError('');
    setWallOffset({ x: 0, y: 0 });
  }

  useEffect(() => () => {
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    if (wallPhotoUrl.startsWith('blob:')) URL.revokeObjectURL(wallPhotoUrl);
  }, [wallPhotoUrl]);

  useEffect(() => setNaturalRatio(null), [image]);

  const suppliedWidth = Number(customWidth);
  const suppliedHeight = Number(customHeight);

  const physicalWidth =
    suppliedWidth > 0
      ? suppliedWidth
      : naturalRatio && naturalRatio >= 1
        ? 24
        : 16;

  const physicalHeight =
    suppliedHeight > 0
      ? suppliedHeight
      : naturalRatio && naturalRatio >= 1
        ? 16
        : 24;

  const aspectRatio = physicalWidth / physicalHeight;

  const formatName = PRESENTATIONS[presentationFormat] || 'Only Print';

  const exactSize =
    suppliedWidth > 0 && suppliedHeight > 0
      ? `${suppliedWidth} × ${suppliedHeight} in`
      : sizeLabel || 'Original dimensions';

  const frameColor = isSafeHex(frameFinish?.color)
    ? frameFinish.color.trim()
    : FRAME_FALLBACK;

  const frameThicknessIn =
    presentationFormat === 'art_o_adda_frame_2' ? 2 : (presentationFormat === 'print_1_frame' ||
    presentationFormat === 'margin_2_frame' ||
    presentationFormat === 'art_o_adda_margin_2_frame_1' ||
    presentationFormat === 'floating_frame' ||
    presentationFormat === 'gallery_wrap_floating_frame'
      ? 1
      : 0);

  const matThicknessIn = ['margin_2_frame', 'art_o_adda_margin_2_frame_1'].includes(presentationFormat) ? 2 : 0;

  const hasFloatingFrame = ['floating_frame', 'gallery_wrap_floating_frame'].includes(presentationFormat);
  const hasWrappedCanvas = ['gallery_wrap', 'gallery_wrap_floating_frame'].includes(presentationFormat);
  const floatingGapIn = hasFloatingFrame ? 0.25 : 0;
  const wrapDepthIn = hasWrappedCanvas ? 1.5 : 0;

  const totalWidthIn = physicalWidth + wrapDepthIn + 2 * (frameThicknessIn + matThicknessIn + floatingGapIn);
  const totalHeightIn = physicalHeight + wrapDepthIn + 2 * (frameThicknessIn + matThicknessIn + floatingGapIn);

  const scale = Math.min(
    420 / totalWidthIn,
    330 / totalHeightIn,
    22
  );

  const artWidthPx = inchPx(physicalWidth, scale);
  const artHeightPx = inchPx(physicalHeight, scale);

  const frameThicknessPx = inchPx(frameThicknessIn, scale);
  const matThicknessPx = inchPx(matThicknessIn, scale);
  const floatingGapPx = inchPx(floatingGapIn, scale);
  const wrapDepthPx = inchPx(wrapDepthIn, scale);

  const outerWidthPx = inchPx(totalWidthIn, scale);
  const outerHeightPx = inchPx(totalHeightIn, scale);

  const imageNode = useMemo(
    () => (
      <ArtworkImage
        image={image}
        title={title}
        width={artWidthPx}
        height={artHeightPx}
        onNaturalRatio={setNaturalRatio}
      />
    ),
    [image, title, artWidthPx, artHeightPx]
  );

  const framedContent =
    ['margin_2_frame', 'art_o_adda_margin_2_frame_1'].includes(presentationFormat) ? (
      <div
        className="flex h-full w-full items-center justify-center bg-[#F5ECDD]"
        style={{
          padding: `${matThicknessPx}px`,
          boxSizing: 'border-box',
        }}
      >
        <div className="h-full w-full overflow-hidden bg-white shadow-[0_2px_7px_rgba(48,38,28,.16)]">
          {imageNode}
        </div>
      </div>
    ) : presentationFormat === 'gallery_wrap_floating_frame' ? (
      <div className="flex h-full w-full items-center justify-center bg-[#D8CCBB]" style={{ padding: `${floatingGapPx}px`, boxSizing: 'border-box' }}>
        <div className="relative shrink-0" style={{ width: artWidthPx + wrapDepthPx, height: artHeightPx + wrapDepthPx }}>
          <div className="absolute right-0 top-0 h-full" style={{ width: wrapDepthPx, background: 'linear-gradient(90deg,#C9BDAA 0%,#766D60 100%)' }} />
          <div className="absolute bottom-0 left-0 w-full" style={{ height: wrapDepthPx, background: 'linear-gradient(180deg,#D6CBB9 0%,#74695B 100%)' }} />
          <div className="relative overflow-hidden bg-[#FFFDF8] shadow-[0_5px_13px_rgba(20,20,17,.42)]" style={{ width: artWidthPx, height: artHeightPx }}>{imageNode}</div>
        </div>
      </div>
    ) : presentationFormat === 'floating_frame' ? (
      <div className="flex h-full w-full items-center justify-center bg-[#D8CCBB]" style={{ padding: `${floatingGapPx}px`, boxSizing: 'border-box' }}>
        <div className="h-full w-full overflow-hidden bg-[#FFFDF8] shadow-[0_5px_13px_rgba(20,20,17,.42)]">{imageNode}</div>
      </div>
    ) : (
      <div className="h-full w-full overflow-hidden bg-[#FFFDF8]">
        {imageNode}
      </div>
    );

  return (
    <section
      className="rounded-xl bg-[#F5EDDF] p-3 sm:p-4"
      aria-label="Live gallery presentation"
    >
      <div className="mb-3 rounded-lg border border-[#D8C7AA] bg-[#FFFCF6] px-3 py-2.5">
        <p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8A672E]">
          EXACT ARTWORK DIMENSIONS
        </p>

        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <p className="font-display text-base text-[#231F1E]">
            {exactSize}
          </p>

          <p className="text-right text-[9px] font-semibold uppercase tracking-wider text-[#526057]">
            {substrateLabel || `Grade ${Number(grade) || 2}`} · {formatName}
          </p>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#D8C7AA] bg-[#FFFCF6] p-2.5">
        <button type="button" onClick={() => { stopCamera(); setWallMode('studio'); }} className={`rounded-full px-3 py-2 text-[9px] font-bold uppercase tracking-wider ${wallMode === 'studio' ? 'bg-[#2F4239] text-white' : 'border border-[#D8C7AA] text-[#526057]'}`}>Studio Wall</button>
        <label className={`cursor-pointer rounded-full px-3 py-2 text-[9px] font-bold uppercase tracking-wider ${wallMode === 'photo' ? 'bg-[#2F4239] text-white' : 'border border-[#D8C7AA] text-[#526057]'}`}>Upload Your Wall Photo<input type="file" accept="image/*" className="sr-only" onChange={chooseWallPhoto}/></label>
        {wallMode === 'camera' ? <button type="button" onClick={() => { stopCamera(); setWallMode('studio'); }} className="rounded-full bg-[#7B3E34] px-3 py-2 text-[9px] font-bold uppercase tracking-wider text-white">Close Live Camera</button> : <button type="button" onClick={startCamera} className="rounded-full border border-[#B88746] px-3 py-2 text-[9px] font-bold uppercase tracking-wider text-[#76552E]">Live Camera Preview</button>}
        {wallPhotoUrl && wallMode !== 'camera' && <button type="button" onClick={() => { setWallPhotoUrl(''); setWallMode('studio'); }} className="ml-auto text-[9px] font-bold uppercase tracking-wider text-[#7B3E34]">Remove wall photo</button>}
      </div>
      <div className="mb-3 grid gap-2 rounded-lg border border-[#D8C7AA] bg-[#FFFCF6] px-3 py-2.5 sm:grid-cols-[1fr_auto] sm:items-center">
        <label className="text-[9px] font-bold uppercase tracking-wider text-[#526057]">Artwork scale · {previewScale}%<input className="mt-2 block w-full accent-[#8A672E]" type="range" min="50" max="150" step="1" value={previewScale} onChange={(event) => setPreviewScale(Number(event.target.value))}/></label>
        <button type="button" onClick={() => setWallOffset({ x: 0, y: 0 })} className="rounded-full border border-[#D8C7AA] px-3 py-2 text-[9px] font-bold uppercase tracking-wider text-[#526057]">Reset position</button>
      </div>
      {cameraError && <p role="status" className="mb-2 rounded-lg bg-[#F8E9E4] px-3 py-2 text-[10px] text-[#7B3E34]">{cameraError}</p>}
      <div
        className="relative flex min-h-[310px] items-center justify-center overflow-hidden rounded-lg px-3 py-6 sm:min-h-[360px]"
        onPointerMove={(event) => { if (dragOrigin) setWallOffset({ x: dragOrigin.x + event.clientX - dragOrigin.pointerX, y: dragOrigin.y + event.clientY - dragOrigin.pointerY }); }}
        onPointerUp={() => setDragOrigin(null)}
        onPointerCancel={() => setDragOrigin(null)}
        style={{
          background: wallMode === 'photo' && wallPhotoUrl ? `center / cover no-repeat url("${wallPhotoUrl}")` : wallMode === 'camera' ? '#272522' : `linear-gradient(180deg, ${WALL_TOP} 0%, #F1E8DC 78%, #D5C5B2 79%, ${WALL_BOTTOM} 100%)`,
          touchAction: 'pan-y',
        }}
      >
        {wallMode === 'camera' && <video ref={cameraVideoRef} muted playsInline className="pointer-events-none absolute inset-0 h-full w-full object-cover" />}
        {wallMode === 'studio' && <div className="pointer-events-none absolute inset-x-0 top-[79%] h-px bg-[#A98A6C]/45" />}
        <div className="relative z-10 cursor-grab active:cursor-grabbing" style={{ transform: `translate(${wallOffset.x}px, ${wallOffset.y}px) scale(${previewScale / 100})`, touchAction: 'none' }} onPointerDown={(event) => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.parentElement?.setPointerCapture?.(event.pointerId); setDragOrigin({ pointerX: event.clientX, pointerY: event.clientY, x: wallOffset.x, y: wallOffset.y }); }}>
        {presentationFormat === 'only_print' && (
          <div
            className="relative shrink-0 bg-[#FFFDF8] p-[2px] shadow-[0_16px_26px_rgba(47,38,29,.25)]"
            style={{
              width: artWidthPx,
              height: artHeightPx,
              maxWidth: '100%',
            }}
          >
            {imageNode}
          </div>
        )}

        {['print_1_frame', 'art_o_adda_frame_2'].includes(presentationFormat) && (
          <FrameSurface
            width={outerWidthPx}
            height={outerHeightPx}
            thickness={frameThicknessPx}
            color={frameColor}
            label={`One-inch frame in ${frameFinish?.name || 'selected finish'}`}
          >
            {framedContent}
          </FrameSurface>
        )}

        {['margin_2_frame', 'art_o_adda_margin_2_frame_1'].includes(presentationFormat) && (
          <FrameSurface
            width={outerWidthPx}
            height={outerHeightPx}
            thickness={frameThicknessPx}
            color={frameColor}
            label={`One-inch frame with two-inch archival mat in ${frameFinish?.name || 'selected finish'}`}
          >
            {framedContent}
          </FrameSurface>
        )}

        {presentationFormat === 'gallery_wrap' && (
          <div
            className="relative shrink-0"
            style={{
              width: artWidthPx + wrapDepthPx,
              height: artHeightPx + wrapDepthPx,
            }}
          >
            <div
              className="absolute right-0 top-0 h-full"
              style={{
                width: wrapDepthPx,
                background:
                  'linear-gradient(90deg,#C9BDAA 0%,#766D60 100%)',
                transform: 'skewY(0deg)',
                transformOrigin: 'left top',
              }}
            />

            <div
              className="absolute bottom-0 left-0 w-full"
              style={{
                height: wrapDepthPx,
                background:
                  'linear-gradient(180deg,#D6CBB9 0%,#74695B 100%)',
              }}
            />

            <div
              className="relative overflow-hidden bg-[#FFFDF8] shadow-[0_18px_28px_rgba(28,25,21,.30)]"
              style={{
                width: artWidthPx,
                height: artHeightPx,
              }}
            >
              {imageNode}
            </div>
          </div>
        )}

        {['floating_frame', 'gallery_wrap_floating_frame'].includes(presentationFormat) && (
          <FrameSurface
            width={outerWidthPx}
            height={outerHeightPx}
            thickness={frameThicknessPx}
            color={frameColor}
            label={`Canvas floating frame in ${frameFinish?.name || 'selected finish'}`}
          >
            {framedContent}
          </FrameSurface>
        )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[.17em] text-[#8A672E]">
            LIVE GALLERY PRESENTATION
          </p>

          <p className="mt-1 text-xs font-semibold text-[#24332C]">
            {formatName}
            {frameFinish &&
            [
              'print_1_frame',
              'margin_2_frame',
              'floating_frame',
              'gallery_wrap_floating_frame',
            ].includes(presentationFormat)
              ? ` · ${frameFinish.name}`
              : ''}
          </p>
        </div>

        <span className="text-[9px] font-semibold uppercase tracking-wider text-[#756756]">
          Original pixels · true proportions
        </span>
      </div>

      {[
        'print_1_frame',
        'margin_2_frame',
        'art_o_adda_frame_2',
        'art_o_adda_margin_2_frame_1',
        'floating_frame',
        'gallery_wrap_floating_frame',
      ].includes(presentationFormat) && (
        <div className="mt-3">
          <ReferencePhoto frameFinish={frameFinish} />

          <p className="mt-1.5 text-[9px] leading-4 text-[#766756]">
            The Host-uploaded corner photograph is displayed unaltered as
            the exact finish reference. The surround above uses the saved
            finish colour and physical frame proportions configured for the selected presentation; a corner
            photograph alone cannot reproduce every rail and moulding
            profile around all four sides.
          </p>
        </div>
      )}

      <p className="mt-2 text-[10px] leading-5 text-[#766756]">
        Preview updates with your selected substrate, exact size,
        presentation format and Host-approved frame finish. The source
        photograph is never cropped, stretched or filtered.
      </p>
    </section>
  );
}
