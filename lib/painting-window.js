// Normalized display coordinates only. Never replace the uploaded asset.
export function paintingWindow(image, box, widthIn, heightIn) {
  const full = { x: 0, y: 0, w: 1, h: 1 };
  const aspect = image.naturalWidth / image.naturalHeight;
  const target = Number(widthIn) / Number(heightIn);
  const measured = Number.isFinite(target) && target > 0;
  if (measured && Math.abs(Math.log(aspect / target)) < .025) return full;
  if (!box) return full;
  const { xmin, ymin, xmax, ymax } = box;
  if (![xmin, ymin, xmax, ymax].every(v => Number.isFinite(v) && v >= 0 && v <= 1000)) return full;
  const w = (xmax - xmin) / 1000, h = (ymax - ymin) / 1000;
  if (w < .05 || h < .05 || (w > .98 && h > .98)) return full;
  if (measured && Math.abs(Math.log(aspect * w / h / target)) > .06) return full;
  return { x: xmin / 1000, y: ymin / 1000, w, h };
}

// Inspect a small, disposable edge map only for mismatched legacy photographs.
// A doubtful result always leaves the entire source visible.
const detections = new Map();
export async function legacyBox(src, image, widthIn, heightIn) {
  const target = Number(widthIn) / Number(heightIn);
  if (!(target > 0 && Number.isFinite(target)) || Math.abs(Math.log(image.naturalWidth / image.naturalHeight / target)) < .06) return null;
  if (!detections.has(src)) {
    if (detections.size >= 64) detections.delete(detections.keys().next().value);
    detections.set(src, (async () => {
      const { detectArtworkCorners } = await import('./artwork-straighten');
      const photo = new Image();
      photo.crossOrigin = 'anonymous';
      photo.src = src;
      await photo.decode();
      const result = detectArtworkCorners(photo);
      if (!result.found || result.confidence < .85) return null;
      const points = Object.values(result.corners);
      const xs = points.map(p => p.x), ys = points.map(p => p.y);
      return { xmin: Math.floor(Math.min(...xs)*1000), xmax: Math.ceil(Math.max(...xs)*1000),
        ymin: Math.floor(Math.min(...ys)*1000), ymax: Math.ceil(Math.max(...ys)*1000) };
    })().catch(() => null));
  }
  return detections.get(src);
}
