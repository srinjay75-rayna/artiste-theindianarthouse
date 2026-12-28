/*
 * Finds the four corners of a painting in a photograph. Plain geometry and
 * colour maths, run in the artist's browser. It only measures; no pixel of the
 * photograph is changed and nothing is sent anywhere.
 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const difference = (a, i, b, j) => Math.abs(a[i] - b[j]) * 0.8 + Math.abs(a[i + 1] - b[j + 1]) * 1.4 + Math.abs(a[i + 2] - b[j + 2]) * 1.4;

/** Slightly blurred luma / blue-difference / red-difference planes. */
function toPlanes(rgba, width, height) {
  const planes = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    const [r, g, b] = [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    planes[i * 3] = y;
    planes[i * 3 + 1] = 0.564 * (b - y);
    planes[i * 3 + 2] = 0.713 * (r - y);
  }
  const blur = (source, stepX, stepY) => {
    const target = new Float32Array(source.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const before = (clamp(y - stepY, 0, height - 1) * width + clamp(x - stepX, 0, width - 1)) * 3;
        const at = (y * width + x) * 3;
        const after = (clamp(y + stepY, 0, height - 1) * width + clamp(x + stepX, 0, width - 1)) * 3;
        for (let c = 0; c < 3; c += 1) target[at + c] = (source[before + c] + source[at + c] * 2 + source[after + c]) / 4;
      }
    }
    return target;
  };
  return blur(blur(planes, 1, 0), 0, 1);
}

/** Main colours found around the rim of the photo, with their share of it. */
function rimColours(planes, width, height) {
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const samples = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= band && x < width - band && y >= band && y < height - band) { x = width - band - 1; continue; }
      if ((x + y) % 2 === 0) samples.push((y * width + x) * 3);
    }
  }
  const clusters = [];
  for (const at of samples) {
    let nearest = null;
    let best = 30;
    for (const cluster of clusters) {
      const gap = difference(planes, at, cluster.mean, 0);
      if (gap < best) { best = gap; nearest = cluster; }
    }
    if (!nearest) clusters.push({ mean: [planes[at], planes[at + 1], planes[at + 2]], count: 1 });
    else {
      nearest.count += 1;
      for (let c = 0; c < 3; c += 1) nearest.mean[c] += (planes[at + c] - nearest.mean[c]) / Math.min(400, nearest.count);
    }
  }
  return clusters.map((cluster) => ({ ...cluster, share: cluster.count / samples.length })).filter((cluster) => cluster.share > 0.06);
}

/** Everything reachable from the rim without crossing a real edge is surroundings. */
function surroundings(planes, width, height, colours) {
  const mask = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let tail = 0;
  const near = (at) => colours.some((colour) => difference(planes, at * 3, colour.mean, 0) < 40);
  // Patterned cloth or tiles: step freely between two colours both seen at the rim.
  const isPattern = colours.length > 1;
  const isRimColour = (at) => colours.some((colour) => difference(planes, at * 3, colour.mean, 0) < 20);
  const visit = (at) => { if (!mask[at] && near(at)) { mask[at] = 1; queue[tail] = at; tail += 1; } };
  for (let x = 0; x < width; x += 1) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y += 1) { visit(y * width); visit(y * width + width - 1); }
  for (let head = 0; head < tail; head += 1) {
    const at = queue[head];
    const x = at % width;
    const y = (at - x) / width;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny * width + nx;
      if (mask[next]) continue;
      const pair = next + (nx - x) * 2 + (ny - y) * 2 * width;
      const beyond = nx + (nx - x) * 2;
      const below = ny + (ny - y) * 2;
      const crosses = isPattern && isRimColour(at) && beyond >= 0 && beyond < width && below >= 0 && below < height && isRimColour(pair);
      if (crosses || difference(planes, at * 3, planes, next * 3) < 11) visit(next);
    }
  }
  return mask;
}

function largestObject(mask, width, height) {
  const label = new Int32Array(width * height);
  const queue = new Int32Array(width * height);
  let best = { id: 0, size: 0 };
  let id = 0;
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] || label[start]) continue;
    id += 1;
    let tail = 1;
    queue[0] = start;
    label[start] = id;
    for (let head = 0; head < tail; head += 1) {
      const at = queue[head];
      const x = at % width;
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (next < 0 || next >= mask.length || mask[next] || label[next]) continue;
        label[next] = id;
        queue[tail] = next;
        tail += 1;
      }
    }
    if (tail > best.size) best = { id, size: tail };
  }
  return { size: best.size, has: (x, y) => label[y * width + x] === best.id };
}

