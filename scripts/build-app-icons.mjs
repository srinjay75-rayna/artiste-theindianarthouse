import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

// The original, already-cropped logo is the source of every platform icon.
// Resize and pad only; never trace, redraw or change the emblem's colours.
const source = new URL('../public/artiste-mark.png', import.meta.url);
const background = '#F7F2E7';
for (const [filename, size, fraction] of [
  ['artiste-48.png', 48, 0.9],
  ['artiste-192.png', 192, 0.9],
  ['artiste-512.png', 512, 0.9],
  ['apple-touch-icon.png', 180, 0.9],
  ['artiste-maskable-512.png', 512, 0.74],
]) {
  const edge = Math.round(size * fraction);
  const before = Math.floor((size - edge) / 2);
  const after = size - edge - before;
  await sharp(fileURLToPath(source))
    .resize(edge, edge, { fit: 'contain' }).flatten({ background })
    .extend({ top: before, bottom: after, left: before, right: after, background })
    .png().toFile(fileURLToPath(new URL(`../public/${filename}`, import.meta.url)));
}
