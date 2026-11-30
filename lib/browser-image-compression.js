const MAX_DIMENSION = 1600;
const TARGET_BYTES = 450 * 1024;
const JPEG_QUALITY = 0.82;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Could not read ${file.name || 'this image'}. Please choose another photo.`));
    };
    image.src = objectUrl;
  });
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Your browser could not compress this image. Please try another photo.'));
    }, type, quality);
  });
}

/**
 * Browser-only image compression for portfolio and creative-call uploads.
 * Images are converted to JPEG at quality 0.82 and capped at 1600px on the
 * longest edge. If a detailed image is still over the target size, its pixel
 * dimensions are gently reduced while retaining the requested JPEG quality.
 */
export async function compressImageForUpload(file) {
  if (typeof window === 'undefined') throw new Error('Image compression is available only in the browser.');
  if (!file || !String(file.type || '').startsWith('image/')) return file;

  const image = await loadImage(file);
  const sourceWidth = Number(image.naturalWidth || image.width || 0);
  const sourceHeight = Number(image.naturalHeight || image.height || 0);
  if (!sourceWidth || !sourceHeight) throw new Error(`Could not read ${file.name || 'this image'}. Please choose another photo.`);

  const initialScale = Math.min(1, MAX_DIMENSION / Math.max(sourceWidth, sourceHeight));
  let width = Math.max(1, Math.round(sourceWidth * initialScale));
  let height = Math.max(1, Math.round(sourceHeight * initialScale));
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Your browser does not support image compression. Please try another browser.');

  let blob = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    canvas.width = width;
    canvas.height = height;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    blob = await canvasBlob(canvas, 'image/jpeg', JPEG_QUALITY);

    if (blob.size <= TARGET_BYTES || Math.max(width, height) <= 960) break;
    const shrink = Math.max(0.78, Math.sqrt(TARGET_BYTES / blob.size) * 0.96);
    width = Math.max(1, Math.round(width * shrink));
    height = Math.max(1, Math.round(height * shrink));
  }

  if (!blob || !blob.size) throw new Error(`Could not compress ${file.name || 'this image'}. Please try another photo.`);
  const baseName = String(file.name || 'portfolio-photo').replace(/\.[^.]+$/, '') || 'portfolio-photo';
  return new File([blob], `${baseName}.jpg`, {
    type: 'image/jpeg',
    lastModified: file.lastModified || Date.now(),
  });
}

export const PORTFOLIO_TOO_LARGE_MESSAGE = 'Your selected photos are too large—please upload slightly smaller images (under 10 MB per photo and 50 MB total)';

export function isPayloadTooLarge(response, data, error) {
  const status = Number(response?.status || 0);
  const message = [data?.error, data?.message, error?.message]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return status === 413 || /payload too large|request entity too large|file.?size|file too large|too large|maximum.*size|size limit|too big|413/.test(message);
}
