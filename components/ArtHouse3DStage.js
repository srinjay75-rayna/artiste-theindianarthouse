'use client';

import {useEffect, useRef} from 'react';
import {usePathname} from 'next/navigation';
import {paintStage} from '@/lib/art-house-scene';

const stages = new Set();
const input = { px:0, py:0, scroll:0, pulse:0, focus:0 };
let clock = 0;

// All visible stages share one frame clock and one set of passive inputs.
function runStageClock() {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const controls = new AbortController();
  const options = {signal:controls.signal, passive:true, capture:true};
  let frame, last, targetX=0, targetY=0, active=false;
  const paused = () => (reduced.matches && !document.querySelector('.site-navbar[data-play-reduced="true"]')) || document.hidden ||
    !!document.querySelector('.site-navbar[data-paused="true"]');
  function draw(now) {
    const dt = Math.min(.05, (now-(last || now))/1000);
    last = now;
    clock += dt;
    const follow = 1-Math.exp(-dt*6);
    input.px += (targetX-input.px)*follow;
    input.py += (targetY-input.py)*follow;
    input.scroll += (scrollY-input.scroll)*follow;
    input.focus += (Number(active)-input.focus)*follow;
    input.pulse *= Math.exp(-dt*2.7);
    frame = requestAnimationFrame(draw);
    for(const stage of stages) {
      if(!stage.visible || stage.failed) continue;
      try { stage.render(clock,input,now); }
      catch(error) {
        stage.failed=true;
        console.error('Unable to animate art stage',error);
      }
    }
  }
  function restart(){
    cancelAnimationFrame(frame);
    last = 0;
    if(!paused()) frame=requestAnimationFrame(draw);
    else for(const stage of stages) stage.rest();
  }
  function react(event){
    const field=event.target;
    const form=field.closest?.('form');
    const studio=form?.querySelector('[data-art-stage="atelier"]');
    if(event.type==='focusout') { active=false; return; }
    if(!studio) return;
    // No keystrokes, text, field lengths or credentials are read.
    if(event.type==='focusin') active=true;
    input.pulse=event.type==='submit'?1.6:event.type==='input'?1:.68;
  }
  for(const event of ['focusin','focusout','input','submit']) document.addEventListener(event,react,options);
  function point(event){
    targetX=event.clientX/innerWidth*2-1;
    targetY=event.clientY/innerHeight*2-1;
  }
  function release(event){
    if(event.pointerType==='touch') targetX=targetY=0;
  }
  window.addEventListener('pointerdown',point,options);
  window.addEventListener('pointermove',point,options);
  window.addEventListener('pointerup',release,options);
  window.addEventListener('pointercancel',release,options);
  const pauseObserver=new MutationObserver(restart);
  pauseObserver.observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-paused','data-play-reduced']});
  document.addEventListener('visibilitychange',restart,options);
  window.addEventListener('pageshow',restart,options);
  window.addEventListener('focus',restart,options);
  document.addEventListener('resume',restart,options);
  reduced.addEventListener('change',restart,options);
  restart();
  return ()=>{ controls.abort(); pauseObserver.disconnect(); cancelAnimationFrame(frame); };
}

export function GlobalArtMotionLayer(){
  const path=usePathname() || '/';
  const motif=path.includes('photography')?'lens':/^\/(invoice|certificate|journal|verify)/.test(path)?'gilt':path.includes('artist') || path.startsWith('/art-o-adda')?'studio':'leaf';
  useEffect(runStageClock,[]);
  return <>
    <ArtHouse3DStage kind="background" />
    <div className="art-rails" aria-hidden="true" key={path}>
      <ArtHouse3DStage kind="rail-left" motif={motif} />
      <ArtHouse3DStage kind="rail-right" motif={motif} />
    </div>
  </>;
}

export function AtelierScene({paintingOnly=false}) {
  const motif=paintingOnly?'painting':'mixed';
  return <div className="atelier-space">
    <ArtHouse3DStage kind="wing-left" motif={motif} />
    <ArtHouse3DStage kind="atelier" motif={motif} />
    <ArtHouse3DStage kind="wing-right" motif={motif} />
  </div>;
}

export default function ArtHouse3DStage({kind='hero',motif='leaf'}){
  const ref=useRef(null);
  useEffect(()=>{
    const canvas=ref.current;
    const ctx=canvas.getContext('2d');
    if(!ctx) return;
    const host=canvas.parentElement;
    const object=kind==='hero'?host.querySelector('.hero-frame'):kind==='card'?canvas.nextElementSibling:null;
    let width=0,height=0,painted=-Infinity;
    const phase=kind==='rail-right'?4:kind==='card'?Math.random()*5:0;
    const stage={
      visible:false,
      render(t,controls,now){
        if(!width || !height) return;
        const {px,py,scroll}=controls;
        const time=t+phase+scroll*.0008;
        if(object){
          const hero=kind==='hero';
          const tilt=((hero?11:5)*Math.sin(time*1.18)+px*7);
          const pitch=((hero?6:3)*Math.cos(time*1.42)-py*5);
          const lift=(hero?11:4)*Math.sin(time*1.65);
          object.style.transform='perspective(950px) translate3d(0,'+lift+'px,0) rotateX('+pitch+'deg) rotateY('+tilt+'deg)';
          if(hero) object.style.setProperty('--brass-light',(50+44*Math.sin(time*1.5+px))+'%');
        }
        if(now-painted < (kind==='card'?48:28)) return;
        painted=now;
        if(kind.startsWith('rail')) canvas.style.transform='perspective(300px) rotateY('+(24*Math.sin(time+px))+'deg) rotateX('+(2*Math.cos(time))+'deg)';
        paintStage(ctx,kind,width,height,t+phase,controls,motif);
      },
      rest(){
        canvas.style.removeProperty('transform');
        if(object) object.style.removeProperty('transform');
        if(width && height) paintStage(ctx,kind,width,height,phase,{px:0,py:0,scroll:0,pulse:0,focus:0},motif);
      }
    };
    function syncBuffer(){
      stage.failed=false;
      if(!stage.visible) {
        canvas.width=canvas.height=0;
        return;
      }
      const ratio=Math.min(devicePixelRatio||1,kind==='card'||kind==='background'?1:1.65);
      canvas.width=Math.round(width*ratio);
      canvas.height=Math.round(height*ratio);
      ctx.setTransform(ratio,0,0,ratio,0,0);
      stage.rest();
    }
    const resize=new ResizeObserver(([entry])=>{
      width=entry.contentRect.width;
      height=entry.contentRect.height;
      syncBuffer();
    });
    const visibility=new IntersectionObserver(([entry])=>{
      stage.visible=entry.isIntersecting;
      syncBuffer();
    });
    resize.observe(canvas);
    visibility.observe(canvas);
    stages.add(stage);
    return ()=>{ resize.disconnect(); visibility.disconnect(); stages.delete(stage); object?.style.removeProperty('transform'); };
  },[kind,motif]);
  return <canvas ref={ref} data-art-stage={kind} data-motif={motif} aria-hidden="true" />;
}
