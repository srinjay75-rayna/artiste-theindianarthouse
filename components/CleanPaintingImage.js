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
 */
export default function CleanPaintingImage({
  src,
  cropBox = null,
  alt = 'Original painting',
  className = '',
  imageClassName = '',
  onClick,
  draggable = false,
  style = {},
}) {
  const [sourceRatio, setSourceRatio] = useState(1);
  if (!src) return null;
  const box = cleanBox(cropBox);
  const cropWidth = box ? box.xmax - box.xmin : 1000;
  const cropHeight = box ? box.ymax - box.ymin : 1000;
  const cropRatio = Math.max(0.05, sourceRatio * cropWidth / cropHeight);

  if (!box) {
    return <img src={src} alt={alt} draggable={draggable} onClick={onClick} onLoad={(event) => {
      const image = event.currentTarget;
      if (image.naturalWidth && image.naturalHeight) setSourceRatio(image.naturalWidth / image.naturalHeight);
    }} className={imageClassName || className} style={{ objectFit: 'contain', ...style }} />;
  }

  const imageStyle = {
    position: 'absolute',
    display: 'block',
    maxWidth: 'none',
    width: `${(1000 / cropWidth) * 100}%`,
    height: `${(1000 / cropHeight) * 100}%`,
    left: `${(-box.xmin / cropWidth) * 100}%`,
    top: `${(-box.ymin / cropHeight) * 100}%`,
    objectFit: 'fill',
    userSelect: 'none',
  };

  return (
    <div
      className={`relative overflow-hidden ${className}`}
      onClick={onClick}
      style={{ aspectRatio: String(cropRatio), ...style }}
    >
      <img
        src={src}
        alt={alt}
        draggable={draggable}
        onLoad={(event) => {
          const image = event.currentTarget;
          if (image.naturalWidth && image.naturalHeight) setSourceRatio(image.naturalWidth / image.naturalHeight);
        }}
        className={`absolute ${imageClassName}`}
        style={imageStyle}
      />
    </div>
  );
}
