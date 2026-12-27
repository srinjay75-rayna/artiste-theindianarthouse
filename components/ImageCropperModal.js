"use client";
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

const SIZE = 300;

export default function ImageCropperModal({ file, shape = 'square', title = 'Adjust image crop', initialZoom = 1, maxZoom = 3.5, onCancel, onSave }) {
  const [source, setSource] = useState('');
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(initialZoom);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const dragRef = useRef(null);
  const imageRef = useRef(null);
  const cropRef = useRef(null);

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setSource(url);
    setImageSize({ width: 0, height: 0 });
    setZoom(initialZoom);
    setPan({ x: 0, y: 0 });
    return () => URL.revokeObjectURL(url);
  }, [file, initialZoom]);

  const baseScale = imageSize.width && imageSize.height ? Math.max(SIZE / imageSize.width, SIZE / imageSize.height) : 1;
  const renderedWidth = imageSize.width * baseScale * zoom;
  const renderedHeight = imageSize.height * baseScale * zoom;

  useEffect(() => {
    if (!file) return;
    const dismiss = event => { if (event.key === 'Escape') onCancel?.(); };
    window.addEventListener('keydown',dismiss,true);
    return () => window.removeEventListener('keydown',dismiss,true);
  }, [file,onCancel]);

  function pointerDown(event) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
  }
  function pointerMove(event) {
    if (!dragRef.current) return;
    const dx = event.clientX - dragRef.current.x;
    const dy = event.clientY - dragRef.current.y;
    const halfX = Math.max(0, (renderedWidth - SIZE) / 2);
    const halfY = Math.max(0, (renderedHeight - SIZE) / 2);
    setPan({
      x: Math.max(-halfX, Math.min(halfX, dragRef.current.panX + dx)),
      y: Math.max(-halfY, Math.min(halfY, dragRef.current.panY + dy)),
    });
  }
  function pointerUp() { dragRef.current = null; }

  async function saveCrop() {
    const image = imageRef.current;
    if (!image || !image.naturalWidth || saving) return;
    setSaving(true);
    try {
      const output = 1024;
      const canvas = document.createElement('canvas');
      canvas.width = output;
      canvas.height = output;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Your browser could not prepare the cropped image.');
      const outputScale = output / SIZE;
      context.translate(output / 2 + pan.x * outputScale, output / 2 + pan.y * outputScale);
      context.scale(baseScale * zoom * outputScale, baseScale * zoom * outputScale);
      context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Your browser could not export the cropped image.');
      const stem = String(file?.name || 'creator-image').replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').slice(0, 60);
      await onSave(new File([blob], `${stem}-crop.png`, { type: 'image/png' }));
    } finally {
      setSaving(false);
    }
  }

  if (!file) return null;
  return <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/65 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel?.(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="image-crop-title" className="w-full max-w-lg rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-5 shadow-2xl sm:p-7">
      <div className="flex items-start justify-between gap-3"><div><p className="eyebrow">Precision image crop</p><h2 id="image-crop-title" className="mt-1 font-display text-2xl">{title}</h2><p className="mt-1 text-xs leading-5 text-muted">Drag to reposition, then use the zoom control to frame the exact detail.</p></div><button type="button" onClick={onCancel} className="rounded-full p-2 hover:bg-[#eee3d4]" aria-label="Close cropper"><X size={18}/></button></div>
      <div className="mt-5 flex justify-center">
        <div ref={cropRef} className={`relative overflow-hidden border border-[#C69249] bg-[#e8ded1] shadow-inner ${shape === 'circle' ? 'rounded-full' : 'rounded-xl'}`} style={{ width: SIZE, height: SIZE, maxWidth: '100%', touchAction: 'none' }} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
          {source && <img ref={imageRef} src={source} alt="Crop preview" draggable="false" onLoad={(event) => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={{ position: 'absolute', width: renderedWidth, height: renderedHeight, maxWidth: 'none', left: `calc(50% - ${renderedWidth / 2}px + ${pan.x}px)`, top: `calc(50% - ${renderedHeight / 2}px + ${pan.y}px)`, userSelect: 'none', pointerEvents: 'none' }} />}
          <div className={`pointer-events-none absolute inset-0 ${shape === 'circle' ? 'rounded-full ring-[999px] ring-black/25' : 'rounded-xl border border-white/60'}`} />
        </div>
      </div>
      <label className="mt-5 block text-xs font-semibold text-[#5f5449]">Zoom <span className="float-right tabular-nums">{zoom.toFixed(1)}×</span><input aria-label="Image zoom" type="range" min="1" max={maxZoom} step="0.05" value={zoom} onChange={(event) => { setZoom(Number(event.target.value)); setPan({ x: 0, y: 0 }); }} className="mt-3 w-full accent-[#C69249]" /></label>
      <div className="mt-5 flex gap-2"><button type="button" onClick={onCancel} className="btn-secondary flex-1">Cancel</button><button type="button" onClick={saveCrop} disabled={!imageSize.width || saving} className="btn-primary flex-1">{saving ? <><span className="inline-spinner" aria-hidden="true"/> Preparing…</> : 'Save Crop'}</button></div>
    </section>
  </div>;
}
