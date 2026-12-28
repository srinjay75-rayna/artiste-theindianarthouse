'use client';

import { useEffect, useRef } from 'react';

// Landmarks are in the original transparent portrait's 1024px coordinate system.
function drawLids(ctx, portrait, amount) {
  ctx.drawImage(portrait, 0, 0);
  if (!amount) return;
  for (const right of [false, true]) {
    ctx.save();
    if (right) {
      ctx.translate(1026, 1);
      ctx.scale(-1, 1);
    }
    // The lash line travels from the upper arch to the lower lid.
    const lid = new Path2D();
    lid.moveTo(414, 308);
    lid.bezierCurveTo(428, 285 + 52 * amount, 465, 281 + 52 * amount, 481, 322);
    const cover = new Path2D(lid);
    cover.bezierCurveTo(475, 272, 425, 268, 414, 308);
    cover.closePath();
    ctx.save();
    ctx.clip(cover);
    ctx.globalAlpha = Math.min(1, amount * 5);
    // Extend the original skin immediately above each eye over the iris.
    if (right) {
      ctx.translate(1026, -1);
      ctx.scale(-1, 1);
    }
    const x = right ? 543 : 411;
    ctx.drawImage(portrait, x, 279, 74, 6, x, 279, 74, 53);
    ctx.restore();
    ctx.strokeStyle = '#38201b';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.stroke(lid);
    ctx.restore();
  }
}

function mountPortrait(T, canvas, portrait) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setSize(512, 512, false);
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(0, 1024, 0, -1024, 1, 2000);
  camera.position.z = 1000;

  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = 1024;
  const ctx = atlas.getContext('2d');
  const texture = new T.CanvasTexture(atlas);
  texture.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const geometry = new T.PlaneGeometry(1024, 1024, 160, 160);
  const positions = geometry.attributes.position;
  const smooth = T.MathUtils.smoothstep;

  // Place the wrist joint in the transparent gap between the hair and thumb.
  // The shoulder stays fixed while the hand rotates around the wrist.
  const joints = Array.from({ length: positions.count }, (_, i) => {
    const x = positions.getX(i) + 512;
    const y = 512 - positions.getY(i);
    const gap = 732 + Math.max(0, y - 480) * .22;
    const hand = x > gap && y > 380 ? 1 - smooth(y, 614, 686) : 0;
    const head = hand ? 0 : 1 - smooth(y, 467, 608);
    const depth = 115 * Math.sqrt(Math.max(0, 1 - ((x - 512) / 215) ** 2 - ((y - 320) / 235) ** 2));
    const smile = Math.exp(-(((Math.abs(x - 512) - 55) / 22) ** 2 + ((y - 395) / 19) ** 2));
    return { x, y, hand, head, depth, smile };
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let still = false;
  let lastBlink = -1;

  function render(ms) {
    const t = still ? 0 : ms / 1000;
    const phase = t % 5.4;
    const wave = smooth(phase, 0, .4) * (1 - smooth(phase, 1.85, 2.45));
    const wrist = wave * (.27 * Math.sin(phase * 8) - .035);
    const tilt = .043 * Math.sin(t * 1.48);
    const yaw = .115 * Math.sin(t * 1.12);
    const blink = 1 - smooth(Math.abs((t + .32 * Math.sin(t)) % 3.7 - 2.8), .023, .124);
    if (blink !== lastBlink) {
      ctx.clearRect(0, 0, 1024, 1024);
      drawLids(ctx, portrait, blink);
      texture.needsUpdate = true;
      lastBlink = blink;
    }
    const c = Math.cos(tilt), s = Math.sin(tilt);
    const cw = Math.cos(wrist), sw = Math.sin(wrist);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const breath = 5 * Math.sin(t * 2);
    for (let i = 0; i < joints.length; i++) {
      const { x, y, hand, head, depth, smile } = joints[i];
      const dx = (x - 512) * cy + depth * sy;
      const dy = y - 462 - smile * wave * 3;
      const px = x + head * (512 + c * dx - s * dy - x)
        + hand * ((cw - 1) * (x - 808) - sw * (y - 643));
      const py = y + head * (462 + s * dx + c * dy - y)
        + hand * (sw * (x - 808) + (cw - 1) * (y - 643))
        - breath * (1 - smooth(y, 490, 1024));
      positions.setXYZ(i, px, -py, head * (depth * cy - (x - 512) * sy) + hand * 140);
    }
    positions.needsUpdate = true;
    renderer.render(scene, camera);
    canvas.hidden = false;
    canvas.previousElementSibling.hidden = true;
  }

  function start() {
    renderer.setAnimationLoop(null);
    if (document.hidden) return;
    const nav = document.querySelector('.site-navbar');
    still = nav?.dataset.paused === 'true' || (motion.matches && nav?.dataset.playReduced !== 'true');
    if (still) render(0);
    else renderer.setAnimationLoop(render);
  }
  const controls = new MutationObserver(start);
  controls.observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-paused','data-play-reduced']});
  motion.addEventListener('change', start);
  document.addEventListener('visibilitychange', start);
  start();
  return () => {
    document.removeEventListener('visibilitychange', start);
    controls.disconnect();
    motion.removeEventListener('change', start);
    renderer.setAnimationLoop(null);
    geometry.dispose();
    texture.dispose();
    material.dispose();
    renderer.dispose();
  };
}

export default function Rayna({ fallback }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const portrait = canvas.previousElementSibling.querySelector('img');
    if (!portrait) return;
    let cancelled = false, dispose;
    Promise.all([import('three'), portrait.decode()]).then(([T]) => {
      if (!cancelled) dispose = mountPortrait(T, canvas, portrait);
    }).catch(() => {
      // Keep the same original portrait visible if WebGL or decoding fails.
      if (!cancelled) canvas.previousElementSibling.hidden = false;
    });
    return () => { cancelled = true; dispose?.(); };
  }, []);
  return <>
    <span className="absolute inset-0">{fallback}</span>
    <canvas hidden ref={ref} aria-hidden="true" className="pointer-events-none h-full w-full object-contain" />
  </>;
}
