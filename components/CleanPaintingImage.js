'use client';

import { useState } from 'react';

function cleanBox(value) {
  if (!value || typeof value !== 'object') return null;
  const box = {};
  for (const key of ['ymin', 'xmin', 'ymax', 'xmax']) {
    const number = Number(value[key]);
    if (!Number.isFinite(number) || number < 0 || number > 1000) return null;
    box[key] = number;
  }
  if (box.ymax <= box.ymin || box.xmax <= box.xmin) return null;
  return box;
}

/**
 * A viewport-only crop of the original artwork image. The source image is
 * never rewritten, filtered, enhanced, or sent to an image-generation model.
 * Crop coordinates are normalized as [ymin, xmin, ymax, xmax].
 */
export default function CleanPaintingImage({
  src,
  cropBox = null,
  alt = 'Original painting',
  className = '',
  imageClassName = '',
  onClick,
  onError,
  draggable = false,
  style = {},
}) {
  const [sourceRatio, setSourceRatio] = useState(1);
  if (!src) return null;

  const box = cleanBox(cropBox);
  const cropWidth = box ? box.xmax - box.xmin : 1000;
  const cropHeight = box ? box.ymax - box.ymin : 1000;
  const cropRatio = Math.max(0.05, sourceRatio * cropWidth / cropHeight);
  const stageStyle = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    aspectRatio: String(cropRatio),
    overflow: 'hidden',
    boxSizing: 'border-box',
    padding: 'clamp(7px, 2.2%, 15px)',
    borderRadius: '5px',
    background: 'linear-gradient(145deg, #F1ECE2 0%, #E5DAC9 100%)',
    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.72), 0 12px 28px rgba(49,39,27,.16), 0 3px 8px rgba(49,39,27,.10)',
    ...style,
  };
  const matStyle = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
    minWidth: 0,
    minHeight: 0,
    overflow: 'hidden',
    boxSizing: 'border-box',
    padding: 'clamp(5px, 1.5%, 10px)',
    border: '1px solid rgba(165, 145, 113, .42)',
    background: 'linear-gradient(135deg, #FCFAF4 0%, #F5F0E5 100%)',
    boxShadow: '0 0 0 2px rgba(255,255,255,.62), 0 2px 4px rgba(48,38,26,.10), 0 15px 24px rgba(48,38,26,.18)',
  };
  const handleLoad = (event) => {
    const image = event.currentTarget;
    if (image.naturalWidth && image.naturalHeight) setSourceRatio(image.naturalWidth / image.naturalHeight);
  };

  return (
    <div className={`museum-painting-stage ${className}`} onClick={onClick} style={stageStyle}>
      <div className="museum-painting-mat" style={matStyle}>
        {box ? (
          <div
            className="relative shrink overflow-hidden"
            style={{
              position: 'relative',
              width: '100%',
              height: 'auto',
              maxHeight: '100%',
              aspectRatio: String(cropRatio),
              flexShrink: 1,
            }}
          >
            <img
              src={src}
              alt={alt}
              draggable={draggable}
              onLoad={handleLoad}
              onError={onError}
              className={`absolute ${imageClassName}`}
              style={{
                position: 'absolute',
                display: 'block',
                maxWidth: 'none',
                width: `${(1000 / cropWidth) * 100}%`,
                height: `${(1000 / cropHeight) * 100}%`,
                left: `${(-box.xmin / cropWidth) * 100}%`,
                top: `${(-box.ymin / cropHeight) * 100}%`,
                objectFit: 'fill',
                userSelect: 'none',
              }}
            />
          </div>
        ) : (
          <img
            src={src}
            alt={alt}
            draggable={draggable}
            onLoad={handleLoad}
            onError={onError}
            className={`block h-full w-full ${imageClassName}`}
            style={{ width: '100%', height: '100%', objectFit: 'contain', userSelect: 'none' }}
          />
        )}
      </div>
    </div>
  );
}
