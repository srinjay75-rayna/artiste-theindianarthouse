'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';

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

function distance(a, b, width, height) {
  const dx = (a.x - b.x) * width;
  const dy = (a.y - b.y) * height;
  return Math.hypot(dx, dy);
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

function solveLinearSystem(matrix, values) {
  const size = values.length;
  const rows = matrix.map((row, index) => [...row, values[index]]);

  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-12) {
      throw new Error('The selected four corners do not form a stable perspective crop.');
    }
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];

    const divisor = rows[column][column];
    for (let item = column; item <= size; item += 1) rows[column][item] /= divisor;

    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let item = column; item <= size; item += 1) {
        rows[row][item] -= factor * rows[column][item];
      }
    }
  }

  return rows.map((row) => row[size]);
}

function buildDestinationToSourceHomography(corners) {
  const destination = [
    { u: 0, v: 0, point: corners.topLeft },
    { u: 1, v: 0, point: corners.topRight },
    { u: 1, v: 1, point: corners.bottomRight },
    { u: 0, v: 1, point: corners.bottomLeft },
  ];
  const matrix = [];
  const values = [];

  for (const { u, v, point } of destination) {
    const x = point.x;
    const y = point.y;
    matrix.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    values.push(x);
    matrix.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    values.push(y);
  }

  const [a, b, c, d, e, f, g, h] = solveLinearSystem(matrix, values);
  return {
    row0: [a, b, c],
    row1: [d, e, f],
    row2: [g, h, 1],
  };
}

/** Native pixel size of an <img> or a rotated in-memory <canvas>. */
function sourceDimensions(source) {
  return {
    width: Number(source?.naturalWidth || source?.width || 0),
    height: Number(source?.naturalHeight || source?.height || 0),
  };
}

/**
 * Rotates the original bitmap clockwise in 90° steps at native resolution.
 * Quarter turns land exactly on the pixel grid, so nothing is resampled.
 */
function rotateBitmapClockwise(image, quarterTurns) {
  const { width, height } = sourceDimensions(image);
  const turns = ((quarterTurns % 4) + 4) % 4;
  const sideways = turns % 2 === 1;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? height : width;
  canvas.height = sideways ? width : height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser could not rotate this photo.');
  context.imageSmoothingEnabled = false;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((turns * Math.PI) / 2);
  context.drawImage(image, -width / 2, -height / 2, width, height);
  // Some mobile browsers return a blank canvas past their memory limit.
  context.setTransform(1, 0, 0, 1, 0, 0);
  const probe = context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;
  if (probe[3] === 0) {
    const reference = document.createElement('canvas');
    reference.width = 1;
    reference.height = 1;
    const referenceContext = reference.getContext('2d');
    referenceContext?.drawImage(image, width >> 1, height >> 1, 1, 1, 0, 0, 1, 1);
    if (referenceContext && referenceContext.getImageData(0, 0, 1, 1).data[3] !== 0) {
      canvas.width = 0;
      canvas.height = 0;
      throw new Error('This photo is too large for your device to rotate. Rotate it in your phone’s gallery and choose it again.');
    }
  }
  return canvas;
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('The browser could not prepare the perspective crop renderer.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || 'Shader compilation failed.';
    gl.deleteShader(shader);
    throw new Error(message);
  }
  return shader;
}

