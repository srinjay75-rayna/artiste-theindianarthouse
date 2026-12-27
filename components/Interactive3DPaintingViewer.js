'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import ArtworkProtectionOverlay from '@/components/ArtworkProtectionOverlay';
import SegmentedToggle from '@/components/SegmentedToggle';

/*
 * Pure-WebGL painting studio. No 3D library and no network request other than
 * the artwork photograph itself.
 *
 * Artwork integrity: facing the viewer straight on, the artwork face is drawn
 * with a lighting multiplier of exactly 1.0, so the uploaded pixels are shown
 * unaltered. Relief, varnish and glass light appear only as the piece turns.
 */

const DEG = Math.PI / 180;
const MAX_YAW = 40 * DEG;
const MAX_PITCH = 25 * DEG;
const MIN_ZOOM = 1;
const MAX_ZOOM = 1.6;
const CAMERA_DISTANCE = 4;
const FOCAL = 1 / Math.tan(13 * DEG);
const LIGHT = normalize([-0.42, 0.56, 0.72]);

const MATERIAL = { ART: 0, WRAP: 1, BOARD: 2, SHEET_EDGE: 3, MAT: 4, BEVEL: 5, FRAME: 6, GAP: 7, PLAIN: 8 };

const FRAME_FINISHES = {
  walnut: { label: 'Walnut', kind: 0, color: [0.36, 0.225, 0.135] },
  brass: { label: 'Brass', kind: 1, color: [0.73, 0.57, 0.31] },
  ebony: { label: 'Ebony', kind: 2, color: [0.085, 0.078, 0.074] },
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function normalize(vector) {
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
}

function hexToRgb(value) {
  const match = String(value || '').trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i);
  if (!match) return null;
  const hex = match[1].length === 3 ? match[1].replace(/./g, '$&$&') : match[1];
  return [0, 2, 4].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
}

function resolveFinish(frameFinish, choice) {
  if (!frameFinish) return FRAME_FINISHES[choice] || FRAME_FINISHES.walnut;
  const text = `${frameFinish.name || ''} ${frameFinish.finish || ''}`.toLowerCase();
  const base = /brass|gold|metal|silver|champagne|bronze|copper/.test(text) ? FRAME_FINISHES.brass
    : /ebony|black|matte|white|lacquer|paint/.test(text) ? FRAME_FINISHES.ebony
      : FRAME_FINISHES.walnut;
  const named = /white|ivory|cream/.test(text) ? [0.93, 0.91, 0.87]
    : /silver/.test(text) ? [0.72, 0.72, 0.71]
      : /oak|maple|natural|teak/.test(text) ? [0.66, 0.49, 0.31]
        : base.color;
  return { ...base, color: hexToRgb(frameFinish.color) || named, label: frameFinish.name || base.label };
}

/** The artwork photo always sits inside the physical face, never stretched or cut. */
function fitArtwork(widthIn, heightIn, imageAspect) {
  let width = Number(widthIn) > 0 ? Number(widthIn) : 0;
  let height = Number(heightIn) > 0 ? Number(heightIn) : 0;
  if (!width || !height) {
    width = imageAspect >= 1 ? 16 : 16 * imageAspect;
    height = imageAspect >= 1 ? 16 / imageAspect : 16;
  }
  const mismatch = (aspect) => Math.abs(Math.log(aspect / imageAspect));
  // A listing saved as height × width would otherwise hang sideways.
  if (mismatch(width / height) > 0.25 && mismatch(height / width) < 0.15) [width, height] = [height, width];
  const faceAspect = width / height;
  // Up to 3% is tape-measure tolerance: let the photo meet the edges.
  if (mismatch(faceAspect) <= 0.03) return { width, height, imageWidth: width, imageHeight: height };
  return imageAspect > faceAspect
    ? { width, height, imageWidth: width, imageHeight: width / imageAspect }
    : { width, height, imageWidth: height * imageAspect, imageHeight: height };
}

/* ---------- Geometry (inches; x right, y up, z toward the collector) ---------- */

