'use client';
import { useRef, useState, useEffect } from 'react';
import CleanPaintingImage from './CleanPaintingImage';
import usePaintingSurface from './usePaintingSurface';
import ArtworkProtectionOverlay from './ArtworkProtectionOverlay';

export default function WallStage({ mode, photo, videoRef, image, title, crop, width, height, frame, mat, finish, surface }) {
  const src = usePaintingSurface(image,true);
  const measured = width>0 && height>0;
  const [span,setSpan]=useState('');
  const [angle,setAngle]=useState(0);
  const [zoom,setZoom]=useState(1);
  const [position,setPosition]=useState({x:0,y:0});
  const stage=useRef(null);
  const fingers=useRef(new Map());
  const studio=mode==='studio';
  const inches=studio ? Math.max(96,width*1.6,height*2) : Number(span)>0 ? Number(span) : 96;
  const depth=frame ? 1.25 : surface==='paper' ? .04 : surface==='board' ? .3 : 1.5;
  const unit=n=>100*n/inches+'cqw';
  const clamp=z=>Math.min(4,Math.max(1,z));
  useEffect(()=>{
    const node=stage.current;
    function wheel(event){
      event.preventDefault();
      setZoom(z=>clamp(z*Math.exp(-event.deltaY*.002)));
    }
    node.addEventListener('wheel',wheel,{passive:false});
    return ()=>node.removeEventListener('wheel',wheel);
  },[]);
  function move(event){
    const points=fingers.current;
    const previous=points.get(event.pointerId);
    if(!previous) return;
    const next={x:event.clientX,y:event.clientY};
    points.set(event.pointerId,next);
    if(points.size===2){
      const other=[...points.values()].find(p=>p!==next);
      const distance=p=>Math.hypot(other.x-p.x,other.y-p.y);
      const factor=distance(next)/Math.max(1,distance(previous));
      setZoom(z=>clamp(z*factor));
    }else{
      const {clientWidth:w,clientHeight:h}=stage.current;
      const limit=n=>Math.min(45,Math.max(-45,n));
      setPosition(p=>({x:limit(p.x+100*(next.x-previous.x)/w/zoom),y:limit(p.y+100*(next.y-previous.y)/h/zoom)}));
    }
  }
  return <>
    <div className="flex flex-wrap items-center gap-3 text-xs text-[#2F4239]">
      <strong>{measured ? width+' × '+height+' in' : 'Approximate size'}</strong>
      {studio ? <label>Orbit {angle}° <input type="range" min="-48" max="48" value={angle} onChange={e=>setAngle(+e.target.value)}/></label>
        : measured && <label>Visible wall width (in) <input className="w-20 rounded border p-2" type="number" min="1" value={span} placeholder="Estimate" onChange={e=>{setSpan(e.target.value);setZoom(1)}}/></label>}
      <label>Zoom <input type="range" min="1" max="4" step=".01" value={zoom} onChange={e=>setZoom(+e.target.value)}/></label>
      <button type="button" onClick={()=>{setZoom(1);setAngle(0);setPosition({x:0,y:0})}}>Reset position</button>
    </div>
    {!studio && measured && <p className="text-xs">Face the wall straight on. Enter the width across the full view at 1× to calibrate. Scale is approximate until calibrated. Recalibrate after moving the camera or resizing.</p>}
    <div ref={stage} className="relative h-[min(54dvh,600px)] min-h-[280px] touch-none overflow-hidden rounded-xl bg-stone-300" style={{containerType:'inline-size',perspective:'1100px'}}
      onPointerDown={e=>{
        if(e.button!==0 || fingers.current.size>=2)return;
        e.currentTarget.setPointerCapture(e.pointerId);
        fingers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
      }} onPointerMove={move} onLostPointerCapture={e=>fingers.current.delete(e.pointerId)}>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center" style={{transform:'scale('+zoom+') rotateY('+angle+'deg)',transformStyle:'preserve-3d'}}>
        {studio ? <div className="absolute -inset-x-full -inset-y-1/2" style={{background:'radial-gradient(ellipse at 50% 20%,#fff9,transparent 42%),linear-gradient(#c4b8a8,#efe7da 70%,#baac99 70%,#fff8ea 70.4%,#ede5d8 72%,#82705f 72%,#ceb79d 74%,#efdbc1)',transform:'translateZ(-'+unit(depth)+')'}}/>
          : mode==='camera' ? <video ref={videoRef} muted playsInline className="absolute inset-0 h-full w-full object-cover"/> : <img src={photo} alt="" className="absolute inset-0 h-full w-full object-cover"/>}
        <div style={{position:'relative',left:position.x+'%',top:position.y+'%',flexShrink:0,transformStyle:'preserve-3d',background:'#fffaf0',padding:unit(mat),border:unit(frame)+' solid '+(finish?.color||'#524033'),boxShadow:'3px 6px 9px #2316034a,8px 15px 28px #23160338'}}>
          {studio && [-1,1].map(side=><div key={side} style={{
            position:'absolute',top:unit(-frame),bottom:unit(-frame),width:unit(depth),
            [side<0?'left':'right']:unit(-frame),background:frame ? finish?.color || '#463226' : '#c3ae95',
            transformOrigin:side<0?'left':'right',transform:'rotateY('+(-side*90)+'deg)',
            boxShadow:'inset 0 0 10px #21180566'
          }}/>)}
          <ArtworkProtectionOverlay>
            <CleanPaintingImage className="mounted-piece" surface={surface} cropBox={crop} widthIn={width} heightIn={height} src={src} alt={title} maxWidth={unit(measured?width:28)} maxHeight="10000px"/>
          </ArtworkProtectionOverlay>
        </div>
      </div>
    </div>
  </>;
}
