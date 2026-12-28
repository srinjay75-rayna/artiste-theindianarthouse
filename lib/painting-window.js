// Normalized display coordinates only. Never replace the uploaded asset.
export function paintingWindow(image, box, widthIn, heightIn) {
  const full = { x: 0, y: 0, w: 1, h: 1 };
  const aspect = image.naturalWidth / image.naturalHeight;
  const target = Number(widthIn) / Number(heightIn);
  const measured = Number.isFinite(target) && target > 0;
  // A photograph already matching the measured shape needs evidence of a
  // surrounding frame before we remove any of the photographed surface.
  if (!box?.manual && !box?.innerBoundary && measured && Math.abs(Math.log(aspect / target)) < .025) return full;
  if (box?.version === 2 && box.points) return projectedWindow(box.points, aspect, measured ? target : null) || full;
  if (!box) return full;
  const { xmin, ymin, xmax, ymax } = box;
  if (![xmin, ymin, xmax, ymax].every(v => Number.isFinite(v) && v >= 0 && v <= 1000)) return full;
  const w = (xmax - xmin) / 1000, h = (ymax - ymin) / 1000;
  if (w < .05 || h < .05 || (!box.manual && w > .98 && h > .98)) return full;
  if (!box.manual && measured && Math.abs(Math.log(aspect * w / h / target)) > .06) return full;
  return { x: xmin / 1000, y: ymin / 1000, w, h };
}


// Unit square to source UV coordinates, column-major for WebGL and CSS.
function projectedWindow(points, aspect, target) {
  if (!Array.isArray(points) || points.length !== 4 ||
      points.some(p => ![p?.x,p?.y].every(n => Number.isFinite(n) && n>=0 && n<=1))) return null;
  const [a,b,c,d] = points;
  for (let i=0;i<4;i++) {
    const p=points[i], q=points[(i+1)%4], r=points[(i+2)%4];
    if ((q.x-p.x)*(r.y-q.y)-(q.y-p.y)*(r.x-q.x)<.025) return null;
  }
  const dx=a.x-b.x+c.x-d.x, dy=a.y-b.y+c.y-d.y;
  const det=(b.x-c.x)*(d.y-c.y)-(d.x-c.x)*(b.y-c.y);
  const g=(dx*(d.y-c.y)-dy*(d.x-c.x))/det;
  const h=(dy*(b.x-c.x)-dx*(b.y-c.y))/det;
  const matrix=[b.x*(1+g)-a.x,b.y*(1+g)-a.y,g,d.x*(1+h)-a.x,d.y*(1+h)-a.y,h,a.x,a.y,1];
  const length=(p,q)=>Math.hypot((p.x-q.x)*aspect,p.y-q.y);
  const ratio=(length(a,b)+length(c,d))/(length(a,d)+length(b,c));
  // Listed dimensions can include the surround. Preserve the measured shape
  // instead of undoing a valid four-corner selection or stretching the work.
  if (target && Math.abs(Math.log(ratio/target))>.19) return {matrix, ratio};
  return {matrix, ratio:target || ratio};
}

export function detectedBox(result) {
  if (!result.found || result.confidence < .85) return null;
  const points = Object.values(result.corners);
  const xs=points.map(p=>p.x), ys=points.map(p=>p.y);
  return {version:2, detector:6, innerBoundary: result.innerBoundary === true, points, xmin:Math.floor(Math.min(...xs)*1000), xmax:Math.ceil(Math.max(...xs)*1000),
    ymin:Math.floor(Math.min(...ys)*1000), ymax:Math.ceil(Math.max(...ys)*1000)};
}

const detections = new Map();
export async function legacyBox(src, image, widthIn, heightIn) {
  const ratio = Number(widthIn) / Number(heightIn);
  const targetRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : undefined;
  const key = JSON.stringify([src, targetRatio]);
  if (!detections.has(key)) {
    if (detections.size >= 64) detections.delete(detections.keys().next().value);
    detections.set(key, (async () => {
      const { measureLegacyImage } = await import('./legacy-detection');
      const photo = image.crossOrigin === 'anonymous' ? image : new Image();
      if (photo !== image) {
        photo.crossOrigin = 'anonymous';
        photo.src = src;
        await photo.decode();
      }
      return detectedBox(await measureLegacyImage(photo, targetRatio));
    })().catch(() => null));
  }
  return detections.get(key);
}