function createMesh() {
  const data = [];
  const vertex = (p, n, uv, material) => data.push(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], material);
  const quad = (points, normals, uvs, material) => {
    for (const index of [0, 1, 2, 0, 2, 3]) vertex(points[index], normals[index], uvs[index], material);
  };
  const same = (value) => [value, value, value, value];

  return {
    data,
    /** Flat rectangle facing the collector. uv carries inches from the centre. */
    face(halfW, halfH, z, material) {
      const points = [[-halfW, -halfH, z], [halfW, -halfH, z], [halfW, halfH, z], [-halfW, halfH, z]];
      quad(points, same([0, 0, 1]), points.map((point) => [point[0], point[1]]), material);
    },
    /** Four sides of a slab. uv mirrors the nearest strip of the face around the edge. */
    sides(halfW, halfH, front, back, material) {
      const depth = front - back;
      const foldX = Math.max(-halfW, halfW - depth);
      const foldY = Math.max(-halfH, halfH - depth);
      quad([[halfW, -halfH, front], [halfW, -halfH, back], [halfW, halfH, back], [halfW, halfH, front]], same([1, 0, 0]),
        [[halfW, -halfH], [foldX, -halfH], [foldX, halfH], [halfW, halfH]], material);
      quad([[-halfW, -halfH, back], [-halfW, -halfH, front], [-halfW, halfH, front], [-halfW, halfH, back]], same([-1, 0, 0]),
        [[-foldX, -halfH], [-halfW, -halfH], [-halfW, halfH], [-foldX, halfH]], material);
      quad([[-halfW, halfH, front], [halfW, halfH, front], [halfW, halfH, back], [-halfW, halfH, back]], same([0, 1, 0]),
        [[-halfW, halfH], [halfW, halfH], [halfW, foldY], [-halfW, foldY]], material);
      quad([[-halfW, -halfH, back], [halfW, -halfH, back], [halfW, -halfH, front], [-halfW, -halfH, front]], same([0, -1, 0]),
        [[-halfW, -foldY], [halfW, -foldY], [halfW, -halfH], [-halfW, -halfH]], material);
    },
    /**
     * Mitred strip between two concentric rectangles.
     * profile normals are [outward, forward]; uv is [along the rail, across the profile].
     */
    ring(inner, outer, innerNormal, outerNormal, across, material) {
      const [iw, ih, iz] = inner;
      const [ow, oh, oz] = outer;
      const rails = [
        { axis: [1, 0], a: [iw, -ih, iz], b: [ow, -oh, oz], c: [ow, oh, oz], d: [iw, ih, iz], along: 1 },
        { axis: [-1, 0], a: [-iw, ih, iz], b: [-ow, oh, oz], c: [-ow, -oh, oz], d: [-iw, -ih, iz], along: 1 },
        { axis: [0, 1], a: [iw, ih, iz], b: [ow, oh, oz], c: [-ow, oh, oz], d: [-iw, ih, iz], along: 0 },
        { axis: [0, -1], a: [-iw, -ih, iz], b: [-ow, -oh, oz], c: [ow, -oh, oz], d: [iw, -ih, iz], along: 0 },
      ];
      for (const rail of rails) {
        const lift = ([out, forward]) => [rail.axis[0] * out, rail.axis[1] * out, forward];
        const n0 = lift(innerNormal);
        const n1 = lift(outerNormal);
        const points = [rail.a, rail.b, rail.c, rail.d];
        // Offset each rail so neighbouring rails never share the same grain.
        const shift = rail.axis[0] * 37 + rail.axis[1] * 71;
        quad(points, [n0, n1, n1, n0], points.map((point, index) => [point[rail.along] + shift, index === 0 || index === 3 ? across[0] : across[1]]), material);
      }
    },
  };
}

function buildScene({ presentation, fit, depthIn, matIn, mouldingIn }) {
  const mesh = createMesh();
  const halfW = fit.width / 2;
  const halfH = fit.height / 2;
  const longest = Math.max(fit.width, fit.height);

  if (presentation === 'paper') {
    const margin = clamp(longest * 0.13, 0.9, 4);
    const lift = clamp(longest * 0.028, 0.25, 0.8);
    const boardW = halfW + margin;
    const boardH = halfH + margin;
    mesh.face(boardW, boardH, 0, MATERIAL.BOARD);
    mesh.sides(boardW, boardH, 0, -0.25, MATERIAL.PLAIN);
    mesh.sides(halfW, halfH, lift, lift - 0.05, MATERIAL.SHEET_EDGE);
    mesh.face(halfW, halfH, lift, MATERIAL.ART);
    return { mesh, outer: [boardW, boardH], back: -0.25, sheetLift: lift, glass: null };
  }

  if (presentation === 'framed') {
    const gap = clamp(longest * 0.008, 0.08, 0.22);
    const mat = Math.max(0, matIn);
    const moulding = Math.max(0.5, mouldingIn);
    mesh.face(halfW, halfH, 0, MATERIAL.ART);
    // Recessed shadow gap: the artwork itself is never covered or shaded.
    mesh.ring([halfW, halfH, -0.14], [halfW + gap, halfH + gap, -0.14], [0, 1], [0, 1], [0, 1], MATERIAL.GAP);
    mesh.sides(halfW, halfH, 0, -0.14, MATERIAL.SHEET_EDGE);
    let edgeW = halfW + gap;
    let edgeH = halfH + gap;
    let surface = -0.14;
    if (mat > 0) {
      const bevel = 0.12;
      const diagonal = Math.SQRT1_2;
      surface = 0.14;
      mesh.ring([edgeW, edgeH, -0.14], [edgeW + bevel, edgeH + bevel, surface], [-diagonal, diagonal], [-diagonal, diagonal], [0, 1], MATERIAL.BEVEL);
      const matEdge = Math.max(bevel + 0.2, mat - gap);
      mesh.ring([edgeW + bevel, edgeH + bevel, surface], [edgeW + matEdge, edgeH + matEdge, surface], [0, 1], [0, 1], [0, 1], MATERIAL.MAT);
      edgeW += matEdge;
      edgeH += matEdge;
    }
    // Moulding cross-section: [distance outward, height]. Lip, cove, crown, outer edge.
    const lip = surface + 0.28;
    const crown = surface + 0.62 + moulding * 0.22;
    const profile = [
      [0, surface], [0, lip], [0.05, lip + 0.05], [0.14, lip + 0.05], [0.2, lip - 0.02],
      [0.34, lip + (crown - lip) * 0.45], [0.52, lip + (crown - lip) * 0.86], [0.7, crown],
      [0.86, crown - 0.03], [0.96, crown - 0.13], [1, crown - 0.3], [1, -0.55],
    ].map(([across, z]) => [across * moulding, z]);
    const segmentNormal = (from, to) => normalize([-(to[1] - from[1]), to[0] - from[0]]);
    const segments = profile.slice(1).map((point, index) => segmentNormal(profile[index], point));
    for (let index = 0; index < segments.length; index += 1) {
      const smooth = (neighbour) => {
        if (!neighbour || neighbour[0] * segments[index][0] + neighbour[1] * segments[index][1] < 0.55) return segments[index];
        return normalize([neighbour[0] + segments[index][0], neighbour[1] + segments[index][1]]);
      };
      const [fromOut, fromZ] = profile[index];
      const [toOut, toZ] = profile[index + 1];
      mesh.ring(
        [edgeW + fromOut, edgeH + fromOut, fromZ], [edgeW + toOut, edgeH + toOut, toZ],
        smooth(segments[index - 1]), smooth(segments[index + 1]),
        [fromOut + (index === 0 ? -0.2 : 0), toOut + Math.max(0, crown - 0.3 - toZ)], MATERIAL.FRAME,
      );
    }
    return {
      mesh,
      outer: [edgeW + moulding, edgeH + moulding],
      back: -0.55,
      sheetLift: 0,
      matEdge: [edgeW, edgeH],
      glass: [edgeW, edgeH, lip - 0.06],
    };
  }

  mesh.face(halfW, halfH, 0, MATERIAL.ART);
  mesh.sides(halfW, halfH, 0, -depthIn, MATERIAL.WRAP);
  return { mesh, outer: [halfW, halfH], back: -depthIn, sheetLift: 0, glass: null };
}

