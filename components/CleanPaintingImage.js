'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * The painting as an object: the whole photograph, uncropped, with real edge
 * depth and a cast shadow. No mat, border or frame is drawn around it.
 *
 * fit="box"     fills a parent that has its own width and height.
 * fit="height"  takes the parent's width, up to `maxHeight`.
 */
export default function CleanPaintingImage({
  src,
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
  const [ratio, setRatio] = useState(0);
  const pieceRef = useRef(null);

  const measure = useCallback((image) => {
    if (image?.naturalWidth) setRatio(image.naturalWidth / image.naturalHeight);
  }, []);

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
        <img
          ref={measure}
          src={src}
          alt={alt}
          loading={loading}
          decoding="async"
          draggable={false}
          onLoad={(event) => measure(event.currentTarget)}
          onError={onError}
          className={`hung-face ${imageClassName}`}
        />
        {['left', 'right', 'top', 'bottom'].map((side) => <span key={side} className={`hung-side hung-side--${side}`} aria-hidden="true"><i /></span>)}
      </div>
    </div>
  );
}
