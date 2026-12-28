'use client';

import { useEffect, useRef } from 'react';

// One reusable sphere mesh. Each part has its own scale, roll and pivot.
export default function StudioFigure({ animal, role }) {
  const ref = useRef(null);
  useEffect(() => {
    const gl = ref.current.getContext('webgl', { alpha: true, antialias: true });
    if (!gl) { ref.current.hidden = true; return; }
    const program = gl.createProgram();
    function shader(type, source) {
      const part = gl.createShader(type);
      gl.shaderSource(part, source);
      gl.compileShader(part);
      gl.attachShader(program, part);
      gl.deleteShader(part);
    }
    shader(gl.VERTEX_SHADER, `
      attribute vec3 unit;
      uniform vec3 center, radii;
      uniform float roll, yaw;
      varying vec3 normal;
      mat2 turn(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
      void main() {
        vec3 p = unit*radii;
        vec3 n = unit/radii;
        p.xy = turn(roll)*p.xy;
        n.xy = turn(roll)*n.xy;
        p += center;
        p.xz = turn(yaw)*p.xz;
        n.xz = turn(yaw)*n.xz;
        normal = normalize(n);
        gl_Position = vec4(p.xy/63.,-p.z/92.,1.-p.z/320.);
      }`);
    shader(gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec3 normal;
      uniform vec3 pigment;
      void main(){
        vec3 n=normalize(normal);
        float key=dot(n,normalize(vec3(-.55,.8,1.)));
        float gloss=pow(max(0.,dot(n,normalize(vec3(-.3,.4,1.)))),36.);
        float rim=pow(1.-max(0.,n.z),3.);
        gl_FragColor=vec4(pigment*(.58+.52*key)+vec3(1.,.82,.52)*(.16*gloss+.23*rim),1.);
      }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      ref.current.hidden = true;
      return;
    }
    gl.useProgram(program);
    gl.enable(gl.DEPTH_TEST);
    const vertices = [];
    for (let i=0;i<20;i++) for (let j=0;j<=32;j++) {
      for (const row of [i,i+1]) {
        const u=j*Math.PI/16, v=row*Math.PI/20;
        vertices.push(Math.cos(u)*Math.sin(v), Math.cos(v), Math.sin(u)*Math.sin(v));
      }
    }
    const buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
    const unit=gl.getAttribLocation(program,'unit');
    gl.enableVertexAttribArray(unit);
    gl.vertexAttribPointer(unit,3,gl.FLOAT,false,0,0);
    const uniform=name=>gl.getUniformLocation(program,name);
    const center=uniform('center'), radii=uniform('radii'), pigment=uniform('pigment');
    const roll=uniform('roll'), yaw=uniform('yaw');
    function oval(color,x,y,z,w,h,d,angle=0) {
      gl.uniform3f(center,x,y,z);
      gl.uniform3f(radii,w,h,d);
      gl.uniform1f(roll,angle);
      gl.uniform3f(pigment,(color>>16)/255,((color>>8)&255)/255,(color&255)/255);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,vertices.length/3);
    }
    const cat=animal==='cat', owl=animal==='owl';
    const fur=cat?0xb59f92:owl?0x985432:0xe57b32;
    const cloth=role==='host'?0x243753:['mentor','collective'].includes(role)?0x923743:0x186052;
    const gold=0xfbc569, cream=0xffebc9, ink=0x251825;
    let frame;
    const start=performance.now();
    const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
    function draw(now) {
      const t=still?1:(now-start)/1000;
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniform1f(yaw,.14*Math.sin(t*3));
      oval(cloth,-5,-34,0,23,24,16);
      oval(cream,-5,-23,12,9,12,5);
      for (const sign of [-1,1]) {
        oval(gold,-5+sign*5,-23,18,6,4,3,sign*.26);
        oval(cloth,-5+sign*12,-30,13,4,13,3,-sign*.55);
      }
      for (const y of [-37,-45]) oval(gold,-5,y,15,2,2,2);
      oval(cloth,-27,-35,4,8,16,9,.38);
      oval(fur,-32,-36,15,8,8,7);
      if(cat) {
        oval(0xad622b,-36,-25,13,1.8,26,2,.22);
        oval(gold,-41,-4,13,3,6,3,.22);
        oval(0x298cb6,-43,4,13,4,8,4,.22);
      }
      const y=10+1.6*Math.sin(4*t);
      for(const sign of [-1,1]) {
        oval(fur,-5+sign*20,y+16,0,8,16,7,-sign*.36);
        oval(0xec977e,-5+sign*20,y+17,5,5,10,4,-sign*.36);
      }
      oval(fur,-5,y,0,28,25,22);
      const blink=Math.abs(Math.sin(t*1.9))<.085;
      for(const sign of [-1,1]) {
        const x=-5+sign*11;
        if(owl) oval(cream,x,y+2,17,11,11,5);
        oval(ink,x,y+2,21,5,blink?.7:6,4);
        if(!blink) oval(0xffffff,x-1,y+4,25,1.5,1.5,1);
        oval(ink,x,y+11,19,4,1,1,sign*.16);
        if(!owl) oval(cream,-5+sign*6,y-8,19,10,8,6);
        if(cat) for(const offset of [-1,1]) oval(ink,-5+sign*17,y-8+offset*2,23,7,.42,.5,sign*offset*.15);
      }
      oval(owl?gold:ink,-5,y-5,25,4,owl?6:3,3);
      oval(cloth,-5,y+24,1,22,10,19,-.17);
      oval(cloth,-5,y+20,14,19,3,cat?5:13,-.12);
      oval(gold,-5,y+26,18,3,3,2);
      if(cat) oval(cloth,-10,y+34,1,3,4,3);
      const a=.45+.37*Math.sin(t*9);
      const x=23+24*Math.sin(a), hand=-32+24*Math.cos(a);
      oval(cloth,19,-34,3,12,9,9);
      oval(cloth,(23+x)/2,(-32+hand)/2,9,7,16,8,-a);
      oval(gold,x-4*Math.sin(a),hand-4*Math.cos(a),11,8,3,8,-a);
      oval(fur,x,hand,15,9,9,7);
      for(const i of [-1,0,1]) oval(fur,x+i*5,hand+7-Math.abs(i),16,3.5,5,4,-i*.32);
      oval(cream,x,hand,21,5,4,2);
      if(!still && t<5.35) frame=requestAnimationFrame(draw);
    }
    frame=requestAnimationFrame(draw);
    return ()=>{cancelAnimationFrame(frame); gl.deleteBuffer(buffer); gl.deleteProgram(program);};
  },[animal,role]);
  return <canvas ref={ref} width="384" height="384" aria-hidden="true" />;
}
