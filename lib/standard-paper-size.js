const STANDARD_PAPER_SIZES = Object.freeze([
  { label: 'A4', widthIn: 8.27, heightIn: 11.69 },
  { label: 'A3', widthIn: 11.69, heightIn: 16.54 },
]);

/**
 * Return a familiar A-series label only when both measured sides are within
 * 10% of the standard sheet dimensions. The actual artwork dimensions are
 * never changed or rounded to the paper standard.
 */
export function approximatePaperSizeLabel(widthIn, heightIn, tolerance = 0.10) {
  const width = Number(widthIn);
  const height = Number(heightIn);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '';

  const close = (actual, standard) => Math.abs(actual - standard) / standard <= tolerance;
  for (const paper of STANDARD_PAPER_SIZES) {
    const portrait = close(width, paper.widthIn) && close(height, paper.heightIn);
    const landscape = close(width, paper.heightIn) && close(height, paper.widthIn);
    if (portrait || landscape) return paper.label;
  }
  return '';
}