/* ---------- Shaders ---------- */

const COMMON = `
  precision highp float;
  uniform vec3 uLight;
  float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float noise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float softBox(vec2 p, vec2 halfSize, float blur) {
    vec2 q = smoothstep(halfSize + blur, halfSize - blur, abs(p));
    return q.x * q.y;
  }
`;

const OBJECT_VERTEX = `
  precision highp float;
  attribute vec3 aPosition; attribute vec3 aNormal; attribute vec2 aUv; attribute float aMaterial;
  uniform mat3 uRotation; uniform float uScale; uniform float uCentre; uniform vec2 uProjection; uniform float uCamera;
  varying vec3 vNormal; varying vec3 vWorld; varying vec3 vLocal; varying vec2 vUv; varying float vMaterial;
  void main() {
    vec3 world = uRotation * ((aPosition - vec3(0.0, 0.0, uCentre)) * uScale);
    vNormal = uRotation * aNormal; vWorld = world; vLocal = aPosition; vUv = aUv; vMaterial = aMaterial;
    float depth = uCamera - world.z;
    gl_Position = vec4(world.xy * uProjection, (depth - 2.0) * 0.5 * depth / 4.0 , depth);
  }
`;

const OBJECT_FRAGMENT = `${COMMON}
  uniform sampler2D uArtwork; uniform vec2 uImageHalf; uniform vec2 uFaceHalf; uniform vec2 uMatEdge;
  uniform vec3 uFrameColor; uniform float uFrameKind; uniform float uTilt; uniform float uThreads; uniform float uIsPaper;
  uniform vec3 uLocalLight; uniform float uSheetLift; uniform float uCamera; uniform float uBack;
  varying vec3 vNormal; varying vec3 vWorld; varying vec3 vLocal; varying vec2 vUv; varying float vMaterial;

  vec3 artworkAt(vec2 inches) {
    vec2 uv = vec2(0.5) + vec2(inches.x, -inches.y) / (2.0 * uImageHalf);
    vec4 pixel = texture2D(uArtwork, clamp(uv, 0.0, 1.0));
    vec3 primed = vec3(0.957, 0.941, 0.906);
    vec2 inside = step(vec2(-0.006), uv) * step(uv, vec2(1.006));
    return mix(primed, pixel.rgb, pixel.a * inside.x * inside.y);
  }
  float weave(vec2 inches) {
    vec2 thread = inches * uThreads;
    vec2 over = abs(fract(thread) - 0.5) * 2.0;
    float parity = mod(floor(thread.x) + floor(thread.y), 2.0);
    return mix(over.x, over.y, parity) - 0.5 + (noise(thread * 0.35) - 0.5) * 0.6;
  }

  void main() {
    vec3 n = normalize(vNormal);
    vec3 view = normalize(vec3(0.0, 0.0, uCamera) - vWorld);
    vec3 halfway = normalize(uLight + view);
    float lambert = max(dot(n, uLight), 0.0);
    // Light relative to a surface facing the collector: exactly 1.0 at rest.
    float turned = 1.0 + 0.50 * (dot(n, uLight) - uLight.z);
    float board = 1.0 + 0.34 * (dot(n, uLight) - uLight.z);
    vec3 warm = mix(vec3(1.0), vec3(1.025, 1.0, 0.955), uTilt);
    vec3 color;

    if (vMaterial < 0.5) {
      color = artworkAt(vUv);
      float relief = uIsPaper > 0.5 ? (noise(vUv * uThreads * 0.8) - 0.5) * 0.5 : weave(vUv) * 0.7;
      float varnish = pow(max(dot(n, halfway), 0.0), 26.0) * (uIsPaper > 0.5 ? 0.02 : 0.10);
      color = color * mix(vec3(1.0), warm * clamp(turned, 0.7, 1.12), min(1.0, uTilt * 6.0));
      color *= 1.0 + relief * 0.055 * uTilt;
      color += vec3(1.0, 0.95, 0.86) * varnish * uTilt;
    } else if (vMaterial < 1.5) {
      float depthShade = mix(0.72, 1.0, smoothstep(uBack, 0.0, vLocal.z));
      vec2 thread = abs(n.x) > abs(n.y) ? vLocal.zy : vLocal.xz;
      color = artworkAt(vUv) * (0.5 + 0.72 * lambert) * depthShade * (1.0 + weave(thread) * 0.10) * vec3(1.02, 1.0, 0.965);
      color *= mix(0.86, 1.0, smoothstep(0.0, 0.07, -vLocal.z));
    } else if (vMaterial < 2.5) {
      color = vec3(0.945, 0.92, 0.868) * board * (0.988 + 0.024 * noise(vLocal.xy * 7.0));
      vec2 fall = -uLocalLight.xy / max(uLocalLight.z, 0.2) * uSheetLift;
      float shadow = softBox(vLocal.xy - fall * 1.5, uFaceHalf - uSheetLift * 0.15, uSheetLift * 1.35) * 0.34;
      shadow += softBox(vLocal.xy - fall * 0.5, uFaceHalf, uSheetLift * 0.4) * 0.22;
      color *= 1.0 - shadow * vec3(0.86, 0.94, 1.0);
    } else if (vMaterial < 3.5) {
      color = vec3(0.965, 0.95, 0.915) * (0.62 + 0.5 * lambert);
    } else if (vMaterial < 4.5) {
      color = vec3(0.965, 0.95, 0.918) * board * (0.99 + 0.02 * noise(vLocal.xy * 9.0));
      vec2 toEdge = uMatEdge - abs(vLocal.xy);
      float reach = 0.55;
      float top = smoothstep(reach, 0.0, uMatEdge.y - vLocal.y) * 0.30;
      float left = smoothstep(reach, 0.0, uMatEdge.x + vLocal.x) * 0.22;
      float ambient = smoothstep(0.35, 0.0, min(toEdge.x, toEdge.y)) * 0.14;
      color *= 1.0 - max(max(top, left), ambient);
    } else if (vMaterial < 5.5) {
      color = vec3(0.99, 0.982, 0.96) * clamp(0.60 + 0.58 * lambert, 0.0, 1.03);
    } else if (vMaterial < 6.5) {
      float along = vUv.x; float across = vUv.y;
      if (uFrameKind < 0.5) {
        float wander = noise(vec2(along * 0.35, across * 1.6)) * 2.2;
        float grain = noise(vec2(along * 0.55, across * 15.0 + wander * 3.0));
        float pores = smoothstep(0.62, 0.9, noise(vec2(along * 2.6, across * 58.0)));
        color = uFrameColor * (0.78 + 0.5 * grain) * (1.0 - 0.22 * pores);
        color *= 0.42 + 0.92 * lambert;
        color += vec3(1.0, 0.9, 0.74) * pow(max(dot(n, halfway), 0.0), 30.0) * 0.15;
      } else if (uFrameKind < 1.5) {
        float brush = noise(vec2(along * 1.3, across * 95.0)) * 0.6 + noise(vec2(along * 4.0, across * 210.0)) * 0.4;
        vec3 bounce = reflect(-view, n);
        float sky = smoothstep(-0.7, 0.9, bounce.y * 0.7 - bounce.x * 0.35 + (brush - 0.5) * 0.22);
        color = uFrameColor * mix(0.46, 1.24, sky) * (0.93 + 0.14 * brush);
        color += vec3(1.0, 0.92, 0.72) * pow(max(dot(n, halfway), 0.0), 20.0 + 14.0 * brush) * 0.42;
      } else {
        color = uFrameColor * (0.62 + 0.72 * lambert) * (0.96 + 0.08 * noise(vec2(along * 1.2, across * 30.0)));
        color += vec3(1.0, 0.96, 0.9) * pow(max(dot(n, halfway), 0.0), 9.0) * 0.065;
      }
      color *= mix(0.62, 1.0, smoothstep(uBack, uBack + 0.5, vLocal.z));
    } else if (vMaterial < 7.5) {
      color = mix(vec3(0.10, 0.09, 0.08), vec3(0.21, 0.19, 0.17), vUv.y);
    } else {
      color = vec3(0.90, 0.87, 0.81) * (0.55 + 0.6 * lambert);
    }
    gl_FragColor = vec4(color, 1.0);
  }
`;

