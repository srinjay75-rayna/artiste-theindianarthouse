import { findArtworkCorners } from '@/lib/artwork-edges';

/*
 * Turns a photograph of a painting into the painting itself: finds its edges,
 * straightens the perspective and exports it at the true width : height.
 * Everything runs in the artist's browser. Pixels are only repositioned; there
 * is no retouching, colour change or generated content.
 */

const CORNER_ORDER = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];
const PRINT_DPI = 300;
const MAX_LONG_SIDE = 6000;
const MAX_FILE_BYTES = 48 * 1024 * 1024;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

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
export function sourceDimensions(source) {
  return {
    width: Number(source?.naturalWidth || source?.width || 0),
    height: Number(source?.naturalHeight || source?.height || 0),
  };
}

/**
 * Rotates the original bitmap clockwise in 90° steps at native resolution.
 * Quarter turns land exactly on the pixel grid, so nothing is resampled.
 */
export function rotateBitmapClockwise(image, quarterTurns) {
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

function renderPerspectiveWithWebGL(image, width, height, homography, enlarging) {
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
    uniform vec2 uSize;
    uniform float uEnlarging;
    vec4 cubicWeights(float t) {
      float t2 = t * t; float t3 = t2 * t;
      return vec4(-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1.0, -1.5 * t3 + 2.0 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2);
    }
    // Catmull-Rom: keeps brush edges crisp when the output has more pixels than the photo.
    vec4 cubic(vec2 uv) {
      vec2 position = uv * uSize - 0.5;
      vec2 base = floor(position);
      vec4 wx = cubicWeights(position.x - base.x);
      vec4 wy = cubicWeights(position.y - base.y);
      vec4 sum = vec4(0.0);
      for (int j = 0; j < 4; j++) {
        float y = (base.y + float(j) - 0.5) / uSize.y;
        vec4 row = texture2D(uImage, vec2((base.x - 0.5) / uSize.x, y)) * wx.x
          + texture2D(uImage, vec2((base.x + 0.5) / uSize.x, y)) * wx.y
          + texture2D(uImage, vec2((base.x + 1.5) / uSize.x, y)) * wx.z
          + texture2D(uImage, vec2((base.x + 2.5) / uSize.x, y)) * wx.w;
        sum += row * (j == 0 ? wy.x : j == 1 ? wy.y : j == 2 ? wy.z : wy.w);
      }
      return clamp(sum, 0.0, 1.0);
    }
    void main() {
      vec3 destination = vec3(vUv.x, 1.0 - vUv.y, 1.0);
      float denominator = dot(uRow2, destination);
      vec2 sourceUv = vec2(dot(uRow0, destination), dot(uRow1, destination)) / denominator;
      gl_FragColor = uEnlarging > 0.5 ? cubic(sourceUv) : texture2D(uImage, sourceUv);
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

  gl.uniform2f(gl.getUniformLocation(program, 'uSize'), source.width, source.height);
  gl.uniform1f(gl.getUniformLocation(program, 'uEnlarging'), enlarging ? 1 : 0);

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

async function canvasToBlob(canvas, mimeType, quality = 0.98) {
  const blob = await new Promise((resolve) => {
    if (mimeType === 'image/png') canvas.toBlob(resolve, mimeType);
    else canvas.toBlob(resolve, mimeType, quality);
  });
  if (!blob) throw new Error('The browser could not export the full-resolution crop.');
  return blob;
}


/** Suggests the painting's corners. `found` is false when the edges are unclear. */
export function detectArtworkCorners(source) {
  const { width, height } = sourceDimensions(source);
  const scale = Math.min(1, 480 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const result = findArtworkCorners(data, canvas.width, canvas.height);
  return {
    found: result.found,
    confidence: result.confidence,
    corners: Object.fromEntries(CORNER_ORDER.map((name, index) => [name, result.corners[index]])),
  };
}

/** Chooses the export size from the photographed detail and the painting's real inches. */
export function exportSize({ corners, sourceWidth, sourceHeight, widthIn = 0, heightIn = 0 }) {
  const side = (a, b) => Math.hypot((corners[a].x - corners[b].x) * sourceWidth, (corners[a].y - corners[b].y) * sourceHeight);
  let width = Math.max(side('topLeft', 'topRight'), side('bottomLeft', 'bottomRight'));
  let height = Math.max(side('topLeft', 'bottomLeft'), side('topRight', 'bottomRight'));
  const measured = width / height;
  let ratioMatches = true;
  if (widthIn > 0 && heightIn > 0) {
    const real = widthIn / heightIn;
    ratioMatches = Math.abs(Math.log(measured / real)) < 0.3;
    // The tape measure beats the photo, which foreshortens a tilted painting.
    if (ratioMatches) {
      if (measured < real) width = height * real;
      else height = width / real;
    }
  }
  const native = Math.max(width, height);
  const printReady = Math.max(widthIn, heightIn) * PRINT_DPI;
  const longSide = Math.max(native, Math.min(printReady, native * 2, MAX_LONG_SIDE));
  const scale = Math.min(longSide, 12000) / native;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    nativeWidth: Math.max(1, Math.round(width)),
    nativeHeight: Math.max(1, Math.round(height)),
    enlarging: scale > 1.02,
    ratioMatches,
  };
}

/** Renders the straightened painting and returns an uploadable file. */
export async function straightenArtwork({ source, corners, widthIn = 0, heightIn = 0, file = null, imageUrl = '' }) {
  const { width: sourceWidth, height: sourceHeight } = sourceDimensions(source);
  const size = exportSize({ corners, sourceWidth, sourceHeight, widthIn: Number(widthIn) || 0, heightIn: Number(heightIn) || 0 });
  if (size.nativeWidth < 50 || size.nativeHeight < 50) throw new Error('The selected area is too small. Move the four corners further apart.');
  const homography = buildDestinationToSourceHomography(corners);
  let { width, height } = size;
  let canvas;
  try {
    canvas = renderPerspectiveWithWebGL(source, width, height, homography, size.enlarging);
  } catch (webglError) {
    console.warn('[Artwork straightener] Using the slower local renderer:', webglError?.message || webglError);
    width = size.nativeWidth;
    height = size.nativeHeight;
    canvas = await renderPerspectiveWithCanvas(source, width, height, homography);
  }
  let mimeType = outputMimeType(file, imageUrl);
  let blob = await canvasToBlob(canvas, mimeType);
  if (blob.size > MAX_FILE_BYTES) {
    mimeType = 'image/jpeg';
    blob = await canvasToBlob(canvas, mimeType, 0.96);
  }
  if (blob.size > MAX_FILE_BYTES) blob = await canvasToBlob(canvas, mimeType, 0.88);
  canvas.width = 0;
  canvas.height = 0;
  if (blob.size > MAX_FILE_BYTES) throw new Error('The straightened painting is larger than the 50 MB upload limit. Choose a smaller photo.');
  return {
    file: new File([blob], outputFileName(file, imageUrl, mimeType), { type: mimeType, lastModified: Date.now() }),
    previewUrl: URL.createObjectURL(blob),
    width,
    height,
    ratioMatches: size.ratioMatches,
  };
}

/** Re-renders an earlier result after the artist corrects the painting's size. */
export async function restraightenArtwork(original, { corners, quarterTurns = 0, widthIn, heightIn }) {
  const url = URL.createObjectURL(original);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The original photo could not be read again.'));
      element.src = url;
    });
    const source = quarterTurns ? rotateBitmapClockwise(image, quarterTurns) : image;
    return await straightenArtwork({ source, corners, widthIn, heightIn, file: original });
  } finally { URL.revokeObjectURL(url); }
}
