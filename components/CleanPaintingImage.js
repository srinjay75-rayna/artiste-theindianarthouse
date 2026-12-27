'use client';

import { useState } from 'react';

function cleanBox(value) {
  if (!value || typeof value !== 'object') return null;

  const box = {};

  for (const key of ['ymin', 'xmin', 'ymax', 'xmax']) {
    const number = Number(value[key]);

    if (!Number.isFinite(number) || number < 0 || number > 1000) {
      return null;
    }

    box[key] = number;
  }

  if (box.ymax <= box.ymin || box.xmax <= box.xmin) {
    return null;
  }

  return box;
}

/**
 * Displays the original artwork without changing its natural proportions.
 *
 * Crop coordinates are normalized as [ymin, xmin, ymax, xmax].
 * The original image is never rewritten, filtered, stretched, enhanced,
 * or sent to an image-generation model.
 */
export default function CleanPaintingImage({
  src,
  cropBox = null,
  alt = 'Original painting',
  className = '',
  imageClassName = '',
  onClick,
  onError,
  style = {},
}) {
  const [sourceRatio, setSourceRatio] = useState(null);

  if (!src) return null;

  const box = cleanBox(cropBox);

  const cropWidth = box ? box.xmax - box.xmin : 1000;
  const cropHeight = box ? box.ymax - box.ymin : 1000;

  const hasNaturalDimensions =
    Number.isFinite(sourceRatio) && sourceRatio > 0;

  // The actual cropped pixel ratio depends on BOTH the source image ratio
  // and the normalized crop coordinates.
  const cropRatio = hasNaturalDimensions
    ? sourceRatio * (cropWidth / cropHeight)
    : null;

  const stageStyle = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
    borderRadius: '5px',
    boxShadow:
      'inset 0 0 0 1px rgba(255,255,255,.72), 0 12px 28px rgba(49,39,27,.16), 0 3px 8px rgba(49,39,27,.10)',
    ...style,
  };

  const matStyle = {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
    padding: 'clamp(5px, 1.5%, 10px)',
    border: '1px solid rgba(165, 145, 113, .42)',
    background: 'linear-gradient(135deg, #FCFAF4 0%, #F5F0E5 100%)',
    boxShadow:
      '0 0 0 2px rgba(255,255,255,.62), 0 2px 4px rgba(48,38,26,.10), 0 15px 24px rgba(48,38,26,.18)',
  };

  const handleLoad = (event) => {
    const image = event.currentTarget;

    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      setSourceRatio(image.naturalWidth / image.naturalHeight);
    }
  };

  const preventContextMenu = (event) => {
    event.preventDefault();
  };

  return (
    <div
      className={`museum-painting-stage flex items-center justify-center bg-[#EDE6D8] p-4 sm:p-5 ${className}`}
      onClick={onClick}
      onContextMenu={preventContextMenu}
      style={stageStyle}
    >
      <div className="museum-painting-mat" style={matStyle}>
        {box ? (
          <div
            className="museum-painting-crop-frame relative overflow-hidden"
            style={{
              position: 'relative',
              display: 'block',
              width: '100%',
              minWidth: 0,
              aspectRatio: String(cropRatio || 1),
              overflow: 'hidden',
              flexShrink: 0,
              visibility: hasNaturalDimensions ? 'visible' : 'hidden',
            }}
          >
            <img
              src={src}
              alt={alt}
              draggable={false}
              onLoad={handleLoad}
              onError={onError}
              onContextMenu={preventContextMenu}
              className={`absolute max-w-none ${imageClassName}`}
              style={{
                position: 'absolute',
                display: 'block',

                // Scale using WIDTH only. Height remains automatic and
                // follows the original image's intrinsic aspect ratio.
                width: `${(1000 / cropWidth) * 100}%`,
                height: 'auto',

                left: `${(-box.xmin / cropWidth) * 100}%`,
                top: `${(-box.ymin / cropHeight) * 100}%`,

                maxWidth: 'none',
                userSelect: 'none',
                WebkitUserDrag: 'none',
              }}
            />
          </div>
        ) : (
          <img
            src={src}
            alt={alt}
            draggable={false}
            onLoad={handleLoad}
            onError={onError}
            onContextMenu={preventContextMenu}
            className={`block max-w-full object-contain ${imageClassName}`}
            style={{
              display: 'block',
              width: '100%',
              height: 'auto',
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
              userSelect: 'none',
              WebkitUserDrag: 'none',
            }}
          />
        )}
      </div>
    </div>
  );
}
