import zlib from 'node:zlib';

/** Decodes a standard 8-bit, non-interlaced PNG. Returns null for any other kind. */
export function decodePng(input) {
  try {
    const bytes = Buffer.from(input);
    if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
    let offset = 8;
    let header = null;
    let palette = null;
    let transparency = null;
    const data = [];
    while (offset + 8 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      const body = bytes.subarray(offset + 8, offset + 8 + length);
      if (type === 'IHDR') header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
      else if (type === 'PLTE') palette = body;
      else if (type === 'tRNS') transparency = body;
      else if (type === 'IDAT') data.push(body);
      else if (type === 'IEND') break;
      offset += length + 12;
    }
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header?.color];
    if (!header || header.depth !== 8 || header.interlace || !channels || (header.color === 3 && !palette)) return null;
    const { width, height, color } = header;
    if (width * height > 40_000_000) return null;
    const raw = zlib.inflateSync(Buffer.concat(data));
    const stride = width * channels;
    const rows = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y += 1) {
      const filter = raw[y * (stride + 1)];
      for (let x = 0; x < stride; x += 1) {
        const value = raw[y * (stride + 1) + 1 + x];
        const left = x >= channels ? rows[y * stride + x - channels] : 0;
        const up = y ? rows[(y - 1) * stride + x] : 0;
        const corner = y && x >= channels ? rows[(y - 1) * stride + x - channels] : 0;
        let predicted = 0;
        if (filter === 1) predicted = left;
        else if (filter === 2) predicted = up;
        else if (filter === 3) predicted = (left + up) >> 1;
        else if (filter === 4) {
          const estimate = left + up - corner;
          const a = Math.abs(estimate - left);
          const b = Math.abs(estimate - up);
          const c = Math.abs(estimate - corner);
          predicted = a <= b && a <= c ? left : b <= c ? up : corner;
        }
        rows[y * stride + x] = value + predicted;
      }
    }
    const pixel = (x, y) => {
      const at = y * stride + x * channels;
      if (color === 6) return [rows[at], rows[at + 1], rows[at + 2], rows[at + 3]];
      if (color === 2) return [rows[at], rows[at + 1], rows[at + 2], 255];
      if (color === 4) return [rows[at], rows[at], rows[at], rows[at + 1]];
      if (color === 0) return [rows[at], rows[at], rows[at], 255];
      const index = rows[at];
      return [palette[index * 3], palette[index * 3 + 1], palette[index * 3 + 2], transparency && index < transparency.length ? transparency[index] : 255];
    };
    return { width, height, pixel };
  } catch {
    return null;
  }
}

/** Bounds of visible ink, ignoring transparent and near-white padding. */
export function inkBounds(image) {
  if (!image) return null;
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const [r, g, b, a] = image.pixel(x, y);
      if (a < 40 || (r > 235 && g > 235 && b > 235)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < left ? null : { left, top, right, bottom, width: right - left + 1, height: bottom - top + 1 };
}
