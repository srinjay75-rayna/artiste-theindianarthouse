import { Upload } from 'tus-js-client';
import { portalFetch } from '@/lib/client-auth';
import { getBrowserSupabase } from '@/lib/supabase-browser';

const PREVIEW_MAX_DIMENSION = 1600;

const MASTER_MAX_BYTES = 1024 * 1024 * 1024;

const FREE_TIER_MAX_FILE_BYTES = 50 * 1024 * 1024;

const TUS_UPLOAD_THRESHOLD_BYTES = 45 * 1024 * 1024;

const PAINTINGS_BUCKET = 'paintings';

const FREE_TIER_LIMIT_MESSAGE =
  'This file is larger than Supabase Storage’s 50 MB per-file limit on the Free plan. Please choose a file under 50 MB or upgrade your Supabase Storage plan to upload files up to 1 GB.';

const STORAGE_SIZE_LIMIT_PATTERN =
  /maximum allowed size|exceeded.{0,40}(maximum|allowed).{0,20}size|file.{0,30}size.{0,20}limit|size limit|file too large|entity too large|\b413\b/i;

function isStorageSizeLimitError(error) {
  let responseBody = '';

  try {
    responseBody =
      error?.originalResponse?.getBody?.() || '';
  } catch {}

  const status =
    error?.originalResponse?.getStatus?.() ||
    error?.status ||
    error?.statusCode ||
    '';

  const parts = [
    error?.message,
    responseBody,
    error?.cause?.message,
    status
  ];

  return (
    Number(status) === 413 ||
    STORAGE_SIZE_LIMIT_PATTERN.test(
      parts.filter(Boolean).join(' ')
    )
  );
}

async function makeWebPreview(file) {
  let bitmap;

  try {
    bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image'
    });
  } catch {
    throw new Error(
      `The preview for ${file.name} could not be created. Please use a JPEG, PNG, WebP or AVIF image.`
    );
  }

  try {
    const scale = Math.min(
      1,
      PREVIEW_MAX_DIMENSION /
        Math.max(bitmap.width, bitmap.height)
    );

    const canvas = document.createElement('canvas');

    canvas.width = Math.max(
      1,
      Math.round(bitmap.width * scale)
    );

    canvas.height = Math.max(
      1,
      Math.round(bitmap.height * scale)
    );

    const context = canvas.getContext('2d', {
      alpha: false
    });

    if (!context) {
      throw new Error(
        'Your browser could not create the artwork preview.'
      );
    }

    context.fillStyle = '#FAF7F0';

    context.fillRect(
      0,
      0,
      canvas.width,
      canvas.height
    );

    context.drawImage(
      bitmap,
      0,
      0,
      canvas.width,
      canvas.height
    );

    let quality = 0.82;

    let blob = await new Promise((resolve) => {
      canvas.toBlob(
        resolve,
        'image/jpeg',
        quality
      );
    });

    while (
      blob &&
      blob.size > 500 * 1024 &&
      quality > 0.62
    ) {
      quality = Math.max(
        0.62,
        quality - 0.05
      );

      blob = await new Promise((resolve) => {
        canvas.toBlob(
          resolve,
          'image/jpeg',
          quality
        );
      });
    }

    if (!blob) {
      throw new Error(
        'Your browser could not export the artwork preview.'
      );
    }

    const stem =
      String(file.name || 'artwork')
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-z0-9_-]+/gi, '-')
        .slice(0, 70) || 'artwork';

    return new File(
      [blob],
      `${stem}-preview.jpg`,
      {
        type: 'image/jpeg',
        lastModified: Date.now()
      }
    );

  } finally {
    bitmap.close?.();
  }
}

function directStorageEndpoint() {
  const configured =
    process.env.NEXT_PUBLIC_SUPABASE_URL;

  if (!configured) {
    throw new Error(
      'Supabase Storage is not configured.'
    );
  }

  const parsed = new URL(configured);

  const host = parsed.hostname.endsWith('.supabase.co')
    ? parsed.hostname.replace(
        '.supabase.co',
        '.storage.supabase.co'
      )
    : parsed.hostname;

  return (
    `${parsed.protocol}//${host}/storage/v1/upload/resumable`
  );
}