const WALL_VERTEX = `
  precision highp float;
  attribute vec2 aCorner; uniform vec2 uProjection; uniform float uCamera; uniform float uWallZ; varying vec2 vWall; varying vec2 vScreen;
  void main() {
    float depth = uCamera - uWallZ;
    vScreen = aCorner; vWall = aCorner * depth / uProjection;
    gl_Position = vec4(aCorner, 0.999, 1.0);
  }
`;

const WALL_FRAGMENT = `${COMMON}
  uniform vec2 uShadowHalf; uniform float uDrop; varying vec2 vWall; varying vec2 vScreen;
  void main() {
    vec3 color = mix(vec3(0.905, 0.866, 0.800), vec3(0.965, 0.940, 0.895), smoothstep(1.5, 0.05, length((vScreen - vec2(-0.22, 0.38)) * vec2(0.85, 0.8))));
    color *= 0.994 + 0.012 * noise(gl_FragCoord.xy * 0.45);
    vec2 fall = -uLight.xy / uLight.z * uDrop;
    float shadow = softBox(vWall - fall * 1.1, uShadowHalf - uDrop * 0.1, uDrop * 1.7) * 0.40;
    shadow += softBox(vWall - fall * 0.35, uShadowHalf, uDrop * 0.55) * 0.30;
    color *= 1.0 - shadow * vec3(0.88, 0.95, 1.0);
    gl_FragColor = vec4(color, 1.0);
  }
`;

