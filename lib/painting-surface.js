// The public preview name describes its lossless siblings without a schema change.
export const MAX_STRIPS = 32;
export function stripPaths(path) {
  const match = typeof path === 'string' && path.match(/\/preview-native-(\d{1,2})\.png(?=\?|$)/);
  const count = Number(match?.[1]);
  if (!count || count > MAX_STRIPS) return [];
  return Array.from({length:count}, (_, i) => path.replace(match[0], '/surface-' + i + '.png'));
}

export function completeSurface(path, listing) {
  const names = new Set((listing || []).map(row => row.name));
  return [path, ...stripPaths(path)].every(file => names.has(file.split('/').pop()));
}

export function surfaceFiles(path) {
  return [path, ...stripPaths(path)];
}

export async function splitSurface(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    canvas.width = bitmap.width;
    const rows = Math.max(1, Math.floor(1200000 / bitmap.width));
    const pieces = [];
    if (Math.ceil(bitmap.height / rows) > MAX_STRIPS) throw new Error('The painting exceeds the native inspection canvas limit.');
    for (let y=0; y<bitmap.height; y+=rows) {
      canvas.height = Math.min(rows, bitmap.height-y);
      canvas.getContext('2d').drawImage(bitmap,0,-y);
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
      if (!blob || blob.size > 5*1024*1024) throw new Error('Could not encode the full-resolution painting.');
      pieces.push(blob);
    }
    return pieces;
  } finally {
    bitmap.close();
    canvas.width = 0;
  }
}

// Decode only for inspection. A failed or cancelled request leaves the preview intact.
export async function nativeSurface(src, signal) {
  const paths = stripPaths(src);
  if (!paths.length) return null;
  const canvas = document.createElement('canvas');
  const parts = [];
  try {
    let height = 0;
    for (const path of paths) {
      const response = await fetch(path, {signal});
      if (!response.ok) throw new Error('Painting surface unavailable');
      const bitmap = await createImageBitmap(await response.blob());
      parts.push(bitmap);
      if (bitmap.width !== parts[0].width || bitmap.height*bitmap.width > 1200000) throw new Error('Invalid painting strip');
      height += bitmap.height;
    }
    canvas.width = parts[0].width;
    canvas.height = height;
    let y = 0;
    for (const part of parts) {
      canvas.getContext('2d').drawImage(part,0,y);
      y += part.height;
      part.close();
    }
    return await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
  } finally {
    parts.forEach(part => part.close());
    canvas.width = 0;
  }
}