function getUploadBucket(target, label) {
  const bucket = String(target?.bucket || '');

  if (bucket !== PAINTINGS_BUCKET) {
    throw new Error(
      `The ${label} upload was prepared for an unexpected Storage bucket. Please refresh and try again.`
    );
  }

  return bucket;
}

/**
 * Signed direct upload.
 * Used for files smaller than 45 MB and as the TUS fallback.
 */
async function uploadMasterToSignedUrl(
  file,
  upload,
  onProgress
) {
  const bucket = getUploadBucket(
    upload.master,
    'master'
  );

  if (!upload.master?.token) {
    throw new Error(
      'The signed master upload token is missing. Please retry the upload.'
    );
  }

  onProgress(0, file.size);

  const { error } =
    await getBrowserSupabase()
      .storage
      .from(bucket)
      .uploadToSignedUrl(
        upload.master.path,
        upload.master.token,
        file,
        {
          contentType:
            file.type || 'application/octet-stream',

          cacheControl: '31536000'
        }
      );

  if (error) {
    if (
      isStorageSizeLimitError(error) &&
      file.size > FREE_TIER_MAX_FILE_BYTES
    ) {
      throw new Error(FREE_TIER_LIMIT_MESSAGE);
    }

    throw new Error(
      error.message ||
      'Could not upload the artwork master using its signed Storage URL.'
    );
  }

  onProgress(file.size, file.size);
}

/**
 * Large-file resumable TUS upload.
 * The bucket and object path must exactly match the signed upload.
 */
function uploadMasterTus(
  file,
  upload,
  onProgress
) {
  return new Promise((resolve, reject) => {
    const bucketName = getUploadBucket(
      upload.master,
      'master'
    );

    if (!upload.master?.token) {
      reject(
        new Error(
          'The signed master upload token is missing. Please retry the upload.'
        )
      );

      return;
    }

    const tusUpload = new Upload(file, {
      endpoint: directStorageEndpoint(),

      headers: {
        apikey:
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,

        'x-signature': upload.master.token
      },

      metadata: {
        bucketName: 'paintings',

        objectName: upload.master.path,

        contentType:
          file.type || 'application/octet-stream',

        cacheControl: '31536000',

        metadata: JSON.stringify({
          originalName: String(
            file.name || ''
          ).slice(0, 160)
        })
      },

      fingerprint: () =>
        Promise.resolve(
          `${bucketName}::${upload.master.path}::${file.name}::${file.size}::${file.lastModified}`
        ),

      chunkSize: 6 * 1024 * 1024,

      retryDelays: [
        0,
        3000,
        5000,
        10000,
        20000
      ],

      uploadDataDuringCreation: true,

      removeFingerprintOnSuccess: true,

      onProgress,

      onError: reject,

      onSuccess: resolve
    });

    tusUpload
      .findPreviousUploads()
      .then((previousUploads) => {
        if (previousUploads.length) {
          tusUpload.resumeFromPreviousUpload(
            previousUploads[0]
          );
        }

        tusUpload.start();
      })
      .catch(reject);
  });
}

/**
 * Upload strategy:
 *
 * Under 45 MB:
 * Direct signed upload, NO TUS.
 *
 * 45 MB and above:
 * TUS first, then signed-upload fallback.
 */
async function uploadMaster(
  file,
  upload,
  onProgress
) {
  if (file.size < TUS_UPLOAD_THRESHOLD_BYTES) {
    return uploadMasterToSignedUrl(
      file,
      upload,
      onProgress
    );
  }

  try {
    await uploadMasterTus(
      file,
      upload,
      onProgress
    );

  } catch (tusError) {
    try {
      await uploadMasterToSignedUrl(
        file,
        upload,
        onProgress
      );

    } catch (fallbackError) {
      if (
        isStorageSizeLimitError(fallbackError) &&
        file.size > FREE_TIER_MAX_FILE_BYTES
      ) {
        throw new Error(
          FREE_TIER_LIMIT_MESSAGE
        );
      }

      const tusMessage = tusError?.message
        ? `TUS: ${tusError.message}. `
        : '';

      throw new Error(
        `${tusMessage}Signed upload fallback failed: ${fallbackError.message || 'Unknown Storage error.'}`
      );
    }
  }
}

