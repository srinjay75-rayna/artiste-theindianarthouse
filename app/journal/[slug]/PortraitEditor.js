import { useEffect, useRef, useState } from 'react';
import { Camera, UserRound } from 'lucide-react';
import { Portrait } from '@/components/JournalPosts';
import DeskAction from './DeskAction';

const center = { x: 0, y: 0, zoom: 1 };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function frame(image, crop) {
  const side = Math.min(image.width, image.height) / crop.zoom;
  const x = clamp(crop.x, (side-image.width)/2, (image.width-side)/2);
  const y = clamp(crop.y, (side-image.height)/2, (image.height-side)/2);
  return { ...crop, x, y, side, left:(image.width-side)/2-x, top:(image.height-side)/2-y };
}

// Export from the original pixels, independently of the on-screen circle size.
async function exportPortrait(image, crop) {
  const canvas = document.createElement('canvas');
  const encode = (type, quality) => new Promise(resolve => canvas.toBlob(resolve, type, quality));
  const maxBytes = 2 * 1024 * 1024;
  let size = Math.max(1, Math.round(crop.side));
  while (size > 0) {
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to prepare this photo. Try a smaller image.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, crop.left, crop.top, crop.side, crop.side, 0, 0, size, size);
    const png = await encode('image/png');
    if (png && png.size <= maxBytes) return png;
    for (const quality of [.98, .94, .9, .85]) {
      const blob = await encode('image/webp', quality);
      if (blob && blob.size <= maxBytes) return blob;
    }
    size = Math.floor(size * .88);
  }
  throw new Error('Unable to prepare this photo. Please choose another.');
}

export function PhotoButton({author, onChoose, disabled}) {
  return <button type="button" aria-label="Change profile photo" disabled={disabled}
    className="relative block rounded-full ring-2 ring-[#d3a55e] ring-offset-2 ring-offset-[#274236]"
    onClick={() => onChoose(null)} onDragOver={e => e.preventDefault()}
    onDrop={e => { e.preventDefault(); if (!disabled) onChoose(e.dataTransfer.files[0]); }}>
    {author.portrait ? <Portrait author={author} large/> :
      <span className="grid h-24 w-24 place-items-center rounded-full bg-[#F6EAD2] text-[#805823]"><UserRound size={50} strokeWidth={1.25}/></span>}
    <span className="absolute -bottom-1 -right-1 grid h-9 w-9 place-items-center rounded-full border-2 border-[#264138] bg-[#efc275] text-[#17392e]"><Camera size={18}/></span>
  </button>;
}

function gesture(points) {
  const [a,b=a] = [...points.values()];
  return { x:(a.x+b.x)/2, y:(a.y+b.y)/2, span:Math.hypot(a.x-b.x,a.y-b.y) };
}