/** Best straight line u = a·v + b through points that may include outliers. */
function fitLine(points, tolerance) {
  if (points.length < 12) return null;
  let best = { inliers: 0 };
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let round = 0; round < 160; round += 1) {
    const p = points[Math.floor(random() * points.length)];
    const q = points[Math.floor(random() * points.length)];
    if (Math.abs(p.v - q.v) < points.length * 0.12) continue;
    const a = (p.u - q.u) / (p.v - q.v);
    if (Math.abs(a) > 0.6) continue;
    const b = p.u - a * p.v;
    let inliers = 0;
    for (const point of points) if (Math.abs(point.u - a * point.v - b) <= tolerance) inliers += 1;
    if (inliers > best.inliers) best = { a, b, inliers };
  }
  if (!best.inliers) return null;
  const kept = points.filter((point) => Math.abs(point.u - best.a * point.v - best.b) <= tolerance);
  const meanU = kept.reduce((sum, point) => sum + point.u, 0) / kept.length;
  const meanV = kept.reduce((sum, point) => sum + point.v, 0) / kept.length;
  const spread = kept.reduce((sum, point) => sum + (point.v - meanV) ** 2, 0) || 1;
  const a = kept.reduce((sum, point) => sum + (point.u - meanU) * (point.v - meanV), 0) / spread;
  return { a, b: meanU - a * meanV, support: kept.length / points.length };
}

// vertical: x = a·y + b, horizontal: y = a·x + b
const crossing = (vertical, horizontal) => {
  const y = (horizontal.a * vertical.b + horizontal.b) / (1 - horizontal.a * vertical.a);
  return { x: vertical.a * y + vertical.b, y };
};

function quadFromObject(object, width, height) {
  const left = [];
  const right = [];
  const top = [];
  const bottom = [];
  for (let y = 0; y < height; y += 1) {
    let first = -1;
    let last = -1;
    for (let x = 0; x < width; x += 1) if (object.has(x, y)) { if (first < 0) first = x; last = x; }
    if (last - first > width * 0.2) { left.push({ u: first, v: y }); right.push({ u: last + 1, v: y }); }
  }
  for (let x = 0; x < width; x += 1) {
    let first = -1;
    let last = -1;
    for (let y = 0; y < height; y += 1) if (object.has(x, y)) { if (first < 0) first = y; last = y; }
    if (last - first > height * 0.2) { top.push({ u: first, v: x }); bottom.push({ u: last + 1, v: x }); }
  }
  const tolerance = Math.max(1.5, Math.max(width, height) * 0.006);
  const lines = [left, right, top, bottom].map((points) => fitLine(points, tolerance));
  if (lines.some((line) => !line || line.support < 0.5)) return null;
  const [l, r, t, b] = lines;
  return { corners: [crossing(l, t), crossing(r, t), crossing(r, b), crossing(l, b)], support: Math.min(...lines.map((line) => line.support)) };
}

const areaOf = (corners) => Math.abs(corners.reduce((sum, point, index) => {
  const next = corners[(index + 1) % 4];
  return sum + point.x * next.y - next.x * point.y;
}, 0)) / 2;

// A spotlight or cast shadow can split the wall into several colours.
// Look for four straight transitions across the centre of the photograph.
// A lone horizon or a pair of vertical stripes is insufficient.
function wallRectangle(planes, width, height) {
  const at = (x,y) => 3 * (Math.round(y)*width + Math.round(x));
  const edges = [0,1,2,3].map(side => {
    const horizontal = side % 2 === 0;
    const span = horizontal ? height : width;
    const length = horizontal ? width : height;
    const points = [];
    for (let i=0; i<48; i++) {
      const v = (.32 + i*.36/47) * length;
      const sample = u => horizontal ? at(v,u) : at(u,v);
      for (let d=4; d<span*.46; d++) {
        const u = side < 2 ? d : span-1-d;
        const direction = side < 2 ? 1 : -1;
        const outside = sample(u-2*direction);
        if (difference(planes,outside,planes,sample(u-4*direction)) < 12 &&
            difference(planes,outside,planes,sample(u+direction)) > 30) {
          points.push({u,v});
          break;
        }
      }
    }
    if (points.length < 40) return null;
    return fitLine(points, Math.max(1.5,span*.006));
  });
  if (edges.some(edge => !edge || edge.support < .88)) return null;
  const [t,l,b,r] = edges;
  const corners = [crossing(l,t), crossing(r,t), crossing(r,b), crossing(l,b)];
  if (corners.some(p => !(p.x>=0 && p.x<=width && p.y>=0 && p.y<=height)) ||
      areaOf(corners) < width*height*.15) return null;
  return {corners, support:Math.min(...edges.map(e=>e.support))};
}

