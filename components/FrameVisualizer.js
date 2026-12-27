'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Rotate3d, Ruler, X, RotateCcw } from 'lucide-react';
import ArtworkProtectionOverlay from '@/components/ArtworkProtectionOverlay';
import CleanPaintingImage from '@/components/CleanPaintingImage';
import SegmentedToggle from '@/components/SegmentedToggle';
import TrueScaleRoom from '@/components/TrueScaleRoom';

const PRESENTATIONS = {
  only_print: 'Unframed archival print',
  print_1_frame: 'Archival print · Standard frame',
  margin_2_frame: 'Archival print · 2-inch margin + frame',
  art_o_adda_frame_2: 'Original painting · 2-inch frame',
  art_o_adda_margin_2_frame_1: 'Original painting · 2-inch margin + frame',
  gallery_wrap: 'Gallery-wrapped canvas',
  gallery_wrap_floating_frame: 'Gallery-wrapped canvas · Floating frame',
  floating_frame: 'Floating frame',
};

const MUSEUM_INTERIORS = [
  { key: 'limestone', label: 'Sunlit Limestone Gallery', short: 'Limestone Gallery' },
  { key: 'heritage', label: 'Warm Heritage Residence', short: 'Heritage Residence' },
  { key: 'study', label: "Collector's Quiet Study", short: 'Quiet Study' },
];

function ProtectedArtwork({ image, title, frameFinish, framed }) {
  return (
    <div className={`relative ${framed ? 'border-[10px] sm:border-[14px]' : 'border-[3px]'} bg-[#FFFDF8] p-1 shadow-[0_18px_32px_rgba(28,25,21,.28)]`} style={framed ? { borderColor: frameFinish?.color || '#655747' } : undefined}>
      <div className="relative overflow-hidden bg-[#FFFDF8]">
        <ArtworkProtectionOverlay className="max-h-[66vh] max-w-[78vw]" >
          <img src={image} alt={title || 'Artwork'} draggable={false} className="block max-h-[62vh] max-w-[78vw] object-contain select-none" style={{ WebkitTouchCallout: 'none' }} />
        </ArtworkProtectionOverlay>
      </div>
    </div>
  );
}

function RawOriginalArtwork({ cropBox, image, title, widthIn, heightIn, surface = 'canvas', className = '' }) {
  const physicalWidth = Number(widthIn) > 0 ? Number(widthIn) : 12;
  const physicalHeight = Number(heightIn) > 0 ? Number(heightIn) : 16;
  const scale = Math.min(410 / physicalWidth, 255 / physicalHeight);
  const width = Math.max(55, physicalWidth * scale);
  const height = Math.max(55, physicalHeight * scale);
  return (
    <ArtworkProtectionOverlay className={`relative !overflow-visible ${className}`}>
      <CleanPaintingImage cropBox={cropBox} widthIn={widthIn} heightIn={heightIn} src={image} alt={title || 'Original painting'} surface={surface} maxWidth={`${Math.min(width, 410)}px`} maxHeight={`${height}px`} style={{ width: `min(${width}px, 76vw)` }} />
    </ArtworkProtectionOverlay>
  );
}

