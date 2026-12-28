'use client';

import { useEffect, useRef } from 'react';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

function build(scene) {
  const ink=0x202328, brass=0xdca454, wood=0xa95a29, ivory=0xffefd3;
  const group=parent=>{const g=new T.Group(); parent.add(g); return g;};
  const materials=new Map();
  function mesh(parent,geometry,color,x,y,z) {
    if(!materials.has(color)) materials.set(color,new T.MeshStandardMaterial({
      color, metalness:color===brass || color===ink ? .54 : .06, roughness:color===ink?.32:.48
    }));
    const m=new T.Mesh(geometry,materials.get(color));
    parent.add(m);
    m.position.set(x,y,z);
    return m;
  }
  const box=(p,c,x,y,z,w,h,d,r=.025)=>mesh(p,new RoundedBoxGeometry(w,h,d,2,r),c,x,y,z);
  function disc(p,c,x,y,z,r,h) {
    const m=mesh(p,new T.CylinderGeometry(r,r,h,64),c,x,y,z);
    m.rotation.x=Math.PI/2;
    return m;
  }
  const camera=group(scene);
  box(camera,ink,0,0,0,3.25,1.91,1.05,.21);
  box(camera,0x37383c,-1.24,0,.44,.83,1.94,.85,.23);
  box(camera,ink,.12,1,0,1.32,.68,.98,.16);
  box(camera,0x636368,.12,1.35,0,.75,.07,.66);
  for(const x of [-1.19,1.21]){
    const dial=disc(camera,ink,x,1,0,.33,.22);
    dial.rotation.x=0;
  }
  disc(camera,0xdb4737,1.18,.51,.54,.09,.08);
  const lens=group(camera);
  lens.position.x=.12;
  for(const [z,r,c,h] of [[.63,1,brass,.24],[1,.96,ink,.69],[1.39,.97,brass,.08],[1.51,.98,ink,.18],[1.61,.81,0x596170,.04],[1.65,.76,0x09172a,.05]]){
    disc(lens,c,0,0,z,r,h);
  }
  for(let i=0;i<48;i++){
    const a=i*Math.PI/24;
    box(lens,0x37373b,.96*Math.cos(a),.96*Math.sin(a),1,.045,.078,.54).rotation.z=a;
  }
  for(let i=0;i<9;i++){
    const blade=group(lens);
    blade.rotation.z=i*2*Math.PI/9;
    box(blade,i%2?0x324454:0x263445,.49,.07,1.69,.32,.46,.02).rotation.z=.46;
  }
  const glass=mesh(lens,new T.SphereGeometry(.74,48,32),0x156078,0,0,1.7);
  glass.scale.z=.23;
  Object.assign(glass.material,{transparent:true,opacity:.38,roughness:.1});
  for(const [x,y,r] of [[-.29,.35,.13],[-.1,.46,.045],[.32,-.29,.06]])
    disc(lens,0xbcffff,x,y,1.86,r,.01);

  const palette=group(scene);
  const shape=new T.Shape();
  shape.absellipse(0,0,1.63,1.14,0,2*Math.PI);
  const hole=new T.Path();
  hole.absarc(-.92,-.2,.3,0,2*Math.PI,true);
  shape.holes.push(hole);
  mesh(palette,new T.ExtrudeGeometry(shape,{depth:.12,bevelThickness:.04,bevelSize:.04}),wood,0,0,0);
  [0x922245,0xff5232,0xffbf26,0x168968,0x1751b8,ivory].forEach((c,i)=>{
    const a=.05+i*.6;
    mesh(palette,new T.SphereGeometry(.22,24,16),c,1.25*Math.cos(a),.78*Math.sin(a),.21).scale.set(1.18,.88,.6);
  });
  for(const i of [-1,1]){
    const brush=group(palette);
    brush.rotation.z=-.84+i*.18;
    brush.position.set(.45,-.14,.42+i*.14);
    mesh(brush,new T.CylinderGeometry(.088,.035,3,24),i===1?0x174039:ink,0,0,0);
    mesh(brush,new T.CylinderGeometry(.15,.09,.57,24),brass,0,1.46,0);
    const tuft=mesh(brush,new T.SphereGeometry(.17,24,16),0x703318,0,2,0);
    tuft.scale.y=2.4;
    for(let j=0;j<14;j++){
      const a=j*Math.PI/7;
      mesh(brush,new T.ConeGeometry(.026,.66,6),j%2?wood:0xe1a75e,.14*Math.sin(a),2.06,.14*Math.cos(a)).rotation.z=.21*Math.sin(a);
    }
  }
  const frames=group(scene);
  for(const i of [-1,1]){
    const frame=group(frames);
    frame.position.set(i*1.18,i*.38,i*.29);
    frame.rotation.z=i*-.15;
    box(frame,i===1?ink:brass,0,0,0,2.05,2.48,.22);
    box(frame,ivory,0,0,.12,1.85,2.28,.04);
    box(frame,0x8ba3a8,0,0,.16,1.46,1.83,.05);
    disc(frame,ivory,.33,.47,.2,.23,.02);
    for(let j=0;j<3;j++)
      mesh(frame,new T.ConeGeometry(.48,.95,4),[0x426369,0x254648,0x16292f][j],(j-1)*.32,-.43,.22+j*.03).scale.set(.85,1-j*.15,.08);
  }
  const canvases=group(scene);
  for(const i of [-1,1]){
    const panel=group(canvases);
    panel.position.set(i*1.28,-i*.42,i*.28);
    panel.rotation.z=i*.21;
    box(panel,ivory,0,0,0,2.37,1.98,.26);
    disc(panel,i>0?0xd85a38:0x188f86,-.22,.15,.16,.42,.02);
    disc(panel,brass,.34,-.2,.18,.26,.02);
    for(const side of [-1,1]){
      box(panel,wood,side*1.01,0,.14,.18,1.8,.12);
      box(panel,wood,0,side*.81,.14,1.9,.18,.12);
      for(let j=-2;j<=2;j++) box(panel,ink,j*.4,side*.93,.14,.09,.018,.02);
    }
  }
  return [camera,palette,frames,canvases];
}

