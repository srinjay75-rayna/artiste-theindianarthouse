import { balanceLight } from './painting-light.mjs';
import { findArtworkCorners } from '@/lib/artwork-edges';

/*
 * Turns a photograph of a painting into the painting itself: finds its edges,
 * straightens the perspective and exports it at the true width : height.
 * Everything runs in the artist's browser. Optional light balancing affects only the gallery copy.
 */

const CORNER_ORDER = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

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

function renderPerspectiveWithWebGL(image, width, height, homography) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const gl = canvas.getContext('webgl2', {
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

  const vertexSource = `#version 300 es
    precision highp float;
    in vec2 aPosition;
    out vec2 vUv;
    void main() {
      vUv = (aPosition + 1.0) * 0.5;
      gl_Position = vec4(aPosition, 0.0, 1.0);
    }
  `;
  const fragmentSource = `#version 300 es
    precision highp float;
    in vec2 vUv;
    out vec4 pixel;

    // Catmull-Rom interpolation passes exactly through each texel centre.
    vec4 weights(float t) {
      float s = t*t;
      float c = s*t;
      return .5*vec4(-t+2.*s-c, 2.-5.*s+3.*c, t+4.*s-3.*c, c-s);
    }
    uniform highp sampler2D uImage;
    uniform vec3 uRow0;
    uniform vec3 uRow1;
    uniform vec3 uRow2;
    void main() {
      vec3 destination = vec3(vUv.x, 1.0 - vUv.y, 1.0);
      float denominator = dot(uRow2, destination);
      vec2 sourceUv = vec2(dot(uRow0, destination), dot(uRow1, destination)) / denominator;
      ivec2 size = textureSize(uImage, 0);
      vec2 p = sourceUv * vec2(size) - .5;
      ivec2 origin = ivec2(floor(p)) - 1;
      vec4 wx = weights(fract(p.x)), wy = weights(fract(p.y));
      pixel = vec4(0.);
      for(int y=0;y<4;y++) for(int x=0;x<4;x++) {
        ivec2 coord = clamp(origin+ivec2(x,y),ivec2(0),size-1);
        pixel += texelFetch(uImage,coord,0)*wx[x]*wy[y];
      }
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
  const wx = new Float64Array(4), wy = new Float64Array(4);
  function weights(w,t) {
    const s=t*t, c=s*t;
    w[0]=(-t+2*s-c)/2;
    w[1]=(2-5*s+3*c)/2;
    w[2]=(t+4*s-3*c)/2;
    w[3]=(c-s)/2;
  }
  const sum = new Float64Array(4);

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
        const x0 = Math.floor(sx), y0 = Math.floor(sy);
        const dx = sx - x0, dy = sy - y0;
        weights(wx,dx);
        weights(wy,dy);
        sum.fill(0);
        for (let j=0;j<4;j++) {
          const row=clamp(y0+j-1,0,sourceHeight-1)*sourceWidth;
          for (let i=0;i<4;i++) {
            const index=(row+clamp(x0+i-1,0,sourceWidth-1))*4;
            const weight=wx[i]*wy[j];
            for (let k=0;k<4;k++) sum[k]+=weight*sourceData[index+k];
          }
        }
        destination.set(sum,(localY*width+x)*4);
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


// Compare neutral highlights on opposite sides of the analysis bitmap.
// Painted gradients can resemble lighting, so only offer capture guidance.
function unevenLighting(data, width, height) {
  const cells = Array.from({length: 9}, () => []);
  for (let y=0; y<height; y+=3) {
    for (let x=0; x<width; x+=3) {
      const i=(y*width+x)*4;
      const r=data[i], g=data[i+1], b=data[i+2];
      if (data[i+3]<250 || Math.max(r,g,b)-Math.min(r,g,b)>18) continue;
      cells[Math.floor(y*3/height)*3+Math.floor(x*3/width)].push((r+g+b)/3);
    }
  }
  const values=cells.map(cell => cell.length<48 ? NaN :
    cell.sort((a,b)=>a-b)[Math.floor(.9*cell.length)]);
  return [[0,1,2],[0,3,6]].some(side => {
    const offset=side[1]===1 ? 6 : 2;
    const differences=side.map(i=>values[i]-values[i+offset]);
    return differences.every(d=>d>35) || differences.every(d=>d< -35);
  });
}

/** Suggests the painting's corners. `found` is false when the edges are unclear. */
export function detectArtworkCorners(source, targetRatio) {
  const { width, height } = sourceDimensions(source);
  const scale = Math.min(1, 768 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const result = findArtworkCorners(data, canvas.width, canvas.height, targetRatio);
  return {
    found: result.found,
    unevenLighting: unevenLighting(data, canvas.width, canvas.height),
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
  const originalArea = width * height;
  let ratioMatches = true;
  if (widthIn > 0 && heightIn > 0) {
    const real = widthIn / heightIn;
    ratioMatches = Math.abs(Math.log(measured / real)) < 0.3;
    // Preserve both photographed edge lengths when correcting foreshortening.
    if (measured < real) width = height * real;
    else height = width / real;
  }
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
    nativeWidth: Math.max(1, Math.round(width)),
    nativeHeight: Math.max(1, Math.round(height)),
    enlarging: width * height > originalArea + 1,
    ratioMatches,
  };
}

/** Renders the straightened painting and returns an uploadable file. */
export async function straightenArtwork({ source, corners, widthIn = 0, heightIn = 0, file = null, imageUrl = '', correctLight = false }) {
  const { width: sourceWidth, height: sourceHeight } = sourceDimensions(source);
  const size = exportSize({ corners, sourceWidth, sourceHeight, widthIn: Number(widthIn) || 0, heightIn: Number(heightIn) || 0 });
  if (!size.ratioMatches) throw new Error('The selection and entered dimensions have different proportions. Check width and height, rotate a sideways photo, or select the inside corners again.');
  if (size.nativeWidth < 50 || size.nativeHeight < 50) throw new Error('The selected area is too small. Move the four corners further apart.');
  const homography = buildDestinationToSourceHomography(corners);
  let { width, height } = size;
  let canvas;
  try {
    canvas = renderPerspectiveWithWebGL(source, width, height, homography);
  } catch (webglError) {
    console.warn('[Artwork straightener] Using the slower local renderer:', webglError?.message || webglError);
    width = size.nativeWidth;
    height = size.nativeHeight;
    canvas = await renderPerspectiveWithCanvas(source, width, height, homography);
  }
  const mimeType = 'image/png';
  let output = canvas;
  if (correctLight) {
    try { output = await balanceLight(canvas); }
    catch (error) { console.warn('Using uncorrected crop', error); }
  }
  const blob = await canvasToBlob(output, mimeType);
  output.width = 0;
  canvas.width = 0;
  canvas.height = 0;
  return {
    correctLight, lightAdjusted: output !== canvas,
    file: new File([blob], outputFileName(file, imageUrl, mimeType), { type: mimeType, lastModified: Date.now() }),
    previewUrl: URL.createObjectURL(blob),
    width,
    height,
    ratioMatches: size.ratioMatches,
  };
}

/** Re-renders an earlier result after the artist corrects the painting's size. */
export async function restraightenArtwork(original, { corners, quarterTurns = 0, correctLight = false, widthIn, heightIn }) {
  const remote = typeof original === 'string';
  const url = remote ? original : URL.createObjectURL(original);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      if (remote) element.crossOrigin = 'anonymous';
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The original photo could not be read again.'));
      element.src = url;
    });
    const source = quarterTurns ? rotateBitmapClockwise(image, quarterTurns) : image;
    try {
      return await straightenArtwork({ source, corners, widthIn, heightIn, correctLight, file: remote ? null : original, imageUrl: url });
    } finally {
      if (quarterTurns) {
        source.width = 0;
        source.height = 0;
      }
    }
  } finally { if (!remote) URL.revokeObjectURL(url); }
}