function MuseumWall({ museum, children }) {
  const backgrounds = {
    limestone: 'linear-gradient(90deg,rgba(255,255,255,.55) 0%,rgba(255,255,255,0) 42%),linear-gradient(180deg,#E8DDCB 0%,#F5EBDD 78%,#D2C2AB 79%,#C8B69E 100%)',
    heritage: 'linear-gradient(90deg,rgba(112,72,43,.08) 0 2%,transparent 2% 98%,rgba(112,72,43,.08) 98%),linear-gradient(180deg,#D9C2A3 0%,#E9D7BB 72%,#B28E68 73%,#997653 100%)',
    study: 'linear-gradient(90deg,rgba(0,0,0,.16) 0 2%,transparent 2% 98%,rgba(0,0,0,.16) 98%),linear-gradient(180deg,#34473F 0%,#40564B 76%,#674C34 77%,#4E3928 100%)',
  };
  return (
    <div className="relative flex min-h-[285px] items-center justify-center overflow-hidden rounded-xl border border-black/10 px-3 py-7 sm:min-h-[340px]" style={{ background: backgrounds[museum] || backgrounds.limestone }}>
      {museum === 'limestone' && <>
        <div className="pointer-events-none absolute -left-5 top-0 h-36 w-32 rotate-[-10deg] bg-white/25 blur-2xl" />
        <div className="pointer-events-none absolute left-5 top-0 h-24 w-14 border-x border-white/35 bg-white/10" />
        <div className="pointer-events-none absolute right-8 top-0 h-full w-px bg-[#9F8B70]/10" />
      </>}
      {museum === 'heritage' && <>
        <div className="pointer-events-none absolute inset-4 rounded-[42%_42%_0_0] border border-[#9B7855]/20" />
        <div className="pointer-events-none absolute inset-x-0 bottom-[21%] h-px bg-[#8E6D4B]/25" />
        <div className="pointer-events-none absolute left-0 top-0 h-full w-7 bg-[#B89672]/10" />
      </>}
      {museum === 'study' && <>
        <div className="pointer-events-none absolute inset-y-0 left-[8%] w-px bg-[#D5B98A]/20" />
        <div className="pointer-events-none absolute inset-y-0 right-[8%] w-px bg-[#D5B98A]/20" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[23%] border-t border-[#B58A5C]/25 bg-[#342A22]/30" />
        <div className="pointer-events-none absolute bottom-[23%] left-[12%] right-[12%] h-px bg-[#D5B98A]/25" />
      </>}
      <div className="relative z-10 flex max-w-full items-center justify-center py-2">{children}</div>
      <div className={`pointer-events-none absolute inset-x-0 bottom-0 h-[6%] ${museum === 'study' ? 'bg-[#2B241F]/45' : museum === 'heritage' ? 'bg-[#8B6B4C]/35' : 'bg-[#B4A18A]/35'}`} />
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
  isOriginalPainting = false,
  cleanCropBox = null,
  // Optional: (fallbackNode) => node. Adds a 3D view beside the wall rooms.
  renderStudio = null,
  surface = 'canvas',
}) {
  const [open, setOpen] = useState(false);
  const [wallMode, setWallMode] = useState('upload');
  const [wallPhotoUrl, setWallPhotoUrl] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [previewScale, setPreviewScale] = useState(100);
  const [wallOffset, setWallOffset] = useState({ x: 0, y: 0 });
  const [dragOrigin, setDragOrigin] = useState(null);
  const [expanded,setExpanded] = useState(false);
  const [museumChoice, setMuseumChoice] = useState(renderStudio ? 'studio3d' : 'limestone');
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const fileInputRef = useRef(null);
  const objectUrlRef = useRef('');
  const cameraGenerationRef = useRef(0);

  const formatName = PRESENTATIONS[presentationFormat] || PRESENTATIONS.only_print;
  const dimensions = customWidth && customHeight ? `${Number(customWidth)} × ${Number(customHeight)} in` : sizeLabel;
  const canShowScale = isOriginalPainting && Number(customWidth) > 0 && Number(customHeight) > 0;
  const framed = !['only_print', 'gallery_wrap'].includes(presentationFormat);
  const selectedMuseum = MUSEUM_INTERIORS.find((item) => item.key === museumChoice) || MUSEUM_INTERIORS[0];

  function stopCamera() {
    cameraGenerationRef.current += 1;
    const stream = streamRef.current;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraActive(false);
  }

  function clearWallPhoto() {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = '';
    setWallPhotoUrl('');
  }

  function closePreview() {
    stopCamera();
    setOpen(false);
    setCameraError('');
    setDragOrigin(null);
  }

  async function startCamera() {
    setCameraError('');
    clearWallPhoto();
    stopCamera();
    const cameraRequest = cameraGenerationRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera preview is not supported in this browser. Please upload a wall photo instead.');
      return;
    }
    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      } catch (preferredError) {
        // Some desktop and older mobile browsers reject facingMode constraints.
        if (cameraGenerationRef.current !== cameraRequest) return;
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (cameraGenerationRef.current !== cameraRequest) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      setWallMode('camera');
      setCameraActive(true);
    } catch (error) {
      if (cameraGenerationRef.current !== cameraRequest) return;
      stopCamera();
      setCameraError(error?.name === 'NotAllowedError' || error?.name === 'SecurityError'
        ? 'Camera permission was not granted. Allow camera access in your browser settings, or upload a wall photo.'
        : error?.name === 'NotFoundError'
          ? 'No camera was found on this device. Please upload a wall photo.'
          : (error?.message || 'The camera could not be started. Please upload a wall photo.'));
    }
  }

  useEffect(() => {
    if (wallMode !== 'camera' || !cameraActive) return;
    const stream = streamRef.current;
    const video = videoRef.current;
    if (!stream || !video) return;
    video.srcObject = stream;
    video.play().catch(() => {
      setCameraError('The camera opened but could not start playback. Check browser camera permissions and try again.');
    });
  }, [wallMode, cameraActive]);

  function chooseWallPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setCameraError('Choose an image file for your wall photo.');
      return;
    }
    stopCamera();
    clearWallPhoto();
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setWallPhotoUrl(url);
    setWallMode('photo');
    setCameraError('');
  }

  useEffect(() => {
    if (!open && !expanded) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event) => { if (event.key === 'Escape' && !event.repeat) { if (open) closePreview(); else setExpanded(false); } };
    window.addEventListener('keydown', onKeyDown,true);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKeyDown,true);
    };
  }, [open,expanded]);

  useEffect(() => () => {
    cameraGenerationRef.current += 1;
    const stream = streamRef.current;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
  }, []);

  if (!image) return null;

  const artworkDisplay = isOriginalPainting
    ? <RawOriginalArtwork cropBox={cleanCropBox} image={image} title={title} surface={surface} widthIn={customWidth} heightIn={customHeight} />
    : <ProtectedArtwork image={image} title={title} frameFinish={frameFinish} framed={framed} />;

  const wallRoom = isOriginalPainting ? (
    <MuseumWall museum={selectedMuseum.key}>
      <div className="text-center">
        {artworkDisplay}
        <p className={`mt-3 text-[9px] font-semibold uppercase tracking-[.16em] ${selectedMuseum.key === 'study' ? 'text-[#EEE1CC]' : 'text-[#6E604E]'}`}>{selectedMuseum.short}</p>
      </div>
    </MuseumWall>
  ) : null;

  return (
    <section className="mt-4 rounded-2xl border border-[#D8C7AA] bg-[#F5EDDF] p-3 sm:p-4" aria-label="View artwork on your wall">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8A672E]">{isOriginalPainting ? 'See it before you own it' : `Artwork preview · ${substrateLabel || `Grade ${grade}`}`}</p>
          {dimensions && <p className="mt-1 font-display text-sm text-[#231F1E]">{dimensions}</p>}
        </div>
        <span className="text-right text-[9px] font-semibold uppercase tracking-wider text-[#526057]">{!isOriginalPainting ? formatName : museumChoice === 'studio3d' ? 'Drag to turn it' : canShowScale ? 'Drawn to scale' : 'The real painting, unretouched'}</span>
      </div>

      {isOriginalPainting ? (
        <>
          <div data-stage-expanded={expanded || undefined} className={expanded ? 'fixed inset-0 z-[115] grid place-items-center bg-black/75 p-2 md:p-5' : ''}
            onClick={event=>{if (expanded && event.target===event.currentTarget) setExpanded(false);}}>
          <div className={expanded ? 'w-full max-w-[1680px] max-h-[95dvh] overflow-auto rounded-2xl bg-[#F5EDDF] p-4' : ''}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="eyebrow">Viewing room &middot; Wall mood</p>
            <button type="button" className="rounded-full border border-[#B88746] px-4 py-2 text-xs font-semibold" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded ? 'Close Full Stage' : 'Expand Full Stage'}</button>
          </div>
          <SegmentedToggle
            as="choice"
            layout="grid"
            className="mb-3"
            label="Viewing room"
            value={museumChoice}
            onChange={setMuseumChoice}
            options={[
              ...(renderStudio ? [{ value: 'studio3d', label: '3D Touch & Rotate', icon: Rotate3d }] : []),
              ...(canShowScale ? [{ value: 'scale', label: 'True Size', icon: Ruler }] : []),
              ...MUSEUM_INTERIORS.map((interior) => ({ value: interior.key, label: interior.short })),
            ]}
          />
          <div key={museumChoice} className="room-arrival">
          {museumChoice === 'studio3d' && renderStudio ? renderStudio(wallRoom)
            : canShowScale && museumChoice !== 'studio3d' ? <TrueScaleRoom mood={museumChoice} cropBox={cleanCropBox} image={image} title={title || 'This painting'} widthIn={Number(customWidth)} heightIn={Number(customHeight)} surface={surface} />
              : wallRoom}
          </div></div></div>
        </>
      ) : (
        <div className="flex min-h-[220px] items-center justify-center overflow-hidden rounded-xl bg-[#FFFCF6] p-3 sm:min-h-[280px] sm:p-5">
          {artworkDisplay}
        </div>
      )}

      <button
        type="button"
        onClick={() => { setOpen(true); setCameraError(''); }}
        className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-[#B88746] bg-[#2F4239] px-5 py-3 text-[11px] font-bold uppercase tracking-[.14em] text-white shadow-[0_8px_18px_rgba(47,66,57,.16)] transition hover:bg-[#24362E] focus:outline-none focus:ring-2 focus:ring-[#B88746] focus:ring-offset-2 sm:w-auto"
      >
        <ImagePlus size={16} /> + View on Your Wall
      </button>
      <p className="mt-2 text-[10px] leading-5 text-[#766756]">{isOriginalPainting ? 'The same isolated, unaltered artwork is used in each room view. Upload a room photo or use the live camera to place it on your wall.' : 'Upload a room photo or use your device camera to position this artwork on your wall.'}</p>

      {open && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-[#171412]/80 p-2 backdrop-blur-sm sm:p-5" role="dialog" aria-modal="true" data-wall-preview="" aria-label="View artwork on your wall" onMouseDown={(event) => { if (event.target === event.currentTarget) closePreview(); }}>
          <section className="flex max-h-[96dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] shadow-2xl">
            <header className="flex items-start justify-between gap-3 border-b border-[#D5C5AA] px-4 py-4 sm:px-6">
              <div>
                <p className="text-[9px] font-bold uppercase tracking-[.18em] text-[#8A672E]">Artiste™ · Collector preview</p>
                <h3 className="mt-1 font-display text-2xl text-[#231F1E]">View on Your Wall</h3>
                <p className="mt-1 text-[10px] text-[#766756]">Move the artwork with touch or mouse. Adjust its scale below.</p>
              </div>
              <button type="button" onClick={closePreview} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#D5C5AA] bg-white/80 text-[#3E4038]" aria-label="Close wall preview"><X size={18}/></button>
            </header>

            <div className="grid min-h-0 gap-3 overflow-y-auto p-3 sm:p-5">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#B88746] bg-white px-4 py-3 text-center text-[10px] font-bold uppercase tracking-[.12em] text-[#76552E] transition hover:bg-[#F6ECDD]">
                  <ImagePlus size={16}/> Upload Wall Photo
                  <input ref={fileInputRef} type="file" accept="image/*" onChange={chooseWallPhoto} className="sr-only" />
                </label>
                <button type="button" onClick={startCamera} className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border px-4 py-3 text-[10px] font-bold uppercase tracking-[.12em] transition ${wallMode === 'camera' && cameraActive ? 'border-[#2F4239] bg-[#2F4239] text-white' : 'border-[#D5C5AA] bg-white text-[#526057] hover:bg-[#F6ECDD]'}`}><Camera size={16}/> Live Camera</button>
              </div>
              {cameraError && <p role="alert" className="rounded-xl bg-[#F8E9E4] px-3 py-2 text-xs leading-5 text-[#7B3E34]">{cameraError}</p>}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D8C7AA] bg-white/80 p-3">
                <label className="min-w-0 flex-1 text-[10px] font-bold uppercase tracking-wider text-[#526057]">Artwork scale · {previewScale}%<input className="mt-2 block w-full accent-[#8A672E]" type="range" min="50" max="150" step="1" value={previewScale} onChange={(event) => setPreviewScale(Number(event.target.value))}/></label>
                <button type="button" onClick={() => setWallOffset({ x: 0, y: 0 })} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[#D8C7AA] px-3 py-2 text-[9px] font-bold uppercase tracking-wider text-[#526057]"><RotateCcw size={13}/> Reset position</button>
                {wallPhotoUrl && <button type="button" onClick={() => { clearWallPhoto(); setWallMode('upload'); }} className="min-h-10 rounded-full px-2 py-2 text-[9px] font-bold uppercase tracking-wider text-[#7B3E34]">Remove photo</button>}
              </div>
              <div
                className="relative flex min-h-[300px] touch-pan-y items-center justify-center overflow-hidden rounded-2xl border border-[#D8C7AA] bg-[#E9E0D4] sm:min-h-[420px]"
                onPointerMove={(event) => { if (dragOrigin) setWallOffset({ x: dragOrigin.x + event.clientX - dragOrigin.pointerX, y: dragOrigin.y + event.clientY - dragOrigin.pointerY }); }}
                onPointerUp={() => setDragOrigin(null)}
                onPointerCancel={() => setDragOrigin(null)}
                style={{ background: wallMode === 'photo' && wallPhotoUrl ? `center / cover no-repeat url("${wallPhotoUrl}")` : wallMode === 'camera' ? '#272522' : 'linear-gradient(180deg,#E9E0D4 0%,#F1E8DC 78%,#D5C5B2 79%,#D0BCA6 100%)' }}
              >
                {wallMode === 'camera' && <video ref={videoRef} muted playsInline className="pointer-events-none absolute inset-0 h-full w-full object-cover" />}
                {wallMode === 'studio' && <div className="pointer-events-none absolute inset-x-0 top-[79%] h-px bg-[#A98A6C]/45"/>}
                <div className="relative z-10 cursor-grab active:cursor-grabbing" style={{ transform: `translate(${wallOffset.x}px, ${wallOffset.y}px) scale(${previewScale / 100})`, touchAction: 'none' }} onPointerDown={(event) => { if (event.button !== 0 && event.pointerType !== 'touch') return; event.preventDefault(); event.currentTarget.parentElement?.setPointerCapture?.(event.pointerId); setDragOrigin({ pointerX: event.clientX, pointerY: event.clientY, x: wallOffset.x, y: wallOffset.y }); }}>
                  {isOriginalPainting
                    ? <RawOriginalArtwork cropBox={cleanCropBox} image={image} title={title} surface={surface} widthIn={customWidth} heightIn={customHeight}/>
                    : <ProtectedArtwork image={image} title={title} frameFinish={frameFinish} framed={framed}/>}
                </div>
              </div>
            </div>
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D5C5AA] bg-white/50 px-4 py-3 sm:px-6">
              <p className="text-[10px] leading-5 text-[#766756]">{isOriginalPainting ? 'Preview only · Raw painting pixels are unchanged; no artificial frame is added.' : 'Preview only · Artwork proportions and selected frame finish are preserved.'}</p>
              <button type="button" onClick={closePreview} className="min-h-11 rounded-full bg-[#2F4239] px-6 py-3 text-[10px] font-bold uppercase tracking-[.14em] text-white">Close Preview</button>
            </footer>
          </section>
        </div>
      )}
    </section>
  );
}