const GLASS_FRAGMENT = `${COMMON}
  uniform vec2 uFaceHalf; uniform float uTilt; uniform vec2 uAngles;
  varying vec3 vNormal; varying vec3 vWorld; varying vec3 vLocal; varying vec2 vUv; varying float vMaterial;
  void main() {
    float across = dot(vLocal.xy / max(uFaceHalf.x, uFaceHalf.y), vec2(0.86, 0.5));
    float centre = -uAngles.x * 2.3 + uAngles.y * 1.6;
    float broad = exp(-pow((across - centre) / 0.24, 2.0));
    float narrow = exp(-pow((across - centre - 0.42) / 0.06, 2.0));
    float sheen = (broad * 0.17 + narrow * 0.10) * uTilt;
    gl_FragColor = vec4(vec3(1.0, 0.985, 0.95) * sheen, sheen);
  }
`;

function createProgram(gl, vertexSource, fragmentSource) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(gl.getShaderInfoLog(shader) || 'The 3D view could not start.');
    }
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(program) || 'The 3D view could not start.');
  }
  const locations = {};
  return {
    program,
    at: (name) => {
      if (!(name in locations)) locations[name] = gl.getUniformLocation(program, name);
      return locations[name];
    },
    attribute: (name) => gl.getAttribLocation(program, name),
  };
}

