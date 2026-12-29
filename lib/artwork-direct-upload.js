import { splitSurface } from '@/lib/painting-surface';
import { Upload } from 'tus-js-client';
import { portalFetch } from '@/lib/client-auth';
import { getBrowserSupabase } from '@/lib/supabase-browser';

const PREVIEW_MAX_DIMENSION = 1600;
const MASTER_MAX_BYTES = 50 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 5 * 1024 * 1024;
const TUS_UPLOAD_THRESHOLD_BYTES = 45 * 1024 * 1024;
const MASTER_BUCKET = 'artist-masters';
const PREVIEW_BUCKET = 'artworks';
const FILE_SIZE_MESSAGE = 'Each original artwork photo must be 50 MB or smaller. Please choose a smaller photo.';
const STORAGE_SIZE_LIMIT_PATTERN = /maximum allowed size|exceeded.{0,40}(maximum|allowed).{0,20}size|file.{0,30}size.{0,20}limit|size limit|file too large|entity too large|\b413\b/i;

function isStorageSizeLimitError(error) {
  let responseBody = '';
  try { responseBody = error?.originalResponse?.getBody?.() || ''; } catch {}
  const status = error?.originalResponse?.getStatus?.() || error?.status || error?.statusCode || '';
  const parts = [error?.message, responseBody, error?.cause?.message, status];
  return Number(status) === 413 || STORAGE_SIZE_LIMIT_PATTERN.test(parts.filter(Boolean).join(' '));
}

async function makeWebPreview(file, sharp = false) {
  if (sharp && ['image/png', 'image/jpeg'].includes(file.type) && file.size <= MAX_PREVIEW_BYTES) return file;
  const maxDimension = sharp ? Infinity : PREVIEW_MAX_DIMENSION;
  const targetBytes = sharp ? MAX_PREVIEW_BYTES : 500 * 1024;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`The preview for ${file.name} could not be created. Please use a JPEG, PNG, WebP or AVIF image.`);
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: sharp });
    if (!context) throw new Error('Your browser could not create the artwork preview.');
    let blob;
    // Preserve sampled painting colours and lower the pixel count only when
    // the native lossless preview does not fit in public storage.
    for (let edge = Math.min(maxDimension, longest); edge >= 1; edge = Math.floor(edge * .92)) {
      const scale = edge / longest;
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      if (!sharp) {
        context.fillStyle = '#ECE2D0';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      if (sharp) {
        blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (blob && blob.size <= targetBytes) break;
        continue;
      }
      let quality = .82;
      do {
        blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (!blob || blob.size <= targetBytes || quality <= .62) break;
        quality = Math.max(.62, quality - .05);
      } while (true);
      break;
    }
    if (!blob) throw new Error('Your browser could not export the artwork preview.');
    const stem = String(file.name || 'artwork').replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 70) || 'artwork';
    const extension = sharp ? 'png' : 'jpg';
    return new File([blob], `${stem}-preview.${extension}`, { type: blob.type, lastModified: Date.now() });
  } finally {
    bitmap.close?.();
  }
}

function directStorageEndpoint() {
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!configured) throw new Error('Supabase Storage is not configured.');
  const parsed = new URL(configured);
  const host = parsed.hostname.endsWith('.supabase.co')
    ? parsed.hostname.replace('.supabase.co', '.storage.supabase.co')
    : parsed.hostname;
  return `${parsed.protocol}//${host}/storage/v1/upload/resumable`;
}

function getUploadBucket(target, label, expectedBucket) {
  const bucket = String(target?.bucket || '');
  if (bucket !== expectedBucket) {
    throw new Error(`The ${label} upload was prepared for an unexpected Storage bucket. Please refresh and try again.`);
  }
  return bucket;
}

async function uploadMasterToSignedUrl(file, upload, onProgress) {
  const bucket = getUploadBucket(upload.master, 'master', MASTER_BUCKET);
  if (!upload.master?.token) throw new Error('The signed master upload token is missing. Please retry the upload.');
  onProgress(0, file.size);
  const { error } = await getBrowserSupabase().storage
    .from(bucket)
    .uploadToSignedUrl(upload.master.path, upload.master.token, file, {
      contentType: file.type || 'application/octet-stream',
      cacheControl: '31536000',
    });
  if (error) {
    if (isStorageSizeLimitError(error)) {
      throw new Error(FILE_SIZE_MESSAGE);
    }
    throw new Error(error.message || 'Could not upload the artwork master using its signed Storage URL.');
  }
  onProgress(file.size, file.size);
}

function uploadMasterTus(file, upload, onProgress) {
  return new Promise((resolve, reject) => {
    const bucketName = getUploadBucket(upload.master, 'master', MASTER_BUCKET);
    if (!upload.master?.token) {
      reject(new Error('The signed master upload token is missing. Please retry the upload.'));
      return;
    }
    const tusUpload = new Upload(file, {
      endpoint: directStorageEndpoint(),
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        'x-signature': upload.master.token,
      },
      metadata: {
        bucketName,
        objectName: upload.master.path,
        contentType: file.type || 'application/octet-stream',
        cacheControl: '31536000',
        metadata: JSON.stringify({ originalName: String(file.name || '').slice(0, 160) }),
      },
      fingerprint: () => Promise.resolve(`${bucketName}::${upload.master.path}::${file.name}::${file.size}::${file.lastModified}`),
      chunkSize: 6 * 1024 * 1024,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      onProgress,
      onError: reject,
      onSuccess: resolve,
    });
    tusUpload.findPreviousUploads().then((previousUploads) => {
      if (previousUploads.length) tusUpload.resumeFromPreviousUpload(previousUploads[0]);
      tusUpload.start();
    }).catch(reject);
  });
}