/**
 * Lightweight preview upload.
 */
async function uploadPreview(
  preview,
  upload
) {
  const bucket = getUploadBucket(
    upload.preview,
    'preview'
  );

  const { error } =
    await getBrowserSupabase()
      .storage
      .from(bucket)
      .uploadToSignedUrl(
        upload.preview.path,
        upload.preview.token,
        preview,
        {
          contentType: 'image/jpeg',
          cacheControl: '31536000'
        }
      );

  if (error) {
    throw new Error(
      error.message ||
      'Could not upload the gallery preview.'
    );
  }
}

/**
 * Complete direct artwork upload workflow.
 */
export async function uploadArtworkFiles(
  files,
  onProgress = () => {}
) {
  const list = Array.from(files || []);

  if (!list.length) {
    throw new Error(
      'Choose at least one artwork photo.'
    );
  }

  if (
    list.some(
      (file) =>
        !String(file.type || '').startsWith('image/') ||
        file.size <= 0 ||
        file.size > MASTER_MAX_BYTES
    )
  ) {
    throw new Error(
      'Each original artwork image must be an image file no larger than 1 GB.'
    );
  }

  // Prepare compressed previews in the browser.

  const previews = [];

  for (let i = 0; i < list.length; i += 1) {
    onProgress({
      stage: 'preview',

      percent: Math.round(
        (i / list.length) * 8
      ),

      label:
        `Preparing preview ${i + 1} of ${list.length}…`
    });

    previews.push(
      await makeWebPreview(list[i])
    );
  }

  // Request signed upload URLs.

  const prepare = await portalFetch(
    '/api/artist/paintings/upload-url',
    {
      method: 'POST',

      credentials: 'include',

      headers: {
        'Content-Type': 'application/json'
      },

      body: JSON.stringify({
        files: list.map((file, index) => ({
          name: file.name,

          type: file.type,

          size: file.size,

          preview_size: previews[index].size
        }))
      })
    }
  );

  const prepared = await prepare
    .json()
    .catch(() => ({}));

  if (!prepare.ok) {
    throw new Error(
      prepared.error ||
      'Could not prepare direct artwork uploads.'
    );
  }

  if (
    !Array.isArray(prepared.uploads) ||
    prepared.uploads.length !== list.length
  ) {
    throw new Error(
      'Could not prepare every artwork upload.'
    );
  }

  // Upload master and preview files.

  const total = list.reduce(
    (sum, file) => sum + file.size,
    0
  );

  const sent = new Array(list.length).fill(0);

  const results = [];

  for (
    let index = 0;
    index < list.length;
    index += 1
  ) {
    const file = list[index];

    const upload = prepared.uploads[index];

    onProgress({
      stage: 'master',

      percent:
        8 +
        Math.round(
          (
            sent.reduce(
              (sum, value) => sum + value,
              0
            ) / Math.max(1, total)
          ) * 90
        ),

      label:
        `Uploading original ${index + 1} of ${list.length}…`
    });

    await uploadMaster(
      file,
      upload,
      (bytesSent) => {
        sent[index] = bytesSent;

        onProgress({
          stage: 'master',

          percent:
            8 +
            Math.round(
              (
                sent.reduce(
                  (sum, value) => sum + value,
                  0
                ) / Math.max(1, total)
              ) * 88
            ),

          label:
            `Uploading original ${index + 1} of ${list.length}…`
        });
      }
    );

    await uploadPreview(
      previews[index],
      upload
    );

    results.push({
      master_path: upload.master.path,

      preview_path: upload.preview.path,

      preview_url: upload.preview.public_url,

      content_type: file.type,

      size_bytes: file.size,

      preview_size_bytes: previews[index].size,

      original_name: file.name
    });
  }

  onProgress({
    stage: 'complete',

    percent: 100,

    label:
      'Artwork files uploaded. Saving listing…'
  });

  return results;
}
