'use client';
import { useEffect, useRef } from 'react';

export default function Rayna({ fallback }) {
  const ref = useRef(null);
  useEffect(() => {
    let cancelled = false, dispose;
    import('three').then(T => {
      if (cancelled) return;
      const canvas = ref.current;
      const renderer = new T.WebGLRenderer({ canvas, alpha:true, antialias:true });
      renderer.setSize(360,360,false);
      const scene = new T.Scene();
      const camera = new T.OrthographicCamera(-2,2,2,-2,.1,20);
      camera.position.z = 8;
      const light = (color,power,x,y,z) => {
        const lamp = new T.DirectionalLight(color,power);
        lamp.position.set(x,y,z);
        scene.add(lamp);
      };
      scene.add(new T.HemisphereLight(0xfff5ed,0xffdcc2,1.45));
      light(0xfff2dc,2,-3,5,5);
      light(0xffcf80,4,3,3,-3);
      const sphere = new T.SphereGeometry(1,28,20);
      const paints = new Map();
      function part(parent,x,y,z,color,w,h,d) {
        if (color && !paints.has(color)) paints.set(color,new T.MeshStandardMaterial({color,roughness:.56}));
        const node = color ? new T.Mesh(sphere,paints.get(color)) : new T.Group();
        node.position.set(x,y,z);
        if (color) node.scale.set(w,h,d);
        parent.add(node);
        return node;
      }
      const skin='#bc724e', hair='#291821', silk='#08625c', gold='#ffbd46';
      const body=part(scene,.17,0,0);
      part(body,0,-1.76,0,silk,1.06,.99,.6);
      part(body,0,-.78,0,skin,.32,.45,.32);
      for(let i=-8;i<=8;i++) part(body,i*.065,-1.31+i*i*.004,.55,gold,.036,.036,.036);
      const head=part(body,0,.34,0);
      part(head,0,0,-.29,hair,1.03,1.22,.84);
      part(head,.56,.93,-.48,hair,.51,.49,.5);
      part(head,0,0,0,skin,.87,1.02,.83);
      const eyes=[];
      for(const side of [-1,1]){
        part(head,side*.82,-.18,0,skin,.145,.22,.14);
        part(head,side*.88,-.45,.15,gold,.09,.16,.09);
        part(head,side*.49,.77,.34,hair,.62,.29,.45).rotation.z=-side*.55;
        const eye=part(head,side*.342,.02,.75);
        eyes.push(eye);
        part(eye,0,0,0,'#fff6e7',.187,.132,.073);
        part(eye,-side*.02,0,.047,hair,.114,.132,.068);
        part(eye,-.035,.045,.115,'white',.032,.032,.015);
        part(head,side*.35,.25,.733,hair,.19,.034,.044).rotation.z=-side*.14;
      }
      part(head,0,.34,.79,'#9a1428',.052,.052,.033);
      part(head,0,-.18,.808,skin,.092,.098,.085);
      const smile = new T.TubeGeometry(new T.QuadraticBezierCurve3(
        new T.Vector3(-.24,-.36,.73),new T.Vector3(0,-.61,.76),new T.Vector3(.24,-.36,.73)),24,.034,8,false);
      head.add(new T.Mesh(smile,new T.MeshStandardMaterial({color:'#941938'})));
      const arm=part(body,-.78,-1.25,.22);
      part(arm,0,-.36,0,silk,.235,.55,.23);
      const elbow=part(arm,0,-.72,0);
      part(elbow,0,-.4,0,skin,.146,.51,.16);
      const hand=part(elbow,0,-.83,0);
      part(hand,0,0,0,gold,.17,.062,.17);
      part(hand,0,-.24,0,skin,.22,.27,.12);
      for(let i=-1.5;i<=1.5;i++) part(hand,i*.109,-.52+i*i*.038,0,skin,.059,.22,.065).rotation.z=i*.11;
      part(hand,.22,-.26,.03,skin,.08,.19,.09).rotation.z=.63;
      const reduced=matchMedia('(prefers-reduced-motion: reduce)');
      function draw(ms){
        if(document.hidden) return;
        const t=reduced.matches ? 1 : ms*.001;
        const phase=t%5.4;
        const lift=.5-.5*Math.cos(Math.PI*Math.min(1,phase/.68,Math.max(0,2.6-phase)/.68));
        body.position.y=.034*Math.sin(2*t);
        head.rotation.set(.045*Math.sin(t*1.7),.23*Math.sin(1.3*t),.09*Math.sin(t*1.82));
        arm.rotation.z=-.19-1.19*lift;
        elbow.rotation.z=-1.79*lift;
        hand.rotation.z=.39*Math.sin(11*t)*lift;
        const blink=Math.min(1,Math.abs((t+.27*Math.sin(t))%3.6-2.8)*8);
        for(const eye of eyes) eye.scale.y=.06+.94*blink;
        renderer.render(scene,camera);
        canvas.hidden=false;
        canvas.previousElementSibling.hidden=true;
        if(reduced.matches) renderer.setAnimationLoop(null);
      }
      const start=()=>renderer.setAnimationLoop(draw);
      reduced.addEventListener('change',start);
      start();
      dispose=()=>{
        reduced.removeEventListener('change',start);
        renderer.setAnimationLoop(null);
        sphere.dispose();
        smile.dispose();
        scene.traverse(node=>node.material?.dispose());
        renderer.dispose();
      };
    }).catch(()=>{}); // The existing portrait remains visible without WebGL2.
    return ()=>{ cancelled=true; dispose?.(); };
  },[]);
  return <><span className="absolute inset-0" hidden={false}>{fallback}</span><canvas hidden ref={ref} aria-hidden="true" className="pointer-events-none h-full w-full"/></>;
}