/** Slides one side in and out and keeps the position lying on the sharpest edge. */
function settleSide(planes, width, height, from, to, inward, reach) {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const samples = Math.max(40, Math.round(length / 2));
  const at = (x, y) => (clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1)) * 3;
  let best = { score: 0, a: 0, b: 0, cover: 0 };
  for (let a = reach[0]; a <= reach[1]; a += 1) {
    for (let b = reach[0]; b <= reach[1]; b += 1) {
      let strong = 0;
      let total = 0;
      for (let step = 1; step < samples - 1; step += 1) {
        const t = step / (samples - 1);
        const shift = a + (b - a) * t;
        const x = from.x + (to.x - from.x) * t + inward.x * shift;
        const y = from.y + (to.y - from.y) * t + inward.y * shift;
        if (x < 1 || y < 1 || x > width - 2 || y > height - 2) continue;
        const jump = difference(planes, at(x - inward.x * 1.5, y - inward.y * 1.5), planes, at(x + inward.x * 1.5, y + inward.y * 1.5));
        total += Math.min(jump, 60);
        if (jump > 13) strong += 1;
      }
      const cover = strong / samples;
      const score = cover * cover * (total / samples);
      if (score > best.score) best = { score, a, b, cover };
    }
  }
  return best;
}

/**
 * @returns {{ corners: {x:number,y:number}[], confidence: number, found: boolean }}
 *   Corners run top-left, top-right, bottom-right, bottom-left, from 0 to 1.
 */
