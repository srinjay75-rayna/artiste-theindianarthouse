'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw, ScanLine } from 'lucide-react';
import { detectArtworkCorners, rotateBitmapClockwise, sourceDimensions, straightenArtwork } from '@/lib/artwork-straighten';

const CORNER_NAMES = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];
const CORNER_LABELS = {
  topLeft: 'Top left',
  topRight: 'Top right',
  bottomRight: 'Bottom right',
  bottomLeft: 'Bottom left',
};
const INITIAL_CORNERS = {
  topLeft: { x: 0.08, y: 0.08 },
  topRight: { x: 0.92, y: 0.08 },
  bottomRight: { x: 0.92, y: 0.92 },
  bottomLeft: { x: 0.08, y: 0.92 },
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cross(a, b, c, width, height) {
  const abX = (b.x - a.x) * width;
  const abY = (b.y - a.y) * height;
  const bcX = (c.x - b.x) * width;
  const bcY = (c.y - b.y) * height;
  return abX * bcY - abY * bcX;
}

function isValidQuadrilateral(points, width, height) {
  if (!width || !height) return false;
  const ordered = [points.topLeft, points.topRight, points.bottomRight, points.bottomLeft];
  const turns = ordered.map((point, index) => cross(
    point,
    ordered[(index + 1) % 4],
    ordered[(index + 2) % 4],
    width,
    height,
  ));
  if (turns.some((turn) => Math.abs(turn) < 1)) return false;
  const positive = turns.every((turn) => turn > 0);
  const negative = turns.every((turn) => turn < 0);
  if (!positive && !negative) return false;
  const area = Math.abs(ordered.reduce((sum, point, index) => {
    const next = ordered[(index + 1) % 4];
    return sum + (point.x * width) * (next.y * height) - (next.x * width) * (point.y * height);
  }, 0)) / 2;
  return area >= 2500;
}

function containRect(containerWidth, containerHeight, sourceWidth, sourceHeight) {
  if (!containerWidth || !containerHeight || !sourceWidth || !sourceHeight) {
    return { left: 0, top: 0, width: containerWidth, height: containerHeight };
  }
  const scale = Math.min(containerWidth / sourceWidth, containerHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return {
    left: (containerWidth - width) / 2,
    top: (containerHeight - height) / 2,
    width,
    height,
  };
}

function bilinearPoint(points, u, v) {
  const top = {
    x: points.topLeft.x * (1 - u) + points.topRight.x * u,
    y: points.topLeft.y * (1 - u) + points.topRight.y * u,
  };
  const bottom = {
    x: points.bottomLeft.x * (1 - u) + points.bottomRight.x * u,
    y: points.bottomLeft.y * (1 - u) + points.bottomRight.y * u,
  };
  return {
    x: top.x * (1 - v) + bottom.x * v,
    y: top.y * (1 - v) + bottom.y * v,
  };
}

export default function PerspectiveArtworkCropper({
  file = null,
  imageUrl = '',
  widthIn = '',
  heightIn = '',
  onSizeChange = null,
  inline = false,
  onApply,
  onCancel,
}) {
  const stageRef = useRef(null);
  // `imageRef` is the untouched original; `sourceRef` is what gets displayed and
  // cropped: the original itself, or its in-memory 90° rotation.
  const imageRef = useRef(null);
  const sourceRef = useRef(null);
  const rotatedCanvasRef = useRef(null);
  const rotatedHostRef = useRef(null);
  const loupeRef = useRef(null);
  const dragRef = useRef(null);
  const localUrlRef = useRef('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [corners, setCorners] = useState(INITIAL_CORNERS);
  const [activeCorner, setActiveCorner] = useState('topLeft');
  const [quarterTurns, setQuarterTurns] = useState(0);
  const [busy, setBusy] = useState(false);
  const [detection, setDetection] = useState('idle');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');

  const releaseRotatedCanvas = useCallback(() => {
    const canvas = rotatedCanvasRef.current;
    if (canvas) {
      canvas.remove();
      canvas.width = 0;
      canvas.height = 0;
    }
    rotatedCanvasRef.current = null;
  }, []);

  useEffect(() => releaseRotatedCanvas, [releaseRotatedCanvas]);

  useEffect(() => {
    releaseRotatedCanvas();
    sourceRef.current = null;
    dragRef.current = null;
    setQuarterTurns(0);
    setDimensions({ width: 0, height: 0 });
    setStageSize({ width: 0, height: 0 });
    setCorners(INITIAL_CORNERS);
    setActiveCorner('topLeft');
    setLoadError('');
    setError('');

    if (file) {
      const url = URL.createObjectURL(file);
      localUrlRef.current = url;
      setSourceUrl(url);
      return () => {
        URL.revokeObjectURL(url);
        if (localUrlRef.current === url) localUrlRef.current = '';
      };
    }
    setSourceUrl(String(imageUrl || '').trim());
    return undefined;
  }, [file, imageUrl, releaseRotatedCanvas]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return undefined;
    const measureStage = () => {
      // Match the image/SVG padding box exactly; getBoundingClientRect also
      // includes the visible border, which can offset pointer mapping by 1px.
      setStageSize({ width: stage.clientWidth, height: stage.clientHeight });
    };
    const observer = new ResizeObserver(measureStage);
    observer.observe(stage);
    measureStage();
    return () => observer.disconnect();
  }, [sourceUrl]);

  const imageRect = useMemo(() => containRect(
    stageSize.width,
    stageSize.height,
    dimensions.width,
    dimensions.height,
  ), [stageSize, dimensions]);

  const svgPoints = useMemo(() => Object.fromEntries(CORNER_NAMES.map((name) => [
    name,
    {
      x: imageRect.left + corners[name].x * imageRect.width,
      y: imageRect.top + corners[name].y * imageRect.height,
    },
  ])), [corners, imageRect]);

  const polygonPoints = useMemo(() => CORNER_NAMES.map((name) =>
    `${svgPoints[name].x},${svgPoints[name].y}`
  ).join(' '), [svgPoints]);

  const gridLines = useMemo(() => {
    const lines = [];
    for (const fraction of [1 / 3, 2 / 3]) {
      const verticalTop = bilinearPoint(corners, fraction, 0);
      const verticalBottom = bilinearPoint(corners, fraction, 1);
      const horizontalLeft = bilinearPoint(corners, 0, fraction);
      const horizontalRight = bilinearPoint(corners, 1, fraction);
      lines.push({
        key: `v-${fraction}`,
        x1: imageRect.left + verticalTop.x * imageRect.width,
        y1: imageRect.top + verticalTop.y * imageRect.height,
        x2: imageRect.left + verticalBottom.x * imageRect.width,
        y2: imageRect.top + verticalBottom.y * imageRect.height,
      });
      lines.push({
        key: `h-${fraction}`,
        x1: imageRect.left + horizontalLeft.x * imageRect.width,
        y1: imageRect.top + horizontalLeft.y * imageRect.height,
        x2: imageRect.left + horizontalRight.x * imageRect.width,
        y2: imageRect.top + horizontalRight.y * imageRect.height,
      });
    }
    return lines;
  }, [corners, imageRect]);

  const activePoint = activeCorner ? corners[activeCorner] : null;

  useEffect(() => {
    const canvas = loupeRef.current;
    const source = sourceRef.current;
    if (!canvas || !source || !dimensions.width || !activePoint) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const size = (canvas.clientWidth || canvas.width) / 4;
    const zoom = canvas.width / size;
    // Keep the chosen corner under the crosshair, including at the photo's edge.
    const originX = activePoint.x * dimensions.width - size / 2;
    const originY = activePoint.y * dimensions.height - size / 2;
    const left = clamp(Math.floor(originX), 0, dimensions.width);
    const top = clamp(Math.floor(originY), 0, dimensions.height);
    const right = clamp(Math.ceil(originX + size), 0, dimensions.width);
    const bottom = clamp(Math.ceil(originY + size), 0, dimensions.height);
    context.fillStyle = '#17211B';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = false;
    if (right > left && bottom > top) {
      context.drawImage(
        source,
        left, top, right - left, bottom - top,
        (left - originX) * zoom, (top - originY) * zoom, (right - left) * zoom, (bottom - top) * zoom,
      );
    }
    context.strokeStyle = 'rgba(184, 135, 70, .95)';
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(canvas.width / 2, 0);
    context.lineTo(canvas.width / 2, canvas.height);
    context.moveTo(0, canvas.height / 2);
    context.lineTo(canvas.width, canvas.height / 2);
    context.stroke();
    context.strokeStyle = '#fff';
    context.lineWidth = 1;
    context.strokeRect(canvas.width / 2 - 4, canvas.height / 2 - 4, 8, 8);
  }, [activePoint, dimensions, quarterTurns]);

  const updateCorner = useCallback((cornerName, nextPoint) => {
    if (!dimensions.width || !dimensions.height) return;
    setCorners((current) => {
      const next = {
        ...current,
        [cornerName]: {
          x: clamp(nextPoint.x, 0, 1),
          y: clamp(nextPoint.y, 0, 1),
        },
      };
      return isValidQuadrilateral(next, dimensions.width, dimensions.height) ? next : current;
    });
  }, [dimensions]);

  // Finds the painting's edges so most artists only need to confirm.
  const findEdges = useCallback((source) => {
    try {
      const result = detectArtworkCorners(source);
      const size = sourceDimensions(source);
      const usable = result.found && isValidQuadrilateral(result.corners, size.width, size.height);
      setCorners(usable ? result.corners : INITIAL_CORNERS);
      setDetection(usable ? (result.confidence >= 0.8 ? 'found' : 'check') : 'manual');
    } catch (detectionError) {
      console.warn('[Artwork edges]', detectionError?.message || detectionError);
      setCorners(INITIAL_CORNERS);
      setDetection('manual');
    }
    setActiveCorner(null);
  }, []);

  function handleImageLoad(event) {
    const image = event.currentTarget;
    if (!image.naturalWidth || !image.naturalHeight) {
      setLoadError('The selected image could not be decoded by this browser.');
      return;
    }
    imageRef.current = image;
    if (rotatedCanvasRef.current) return;
    sourceRef.current = image;
    setDimensions({ width: image.naturalWidth, height: image.naturalHeight });
    findEdges(image);
    setLoadError('');
  }

  function rotateClockwise() {
    const image = imageRef.current;
    if (busy || !image || !dimensions.width) return;
    const nextTurns = (quarterTurns + 1) % 4;
    setError('');
    try {
      // Always rotate from the untouched original, never from an earlier turn.
      const nextCanvas = nextTurns === 0 ? null : rotateBitmapClockwise(image, nextTurns);
      releaseRotatedCanvas();
      dragRef.current = null;
      rotatedCanvasRef.current = nextCanvas;
      sourceRef.current = nextCanvas || image;
      if (nextCanvas && rotatedHostRef.current) {
        nextCanvas.className = 'h-full w-full object-contain';
        nextCanvas.setAttribute('aria-hidden', 'true');
        rotatedHostRef.current.replaceChildren(nextCanvas);
      }
      setQuarterTurns(nextTurns);
      setDimensions(sourceDimensions(sourceRef.current));
      findEdges(sourceRef.current);
    } catch (rotationError) {
      setError(rotationError?.message || 'This photo could not be rotated.');
    }
  }

  function pointerToImagePoint(event) {
    const stage = stageRef.current;
    if (!stage) return null;
    const bounds = stage.getBoundingClientRect();
    const rect = containRect(stage.clientWidth, stage.clientHeight, dimensions.width, dimensions.height);
    return {
      x: (event.clientX - bounds.left - stage.clientLeft - rect.left) / Math.max(1, rect.width),
      y: (event.clientY - bounds.top - stage.clientTop - rect.top) / Math.max(1, rect.height),
    };
  }

  function handlePointerDown(event, cornerName) {
    if (busy || !dimensions.width || !dimensions.height) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus?.({ preventScroll: true });
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    const point = pointerToImagePoint(event);
    // Remember where inside the handle the finger landed so it never jumps.
    dragRef.current = {
      pointerId: event.pointerId,
      cornerName,
      offsetX: point ? corners[cornerName].x - point.x : 0,
      offsetY: point ? corners[cornerName].y - point.y : 0,
    };
    setActiveCorner(cornerName);
  }

  // Attached to every handle and to the stage. The handle stops propagation, so
  // a captured pointer is processed once; the stage covers browsers without capture.
  function handlePointerMove(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointerToImagePoint(event);
    if (!point) return;
    let x = point.x + drag.offsetX;
    let y = point.y + drag.offsetY;
    updateCorner(drag.cornerName, { x, y });
  }

  function handlePointerEnd(event) {
    if (dragRef.current && dragRef.current.pointerId === event.pointerId) {
      dragRef.current = null;
      setActiveCorner(null);
    }
  }

  function handleCornerKeyDown(event, cornerName) {
    const naturalWidth = dimensions.width;
    const naturalHeight = dimensions.height;
    if (!naturalWidth || !naturalHeight) return;
    const multiplier = event.shiftKey ? 10 : 1;
    const stepX = multiplier / naturalWidth;
    const stepY = multiplier / naturalHeight;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -stepX;
    else if (event.key === 'ArrowRight') dx = stepX;
    else if (event.key === 'ArrowUp') dy = -stepY;
    else if (event.key === 'ArrowDown') dy = stepY;
    else return;
    event.preventDefault();
    setActiveCorner(cornerName);
    updateCorner(cornerName, {
      x: corners[cornerName].x + dx,
      y: corners[cornerName].y + dy,
    });
  }

  async function applyCrop() {
    if (busy || !sourceRef.current || !dimensions.width || !dimensions.height) return;
    setBusy(true);
    setError('');
    try {
      if (!isValidQuadrilateral(corners, dimensions.width, dimensions.height)) {
        throw new Error('Move the four corners so they form a complete, non-crossing quadrilateral around the artwork.');
      }

      const result = await straightenArtwork({ source: sourceRef.current, corners, widthIn, heightIn, file, imageUrl });
      onApply?.({ ...result, corners, quarterTurns });
    } catch (cropError) {
      setError(cropError?.message || 'The perspective crop could not be exported.');
      setBusy(false);
    }
  }

  const guidance = {
    found: 'We found your painting. Check the four corners, then continue.',
    check: 'We think these are the edges. Drag any corner that is off; a magnifier appears as you drag.',
    manual: 'We could not see clear edges in this photo. Drag each corner onto the painting’s edge.',
  }[detection] || 'Reading your photo…';

  const editorContent = (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D5C5AA] px-4 py-4 sm:px-6">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[.22em] text-[#9A713F]">Your painting</p>
          <h2 id="perspective-cropper-title" className="mt-1 font-display text-2xl text-[#252923] sm:text-3xl">Confirm the four corners</h2>
          <p className="mt-1 max-w-xl text-[13px] leading-6 text-[#51483F]" role="status" aria-live="polite">{guidance}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => sourceRef.current && findEdges(sourceRef.current)} disabled={busy || !dimensions.width || Boolean(loadError)} className="studio-pill"><ScanLine size={15} aria-hidden="true" /> Find edges</button>
          <button type="button" onClick={rotateClockwise} disabled={busy || !dimensions.width || Boolean(loadError)} className="studio-pill"><RotateCw size={14} aria-hidden="true" /> Rotate 90°</button>
          <button type="button" onClick={onCancel} disabled={busy} className="min-h-11 rounded-full border border-[#C9B99F] px-4 py-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#51483F] transition hover:bg-white disabled:opacity-50">Cancel</button>
        </div>
      </header>

      <div className={inline ? 'min-w-0 p-3 sm:p-4' : 'min-h-0 flex-1 overflow-y-auto p-3 sm:p-5'}>
        {sourceUrl ? (
          <div
            ref={stageRef}
            className={`relative mx-auto ${inline ? 'h-[min(58vh,560px)] min-h-[260px] sm:min-h-[320px]' : 'h-[min(66vh,680px)] min-h-[320px]'} w-full overflow-hidden rounded-xl border border-[#B8AA94] bg-[#272B27] shadow-inner`}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            style={{ touchAction: 'none' }}
          >
            <img
              ref={imageRef}
              src={sourceUrl}
              crossOrigin={file ? undefined : 'anonymous'}
              alt="Original painting being straightened"
              draggable={false}
              onLoad={handleImageLoad}
              onError={() => setLoadError('The source image could not be loaded. For a remote image, its server must allow anonymous CORS access.')}
              className={`pointer-events-none absolute inset-0 h-full w-full select-none object-contain ${quarterTurns ? 'invisible' : ''}`}
              style={{ userSelect: 'none', WebkitUserDrag: 'none' }}
            />
            <div ref={rotatedHostRef} className={`pointer-events-none absolute inset-0 ${quarterTurns ? '' : 'hidden'}`} />

            {dimensions.width > 0 && stageSize.width > 0 && (
              <>
                <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${stageSize.width} ${stageSize.height}`} preserveAspectRatio="none" aria-hidden="true">
                  <polygon points={polygonPoints} fill="rgba(184,135,70,.13)" stroke="#F6D69B" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                  {gridLines.map((line) => (
                    <line key={line.key} {...line} stroke="rgba(255,248,231,.88)" strokeWidth="1.1" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
                  ))}
                </svg>

                {CORNER_NAMES.map((cornerName) => (
                  <button
                    key={cornerName}
                    type="button"
                    aria-label={`${CORNER_LABELS[cornerName]} crop corner. Use arrow keys for one-pixel precision nudges; hold Shift for ten pixels.`}
                    title={`${CORNER_LABELS[cornerName]} · drag or use arrow keys`}
                    onPointerDown={(event) => handlePointerDown(event, cornerName)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerEnd}
                    onPointerCancel={handlePointerEnd}
                    onFocus={() => setActiveCorner(cornerName)}
                    onKeyDown={(event) => handleCornerKeyDown(event, cornerName)}
                    className="absolute z-10 flex touch-none items-center justify-center rounded-full bg-transparent outline-none"
                    style={{
                      left: svgPoints[cornerName].x,
                      top: svgPoints[cornerName].y,
                      // Exact pixels (rem scales with the site font) and margins, because
                      // the site-wide button:hover rule removes transforms.
                      width: 44,
                      height: 44,
                      marginLeft: -22,
                      marginTop: -22,
                      cursor: 'grab',
                      touchAction: 'none',
                      transition: 'none',
                    }}
                  >
                    <span className={`flex h-7 w-7 items-center justify-center rounded-full border-[3px] border-[#FFF9EC] shadow-[0_2px_10px_rgba(0,0,0,.55)] ${activeCorner === cornerName ? 'bg-[#B88746] ring-4 ring-[#F5D99E]/40' : 'bg-[#26342C]'}`}>
                      <span className="h-1.5 w-1.5 rounded-full bg-white" />
                    </span>
                  </button>
                ))}

                {activeCorner && (
                  <div data-loupe className={`pointer-events-none absolute top-3 z-20 ${activePoint?.x >= 0.5 ? 'left-3' : 'right-3'} overflow-hidden rounded-xl border border-[#F0D5A5]/80 bg-[#17211B]/90 p-2 shadow-xl`}>
                    <canvas ref={loupeRef} width="160" height="160" className="block h-28 w-28 rounded-md bg-[#272B27] sm:h-40 sm:w-40" />
                    <p className="mt-1 text-center text-[8px] font-bold uppercase tracking-[.15em] text-[#F7E7C8]">Precision loupe · 4×</p>
                  </div>
                )}
              </>
            )}

            {(!dimensions.width || !stageSize.width) && !loadError && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-white/80">Loading full-resolution source photo…</div>
            )}
            {loadError && (
              <div role="alert" className="absolute inset-x-4 bottom-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-5 text-red-900">{loadError}</div>
            )}
          </div>
        ) : (
          <div className="flex min-h-80 items-center justify-center rounded-xl bg-[#272B27] text-sm text-white/80">No source image was provided.</div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#71685B]">
          <span>{dimensions.width && dimensions.height ? `Original source: ${dimensions.width.toLocaleString('en-IN')} × ${dimensions.height.toLocaleString('en-IN')} px` : 'Waiting for source dimensions'}</span>
          <span>Arrow keys move the selected corner by one pixel; hold Shift for ten.</span>
        </div>
        {onSizeChange && (
          <fieldset className="mt-3 rounded-xl border border-[#D5C5AA] bg-white/70 p-3">
            <legend className="px-1 text-[13px] font-semibold text-[#51483F]">Actual size of the painting, in inches</legend>
            <div className="flex flex-wrap items-end gap-3">
              {[['Width', 'widthIn', widthIn], ['Height', 'heightIn', heightIn]].map(([name, key, value]) => (
                <label key={key} className="text-[13px] text-[#51483F]">{name}
                  <input className="field mt-1 !w-28" type="number" inputMode="decimal" min="0.1" max="1000" step="0.01" value={value} disabled={busy} onChange={(event) => onSizeChange({ [key]: event.target.value })} />
                </label>
              ))}
              <p className="min-w-[180px] flex-1 text-[13px] leading-5 text-[#71685B]">Your painting is shown to collectors at exactly this shape and size.</p>
            </div>
          </fieldset>
        )}
        {error && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-5 text-red-900">{error}</p>}
      </div>

      <footer className={`flex flex-wrap items-center justify-between gap-3 border-t border-[#D5C5AA] bg-[#F2EBDD] px-4 py-4 sm:px-6 ${inline ? 'rounded-b-2xl' : ''}`}>
        <p className="max-w-xl text-[13px] leading-5 text-[#71685B]">The background is removed and the painting is straightened on your device. Its colours and brushwork are never retouched.</p>
        <button
          type="button"
          onClick={applyCrop}
          disabled={busy || !dimensions.width || !dimensions.height || Boolean(loadError)}
          className={`btn-primary ${inline ? 'w-full sm:w-auto' : ''}`}
        >
          {busy ? 'Preparing your painting…' : 'Use this painting'}
        </button>
      </footer>
    </>
  );

  useEffect(() => {
    if (inline || busy) return;
    const dismiss = event => { if (event.key === 'Escape') onCancel?.(); };
    window.addEventListener('keydown',dismiss,true);
    return () => window.removeEventListener('keydown',dismiss,true);
  }, [inline,busy,onCancel]);

  if (inline) {
    return (
      <section className="w-full min-w-0 overflow-hidden rounded-2xl border border-[#B88746]/60 bg-[#F7F1E6] shadow-sm" aria-labelledby="perspective-cropper-title" onClick={event=>{if (!busy && event.target===event.currentTarget) onCancel?.();}}>
        {editorContent}
      </section>
    );
  }

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-[#171B18]/85 p-2 backdrop-blur-sm sm:p-5" role="dialog" aria-modal="true" aria-labelledby="perspective-cropper-title">
      <div className="my-auto flex max-h-[96vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-[#B88746]/70 bg-[#F7F1E6] shadow-[0_26px_90px_rgba(0,0,0,.42)]">
        {editorContent}
      </div>
    </div>
  );
}