export default function PortraitEditor({ initialFile, onClose, onSave }) {
  const dialog = useRef(null);
  const picker = useRef(null);
  const pointers = useRef(new Map());
  const [file,setFile] = useState(initialFile);
  const [photo,setPhoto] = useState(null);
  const [crop,setCrop] = useState(center);
  const [error,setError] = useState('');
  const [saving,setSaving] = useState(false);

  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  },[]);

  useEffect(() => {
    if (!file) return;
    setPhoto(null);
    setError('');
    setCrop(center);
    if (!['image/jpeg','image/png','image/webp'].includes(file.type)) {
      setError('Choose a JPEG, PNG or WebP image.');
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => setPhoto({ image, url, width:image.naturalWidth, height:image.naturalHeight });
    image.onerror = () => setError('This image could not be opened. Choose another photo.');
    image.src = url;
    return () => {
      image.onload = image.onerror = null;
      URL.revokeObjectURL(url);
    };
  },[file]);

  function move(event) {
    const points = pointers.current;
    if (!points.has(event.pointerId) || saving) return;
    const before = gesture(points);
    points.set(event.pointerId, {x:event.clientX,y:event.clientY});
    const after = gesture(points);
    const bounds = event.currentTarget.getBoundingClientRect();
    setCrop(previous => {
      const zoom = clamp(previous.zoom * (before.span ? after.span/before.span : 1),1,6);
      const scale = frame(photo,previous).side / bounds.width;
      const adjust = scale * (previous.zoom/zoom - 1);
      return frame(photo, { zoom,
        x:previous.x + (after.x-before.x)*scale + (after.x-bounds.left-bounds.width/2)*adjust,
        y:previous.y + (after.y-before.y)*scale + (after.y-bounds.top-bounds.height/2)*adjust,
      });
    });
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      const blob = await exportPortrait(photo.image,frame(photo,crop));
      const fields = new FormData();
      fields.set('portrait',blob,blob.type === 'image/webp' ? 'portrait.webp' : 'portrait.png');
      await onSave(fields);
      onClose();
    } catch (err) {
      setError(err.message || 'Could not save the photo.');
      setSaving(false);
    }
  }

  const view = photo && frame(photo,crop);
  return <dialog ref={dialog} aria-labelledby="portrait-title" onCancel={e => {e.preventDefault(); if (!saving) onClose();}}
    className="m-auto max-h-[94dvh] w-[94vw] max-w-lg overflow-y-auto rounded-3xl border border-[#cfb98f] bg-[#fcf6ea] p-5 text-center text-[#21362d] shadow-2xl backdrop:bg-black/60 sm:p-8"
    onDragOver={e => e.preventDefault()} onDrop={e => {e.preventDefault(); if (!saving && e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]);}}>
    <h2 id="portrait-title" className="font-display text-3xl">Profile photo</h2>
    <p className="my-3 text-sm text-muted">{photo ? 'Drag to position. Pinch or use the slider to zoom.' : 'Drop a photo here or choose one from your device.'}</p>
    <input ref={picker} type="file" name="portrait" hidden accept="image/jpeg,image/png,image/webp"
      onChange={e => {if (e.target.files[0]) setFile(e.target.files[0]); e.target.value='';}}/>
    {photo ? <>
      <div className="relative mx-auto aspect-square w-full max-w-[min(320px,42dvh)] cursor-grab touch-none select-none overflow-hidden rounded-full ring-2 ring-[#c69249] active:cursor-grabbing"
        tabIndex={0} role="group" aria-label="Position photo with arrow keys" onKeyDown={e => {
          if (saving || !e.key.startsWith('Arrow')) return;
          e.preventDefault();
          const step = view.side / 50;
          setCrop(frame(photo,{...crop,x:crop.x+step*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),y:crop.y+step*((e.key==='ArrowDown')-(e.key==='ArrowUp'))}));
        }}
        onPointerDown={e => {
          if (saving) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
        }} onPointerMove={move} onLostPointerCapture={e => pointers.current.delete(e.pointerId)}>
        <img alt="Circular crop preview" draggable={false} src={photo.url} className="pointer-events-none absolute max-w-none"
          style={{width:photo.width/view.side*100+'%',height:photo.height/view.side*100+'%',left:-view.left/view.side*100+'%',top:-view.top/view.side*100+'%'}}/>
      </div>
      <label className="mx-auto my-5 flex max-w-xs items-center gap-3 text-sm">Zoom
        <input className="min-w-0 flex-1 accent-[#265343]" type="range" min="1" max="6" step=".01" disabled={saving}
          value={crop.zoom} onChange={e => setCrop(frame(photo,{...crop,zoom:Number(e.target.value)}))}/>
        {crop.zoom.toFixed(1)}×
      </label>
    </> : <button type="button" aria-label="Select profile photo" onClick={() => picker.current.click()}
      className="mx-auto my-5 grid h-44 w-44 place-items-center rounded-full border-2 border-dashed border-[#b68a49] bg-[#f1e5ce]"><UserRound size={88} strokeWidth={1}/></button>}
    {error && <p role="alert" className="mb-3 text-sm text-red-800">{error}</p>}
    <div className="flex flex-wrap justify-center gap-3">
      <DeskAction disabled={saving} onClick={() => picker.current.click()}>{photo ? 'Change photo' : 'Choose photo'}</DeskAction>
      {photo && <DeskAction disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save photo'}</DeskAction>}
      <DeskAction disabled={saving} onClick={onClose}>Cancel</DeskAction>
    </div>
  </dialog>;
}
