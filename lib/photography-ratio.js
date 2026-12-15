/**
 * Fit an original photograph inside the customer's selected print-size cap.
 * The capture ratio is never changed; the image is neither cropped nor stretched.
 */
function formatInches(value) {
  const rounded = Math.round(Number(value) * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/0+$/, '').replace(/\.$/, '');
}

export function fitPhotographWithinSizeCap(aspectRatio, maxWidth, maxHeight) {
  const match = String(aspectRatio || '').trim().match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  const widthCap = Number(maxWidth);
  const heightCap = Number(maxHeight);
  if (!match || !Number.isFinite(widthCap) || !Number.isFinite(heightCap) || widthCap <= 0 || heightCap <= 0) return null;

  const ratioWidth = Number(match[1]);
  const ratioHeight = Number(match[2]);
  if (!Number.isFinite(ratioWidth) || !Number.isFinite(ratioHeight) || ratioWidth <= 0 || ratioHeight <= 0) return null;

  // Treat the selected size as a short-edge/long-edge envelope. Orient that
  // envelope to the photograph, so a landscape photograph can use the long
  // edge horizontally and a portrait photograph can use it vertically.
  const shortEdgeCap = Math.min(widthCap, heightCap);
  const longEdgeCap = Math.max(widthCap, heightCap);
  const landscape = ratioWidth >= ratioHeight;
  const orientedWidthCap = landscape ? longEdgeCap : shortEdgeCap;
  const orientedHeightCap = landscape ? shortEdgeCap : longEdgeCap;
  const scale = Math.min(orientedWidthCap / ratioWidth, orientedHeightCap / ratioHeight);
  // Round down to 0.001 in so rounding can never exceed the customer's chosen cap.
  const width = Math.min(orientedWidthCap, Math.floor(ratioWidth * scale * 1000 + 1e-7) / 1000);
  const height = Math.min(orientedHeightCap, Math.floor(ratioHeight * scale * 1000 + 1e-7) / 1000);
  if (width <= 0 || height <= 0) return null;

  return {
    width,
    height,
    label: `${formatInches(width)} × ${formatInches(height)} in`,
    captureRatio: `${ratioWidth}:${ratioHeight}`,
    maxWidth: widthCap,
    maxHeight: heightCap,
  };
}

export function formatPrintDimensions(width, height) {
  const safeWidth = Number(width);
  const safeHeight = Number(height);
  if (!Number.isFinite(safeWidth) || !Number.isFinite(safeHeight) || safeWidth <= 0 || safeHeight <= 0) return '';
  return `${formatInches(safeWidth)} × ${formatInches(safeHeight)} in`;
}