export function findArtworkCorners(rgba, width, height, targetRatio) {
  const planes = toPlanes(rgba, width, height);
  const longest = Math.max(width, height);
  const frame = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  let quad = null;
  const colours = rimColours(planes, width, height);
  if (colours.length) {
    const object = largestObject(surroundings(planes, width, height, colours), width, height);
    const share = object.size / (width * height);
    if (share > 0.1 && share < 0.985) {
      const candidate = quadFromObject(object, width, height);
      if (candidate) {
        const fill = object.size / areaOf(candidate.corners);
        const inside = candidate.corners.every((point) => point.x > -width * 0.03 && point.x < width * 1.03 && point.y > -height * 0.03 && point.y < height * 1.03);
        if (inside && fill > 0.6 && areaOf(candidate.corners) > width * height * 0.12) quad = candidate;
      }
    }
  }

  if (!quad) quad = wallRectangle(planes,width,height);
  const start = quad ? quad.corners : frame;
  // Around a found object, fine-tune. Otherwise look only for thin strips of
  // table or wall left at the rim of an already cropped photo.
  const near = Math.max(3, Math.round(longest * 0.012));
  const reach = quad ? [-near, near] : [0, Math.round(longest * 0.045)];
  const sides = start.map((from, index) => {
    const to = start[(index + 1) % 4];
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const inward = { x: -(to.y - from.y) / length, y: (to.x - from.x) / length };
    const settled = settleSide(planes, width, height, from, to, inward, reach);
    const trusted = settled.cover > (quad ? 0.45 : 0.5);
    // The first strong response spans three samples. Centre it at the
    // transition, leaving unsupported sides at the observed contour.
    const margin = trusted ? 1 : 0;
    const a = (trusted ? settled.a : 0) + margin;
    const b = (trusted ? settled.b : 0) + margin;
    return {
      cover: trusted ? settled.cover : 0,
      from: { x: from.x + inward.x * a, y: from.y + inward.y * a },
      to: { x: to.x + inward.x * b, y: to.y + inward.y * b },
    };
  });
  const meet = (one, two) => {
    const d1 = { x: one.to.x - one.from.x, y: one.to.y - one.from.y };
    const d2 = { x: two.to.x - two.from.x, y: two.to.y - two.from.y };
    const cross = d1.x * d2.y - d1.y * d2.x || 1e-6;
    const t = ((two.from.x - one.from.x) * d2.y - (two.from.y - one.from.y) * d2.x) / cross;
    return { x: clamp((one.from.x + d1.x * t) / width, 0, 1), y: clamp((one.from.y + d1.y * t) / height, 0, 1) };
  };
  let corners = [meet(sides[3], sides[0]), meet(sides[0], sides[1]), meet(sides[1], sides[2]), meet(sides[2], sides[3])];
  const shapeError = (points) => {
    if (!(targetRatio > 0)) return 0;
    const length = (index) => {
      const p = points[index], q = points[(index + 1) % 4];
      return Math.hypot((p.x - q.x) * width, (p.y - q.y) * height);
    };
    return Math.abs(Math.log((length(0) + length(2)) / (length(1) + length(3)) / targetRatio));
  };
  // A frame or mat can form another rectangle inside the outer wall edge,
  // including in photos where the outside of the frame reaches the image rim.
  let innerSupport = 0;
  let boundary = corners;
  for (let layer = 0; layer < 3; layer++) {
    const pixel = (p) => (clamp(Math.floor(p.y * height), 0, height - 1) * width + clamp(Math.floor(p.x * width), 0, width - 1)) * 3;
    const mix = (p,q,t) => ({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t});
    const seams = boundary.map((p,i) => {
      const q = boundary[(i+1)%4], r = boundary[(i+2)%4], s = boundary[(i+3)%4];
      const span = Math.hypot((s.x-p.x)*width,(s.y-p.y)*height);
      const samples = Array.from({length:32},(_,j) => {
        const t = .18 + .64*j/31;
        const a = mix(p,q,t), b = mix(s,r,t);
        return d => pixel(mix(a,b,d/span));
      });
      // Compare along each ray so wood grain and uneven light are allowed.
      let best = 0, offset = 0;
      for (let d=5; d<span*.34; d++) {
        const support = samples.filter(at => difference(planes,at(d-2),planes,at(d-4))<24 &&
          difference(planes,at(d-2),planes,at(d+1))>32).length;
        if (support > best) { best = support; offset = d; }
        if (best >= 25 && d > offset+3) break;
      }
      if (best < 25) return { offset: 0, support: 0 };
      // Localise the seam between adjacent samples. Taking the median
      // rejects isolated highlights and brushstrokes along the frame.
      const positions = [];
      for (const at of samples) {
        let strongest = 24, position = null;
        for (let step = offset - 2; step <= offset + 2; step++) {
          const jump = difference(planes, at(step), planes, at(step + 1));
          if (jump > strongest) {
            strongest = jump;
            // Refine the crossing within this pixel along the perspective ray.
            let lo = step, hi = step + 1;
            for (let pass = 0; pass < 5; pass++) {
              const mid = (lo + hi) / 2;
              if (difference(planes, at(step), planes, at(mid)) < jump / 2) lo = mid;
              else hi = mid;
            }
            position = hi;
          }
        }
        if (position !== null) positions.push(position);
      }
      positions.sort((a,b) => a-b);
      const distance = positions.length >= 20 ? positions[Math.floor(positions.length/2)] : offset + 1;
      return { offset: (distance + .2) / span, support: best / samples.length };
    });
    if (seams.some(seam => !seam.offset)) break;
    // Without physical dimensions, require paired borders to have a similar
    // thickness before automatically preferring an interior seam.
    if (!(targetRatio > 0) && [0,1].some(i=>Math.abs(seams[i].offset-seams[i+2].offset)>.055)) break;
    const inner = boundary.map((p,i) => {
      const a = seams[i].offset, b = seams[(i+3)%4].offset;
      return mix(mix(p,boundary[(i+3)%4],a),mix(boundary[(i+1)%4],boundary[(i+2)%4],a),b);
    });
    if (areaOf(inner) < .07) break;
    boundary = inner;
    if (shapeError(inner) <= shapeError(corners) + .08) {
      corners = inner;
      innerSupport = Math.min(...seams.map(seam => seam.support));
    }
  }
  const settledSides = sides.filter((side) => side.cover > 0).length;
  const outerConfidence = quad ? clamp(quad.support * 0.6 + settledSides * 0.1, 0, 1) : settledSides * 0.15;
  const confidence = Math.max(outerConfidence, innerSupport ? .56 + innerSupport * .4 : 0);
  return {
    corners,
    innerBoundary: innerSupport > 0,
    found: Boolean(quad) || settledSides > 0 || innerSupport > 0,
    confidence: shapeError(corners) > .30 ? Math.min(.79, confidence) : confidence,
  };
}
