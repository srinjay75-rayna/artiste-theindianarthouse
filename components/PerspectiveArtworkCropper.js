'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  topLeft: { x: 0, y: 0 },
  topRight: { x: 1, y: 0 },
  bottomRight: { x: 1, y: 1 },
  bottomLeft: { x: 0, y: 1 },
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
  if (turns.some((turn) => turn < 1)) return false;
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
  const scale = Math.min(Math.max(1, containerWidth - 44) / sourceWidth, Math.max(1, containerHeight - 44) / sourceHeight);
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
  initialCrop = null,
  resizePainting = null,
  loadResizeSource,
  allowLightCorrection = false,
  onApply,
  onCancel,
}) {
  const resizeLoader = useRef(loadResizeSource);
  const stageRef = useRef(null);
  const dialogRef = useRef(null);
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
  const [correctLight, setCorrectLight] = useState(allowLightCorrection && (initialCrop?.correctLight ?? true));
  const [lightingWarning, setLightingWarning] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [placedPoints, setPlacedPoints] = useState(null);
  const targetRatio = Number(widthIn) > 0 && Number(heightIn) > 0 ? Number(widthIn) / Number(heightIn) : null;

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
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    releaseRotatedCanvas();
    sourceRef.current = null;
    setBusy(false);
    dragRef.current = null;
    setQuarterTurns(0);
    setDimensions({ width: 0, height: 0 });
    setStageSize({ width: 0, height: 0 });
    setCorners(INITIAL_CORNERS);
    setPlacedPoints(null);
    setActiveCorner('topLeft');
    setLoadError('');
    setError('');

    if (resizePainting) {
      const controller = new AbortController();
      let localUrl;
      resizeLoader.current(resizePainting, controller.signal).then(source => {
        if (controller.signal.aborted) return;
        if (source instanceof Blob) localUrl = URL.createObjectURL(source);
        setSourceUrl(localUrl || source);
      }).catch(error => {
        if (!controller.signal.aborted) setLoadError(error.message || 'Could not open the painting.');
      });
      return () => {
        controller.abort();
        if (localUrl) URL.revokeObjectURL(localUrl);
      };
    }
    if (file) {
      const url = URL.createObjectURL(file);
      localUrlRef.current = url;
      setSourceUrl(url);
      return () => {
        sourceRef.current = null;
        URL.revokeObjectURL(url);
        if (localUrlRef.current === url) localUrlRef.current = '';
      };
    }
    setSourceUrl(String(imageUrl || '').trim());
    return undefined;
  }, [file, imageUrl, resizePainting, releaseRotatedCanvas]);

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
    setPlacedPoints(null);
    setLightingWarning(false);
    try {
      const result = detectArtworkCorners(source, targetRatio);
      setLightingWarning(result.unevenLighting);
      const size = sourceDimensions(source);
      const usable = result.found && result.confidence >= 0.85 && isValidQuadrilateral(result.corners, size.width, size.height);
      setCorners(usable ? result.corners : INITIAL_CORNERS);
      setDetection(usable ? 'found' : 'manual');
      setActiveCorner(null);
      if (usable && result.confidence >= .92) return result.corners;
    } catch (detectionError) {
      console.warn('[Artwork edges]', detectionError?.message || detectionError);
      setCorners(INITIAL_CORNERS);
      setDetection('manual');
    }
    setActiveCorner(null);
  }, [targetRatio]);

  function showSource(image, turns) {
    const canvas = turns ? rotateBitmapClockwise(image, turns) : null;
    releaseRotatedCanvas();
    rotatedCanvasRef.current = canvas;
    sourceRef.current = canvas || image;
    if (canvas && rotatedHostRef.current) {
      canvas.className = 'block h-full w-full';
      canvas.setAttribute('aria-hidden', 'true');
      rotatedHostRef.current.replaceChildren(canvas);
    }
    setQuarterTurns(turns);
    setDimensions(sourceDimensions(sourceRef.current));
  }

  function handleImageLoad(event) {
    const image = event.currentTarget;
    if (!image.naturalWidth || !image.naturalHeight) {
      setLoadError('The selected image could not be decoded by this browser.');
      return;
    }
    imageRef.current = image;
    if (rotatedCanvasRef.current) return;
    try {
      showSource(image, initialCrop?.quarterTurns || 0);
      if (resizePainting) {
        setCorners(initialCrop ? Object.fromEntries(CORNER_NAMES.map((name, index) => [name, initialCrop[index]])) : INITIAL_CORNERS);
        setActiveCorner(null);
      } else if (initialCrop?.corners) {
        setCorners(initialCrop.corners);
        setDetection('previous');
      } else {
        const automatic = findEdges(sourceRef.current);
        if (automatic && file && !initialCrop) applyCrop(automatic);
      }
    } catch (sourceError) {
      showSource(image, 0);
      findEdges(image);
      setError(sourceError.message);
    }
    setLoadError('');
  }

  function rotateClockwise() {
    const image = imageRef.current;
    if (busy || !image || !dimensions.width) return;
    const nextTurns = (quarterTurns + 1) % 4;
    setError('');
    try {
      // Always rotate from the untouched original, never from an earlier turn.
      dragRef.current = null;
      showSource(image, nextTurns);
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

  function startEdgeDrag(event, edge) {
    if (event.button !== 0 || busy) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, edge, origin: pointerToImagePoint(event), start: corners };
    setActiveCorner(null);
  }

  function placeCorner(event) {
    if (!placedPoints || busy || !dimensions.width) return;
    const point = pointerToImagePoint(event);
    if (!point || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;
    setError('');
    const next = [...placedPoints, point];
    if (next.length < 4) {
      setPlacedPoints(next);
      return;
    }
    const selection = Object.fromEntries(CORNER_NAMES.map((name, index) => [name, next[index]]));
    if (!isValidQuadrilateral(selection, dimensions.width, dimensions.height)) {
      setError('Start again at the top left, then select top right, bottom right and bottom left.');
      setPlacedPoints([]);
      return;
    }
    setCorners(selection);
    setPlacedPoints(null);
    setDetection('previous');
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
    if (drag.edge !== undefined) {
      const names = [CORNER_NAMES[drag.edge], CORNER_NAMES[(drag.edge + 1) % 4]];
      const [a, b] = names.map(name => drag.start[name]);
      // Project the drag onto the edge normal in screen pixels, including
      // sloped edges on portrait and landscape images.
      const nx = (a.y - b.y) * imageRect.height;
      const ny = (b.x - a.x) * imageRect.width;
      const distance = ((point.x - drag.origin.x) * imageRect.width * nx +
        (point.y - drag.origin.y) * imageRect.height * ny) / (nx * nx + ny * ny);
      const dx = distance * nx / imageRect.width;
      const dy = distance * ny / imageRect.height;
      let fraction = 1;
      for (const endpoint of [a, b]) {
        if (dx) fraction = Math.min(fraction, ((dx > 0 ? 1 : 0) - endpoint.x) / dx);
        if (dy) fraction = Math.min(fraction, ((dy > 0 ? 1 : 0) - endpoint.y) / dy);
      }
      const next = { ...drag.start };
      for (const name of names) next[name] = {
        x: clamp(next[name].x + fraction * dx, 0, 1),
        y: clamp(next[name].y + fraction * dy, 0, 1),
      };
      if (isValidQuadrilateral(next, dimensions.width, dimensions.height)) setCorners(next);
      return;
    }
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

  async function applyCrop(selection = corners) {
    const source = sourceRef.current;
    if (busy || !source) return;
    const size = sourceDimensions(source);
    setBusy(true);
    setError('');
    try {
      if (!isValidQuadrilateral(selection, size.width, size.height)) {
        throw new Error('Move the four corners so they form a complete, non-crossing quadrilateral around the artwork.');
      }

      if (resizePainting) {
        onApply(CORNER_NAMES.map(name => selection[name]));
        return;
      }
      const result = await straightenArtwork({ source, corners: selection, widthIn, heightIn, file, imageUrl, correctLight });
      if (sourceRef.current !== source) {
        URL.revokeObjectURL(result.previewUrl);
        return;
      }
      onApply?.({ ...result, corners: selection, quarterTurns });
    } catch (cropError) {
      setError(cropError?.message || 'The perspective crop could not be exported.');
      setBusy(false);
    }
  }

  const guidance = {
    found: 'Check the suggested corners against the painted surface. Place them where the art meets the inside of the frame or mat.',
    check: 'Check the suggested corners. Drag them onto the inside edges of the painting, or place all four yourself.',
    manual: 'Use Place four corners to select the painted surface, or drag the handles to the inside edges.',
    previous: 'Drag the handles to refine the selection. The area inside the outline becomes the main gallery image.',
  }[detection] || 'Reading your photo…';
  const imageStyle = { left: imageRect.left, top: imageRect.top, width: imageRect.width, height: imageRect.height };

  const editorContent = (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D5C5AA] px-4 py-4 sm:px-6">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[.22em] text-[#9A713F]">Your painting</p>
          <h2 id="perspective-cropper-title" className="mt-1 font-display text-2xl text-[#252923] sm:text-3xl">{resizePainting ? 'Resize painting' : 'Select the painting'}</h2>
          <p className="mt-1 max-w-xl text-[13px] leading-6 text-[#51483F]" role="status" aria-live="polite">{resizePainting ? 'Drag any side inward or outward. Move individual corners to follow an angled edge.' : guidance}</p>
          {lightingWarning && <p className="mt-1 max-w-xl text-sm text-amber-900">
            One side of this photo looks darker. If this comes from a shadow, try photographing the work in even, indirect light.
          </p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!resizePainting && <button type="button" onClick={() => sourceRef.current && findEdges(sourceRef.current)} disabled={busy || !dimensions.width || Boolean(loadError)} className="studio-pill"><ScanLine size={15} aria-hidden="true" /> Find edges</button>}
          <button type="button" onClick={() => { setPlacedPoints([]); setActiveCorner(null); setError(''); }} disabled={busy || !dimensions.width} className="studio-pill">Place four corners</button>
          <button type="button" onClick={() => {
            setCorners({ topLeft: { x: 0, y: 0 }, topRight: { x: 1, y: 0 }, bottomRight: { x: 1, y: 1 }, bottomLeft: { x: 0, y: 1 } });
            setPlacedPoints(null);
            setActiveCorner(null);
            setError('');
            setDetection('previous');
          }} disabled={busy || !dimensions.width} className="studio-pill">Use entire photo</button>
          {!resizePainting && <button type="button" onClick={rotateClockwise} disabled={busy || !dimensions.width || Boolean(loadError)} className="studio-pill"><RotateCw size={14} aria-hidden="true" /> Rotate 90°</button>}
          <button type="button" onClick={onCancel} disabled={busy} className="min-h-11 rounded-full border border-[#C9B99F] px-4 py-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#51483F] transition hover:bg-white disabled:opacity-50">Cancel</button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
        {placedPoints && <p className="mb-2 text-sm font-semibold" role="status">Select {placedPoints.length + 1} of 4 · {CORNER_LABELS[CORNER_NAMES[placedPoints.length]]}</p>}
        {sourceUrl ? (
          <div
            ref={stageRef}
            className={`relative mx-auto h-[clamp(250px,48dvh,620px)] w-full overflow-hidden rounded-xl border border-[#B8AA94] bg-[#272B27] shadow-inner ${placedPoints ? 'cursor-crosshair' : ''}`}
            onClick={placeCorner}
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
              className={`pointer-events-none absolute select-none object-contain ${quarterTurns ? 'invisible' : ''}`}
              style={imageStyle}
            />
            <div ref={rotatedHostRef} style={imageStyle} className={`pointer-events-none absolute ${quarterTurns ? '' : 'hidden'}`} />

            {dimensions.width > 0 && stageSize.width > 0 && (
              <>
                {placedPoints ? <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
                  {placedPoints.map((point, index) => <circle key={index} cx={imageRect.left + point.x * imageRect.width} cy={imageRect.top + point.y * imageRect.height} r="6" fill="#F6D69B" />)}
                </svg> : <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${stageSize.width} ${stageSize.height}`} preserveAspectRatio="none" aria-hidden="true">
                  <path d={`M0 0H${stageSize.width}V${stageSize.height}H0Z M${polygonPoints.split(' ').join('L')}Z`} fill="rgba(15,18,16,.42)" fillRule="evenodd" />
                  <polygon points={polygonPoints} fill="none" stroke="#F6D69B" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                  {resizePainting && CORNER_NAMES.map((name, edge) => {
                    const a = svgPoints[name], b = svgPoints[CORNER_NAMES[(edge + 1) % 4]];
                    return <line key={name} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth="20"
                      pointerEvents="stroke" style={{ cursor: edge % 2 ? 'ew-resize' : 'ns-resize' }}
                      onPointerDown={event => startEdgeDrag(event, edge)} />;
                  })}
                  {gridLines.map((line) => (
                    <line key={line.key} {...line} stroke="rgba(255,248,231,.88)" strokeWidth="1.1" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
                  ))}
                </svg>}

                {resizePainting && !placedPoints && CORNER_NAMES.map((name, edge) => {
                  const a = svgPoints[name], b = svgPoints[CORNER_NAMES[(edge + 1) % 4]];
                  const label = ['Top', 'Right', 'Bottom', 'Left'][edge];
                  return <button key={label} type="button" aria-label={`Drag ${label.toLowerCase()} edge`}
                    className="absolute z-10 grid h-11 w-11 touch-none place-items-center"
                    style={{ left: (a.x + b.x) / 2 - 22, top: (a.y + b.y) / 2 - 22, cursor: edge % 2 ? 'ew-resize' : 'ns-resize' }}
                    onPointerDown={event => startEdgeDrag(event, edge)}>
                    <span className="block rounded-sm border-2 border-white bg-[#26342C]" style={{ width: edge % 2 ? 9 : 24, height: edge % 2 ? 24 : 9 }} />
                  </button>;
                })}
                {!placedPoints && CORNER_NAMES.map((cornerName) => (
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
          <div className="flex min-h-80 items-center justify-center rounded-xl bg-[#272B27] text-sm text-white/80">{loadError || (resizePainting ? 'Loading the painting...' : 'No source image was provided.')}</div>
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

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D5C5AA] bg-[#F2EBDD] px-4 py-4 sm:px-6">
        {allowLightCorrection ? <label className="max-w-xl text-sm">
          <input type="checkbox" checked={correctLight} disabled={busy} onChange={event=>setCorrectLight(event.target.checked)} /> Reduce uneven lighting on the gallery copy. Review the colours before publishing. Your original stays unchanged.
        </label> : <p>{resizePainting ? 'Your original file keeps its full resolution.' : 'Only the crop and perspective will change.'}</p>}
        <button
          type="button"
          onClick={() => applyCrop()}
          disabled={busy || !dimensions.width || !dimensions.height || Boolean(loadError) || Boolean(placedPoints)}
          className="btn-primary"
        >
          {busy ? 'Preparing your painting…' : resizePainting ? 'Apply resize' : 'Use this painting'}
        </button>
      </footer>
    </>
  );

  useEffect(() => {
    const handleKey = (event) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onCancel?.();
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      const controls = dialog?.querySelectorAll('button:not(:disabled), input:not(:disabled)');
      if (!controls?.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [busy,onCancel]);

  return createPortal(
    <div ref={dialogRef} tabIndex={-1} className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-[#171B18]/85 p-2 backdrop-blur-sm sm:p-5" role="dialog" aria-modal="true" aria-labelledby="perspective-cropper-title">
      <div className="my-auto flex max-h-[96vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-[#B88746]/70 bg-[#F7F1E6] shadow-[0_26px_90px_rgba(0,0,0,.42)]">
        {editorContent}
      </div>
    </div>,
    document.body,
  );
}
