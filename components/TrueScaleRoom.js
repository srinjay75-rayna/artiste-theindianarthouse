'use client';

import { useCallback, useState } from 'react';
import CleanPaintingImage from '@/components/CleanPaintingImage';

const FIGURE = 66; // inches: a person 5 ft 6 in tall
const SOFA = { width: 84, height: 33 };

/** The painting on a wall with a sofa and a person, all drawn to one scale. */
export default function TrueScaleRoom({ mood, cropBox, image, title, widthIn, heightIn, surface = 'canvas' }) {
  const [wide,setWide] = useState(false);
  const [artworkAspect, setArtworkAspect] = useState(0);
  const onAspectChange = useCallback((ratio) => setArtworkAspect(ratio), []);
  const canShowRoom = artworkAspect > 0 && Math.abs(Math.log(artworkAspect / (widthIn / heightIn))) < 0.06;
  const zoom = mood === 'scale' || wide ? 1 : Math.max(1,Math.min(3.2,48/Math.max(widthIn,heightIn)));
  const roomHeight = Math.max(100, heightIn + 50);
  const roomWidth = Math.max(132, widthIn + 70);
  const across = (inches) => `${(inches / roomWidth) * 100}%`;
  const up = (inches) => `${(inches / roomHeight) * 100}%`;
  const floor = 9;
  const paintingBottom = Math.max(SOFA.height + 7, 58 - heightIn / 2);
  const centre = Math.max(widthIn / 2 + 8, roomWidth * 0.43);
  const feet = (inches) => `${Math.floor(inches / 12)} ft${Math.round(inches % 12) ? ` ${Math.round(inches % 12)} in` : ''}`;

  return (
    <figure className="m-0">
      {canShowRoom && mood !== 'scale' && <button type="button" className="mb-2 rounded-full border border-[#B88746] px-3 py-2 text-xs" onClick={()=>setWide(!wide)}>{wide ? 'Closer view' : 'Whole room'}</button>}
      <div className="relative overflow-hidden rounded-2xl" aria-hidden={!canShowRoom} style={{aspectRatio:roomWidth/(roomHeight+floor), display: canShowRoom ? undefined : 'none'}}>
      <div className="absolute" style={{width:zoom*100+'%',left:(1-zoom)*centre/roomWidth*100+'%',bottom:(1-zoom)*(paintingBottom+heightIn/2+floor)/(roomHeight+floor)*100+'%'}}>
      <div className="scale-room" data-mood={mood} style={{ aspectRatio: `${roomWidth} / ${roomHeight + floor}` }} role="img" aria-label={`${title} shown to scale: ${widthIn} by ${heightIn} inches, beside a 7 foot sofa and a person 5 feet 6 inches tall`}>
        <div className="scale-floor" style={{ height: `${(floor / (roomHeight + floor)) * 100}%` }} />
        <div className="absolute inset-x-0 top-0" style={{ bottom: `${(floor / (roomHeight + floor)) * 100}%` }}>
          <div className="absolute grid place-items-center" style={{ containerType: "size", left: across(centre - widthIn / 2), width: across(widthIn), bottom: up(paintingBottom), height: up(heightIn) }}>
            <CleanPaintingImage cropBox={cropBox} widthIn={widthIn} heightIn={heightIn} src={image} alt="" surface={surface} maxWidth="100%" maxHeight="100cqh" style={{ width: "100%" }} className="hung--flat" loading="eager" onAspectChange={onAspectChange} />
          </div>
          <svg className="absolute" viewBox="0 0 168 66" preserveAspectRatio="none" aria-hidden="true" style={{ left: across(centre - SOFA.width / 2), width: across(SOFA.width), bottom: '-1%', height: up(SOFA.height) }}>
            <rect x="14" y="2" width="140" height="42" rx="9" fill="#6E7F72" /><path d="M84 6v36" stroke="#5E6F62" strokeWidth="1.5" />
            <rect x="18" y="32" width="65" height="18" rx="5" fill="#7E8F81" /><rect x="85" y="32" width="65" height="18" rx="5" fill="#7E8F81" />
            <rect x="0" y="20" width="21" height="38" rx="8" fill="#64756A" /><rect x="147" y="20" width="21" height="38" rx="8" fill="#64756A" />
            <rect x="8" y="48" width="152" height="11" rx="4" fill="#5E6F62" /><path d="M14 58v8M154 58v8" stroke="#4A3A28" strokeWidth="5" />
          </svg>
          <svg className="absolute" viewBox="0 0 40 132" aria-hidden="true" style={{ right: across(9), width: across(20), bottom: '-2%', height: up(FIGURE) }} preserveAspectRatio="xMidYMax meet">
            <g fill="#8B7A64" opacity=".62"><circle cx="20" cy="10" r="8.5" /><path d="M9 26c3-5 19-5 22 0l4 34c.4 4-4 5-5 1l-3-22-1 34-1 55c0 4-6 4-6 0l-1-48-1 48c0 4-6 4-6 0l-1-55-1-34-3 22c-1 4-5 3-5-1z" /></g>
          </svg>
        </div>
      </div>
      </div></div>
      {canShowRoom
        ? <figcaption className="mt-2 text-[13px] leading-5 text-[#5C5A50]">{title} at its real size, <b className="font-semibold text-[#18221D]">{widthIn} × {heightIn} in</b> ({feet(widthIn)} × {feet(heightIn)}), beside a 7 ft sofa and a person 5 ft 6 in tall.</figcaption>
        : <figcaption className="rounded-xl bg-[#F3EBDE] p-4 text-sm text-[#5C5A50]" role="status">{artworkAspect ? 'The studio needs to confirm the artwork’s proportions before a to-scale room view is available.' : 'Preparing the to-scale room view…'}</figcaption>}
    </figure>
  );
}