export default function StudioShowcase(){
  const ref=useRef(null);
  useEffect(()=>{
    const canvas=ref.current;
    const context=canvas.getContext('webgl2',{alpha:true,antialias:true});
    if(!context) {canvas.hidden=true; return;}
    const renderer=new T.WebGLRenderer({canvas,context,alpha:true,antialias:true});
    renderer.setPixelRatio(Math.min(devicePixelRatio,2));
    const scene=new T.Scene();
    const camera=new T.PerspectiveCamera(36,1,.1,60);
    camera.position.z=16;
    scene.add(new T.HemisphereLight(0xfff7ed,0xffcdab,1.65));
    for(const [x,y,z,c] of [[-4,6,6,0xffe4bf],[4,2,-3,0xffc17e],[3,-2,4,0xd4efff]]){
      const light=new T.DirectionalLight(c,2.6);
      light.position.set(x,y,z);
      scene.add(light);
    }
    const objects=build(scene);
    objects[2].scale.setScalar(.65);
    objects[3].scale.setScalar(.58);
    const anchors=[[2.25,1.42,.4],[-2.27,-1.35,.2],[-2.48,3.15,-1],[2.18,-3.12,-.65]];
    const motion=matchMedia('(prefers-reduced-motion: reduce)');
    const host=canvas.parentElement;
    let frame, pulse=0, time=0, last=0;
    function draw(now){
      const dt=Math.min(.05,(now-last)/1000);
      last=now;
      const paused=motion.matches || document.querySelector('.site-navbar[data-paused="true"]');
      if(!paused) time+=dt;
      const t=time;
      objects.forEach((obj,i)=>{
        const a=i*Math.PI/2+t*.32;
        const [x,y,z]=anchors[i];
        const bounce=Math.sin(t*1.8+i*2);
        obj.position.set(x+.27*Math.cos(a*2),y+.36*bounce+pulse*.34,z+.56*Math.sin(a));
        obj.rotation.set(-.15+.2*Math.sin(a*2),.5*Math.cos(a)+pulse*.36,.19*Math.sin(a*3)+pulse*.16);
      });
      pulse*=Math.exp(-dt*3);
      renderer.render(scene,camera);
      if(!paused) frame=requestAnimationFrame(draw);
    }
    function restart(){cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);}
    function react(){if(!motion.matches) pulse=Math.min(1,pulse+.42);}
    const size=new ResizeObserver(()=>{
      const {clientWidth:w,clientHeight:h}=canvas;
      if(!w || !h) return;
      renderer.setSize(w,h,false);
      camera.aspect=w/h;
      camera.position.z=Math.max(17,17/camera.aspect);
      camera.updateProjectionMatrix();
      restart();
    });
    size.observe(canvas);
    const nav=document.querySelector('.site-navbar');
    const observer=new MutationObserver(restart);
    if(nav) observer.observe(nav,{attributes:true,attributeFilter:['data-paused']});
    host.addEventListener('input',react);
    host.addEventListener('pointerdown',react);
    motion.addEventListener('change',restart);
    return ()=>{
      cancelAnimationFrame(frame);
      size.disconnect();
      observer.disconnect();
      motion.removeEventListener('change',restart);
      host.removeEventListener('input',react);
      host.removeEventListener('pointerdown',react);
      scene.traverse(m=>{m.geometry?.dispose();m.material?.dispose();});
      renderer.dispose();
    };
  },[]);
  return <canvas ref={ref} aria-hidden="true" className="artist-showcase"/>;
}
