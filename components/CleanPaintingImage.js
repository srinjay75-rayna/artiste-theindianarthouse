'use client';

import usePaintingSurface from './usePaintingSurface';

import { paintingWindow, legacyBox } from '@/lib/painting-window';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

/**
 * The painting as an object, with a reversible display window and real edge
 * depth and a cast shadow. No mat, border or frame is drawn around it.
 *
 * fit="box"     fills a parent that has its own width and height.
 * fit="height"  takes the parent's width, up to `maxHeight`.
 */
export default function CleanPaintingImage({
  src: preview, cropBox, widthIn, heightIn,
  alt = 'Original painting',
  className = '',
  imageClassName = '',
  onClick,
  onError,
  onAspectChange,
  style = {},
  fit = 'height',
  maxHeight = '72vh',
  maxWidth = '100%',
  surface = 'canvas',
  interactive = false,
  inspectDetail = false,
  loading = 'lazy',
}) {
  const src = usePaintingSurface(preview, inspectDetail || loading === 'eager');
  const [natural, setNatural] = useState(null);
  const area = useMemo(() => natural?.src === src ? paintingWindow(natural, natural.detected || cropBox, widthIn, heightIn) : null, [natural,src,cropBox,widthIn,heightIn]);
  const physical = widthIn > 0 && heightIn > 0 ? widthIn / heightIn : 0;
  const ratio = area ? physical || area.ratio || natural.naturalWidth * area.w / (natural.naturalHeight * area.h) : 0;
  const pieceRef = useRef(null);
  useLayoutEffect(() => { onAspectChange?.(ratio); }, [onAspectChange, ratio]);

  const measure = useCallback((image) => {
    if (!image?.naturalWidth) return;
    const size = { src, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight };
    setNatural(size);
    if (!cropBox?.manual && cropBox?.detector !== 6) legacyBox(src, image, widthIn, heightIn).then(detected => {
      if (detected) setNatural(current => current === size ? { ...size, detected } : current);
    });
  }, [src, cropBox, widthIn, heightIn]);

  const faceRef = useRef(null);
  useLayoutEffect(() => {
    const face = faceRef.current;
    if (!face || !area?.matrix) return;
    const [a,b,g,c,d,h,e,f] = area.matrix;
    const inverse = new DOMMatrix([a,b,0,g,c,d,0,h,0,0,1,0,e,f,0,1]).inverse();
    const observer = new ResizeObserver(([entry]) => {
      const {width, height} = entry.contentRect;
      if (width && height) face.style.transform = new DOMMatrix().scale(width,height)
        .multiply(inverse).scale(1/width,1/height).toString();
    });
    observer.observe(face.parentElement);
    return () => { observer.disconnect(); face.style.transform = ''; };
  }, [area]);
  if (!src) return null;

  const follow = interactive ? (event) => {
    if (event.pointerType === 'touch' || !pieceRef.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    pieceRef.current.style.setProperty('--turn-y', `${((event.clientX - box.left) / box.width - 0.5) * 30}deg`);
    pieceRef.current.style.setProperty('--turn-x', `${(0.5 - (event.clientY - box.top) / box.height) * 14}deg`);
  } : undefined;
  const rest = interactive ? () => {
    pieceRef.current?.style.removeProperty('--turn-y');
    pieceRef.current?.style.removeProperty('--turn-x');
  } : undefined;

  // Quotes keep signed Storage addresses safe inside CSS url().
  const picture = `url("${String(src).replace(/["\\\n]/g, (character) => encodeURIComponent(character))}")`;
  const shape = ratio || physical || 1;
  const selectedPoints = (natural?.detected || cropBox)?.points;
  const selectedWidth = area?.matrix && selectedPoints
    ? natural.naturalWidth * Math.max(
        Math.abs(selectedPoints[1].x - selectedPoints[0].x),
        Math.abs(selectedPoints[2].x - selectedPoints[3].x),
      )
    : natural?.naturalWidth * (area?.w || 1);
  const inspectWidth = Math.round(selectedWidth || natural?.naturalWidth || 1);

  return (
    <div
      className={`hung ${fit === 'box' ? 'hung--box' : ''} ${className}`}
      onClick={onClick}
      onPointerMove={follow}
      onPointerLeave={rest}
      onContextMenu={(event) => event.preventDefault()}
      style={inspectDetail ? { ...style, width: 'max-content', minWidth: '100%' } : style}
    >
      <div
        ref={pieceRef}
        className={`hung-piece hung-piece--${surface}`}
        data-ready={ratio > 0}
        style={{
          '--ratio': shape,
          '--picture': picture,
          '--piece-width': inspectDetail ? `${inspectWidth}px` : fit === 'box' ? `min(86cqw, calc(88cqh * ${shape}))` : `min(${maxWidth}, calc(${maxHeight} * ${shape}))`,
        }}
      >
        <span className="hung-shadow" aria-hidden="true" />
        <span className="absolute inset-0 overflow-hidden">
        <img
          ref={faceRef}
          style={area?.matrix ? {transformOrigin:'0 0'} : area ? { width: 100 / area.w + '%', height: 100 / area.h + '%', left: -100 * area.x / area.w + '%', top: -100 * area.y / area.h + '%' } : undefined}
          src={src}
          alt={alt}
          loading={loading}
          decoding="async"
          draggable={false}
          onLoad={(event) => measure(event.currentTarget)}
          onError={onError}
          className={`hung-face ${imageClassName}`}
        />
        </span>
        {!area?.matrix && ['left', 'right', 'top', 'bottom'].map((side) => <span key={side} className={`hung-side hung-side--${side}`} aria-hidden="true"><i /></span>)}
      </div>
    </div>
  );
}
