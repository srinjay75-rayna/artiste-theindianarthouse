'use client';

import { paintingWindow, legacyBox } from '@/lib/painting-window';
import { useCallback, useRef, useState } from 'react';

/**
 * The painting as an object, with a reversible display window and real edge
 * depth and a cast shadow. No mat, border or frame is drawn around it.
 *
 * fit="box"     fills a parent that has its own width and height.
 * fit="height"  takes the parent's width, up to `maxHeight`.
 */
export default function CleanPaintingImage({
  src, cropBox, widthIn, heightIn,
  alt = 'Original painting',
  className = '',
  imageClassName = '',
  onClick,
  onError,
  style = {},
  fit = 'height',
  maxHeight = '72vh',
  maxWidth = '100%',
  surface = 'canvas',
  interactive = false,
  loading = 'lazy',
}) {
  const [natural, setNatural] = useState(null);
  const area = natural?.src === src ? paintingWindow(natural, cropBox || natural.detected, widthIn, heightIn) : null;
  const ratio = area ? natural.naturalWidth * area.w / (natural.naturalHeight * area.h) : 0;
  const pieceRef = useRef(null);

  const measure = useCallback((image) => {
    if (!image?.naturalWidth) return;
    const size = { src, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight };
    setNatural(size);
    if (!cropBox) legacyBox(src, image, widthIn, heightIn).then(detected => {
      if (detected) setNatural(current => current === size ? { ...size, detected } : current);
    });
  }, [src, cropBox, widthIn, heightIn]);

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
  const shape = ratio || 0.8;

  return (
    <div
      className={`hung ${fit === 'box' ? 'hung--box' : ''} ${className}`}
      onClick={onClick}
      onPointerMove={follow}
      onPointerLeave={rest}
      onContextMenu={(event) => event.preventDefault()}
      style={style}
    >
      <div
        ref={pieceRef}
        className={`hung-piece hung-piece--${surface}`}
        data-ready={ratio > 0}
        style={{
          '--ratio': shape,
          '--picture': picture,
          '--piece-width': fit === 'box' ? `min(86cqw, calc(88cqh * ${shape}))` : `min(${maxWidth}, calc(${maxHeight} * ${shape}))`,
        }}
      >
        <span className="hung-shadow" aria-hidden="true" />
        <span className="absolute inset-0 overflow-hidden">
        <img
          style={area ? { width: 100 / area.w + '%', height: 100 / area.h + '%', left: -100 * area.x / area.w + '%', top: -100 * area.y / area.h + '%' } : undefined}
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
        {['left', 'right', 'top', 'bottom'].map((side) => <span key={side} className={`hung-side hung-side--${side}`} aria-hidden="true"><i /></span>)}
      </div>
    </div>
  );
}