async function uploadMaster(file, upload, onProgress) {
  // Smaller files avoid TUS creation entirely and use Supabase's signed upload endpoint.
  if (file.size < TUS_UPLOAD_THRESHOLD_BYTES) {
    return uploadMasterToSignedUrl(file, upload, onProgress);
  }

  // Large masters use TUS for resumability, then fall back to the signed upload URL
  // if TUS cannot create or complete its resumable session.
  try {
    await uploadMasterTus(file, upload, onProgress);
  } catch (tusError) {
    try {
      await uploadMasterToSignedUrl(file, upload, onProgress);
    } catch (fallbackError) {
      if (isStorageSizeLimitError(fallbackError)) {
        throw new Error(FILE_SIZE_MESSAGE);
      }
      const tusMessage = tusError?.message ? `TUS: ${tusError.message}. ` : '';
      throw new Error(`${tusMessage}Signed upload fallback failed: ${fallbackError.message || 'Unknown Storage error.'}`);
    }
  }
}
async function uploadPreview(preview, upload) {
  const bucket = getUploadBucket(upload.preview, 'preview', PREVIEW_BUCKET);
  const { error } = await getBrowserSupabase().storage
    .from(bucket)
    .uploadToSignedUrl(upload.preview.path, upload.preview.token, preview, {
      contentType: preview.type,
      cacheControl: '31536000',
    });
  if (error) throw new Error(error.message || 'Could not upload the gallery preview.');
}

/** Upload full-resolution originals through TUS and compressed previews directly to Storage. */
export async function uploadArtworkFiles(files, onProgress = () => {}, { sharpPreviews = false, originalMaster = null, mentor = null } = {}) {
  const sources = Array.from(files || []);
  const list = sharpPreviews && originalMaster ? [originalMaster, ...sources.slice(1)] : sources;
  if (!list.length) throw new Error('Choose at least one artwork photo.');
  if (list.some((file) => !String(file.type || '').startsWith('image/') || file.size <= 0 || file.size > MASTER_MAX_BYTES)) {
    throw new Error(FILE_SIZE_MESSAGE);
  }

  // The artist-approved perspective correction belongs to the public preview.
  // The private TUS upload always receives the original source file.
  const strips = sharpPreviews && sources[0]?.type === 'image/png' && sources[0].size > MAX_PREVIEW_BYTES
    ? await splitSurface(sources[0]) : [];
  const previews = [];
  for (let i = 0; i < list.length; i += 1) {
    onProgress({ stage: 'preview', percent: Math.round((i / list.length) * 8), label: `Preparing preview ${i + 1} of ${list.length}…` });
    previews.push(await makeWebPreview(sources[i], sharpPreviews));
    if (previews[i].size > MAX_PREVIEW_BYTES) throw new Error('Each compressed gallery preview must be 5 MB or smaller.');
  }

  const prepare = await (mentor ? fetch : portalFetch)('/api/artist/paintings/upload-url', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mentor, files: list.map((file, index) => ({ strip_count: index === 0 ? strips.length : 0, name: file.name, type: file.type, size: file.size, preview_size: previews[index].size, preview_type: previews[index].type })) }),
  });
  const prepared = await prepare.json().catch(() => ({}));
  if (!prepare.ok) throw new Error(prepared.error || 'Could not prepare direct artwork uploads.');
  if (!Array.isArray(prepared.uploads) || prepared.uploads.length !== list.length) throw new Error('Could not prepare every artwork upload.');

  const total = list.reduce((sum, file) => sum + file.size, 0);
  const sent = new Array(list.length).fill(0);
  const results = [];
  for (let index = 0; index < list.length; index += 1) {
    const file = list[index];
    const upload = prepared.uploads[index];
    onProgress({ stage: 'master', percent: 8 + Math.round((sent.reduce((sum, value) => sum + value, 0) / Math.max(1, total)) * 90), label: `Uploading original ${index + 1} of ${list.length}…` });
    await uploadMaster(file, upload, (bytesSent) => {
      sent[index] = bytesSent;
      onProgress({ stage: 'master', percent: 8 + Math.round((sent.reduce((sum, value) => sum + value, 0) / Math.max(1, total)) * 88), label: `Uploading original ${index + 1} of ${list.length}…` });
    });
    if (index === 0 && strips.length) {
      if (upload.strips?.length !== strips.length) throw new Error('Missing native painting upload URLs.');
      for (const [i, strip] of strips.entries()) await uploadPreview(strip, { preview: upload.strips[i] });
    }
    await uploadPreview(previews[index], upload);
    results.push({
      master_path: upload.master.path,
      preview_path: upload.preview.path,
      preview_url: upload.preview.public_url,
      content_type: file.type,
      size_bytes: file.size,
      preview_size_bytes: previews[index].size,
      original_name: file.name,
    });
  }
  onProgress({ stage: 'complete', percent: 100, label: 'Artwork files uploaded. Saving listing…' });
  return results;
}
