'use client';

import { PAINTING_DISPLAY_VERSION } from '@/lib/painting-window';
import { useState } from 'react';
import CleanPaintingImage from './CleanPaintingImage';

const full = {xmin:0,ymin:0,xmax:1000,ymax:1000};

export default function HostIsolation({painting}) {
  const [box,setBox] = useState(painting.clean_crop_box);
  const [draft,setDraft] = useState(null);
  const [pending,setPending] = useState(false);
  const [message,setMessage] = useState('');
  async function save(bounds) {
    setPending(true);
    setMessage('');
    try {
      const response = await fetch('/api/paintings/detect-artwork-box', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({paintingId:painting.id,imageUrl:painting.image_url,retry:!bounds,bounds})
      });
      const result = await response.json();
      if (!response.ok || !result.clean_crop_box) throw new Error(result.error || 'No crop saved.');
      setBox(result.clean_crop_box);
      setDraft(null);
      setMessage('Display updated. Original preserved.');
    } catch (error) {
      setMessage(error.message);
    } finally { setPending(false); }
  }
  return <fieldset disabled={pending} className="mt-3 text-xs">
    <button type="button" className="font-semibold text-clay" onClick={()=>save()}>{pending?'Measuring?':'Isolate artwork'}</button>
    <button type="button" className="ml-3 underline" onClick={()=>setDraft(draft ? null : {...full,...box,points:null,displayVersion:PAINTING_DISPLAY_VERSION,manual:true,version:2})}>{draft?'Cancel':'Re-crop'}</button>
    {draft && <div className="mt-2">
      <div className="relative">
        <img src={painting.image_url} alt="Original" className="w-full"/>
        <div className="absolute border-2 border-white outline outline-1" style={{inset:[draft.ymin,1000-draft.xmax,1000-draft.ymax,draft.xmin].map(v=>v/10+'%').join(' ')}}/>
      </div>
      {Object.entries({xmin:'Left',xmax:'Right',ymin:'Top',ymax:'Bottom'}).map(([key,label])=>
        <label key={key} className="flex gap-2 py-1">{label}
          <input className="min-w-0 flex-1" type="range" min={key.endsWith('min')?0:draft[key[0]+'min']+50}
            max={key.endsWith('max')?1000:draft[key[0]+'max']-50} value={draft[key]}
            onChange={event=>setDraft({...draft,[key]:Number(event.target.value)})}/>
        </label>)}
      <button type="button" onClick={()=>save(draft)}>Save crop</button>
      <button type="button" className="ml-3 underline" onClick={()=>save(full)}>Restore original</button>
    </div>}
    {(draft || message && box) && <CleanPaintingImage src={painting.image_url} cropBox={draft||box} className="hung--flat mt-2" maxHeight="180px"/>}
    <p role="status">{message}</p>
  </fieldset>;
}