function renderPerspectiveWithWebGL(image, width, height, homography) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: false,
    depth: false,
    preserveDrawingBuffer: true,
    premultipliedAlpha: false,
    stencil: false,
  });
  if (!gl) throw new Error('WebGL is unavailable in this browser.');

  const source = sourceDimensions(image);
  const fragmentPrecision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  if (!fragmentPrecision || fragmentPrecision.precision < 23) {
    throw new Error('This GPU has no 32-bit fragment precision.');
  }
  // Browsers may silently allocate a smaller buffer than requested and stretch
  // it, which looks like mosaic blocks. Use the CPU path instead when they do.
  if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    throw new Error('The browser reduced the GPU canvas resolution.');
  }

  const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0);
  const maxRenderbufferSize = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 0);
  const viewportLimit = gl.getParameter(gl.MAX_VIEWPORT_DIMS) || [0, 0];
  if (
    source.width > maxTextureSize ||
    source.height > maxTextureSize ||
    width > maxRenderbufferSize ||
    height > maxRenderbufferSize ||
    width > Number(viewportLimit[0] || 0) ||
    height > Number(viewportLimit[1] || 0)
  ) {
    throw new Error('This image exceeds the browser GPU canvas limit.');
  }

  const vertexSource = `
    precision highp float;
    attribute vec2 aPosition;
    varying vec2 vUv;
    void main() {
      vUv = (aPosition + 1.0) * 0.5;
      gl_Position = vec4(aPosition, 0.0, 1.0);
    }
  `;
  const fragmentSource = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uImage;
    uniform vec3 uRow0;
    uniform vec3 uRow1;
    uniform vec3 uRow2;
    void main() {
      vec3 destination = vec3(vUv.x, 1.0 - vUv.y, 1.0);
      float denominator = dot(uRow2, destination);
      vec2 sourceUv = vec2(dot(uRow0, destination), dot(uRow1, destination)) / denominator;
      gl_FragColor = texture2D(uImage, sourceUv);
    }
  `;

  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error('The browser could not prepare the perspective crop program.');
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || 'The perspective crop program could not be linked.');
  }

  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -1, -1,
    1, -1,
    -1, 1,
    1, 1,
  ]), gl.STATIC_DRAW);
  const positionLocation = gl.getAttribLocation(program, 'aPosition');
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.uniform1i(gl.getUniformLocation(program, 'uImage'), 0);
  gl.uniform3fv(gl.getUniformLocation(program, 'uRow0'), new Float32Array(homography.row0));
  gl.uniform3fv(gl.getUniformLocation(program, 'uRow1'), new Float32Array(homography.row1));
  gl.uniform3fv(gl.getUniformLocation(program, 'uRow2'), new Float32Array(homography.row2));

  gl.viewport(0, 0, width, height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.finish();

  const failed = gl.getError();
  if (failed !== gl.NO_ERROR) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    throw new Error(`The browser could not render the full-resolution crop (WebGL ${failed}).`);
  }

  // preserveDrawingBuffer keeps the rendered pixels available to canvas.toBlob.
  gl.deleteTexture(texture);
  gl.deleteBuffer(buffer);
  gl.deleteProgram(program);
  return canvas;
}

async function renderPerspectiveWithCanvas(image, width, height, homography) {
  const { width: sourceWidth, height: sourceHeight } = sourceDimensions(image);
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = sourceWidth;
  sourceCanvas.height = sourceHeight;
  const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceContext) throw new Error('The browser could not read the original image pixels.');
  sourceContext.drawImage(image, 0, 0, sourceWidth, sourceHeight);
  const sourceData = sourceContext.getImageData(0, 0, sourceWidth, sourceHeight).data;

  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = width;
  outputCanvas.height = height;
  const outputContext = outputCanvas.getContext('2d', { alpha: true });
  if (!outputContext) throw new Error('The browser could not create the full-resolution crop canvas.');

  // Same projective mapping as the WebGL path, so both give the same picture.
  const [a, b, c] = homography.row0;
  const [d, e, f] = homography.row1;
  const [g, h, i] = homography.row2;
  const outputChunkRows = 48;

  for (let yStart = 0; yStart < height; yStart += outputChunkRows) {
    const rows = Math.min(outputChunkRows, height - yStart);
    const outputImage = outputContext.createImageData(width, rows);
    const destination = outputImage.data;

    for (let localY = 0; localY < rows; localY += 1) {
      const y = yStart + localY;
      const v = (y + 0.5) / height;
      for (let x = 0; x < width; x += 1) {
        const u = (x + 0.5) / width;
        const denominator = g * u + h * v + i;
        const sx = clamp(((a * u + b * v + c) / denominator) * sourceWidth - 0.5, 0, sourceWidth - 1);
        const sy = clamp(((d * u + e * v + f) / denominator) * sourceHeight - 0.5, 0, sourceHeight - 1);
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const x1 = Math.min(sourceWidth - 1, x0 + 1);
        const y1 = Math.min(sourceHeight - 1, y0 + 1);
        const fx = sx - x0;
        const fy = sy - y0;
        const p00 = (y0 * sourceWidth + x0) * 4;
        const p10 = (y0 * sourceWidth + x1) * 4;
        const p01 = (y1 * sourceWidth + x0) * 4;
        const p11 = (y1 * sourceWidth + x1) * 4;
        const out = (localY * width + x) * 4;

        for (let channel = 0; channel < 4; channel += 1) {
          const top = sourceData[p00 + channel] * (1 - fx) + sourceData[p10 + channel] * fx;
          const bottom = sourceData[p01 + channel] * (1 - fx) + sourceData[p11 + channel] * fx;
          destination[out + channel] = Math.round(top * (1 - fy) + bottom * fy);
        }
      }
    }

    outputContext.putImageData(outputImage, 0, yStart);
    // Yield to the browser between tiles so the page remains responsive.
    if (yStart + rows < height) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }

  sourceCanvas.width = 0;
  sourceCanvas.height = 0;
  return outputCanvas;
}

function outputMimeType(file, imageUrl) {
  const type = String(file?.type || '').toLowerCase();
  if (type === 'image/png') return 'image/png';
  if (/\.png(?:$|[?#])/i.test(String(imageUrl || ''))) return 'image/png';
  return 'image/jpeg';
}

function outputFileName(file, imageUrl, mimeType) {
  const sourceName = String(file?.name || String(imageUrl || '').split(/[?#]/)[0].split('/').pop() || 'artwork');
  const stem = sourceName.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 90) || 'artwork';
  return `${stem}-perspective-crop.${mimeType === 'image/png' ? 'png' : 'jpg'}`;
}

async function canvasToBlob(canvas, mimeType) {
  const blob = await new Promise((resolve) => {
    if (mimeType === 'image/png') canvas.toBlob(resolve, mimeType);
    else canvas.toBlob(resolve, mimeType, 0.98);
  });
  if (!blob) throw new Error('The browser could not export the full-resolution crop.');
  return blob;
}

export default function PerspectiveArtworkCropper({
  file = null,
  imageUrl = '',
  targetAspectRatio = null,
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
    const size = 40;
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
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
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
    setCorners(INITIAL_CORNERS);
    setActiveCorner('topLeft');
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
      setCorners(INITIAL_CORNERS);
      setActiveCorner('topLeft');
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
    // A small magnetic zone makes it easier to land precisely on the source
    // image edge without pulling the crop outside the photograph.
    if (x < 0.008) x = 0;
    else if (x > 0.992) x = 1;
    if (y < 0.008) y = 0;
    else if (y > 0.992) y = 1;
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

      const sourcePoints = {
        topLeft: { x: corners.topLeft.x * dimensions.width, y: corners.topLeft.y * dimensions.height },
        topRight: { x: corners.topRight.x * dimensions.width, y: corners.topRight.y * dimensions.height },
        bottomRight: { x: corners.bottomRight.x * dimensions.width, y: corners.bottomRight.y * dimensions.height },
        bottomLeft: { x: corners.bottomLeft.x * dimensions.width, y: corners.bottomLeft.y * dimensions.height },
      };
      const outputWidth = Math.max(
        1,
        Math.round(Math.max(
          distance(sourcePoints.topLeft, sourcePoints.topRight, 1, 1),
          distance(sourcePoints.bottomLeft, sourcePoints.bottomRight, 1, 1),
        )),
      );
      const outputHeight = Math.max(
        1,
        Math.round(Math.max(
          distance(sourcePoints.topLeft, sourcePoints.bottomLeft, 1, 1),
          distance(sourcePoints.topRight, sourcePoints.bottomRight, 1, 1),
        )),
      );
      if (outputWidth < 50 || outputHeight < 50) {
        throw new Error('The selected crop is too small. Enlarge the four-corner selection.');
      }
      if (outputWidth * outputHeight > 160_000_000) {
        throw new Error('This crop is larger than the browser can safely export in one image. Please select a smaller source photo.');
      }

      const homography = buildDestinationToSourceHomography(corners);
      const image = sourceRef.current;
      const mimeType = outputMimeType(file, imageUrl);
      let canvas;
      try {
        canvas = renderPerspectiveWithWebGL(image, outputWidth, outputHeight, homography);
      } catch (webglError) {
        console.warn('[Perspective Artwork Cropper] WebGL rendering unavailable; using the local Canvas fallback:', webglError?.message || webglError);
        canvas = await renderPerspectiveWithCanvas(image, outputWidth, outputHeight, homography);
      }

      const blob = await canvasToBlob(canvas, mimeType);
      canvas.width = 0;
      canvas.height = 0;
      if (blob.size > 50 * 1024 * 1024) {
        throw new Error('The full-resolution crop exceeds the 50 MB artwork upload limit. Use a smaller source photo or a less compressed original.');
      }

      const resultFile = new File([blob], outputFileName(file, imageUrl, mimeType), {
        type: mimeType,
        lastModified: Date.now(),
      });
      const previewUrl = URL.createObjectURL(blob);
      onApply?.({ file: resultFile, previewUrl, width: outputWidth, height: outputHeight });
    } catch (cropError) {
      setError(cropError?.message || 'The perspective crop could not be exported.');
      setBusy(false);
    }
  }

  const targetRatio = Number(targetAspectRatio);
  const ratioLabel = Number.isFinite(targetRatio) && targetRatio > 0
    ? `Reference artwork ratio ${targetRatio.toFixed(3)}:1 · the crop itself follows your four corners.`
    : 'The exported ratio follows your four selected corners.';

  const editorContent = (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D5C5AA] px-4 py-4 sm:px-6">
        <div>
          <p className="text-[9px] font-bold uppercase tracking-[.22em] text-[#9A713F]">Artiste™ · Original Painting Studio</p>
          <h2 id="perspective-cropper-title" className="mt-1 font-display text-2xl text-[#252923] sm:text-3xl">Crop &amp; Straighten 4 Corners</h2>
          <p className="mt-1 text-[11px] text-[#71685B]">Drag each handle onto the artwork’s physical edge. The source photo stays unchanged until you apply.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={rotateClockwise} disabled={busy || !dimensions.width || Boolean(loadError)} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#B88746] bg-white px-4 py-2 text-[10px] font-bold uppercase tracking-[.16em] text-[#6D4F27] transition hover:bg-[#F6ECDD] disabled:opacity-50"><RotateCw size={14} aria-hidden="true" /> Rotate 90°</button>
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
                  <div data-loupe className={`pointer-events-none absolute top-3 z-20 ${activeCorner === 'topRight' || activeCorner === 'bottomRight' ? 'left-3' : 'right-3'} overflow-hidden rounded-xl border border-[#F0D5A5]/80 bg-[#17211B]/90 p-2 shadow-xl`}>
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
          <span>{ratioLabel}</span>
          <span>Arrow keys: 1 source pixel · Shift + arrows: 10 pixels</span>
        </div>
        {error && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs leading-5 text-red-900">{error}</p>}
      </div>

      <footer className={`flex flex-wrap items-center justify-between gap-3 border-t border-[#D5C5AA] bg-[#F2EBDD] px-4 py-4 sm:px-6 ${inline ? 'rounded-b-2xl' : ''}`}>
        <p className="max-w-xl text-[10px] leading-5 text-[#71685B]">Local browser processing only. The output is perspective-unwarped from the original pixels; no external image API, retouching or colour filter is used.</p>
        <button
          type="button"
          onClick={applyCrop}
          disabled={busy || !dimensions.width || !dimensions.height || Boolean(loadError)}
          className={`inline-flex items-center justify-center gap-2 rounded-full border border-[#B88746] bg-[#18221D] px-6 py-3 text-[10px] font-bold uppercase tracking-[.17em] text-[#F7F1E3] shadow-md transition hover:bg-[#2F4239] hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-50 ${inline ? 'w-full sm:w-auto' : ''}`}
        >
          {busy ? 'Rendering full-resolution crop…' : 'Apply Crop & Straighten'}
        </button>
      </footer>
    </>
  );

  if (inline) {
    return (
      <section className="w-full min-w-0 overflow-hidden rounded-2xl border border-[#B88746]/60 bg-[#F7F1E6] shadow-sm" aria-labelledby="perspective-cropper-title">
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