/** Creates the renderer. Throws when WebGL is unavailable. */
function createRenderer(canvas, image, fit, scene, isPaper) {
  const options = { alpha: false, antialias: true, depth: true, stencil: false, powerPreference: 'low-power' };
  // WebGL 2 allows mip-maps for any photo size, so detail stays clean when small.
  const gl2 = canvas.getContext('webgl2', options);
  const gl = gl2 || canvas.getContext('webgl', options);
  if (!gl) throw new Error('WebGL is unavailable.');

  const object = createProgram(gl, OBJECT_VERTEX, OBJECT_FRAGMENT);
  const wall = createProgram(gl, WALL_VERTEX, WALL_FRAGMENT);
  const glass = scene.glass ? createProgram(gl, OBJECT_VERTEX, GLASS_FRAGMENT) : null;

  const upload = (values) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW);
    return buffer;
  };
  const objectBuffer = upload(scene.mesh.data);
  const objectCount = scene.mesh.data.length / 9;
  const wallBuffer = upload([-1, -1, 1, -1, -1, 1, 1, 1]);
  let glassBuffer = null;
  if (glass) {
    const pane = createMesh();
    pane.face(scene.glass[0], scene.glass[1], scene.glass[2], 0);
    glassBuffer = upload(pane.data);
  }

  const limit = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  let source = image;
  const largest = Math.max(image.naturalWidth, image.naturalHeight);
  if (largest > limit) {
    source = document.createElement('canvas');
    source.width = Math.max(1, Math.round(image.naturalWidth * limit / largest));
    source.height = Math.max(1, Math.round(image.naturalHeight * limit / largest));
    const context = source.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, source.width, source.height);
  }
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (gl2) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropy) {
      gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    }
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }

  const bindMesh = (shader, buffer) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [name, size, offset] of [['aPosition', 3, 0], ['aNormal', 3, 12], ['aUv', 2, 24], ['aMaterial', 1, 32]]) {
      const location = shader.attribute(name);
      if (location < 0) continue;
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 36, offset);
    }
  };

  const centre = scene.back / 2;

  function draw({ yaw, pitch, zoom, frame }) {
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    if (!width || !height || gl.isContextLost()) return;
    const aspect = width / height;
    const projection = [FOCAL / aspect, FOCAL];
    const fitScale = Math.min(
      (0.82 * CAMERA_DISTANCE * aspect) / (FOCAL * scene.outer[0]),
      (0.82 * CAMERA_DISTANCE) / (FOCAL * scene.outer[1]),
    );
    const scale = fitScale * zoom;
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    // Column-major Rx(pitch) · Ry(yaw).
    const rotation = [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy];
    const localLight = [0, 1, 2].map((column) => rotation[column * 3] * LIGHT[0] + rotation[column * 3 + 1] * LIGHT[1] + rotation[column * 3 + 2] * LIGHT[2]);
    const tilt = Math.min(1, Math.hypot(yaw / (24 * DEG), pitch / (18 * DEG)));
    const drop = Math.max(0.06, (-scene.back * 0.5 + Math.max(...scene.outer) * 0.05) * fitScale);
    const pixelsPerInch = (fitScale * FOCAL / CAMERA_DISTANCE) * (height / 2);

    gl.viewport(0, 0, width, height);
    gl.clearColor(0.93, 0.9, 0.84, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(wall.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, wallBuffer);
    const corner = wall.attribute('aCorner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2fv(wall.at('uProjection'), projection);
    gl.uniform1f(wall.at('uCamera'), CAMERA_DISTANCE);
    gl.uniform1f(wall.at('uWallZ'), -drop * 1.4);
    gl.uniform3fv(wall.at('uLight'), LIGHT);
    gl.uniform1f(wall.at('uDrop'), drop);
    gl.uniform2f(wall.at('uShadowHalf'), scene.outer[0] * scale * cy, scene.outer[1] * scale * cp);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const shared = (shader) => {
      gl.useProgram(shader.program);
      gl.uniformMatrix3fv(shader.at('uRotation'), false, rotation);
      gl.uniform1f(shader.at('uScale'), scale);
      gl.uniform1f(shader.at('uCentre'), centre);
      gl.uniform2fv(shader.at('uProjection'), projection);
      gl.uniform1f(shader.at('uCamera'), CAMERA_DISTANCE);
      gl.uniform3fv(shader.at('uLight'), LIGHT);
      gl.uniform1f(shader.at('uTilt'), tilt);
      gl.uniform2f(shader.at('uFaceHalf'), fit.width / 2, fit.height / 2);
    };

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    shared(object);
    gl.uniform1i(object.at('uArtwork'), 0);
    gl.uniform2f(object.at('uImageHalf'), fit.imageWidth / 2, fit.imageHeight / 2);
    gl.uniform2fv(object.at('uMatEdge'), scene.matEdge || [1, 1]);
    gl.uniform3fv(object.at('uFrameColor'), frame.color);
    gl.uniform1f(object.at('uFrameKind'), frame.kind);
    gl.uniform1f(object.at('uThreads'), clamp(pixelsPerInch / 3.6, 2, 22));
    gl.uniform1f(object.at('uIsPaper'), isPaper ? 1 : 0);
    gl.uniform3fv(object.at('uLocalLight'), localLight);
    gl.uniform1f(object.at('uSheetLift'), Math.max(0.01, scene.sheetLift));
    gl.uniform1f(object.at('uBack'), scene.back);
    bindMesh(object, objectBuffer);
    gl.drawArrays(gl.TRIANGLES, 0, objectCount);

    if (glass && tilt > 0.001) {
      shared(glass);
      gl.uniform2f(glass.at('uAngles'), yaw, pitch);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      bindMesh(glass, glassBuffer);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
  }

  return { draw, dispose: () => gl.getExtension('WEBGL_lose_context')?.loseContext() };
}

function loadImage(url) {
  const attempt = (address) => new Promise((resolve, reject) => {
    const image = new Image();
    if (!/^(data|blob):/i.test(address)) image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => (image.naturalWidth ? resolve(image) : reject(new Error('Empty image.')));
    image.onerror = () => reject(new Error('The artwork photo could not be loaded for 3D.'));
    image.src = address;
  });
  return attempt(url).catch((error) => {
    if (/^(data|blob):/i.test(url)) throw error;
    // A copy cached earlier without CORS headers can block the first attempt.
    return attempt(`${url}${url.includes('?') ? '&' : '?'}studio3d=1`);
  });
}

export default function Interactive3DPaintingViewer({
  image,
  title = 'Original painting',
  widthIn = null,
  heightIn = null,
  presentation = 'canvas',
  depthIn = 1.5,
  matIn = 2,
  mouldingIn = 1,
  frameFinish = null,
  surfaceLabel = '',
  fallback = null,
}) {
  const hostRef = useRef(null);
  const motionRef = useRef({ yaw: 0, pitch: 0, yawSpeed: 0, pitchSpeed: 0, zoom: 1, zoomTarget: 1, homing: false, intro: null });
  const frameRef = useRef(FRAME_FINISHES.walnut);
  const wakeRef = useRef(() => {});
  const pointersRef = useRef(new Map());
  const pinchRef = useRef(null);
  const [status, setStatus] = useState('loading');
  const [zoom, setZoom] = useState(1);
  const [finishChoice, setFinishChoice] = useState('walnut');

  const finish = resolveFinish(frameFinish, finishChoice);
  const finishKey = `${finish.kind}|${finish.color.join(',')}`;

  useEffect(() => {
    frameRef.current = finish;
    wakeRef.current();
  }, [finishKey]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !image) return undefined;
    let cancelled = false;
    let renderer = null;
    let request = 0;
    let previous = 0;
    let observer = null;
    const motion = motionRef.current;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // A fresh canvas per run keeps a disposed WebGL context from being reused.
    const canvas = document.createElement('canvas');
    canvas.className = 'block h-full w-full';
    canvas.setAttribute('aria-hidden', 'true');
    setStatus('loading');

    const tick = (now) => {
      request = 0;
      const elapsed = previous ? Math.min(0.05, (now - previous) / 1000) : 1 / 60;
      previous = now;
      let moving = false;

      if (motion.intro !== null) {
        // One slow turn on opening shows the depth, then rests face-on.
        motion.intro = Math.min(1, motion.intro + elapsed / 1.7);
        const ease = 1 - (1 - motion.intro) ** 3;
        motion.yaw = -30 * DEG * (1 - ease);
        motion.pitch = 8 * DEG * (1 - ease);
        if (motion.intro >= 1) motion.intro = null;
        moving = true;
      } else if (motion.homing) {
        const pull = reduceMotion ? 1 : 1 - Math.exp(-elapsed * 9);
        motion.yaw += (0 - motion.yaw) * pull;
        motion.pitch += (0 - motion.pitch) * pull;
        if (Math.abs(motion.yaw) < 0.0006 && Math.abs(motion.pitch) < 0.0006) {
          motion.yaw = 0;
          motion.pitch = 0;
          motion.homing = false;
        }
        moving = true;
      } else if (!pointersRef.current.size && (motion.yawSpeed || motion.pitchSpeed)) {
        motion.yaw = clamp(motion.yaw + motion.yawSpeed * elapsed, -MAX_YAW, MAX_YAW);
        motion.pitch = clamp(motion.pitch + motion.pitchSpeed * elapsed, -MAX_PITCH, MAX_PITCH);
        const damping = reduceMotion ? 0 : Math.exp(-elapsed * 4.2);
        motion.yawSpeed *= Math.abs(motion.yaw) >= MAX_YAW ? 0 : damping;
        motion.pitchSpeed *= Math.abs(motion.pitch) >= MAX_PITCH ? 0 : damping;
        if (Math.hypot(motion.yawSpeed, motion.pitchSpeed) < 0.01) {
          motion.yawSpeed = 0;
          motion.pitchSpeed = 0;
        }
        moving = true;
      }

      const zoomGap = motion.zoomTarget - motion.zoom;
      if (zoomGap) {
        motion.zoom = Math.abs(zoomGap) < 0.001 || reduceMotion ? motion.zoomTarget : motion.zoom + zoomGap * (1 - Math.exp(-elapsed * 14));
        moving = true;
      }

      renderer?.draw({ yaw: motion.yaw, pitch: motion.pitch, zoom: motion.zoom, frame: frameRef.current });
      host.dataset.yaw = (motion.yaw / DEG).toFixed(2);
      host.dataset.pitch = (motion.pitch / DEG).toFixed(2);
      if (moving) wake();
      else previous = 0;
    };
    const wake = () => { if (!request && !cancelled) request = requestAnimationFrame(tick); };

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(host.clientWidth * ratio));
      const height = Math.max(1, Math.round(host.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      wake();
    };

    const onContextLost = (event) => { event.preventDefault(); if (!cancelled) setStatus('error'); };
    canvas.addEventListener('webglcontextlost', onContextLost);

    loadImage(image).then((photo) => {
      if (cancelled) return;
      const fit = fitArtwork(widthIn, heightIn, photo.naturalWidth / photo.naturalHeight);
      const scene = buildScene({ presentation, fit, depthIn, matIn, mouldingIn });
      host.replaceChildren(canvas);
      resize();
      renderer = createRenderer(canvas, photo, fit, scene, presentation === 'paper');
      observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
      observer?.observe(host);
      wakeRef.current = wake;
      Object.assign(motion, { yaw: 0, pitch: 0, yawSpeed: 0, pitchSpeed: 0, homing: false, intro: reduceMotion ? null : 0 });
      setStatus('ready');
      wake();
    }).catch((error) => {
      console.warn('[3D Painting Studio]', error?.message || error);
      if (!cancelled) setStatus('error');
    });

    return () => {
      cancelled = true;
      if (request) cancelAnimationFrame(request);
      observer?.disconnect();
      wakeRef.current = () => {};
      pointersRef.current.clear();
      pinchRef.current = null;
      canvas.removeEventListener('webglcontextlost', onContextLost);
      renderer?.dispose();
      canvas.remove();
    };
  }, [image, widthIn, heightIn, presentation, depthIn, matIn, mouldingIn]);

  const changeZoom = useCallback((next) => {
    const value = clamp(next, MIN_ZOOM, MAX_ZOOM);
    motionRef.current.zoomTarget = value;
    setZoom(value);
    wakeRef.current();
  }, []);

  const turn = useCallback((yaw, pitch) => {
    const motion = motionRef.current;
    motion.intro = null;
    motion.homing = false;
    motion.yaw = clamp(motion.yaw + yaw, -MAX_YAW, MAX_YAW);
    motion.pitch = clamp(motion.pitch + pitch, -MAX_PITCH, MAX_PITCH);
    wakeRef.current();
  }, []);

  const reset = useCallback(() => {
    Object.assign(motionRef.current, { intro: null, homing: true, yawSpeed: 0, pitchSpeed: 0 });
    changeZoom(1);
  }, [changeZoom]);

  // Ctrl/⌘ + wheel (and trackpad pinch) zooms; a plain wheel keeps scrolling the page.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const onWheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      changeZoom(motionRef.current.zoomTarget * Math.exp(-event.deltaY * 0.004));
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, [changeZoom, status]);

  function onPointerDown(event) {
    if (status !== 'ready' || (event.pointerType === 'mouse' && event.button !== 0)) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY, time: event.timeStamp });
    Object.assign(motionRef.current, { intro: null, homing: false, yawSpeed: 0, pitchSpeed: 0 });
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: motionRef.current.zoomTarget };
    }
  }

  function onPointerMove(event) {
    const last = pointersRef.current.get(event.pointerId);
    if (!last) return;
    const next = { x: event.clientX, y: event.clientY, time: event.timeStamp };
    pointersRef.current.set(event.pointerId, next);
    if (pinchRef.current && pointersRef.current.size >= 2) {
      const [a, b] = [...pointersRef.current.values()];
      changeZoom(pinchRef.current.zoom * Math.hypot(a.x - b.x, a.y - b.y) / pinchRef.current.distance);
      return;
    }
    const perPixel = (2.1 / Math.max(280, event.currentTarget.clientWidth)) / motionRef.current.zoom;
    const yaw = (next.x - last.x) * perPixel;
    const pitch = (next.y - last.y) * perPixel;
    const seconds = Math.max(0.004, (next.time - last.time) / 1000);
    const motion = motionRef.current;
    motion.yaw = clamp(motion.yaw + yaw, -MAX_YAW, MAX_YAW);
    motion.pitch = clamp(motion.pitch + pitch, -MAX_PITCH, MAX_PITCH);
    motion.yawSpeed = clamp(motion.yawSpeed * 0.55 + (yaw / seconds) * 0.45, -3, 3);
    motion.pitchSpeed = clamp(motion.pitchSpeed * 0.55 + (pitch / seconds) * 0.45, -2, 2);
    wakeRef.current();
  }

  function onPointerEnd(event) {
    const last = pointersRef.current.get(event.pointerId);
    if (!last) return;
    pointersRef.current.delete(event.pointerId);
    const motion = motionRef.current;
    if (pinchRef.current) {
      pinchRef.current = null;
      motion.yawSpeed = 0;
      motion.pitchSpeed = 0;
    } else if (event.timeStamp - last.time > 90) {
      // The hand paused before letting go, so the piece should stay put.
      motion.yawSpeed = 0;
      motion.pitchSpeed = 0;
    }
    wakeRef.current();
  }

  function onKeyDown(event) {
    const step = 5 * DEG;
    const actions = {
      ArrowLeft: () => turn(-step, 0), ArrowRight: () => turn(step, 0),
      ArrowUp: () => turn(0, -step), ArrowDown: () => turn(0, step),
      '+': () => changeZoom(motionRef.current.zoomTarget + 0.1), '=': () => changeZoom(motionRef.current.zoomTarget + 0.1),
      '-': () => changeZoom(motionRef.current.zoomTarget - 0.1), Home: reset, 0: reset,
    };
    if (!actions[event.key]) return;
    event.preventDefault();
    actions[event.key]();
  }

  if (!image) return null;
  if (status === 'error' && fallback) {
    return <div>{fallback}<p className="mt-2 text-center text-[11px] text-[#766756]" role="status">3D view isn’t available on this device, so the wall view is shown instead.</p></div>;
  }

  return (
    <div onContextMenu={(event) => event.preventDefault()}>
      <div className="relative overflow-hidden rounded-xl border border-black/10 bg-[#EDE4D5]">
        <ArtworkProtectionOverlay>
          <div
            ref={hostRef}
            data-studio3d={status}
            tabIndex={0}
            role="group"
            aria-roledescription="3D artwork viewer"
            aria-label={`${title} in 3D. Drag or use the arrow keys to rotate, plus and minus to zoom, Home to reset.`}
            className="h-[340px] w-full cursor-grab active:cursor-grabbing sm:h-[420px]"
            style={{ touchAction: 'none', WebkitTouchCallout: 'none' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onLostPointerCapture={onPointerEnd}
            onKeyDown={onKeyDown}
            onContextMenu={(event) => event.preventDefault()}
          />
        </ArtworkProtectionOverlay>

        {status !== 'ready' && (
          <p className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center gap-2 text-xs text-[#6E604E]" role="status">
            {status === 'loading' ? <><span className="inline-spinner" /> Preparing the 3D studio…</> : '3D view isn’t available on this device.'}
          </p>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="studio-stepper" role="group" aria-label="Zoom">
          <button type="button" onClick={() => changeZoom(zoom - 0.15)} disabled={status !== 'ready' || zoom <= MIN_ZOOM + 0.001} aria-label="Zoom out"><Minus size={15} /></button>
          <span className="tabular-nums" aria-live="polite">{zoom.toFixed(1)}×</span>
          <button type="button" onClick={() => changeZoom(zoom + 0.15)} disabled={status !== 'ready' || zoom >= MAX_ZOOM - 0.001} aria-label="Zoom in"><Plus size={15} /></button>
        </div>
        <button type="button" onClick={reset} disabled={status !== 'ready'} className="studio-pill"><RotateCcw size={14} aria-hidden="true" /> Reset 3D Angle</button>
      </div>

      {presentation === 'framed' && !frameFinish && (
        <SegmentedToggle
          as="choice"
          layout="fill"
          className="mt-2"
          label="Frame finish preview"
          value={finishChoice}
          onChange={setFinishChoice}
          options={Object.entries(FRAME_FINISHES).map(([value, entry]) => ({ value, label: entry.label }))}
        />
      )}
      <p className="mt-2 text-[11px] leading-5 text-[#766756]">
        {surfaceLabel ? `${surfaceLabel}. ` : ''}
        {presentation === 'framed'
          ? `${frameFinish ? `Finish: ${finish.label}.` : 'Finishes are for preview; the supplied frame may differ.'} The artwork shows the artist’s own photograph, unretouched.`
          : 'Lighting and edges are illustrative; the artwork shows the artist’s own photograph, unretouched.'}
      </p>
    </div>
  );
}
