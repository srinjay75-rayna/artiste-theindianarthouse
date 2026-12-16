import nodemailer from 'nodemailer';
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { buildCoaPdf } from '@/lib/coaGenerator';
import { photographyGrade } from '@/lib/photography-pricing';
import { photographyPartnerForGrade } from '@/lib/photography-partners';
import { getMasterFormatsForSubstrate, resolveMasterSizeVariant, resolvePhotographyCoaMetadata, sanitiseMasterGradationMatrix, sanitisePhotographyFrameCatalogue } from '@/lib/photography-master-gradation';
import { fitPhotographWithinSizeCap } from '@/lib/photography-ratio';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve as resolvePath } from 'node:path';
import { buildTestDispatchRecipients, evaluateSmtpDelivery, normalizeEmailAddress } from '@/lib/test-email-delivery.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (value) => String(value ?? '').trim();
const TEST_ORDER_PREFIX = 'ART-TEST-DISPATCH';
const SIGNED_MASTER_EXPIRY_SECONDS = 604800;
const MAX_ARTWORK_ATTACHMENT_BYTES = 30 * 1024 * 1024;

function normaliseArtistMasterPath(value) {
  let path = clean(value).replace(/^\/+/, '');
  if (path.toLowerCase().startsWith('artist-masters/')) {
    path = path.slice('artist-masters/'.length);
  }
  if (!path || path.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
    return '';
  }
  return path;
}

function smtpTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP is not configured for COA / Print Lab fulfilment email.');
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: { user, pass },
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

function formatDispatchTimestamp(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return 'Not recorded';

  return `${date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'medium',
  })} IST`;
}

function gradeLabelForDispatch(grade, name) {
  const gradeName = clean(name);
  if (/^Grade\s+(I|II|III|IV|V)\b/i.test(gradeName)) return gradeName;
  const roman = ['', 'I', 'II', 'III', 'IV', 'V'][Number(grade)] || String(grade || '');
  return `Grade ${roman}${gradeName ? ` — ${gradeName}` : ''}`;
}

async function createSignedStorageDownload(supabase, bucket, path) {
  try {
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(path, SIGNED_MASTER_EXPIRY_SECONDS, { download: true });

    if (!error && data?.signedUrl) {
      return {
        signedUrl: data.signedUrl,
        bucket,
        path,
      };
    }

    console.warn(
      `Could not create a 7-day signed URL for ${bucket}/${path}:`,
      error?.message || 'Signed URL unavailable',
    );
  } catch (error) {
    console.warn(
      `Could not create a 7-day signed URL for ${bucket}/${path}:`,
      error?.message || error,
    );
  }

  return null;
}

function artworkMasterPaths(artwork) {
  const paths = [
    artwork?.high_res_storage_path,
    ...(Array.isArray(artwork?.master_storage_paths) ? artwork.master_storage_paths : []),
  ];

  return [...new Set(paths.map(normaliseArtistMasterPath).filter(Boolean))];
}

function isStorageObjectMissing(error) {
  const status = String(error?.statusCode || error?.status || error?.status_code || '');
  const message = String(error?.message || '').toLowerCase();
  return status === '404' || /object not found|not found|does not exist|no such object|missing object/i.test(message);
}

async function findSignedArtworkMaster(supabase, artwork) {
  for (const path of artworkMasterPaths(artwork)) {
    try {
      // Download the original directly with the server-side service-role
      // client first. A signed link is retained for the partner email, but
      // it is not the mechanism used to fetch the attachment bytes.
      const { data, error } = await supabase.storage.from('artist-masters').download(path);
      if (error || !data) {
        console.warn(`Original artist master unavailable (${path}); trying the next saved master:`, error?.message || 'No file returned');
        continue;
      }
      const declaredSize = Number(data.size || 0);
      if (declaredSize > MAX_ARTWORK_ATTACHMENT_BYTES) {
        console.warn(`Original artist master ${path} exceeds the 30 MB email attachment limit; a test-only preview will be used.`);
        continue;
      }
      const bytes = Buffer.from(await data.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_ARTWORK_ATTACHMENT_BYTES) {
        console.warn(`Original artist master ${path} is empty or exceeds the attachment limit; a test-only preview will be used.`);
        continue;
      }
      const signed = await createSignedStorageDownload(supabase, 'artist-masters', path);
      return {
        signedUrl: signed?.signedUrl || '',
        bytes,
        contentType: clean(data.type || 'application/octet-stream').split(';')[0].toLowerCase(),
        bucket: 'artist-masters',
        path,
        artwork,
        source: 'artist-masters',
      };
    } catch (error) {
      console.warn(`Service-role download failed for artist-masters/${path}; trying a test-only preview fallback:`, error?.message || error);
    }
  }
  return null;
}

function buildStoredMasterAttachment(originalMaster, artworkTitle, testOrderId) {
  const bytes = originalMaster?.bytes;
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_ARTWORK_ATTACHMENT_BYTES) return null;
  const extension = String(originalMaster.path || '').split('.').pop().toLowerCase();
  const typeByExtension = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff' };
  const declaredType = String(originalMaster.contentType || '').toLowerCase();
  const contentType = declaredType.startsWith('image/') ? declaredType : (typeByExtension[extension] || '');
  if (!contentType.startsWith('image/')) return null;
  const safeTitle = clean(artworkTitle).replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'Fine-Art-Photograph';
  const safeExtension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/tiff': 'tif' })[contentType] || extension || 'img';
  return { filename: `${safeTitle}-Original-Master-${testOrderId}.${safeExtension}`, content: bytes, contentType };
}

async function fetchArtworkAttachment(url, artworkTitle, testOrderId = 'ART-TEST') {
  const source = clean(url);
  if (!source) return null;

  try {
    const parsed = new URL(source);
    if (parsed.protocol !== 'https:') return null;

    const response = await fetch(parsed.toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
      throw new Error(`High-resolution artwork download returned HTTP ${response.status}.`);
    }

    const contentType = clean(response.headers.get('content-type')).split(';')[0].toLowerCase();

    if (!contentType.startsWith('image/')) {
      throw new Error('The signed artwork URL did not return an image.');
    }

    const declaredSize = Number(response.headers.get('content-length') || 0);

    if (declaredSize > MAX_ARTWORK_ATTACHMENT_BYTES) {
      throw new Error('The original artwork exceeds the 30 MB email attachment limit. The 7-day signed download link remains available.');
    }

    const bytes = Buffer.from(await response.arrayBuffer());

    if (!bytes.length || bytes.length > MAX_ARTWORK_ATTACHMENT_BYTES) {
      throw new Error('The original artwork file is empty or exceeds the 30 MB email attachment limit.');
    }

    const extensionByType = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/avif': 'avif',
      'image/tiff': 'tif',
    };

    const extension = extensionByType[contentType] || 'img';

    const safeTitle = clean(artworkTitle)
      .replace(/[^a-z0-9-]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 70) || 'Fine-Art-Photograph';

    return {
      filename: `${safeTitle}-Original-Master-${testOrderId}.${extension}`,
      content: bytes,
      contentType,
    };
  } catch (error) {
    console.warn(
      'The original artwork could not be attached; its 7-day signed download link remains in the test email:',
      error?.message || error,
    );

    return null;
  }
}


async function resolveTestMasterAttachment({ artwork, artworkTitle, testOrderId, origin, originalMaster }) {
  const directMasterAttachment = buildStoredMasterAttachment(originalMaster, artworkTitle, testOrderId);
  if (directMasterAttachment) {
    return {
      attachment: directMasterAttachment,
      masterUrl: originalMaster.signedUrl || '',
      originalMasterLink: originalMaster.signedUrl || '',
      bucket: originalMaster.bucket,
      path: originalMaster.path,
      source: 'artist-masters',
      fallbackUsed: false,
      fallbackNotice: '',
      originalMasterAttached: true,
    };
  }
  if (originalMaster?.signedUrl) {
    const originalAttachment = await fetchArtworkAttachment(originalMaster.signedUrl, artworkTitle, testOrderId);
    if (originalAttachment) {
      return {
        attachment: originalAttachment,
        masterUrl: originalMaster.signedUrl,
        originalMasterLink: originalMaster.signedUrl,
        bucket: originalMaster.bucket,
        path: originalMaster.path,
        source: 'artist-masters',
        fallbackUsed: false,
        fallbackNotice: '',
        originalMasterAttached: true,
      };
    }
  }

  const galleryUrl = clean(artwork?.image_url);
  if (galleryUrl) {
    const galleryAttachment = await fetchArtworkAttachment(galleryUrl, artworkTitle, `${testOrderId}-GALLERY-PREVIEW`);
    if (galleryAttachment) {
      return {
        attachment: galleryAttachment,
        masterUrl: galleryUrl,
        originalMasterLink: originalMaster?.signedUrl || '',
        bucket: 'gallery-image',
        path: galleryUrl,
        source: 'gallery-image-fallback',
        fallbackUsed: true,
        fallbackNotice: 'TEST-ONLY FALLBACK MASTER: the original artist-masters file was unavailable, so the selected photograph’s gallery image is attached for visual review. This is not a production print master and must not be used to manufacture a collector order.',
        originalMasterAttached: false,
      };
    }
  }

  const samplePath = resolvePath(process.cwd(), 'public', 'sample-master-test.tif');
  let sampleBytes;
  try {
    sampleBytes = await readFile(samplePath);
  } catch (error) {
    throw new Error(`No artist master or downloadable gallery image was available, and the bundled test fallback public/sample-master-test.tif could not be read: ${error?.message || error}`);
  }
  if (!sampleBytes?.length) throw new Error('The bundled test fallback public/sample-master-test.tif is empty.');

  const safeTitle = clean(artworkTitle).replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'Fine-Art-Photograph';
  return {
    attachment: {
      filename: `${safeTitle}-TEST-FALLBACK-MASTER-${testOrderId}.tif`,
      content: sampleBytes,
      contentType: 'image/tiff',
    },
    masterUrl: new URL('/sample-master-test.tif', origin).toString(),
    originalMasterLink: originalMaster?.signedUrl || '',
    bucket: 'public',
    path: 'sample-master-test.tif',
    source: 'sample-master-test.tif',
    fallbackUsed: true,
    fallbackNotice: 'TEST-ONLY FALLBACK MASTER: neither the original artist-masters file nor a downloadable gallery image was available. The bundled public/sample-master-test.tif is attached only to verify the email/production checklist. It is not the selected photograph and must never be used as its production print file.',
    originalMasterAttached: false,
  };
}

function buildTestDispatchEmail({
  grade,
  gradeDetails,
  size,
  substrate,
  framing,
  artistName,
  artworkTitle,
  masterUrl,
  artworkAttachment,
  masterSource,
  originalMasterLink,
  masterFallbackUsed,
  masterFallbackNotice,
  partner,
  recipient,
  packageDimensions,
  issuedAt,
  testOrderId,
  coaSerial,
  coaFilename,
  presentationFormat,
  frameFinish,
  captureYear,
  selectedSizeTier,
  exactDimension,
  fittedImageDimensions,
  editionTotal,
  editionNumber,
  artistSignatureFallback,
  coaSha256,
}) {
  const gradeName = gradeLabelForDispatch(grade, gradeDetails.label || gradeDetails.name);

  const editionText = `Preview position ${String(editionNumber || 1).padStart(2, '0')} OF ${String(editionTotal || 0).padStart(2, '0')} · NOT RESERVED (TEST ONLY)`;

  const masterAttachmentStatus = artworkAttachment
    ? masterFallbackUsed
      ? 'A clearly identified TEST-ONLY fallback preview master is attached. It is not the original production master and must not be used for printing a customer order.'
      : 'The real uploaded original artwork master from the artist-masters vault is attached to this email.'
    : 'No artwork attachment could be created; this test must be retried after the file is accessible.';
  const signatureSourceDescription = artistSignatureFallback
    ? 'the selected Artist’s exact name-style calligraphic fallback because no uploaded signature image exists'
    : 'the selected Artist’s own uploaded and validated signature PNG';

  const printDimensions = size || 'Not recorded';

  const partnerAddress = [
    clean(partner.address),
    clean(partner.landmark),
    clean(partner.locality),
    clean(partner.city),
    clean(partner.state),
    clean(partner.pincode) ? `PIN ${clean(partner.pincode)}` : '',
  ].filter(Boolean).join(', ');

  const lines = [
    'ARTISTE™ — THE INDIAN ART HOUSE',
    'AUTOMATED POST-PAYMENT PRODUCTION & FULFILLMENT ORDER',
    '',
    '1. ORDER & EDITION SUMMARY',
    '',
    `- Test Order ID: #${testOrderId}`,
    '- TEST ONLY — this is a production-data preview, not a customer order or collector certificate.',
    `- Dispatch Test Timestamp: ${formatDispatchTimestamp(issuedAt)}`,
    `- Edition Grade: ${gradeName}`,
    `- Artwork Title: ${clean(artworkTitle)}`,
    `- Artist Name: ${clean(artistName)}`,
    `- Artist Signature: ${artistSignatureFallback ? 'No signature image is stored; the COA uses a restrained calligraphic rendering of this exact Artist name.' : 'The exact linked Artist signature image is embedded in the attached COA.'}`,
    `- Artwork Capture Year: ${clean(captureYear || 'YEAR NOT RECORDED')}`,
    `- Edition Status: ${editionText}`,
    `- COA Test Serial: ${coaSerial}`,
    `- COA PDF SHA-256: ${clean(coaSha256)}`,
    `- Presentation Format: ${clean(presentationFormat || framing)}`,
    `- Frame Finish: ${clean(frameFinish || 'Not applicable')}`,
    '',
    '2. TECHNICAL MATERIAL & FRAME SPECIFICATIONS',
    '',
    `- Selected Price Size Tier: ${clean(selectedSizeTier || 'Not recorded')}`,
    `- Exact Selected Medium / Canvas Dimension: ${clean(exactDimension || printDimensions)}`,
    `- Photograph Image-Fit Area (aspect ratio preserved): ${clean(fittedImageDimensions || 'Not calculated')}`,
    `- Print / Canvas Dimensions: ${printDimensions}`,
    `- Archival Media & Print: ${clean(substrate)}`,
    `- Margin / Mounting: ${clean(framing)}`,
    `- Frame Finish: ${frameFinish}`,
    `- Master Print File: ${masterFallbackUsed ? 'TEST-ONLY FALLBACK PREVIEW — not the production master.' : 'Real uploaded original artwork selected from the Artiste™ artist-masters vault.'}`,
    `- Attached Master Source: ${clean(masterSource)}`,
    `- Original Artist Master Link (7-day signed URL): ${clean(originalMasterLink || 'Not available for this test.')}`,
    `- Attached Test Master Link: ${clean(masterUrl)}`,
    `- Artwork attachment status: ${masterAttachmentStatus}`,
    ...(masterFallbackUsed ? ['', `- IMPORTANT TEST FALLBACK NOTICE: ${clean(masterFallbackNotice)}`] : []),
    '',
    '3. MANDATORY COA, SEAL & WHITE-GLOVE PROTOCOL (ALL GRADES I–V)',
    'Every order across Grades I, II, III, IV and V must strictly follow this 3-step white-glove assembly checklist without exception:',
    '',
    `- STEP 1 — A5 ARCHIVAL COA PREVIEW: Review the attached test-only COA PDF (${coaFilename}) single-sided in A5 Portrait (148 × 210 mm). It is generated from the exact selected artwork, its linked Artist record, ${signatureSourceDescription}, capture year, edition cap, exact dimension and selected presentation. It is not a buyer-issued certificate.`,
    `  TEST COA SERIAL: ${coaSerial}`,
    '',
    '- STEP 2 — CENTER METALLIC FOIL SEAL PLACEMENT: Peel and affix one pre-stocked ARTISTE™ metallic foil seal sticker strictly in the BLANK CENTER SEAL ZONE directly in the middle between the Artist Signature (left) and the Curatorial Authority Signature (right) at the bottom of the A5 COA. Ensure zero overlap with either signature, the QR code, or edition text.',
    '',
    '- STEP 3 — UNIVERSAL WHITE ART-HANDLING GLOVES (NO EXCEPTIONS): Enclose the sealed A5 COA together with ONE pre-stocked, sealed pair of lint-free 100% white cotton art-handling gloves placed neatly inside the collector package. This applies to ALL grades (Grades I, II, III, IV and V) without exclusion.',
    '',
    'TEST DISPATCH ONLY — NO CUSTOMER ORDER, EDITION COUNTER, PICKUP OR PRODUCTION JOB IS CREATED. THE ATTACHED TEST COA IS NOT VALID FOR A COLLECTOR.',
    `- Production Partner: ${clean(partner.name || (grade === 5 ? 'Grade V Bespoke Vendor' : 'Photo Stop'))}`,
    `- Primary Contact Person: ${clean(partner.contactName || partner.name || 'Not configured')}`,
    `- Partner Phone: ${clean(partner.phone || 'Not configured')}`,
    `- Partner WhatsApp: ${clean(partner.whatsapp || partner.phone || 'Not configured')}`,
    `- Partner Email: ${clean(recipient)}`,
    `- Partner Warehouse / Pickup Address: ${partnerAddress || 'Not configured'}`,
    `- Partner Pickup / Production Instructions: ${clean(partner.pickupInstructions || 'No additional instructions saved.')}`,
    '',
    '4. TEST PACKAGING & BLIND WHITE-LABEL DISPATCH CHECKLIST PREVIEW',
    '',
    `- Protective Packaging Preview: Use the partner's safest, heavy-duty damage-proof transit packaging suitable for ${printDimensions}. Review only; no parcel is being prepared.`,
    '- Blind White-Label Rule: For real orders, include ZERO vendor logos, lab labels, or invoices inside or outside the parcel.',
    '- Collector Destination: TEST ONLY — no customer address or parcel destination is being disclosed or booked.',
    '- Courier Dispatch: TEST ONLY — do not book a Shiprocket pickup, print a label, or dispatch any parcel in response to this email.',
    `- Sample parcel dimensions for checklist review: ${Number(packageDimensions.length || 0)} × ${Number(packageDimensions.breadth || 0)} × ${Number(packageDimensions.height || 0)} cm; ${Number(packageDimensions.weight_kg || 0)} kg.`,
    '',
    'ARTISTE™ — The Indian Art House | Automated Fulfillment Pipeline',
    'Support & Escalations: artiste.galleryindia@gmail.com',
  ];

  return {
    subject: `[TEST DISPATCH] ${clean(partner.name || (grade === 5 ? 'Grade V Bespoke Vendor' : 'Photo Stop'))} — ${gradeName} | ARTISTE™ Production Partner Protocol`,
    text: lines.join('\n'),
  };
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    if (Number(body.test_contract_version) !== 2) {
      return NextResponse.json({ error: 'This endpoint requires the exact-photo COA test contract v2. Refresh Host Vault and retry; generic/sample COAs are not accepted.' }, { status: 426 });
    }
    const artworkId = clean(body.artworkId);
    if (!/^[0-9a-f-]{20,40}$/i.test(artworkId)) {
      return NextResponse.json({ error: 'Select the exact approved photograph to use for this test dispatch.' }, { status: 400 });
    }

    const supabase = requireServiceRole();
    const { data: settings, error: settingsError } = await supabase
      .from('photography_global_settings').select('*').eq('id', 1).maybeSingle();
    if (settingsError) throw settingsError;

    const { data: sampleArtwork, error: artworkError } = await supabase.from('paintings')
      .select('id,title,artist_id,artist_name,medium,category,high_res_storage_path,master_storage_paths,image_url,photo_aspect_ratio,capture_year,created_at')
      .eq('id', artworkId).eq('category', 'Photography').eq('is_approved', true).maybeSingle();
    if (artworkError) throw artworkError;
    if (!sampleArtwork) return NextResponse.json({ error: 'The selected photograph is not approved or is no longer available.' }, { status: 404 });
    if (!sampleArtwork.artist_id) return NextResponse.json({ error: 'The selected photograph has no linked Artist ID. Correct the artwork attribution before testing its COA.' }, { status: 409 });

    const { data: artist, error: artistError } = await supabase.from('artists')
      .select('id,artist_name,signature_storage_path,creator_role,is_approved,is_suspended')
      .eq('id', sampleArtwork.artist_id).eq('is_approved', true).eq('is_suspended', false).maybeSingle();
    if (artistError) throw artistError;
    if (!artist || artist.creator_role !== 'Photographer') {
      return NextResponse.json({ error: 'The exact Artist linked to this photograph is not an approved Photographer. No alternate Artist will be substituted.' }, { status: 409 });
    }

    // Test dispatch is intended to verify the Artist's already-saved signature,
    // not silently substitute a signature from another profile or the preview.
    const expectedSignaturePath = `signatures/artist_${artist.id}_sign.png`;
    const savedSignaturePath = clean(artist.signature_storage_path || expectedSignaturePath).replace(/^\/+/, '').replace(/^coa-assets\//i, '');
    if (savedSignaturePath !== expectedSignaturePath) {
      return NextResponse.json({ error: `The saved signature path does not belong to the selected Artist ${artist.artist_name}. Expected ${expectedSignaturePath}; no other signature will be substituted.` }, { status: 409 });
    }
    let signatureBytes = null;
    let signatureVerified = false;
    let signatureFallbackReason = '';
    const { data: savedSignature, error: savedSignatureError } = await supabase.storage.from('coa-assets').download(expectedSignaturePath);
    if (savedSignatureError || !savedSignature) {
      if (savedSignatureError && !isStorageObjectMissing(savedSignatureError)) {
        throw new Error(`The selected Artist signature storage could not be read: ${savedSignatureError.message || savedSignatureError}`);
      }
      signatureFallbackReason = `No uploaded signature image was found for ${artist.artist_name}. The COA will retain the exact Artist name and use the restrained calligraphic fallback.`;
    } else {
      signatureBytes = Buffer.from(await savedSignature.arrayBuffer());
      if (signatureBytes.length < 8 || signatureBytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
        return NextResponse.json({ error: `The saved signature for ${artist.artist_name} exists but is not a valid PNG. Re-upload the Artist's own signature before testing.` }, { status: 409 });
      }
      signatureVerified = true;
    }
    const signaturePath = signatureVerified ? expectedSignaturePath : '';
    const captureYear = Number(sampleArtwork.capture_year);
    if (!Number.isInteger(captureYear) || captureYear < 1800 || captureYear > 3000) {
      return NextResponse.json({ error: `The selected artwork “${clean(sampleArtwork.title)}” has no valid Year Captured saved in its Artist record. Add the actual capture year in the Artist Portal and retry. The system will not substitute its upload date or the current year.` }, { status: 409 });
    }

    // Prefer the exact original artist master, but do not block a TEST email
    // for older records that predate artist-masters. A selected-artwork gallery
    // image is the first fallback; the bundled public test TIFF is the final
    // fallback. Both are marked TEST ONLY in the email and response.
    const originalMaster = await findSignedArtworkMaster(supabase, sampleArtwork);

    const requestedGrade = Number(body.grade);
    const isSovereignTest = requestedGrade === 5;
    let grade;
    let gradeDetails;
    let size;
    let selectedSizeTier = 'Sovereign Museum Edition';
    let exactDimension = '24 × 36 in';
    let fittedImageDimensions = '';
    let substrate;
    let framing;
    let presentationFormat = '';
    let frameFinish = 'Not applicable';
    let substrateKey = '';
    let selectedFrame = null;

    if (isSovereignTest) {
      grade = 5;
      gradeDetails = photographyGrade(5);
      size = '24 × 36';
      exactDimension = '24 × 36 in';
      substrate = '325 GSM German Hahnemühle Photo Rag Baryta · 3 mm Aluminum Dibond';
      framing = '325 GSM Photo Rag Baryta, 3 mm Aluminum Dibond 3D float-mounted in bespoke solid hardwood shadow box with Tru Vue Optium Museum Acrylic.';
      presentationFormat = 'The Sovereign Museum Edition';
      frameFinish = 'Host-selected bespoke test finish';
    } else {
      substrateKey = clean(body.substrateKey);
      const matrix = sanitiseMasterGradationMatrix(settings?.photography_master_gradation_matrix);
      const baseSubstrate = matrix.find((row) => row.key === substrateKey && row.active !== false);
      if (!baseSubstrate) return NextResponse.json({ error: 'Choose an active Host-approved photography substrate.' }, { status: 400 });
      grade = Number(baseSubstrate.grade);
      if (!Number.isInteger(requestedGrade) || requestedGrade !== grade) {
        return NextResponse.json({ error: `The selected material ${baseSubstrate.label} must be tested as Grade ${grade}. Refresh the test selection.` }, { status: 400 });
      }
      const resolved = resolveMasterSizeVariant({ matrix, substrateKey, sizeKey: clean(body.sizeKey), exactSizeLabel: clean(body.exactSizeLabel), grade });
      const formats = getMasterFormatsForSubstrate(substrateKey);
      const chosenFormat = formats.find((format) => format.key === clean(body.presentationFormat));
      if (!chosenFormat) return NextResponse.json({ error: 'Choose a presentation format that is available for the selected substrate.' }, { status: 400 });
      presentationFormat = chosenFormat.label;
      if (chosenFormat.requiresFrame) {
        const catalogue = sanitisePhotographyFrameCatalogue(settings?.photography_frame_catalogue);
        const category = chosenFormat.frameCategory === 'floating_canvas' ? 'floating_canvas' : 'standard';
        const finishes = catalogue[category] || [];
        const requestedFrameFinishId = clean(body.frameFinishId);
        selectedFrame = requestedFrameFinishId
          ? finishes.find((finish) => finish.id === requestedFrameFinishId && finish.active !== false && /^https:\/\//i.test(clean(finish.image_url))) || null
          : null;
        if (selectedFrame) {
          frameFinish = [selectedFrame.name, selectedFrame.color].filter(Boolean).join(' · ') || selectedFrame.name;
        } else {
          // A frame reference photo is helpful for a production test, but it is
          // optional. Never block the selected-photo COA or SMTP test when the
          // Host has not configured an approved image for this finish yet.
          frameFinish = 'No approved frame reference image configured (test only)';
        }
      }
      const fitted = fitPhotographWithinSizeCap(sampleArtwork.photo_aspect_ratio, resolved.width, resolved.height);
      selectedSizeTier = resolved.size.label;
      exactDimension = resolved.variant;
      size = `${resolved.width} × ${resolved.height}`;
      fittedImageDimensions = fitted?.label || '';
      substrate = [resolved.substrate.name, resolved.substrate.specs].filter(Boolean).join(' · ');
      framing = [presentationFormat, selectedFrame ? `Selected finish: ${frameFinish}` : ''].filter(Boolean).join(' · ');
      gradeDetails = { ...photographyGrade(grade), ...resolved.substrate, label: resolved.substrate.label, name: resolved.substrate.name, substrate, framing, package: photographyGrade(grade).package };
    }

    const partner = photographyPartnerForGrade(settings || {}, grade);
    const recipient = clean(partner.email);
    const partnerLabel = grade === 5 ? 'Grade V bespoke vendor' : 'Photo Stop Grades I–IV';
    if (!recipient) return NextResponse.json({ error: `Save the ${partnerLabel} email in the Host Vault before sending a test.` }, { status: 400 });
    if (!normalizeEmailAddress(recipient)) return NextResponse.json({ error: `The saved ${partnerLabel} email is not a valid email address. Correct it in Host Vault, click SAVE & LOCK, and retry.` }, { status: 400 });
    if (!partner.address || !partner.city || !partner.state || !/^\d{6}$/.test(String(partner.pincode || '')) || !/^\d{10,12}$/.test(String(partner.phone || '').replace(/\D/g, ''))) {
      return NextResponse.json({ error: `Save the complete ${grade === 5 ? 'Grade V vendor' : 'Photo Stop'} pickup name, phone, address, city, state and six-digit pincode before sending a test.` }, { status: 400 });
    }

    const issuedAt = new Date().toISOString();
    const testOrderId = `${TEST_ORDER_PREFIX}-${Date.now()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const dateCode = issuedAt.slice(2, 10).replace(/-/g, '');
    const coaSerial = `ART-TEST-${dateCode}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
    // A new explicit filename makes this exact-artwork PDF distinguishable
    // from the historical generic/sample COA attachment.
    const coaFilename = `ARTISTE-EXACT-PHOTO-COA-TEST-${crypto.randomUUID().slice(0, 12).toUpperCase()}.pdf`;
    const artistName = clean(artist.artist_name);
    const artworkTitle = clean(sampleArtwork.title);
    if (!artistName || !artworkTitle) return NextResponse.json({ error: 'The selected artwork or its linked Artist name is incomplete. Correct the saved profile before testing.' }, { status: 409 });

    let editionRecord = null;
    if (grade === 5) {
      const { data, error: editionError } = await supabase.from('photography_grade5_v23_editions')
        .select('edition_limit,sold_count').eq('painting_id', sampleArtwork.id).maybeSingle();
      if (editionError) throw editionError;
      editionRecord = data || null;
    } else {
      const { data, error: editionError } = await supabase.from('photography_editions')
        .select('grade,edition_limit,sold_count').eq('painting_id', sampleArtwork.id).eq('grade', grade).maybeSingle();
      if (editionError) throw editionError;
      editionRecord = data || null;
    }
    const editionTotal = Number(editionRecord?.edition_limit || 0);
    if (!Number.isInteger(editionTotal) || editionTotal < 1) {
      return NextResponse.json({ error: `The selected artwork has no saved edition-cap record for Grade ${grade}. No generic edition number or default cap will be inserted.` }, { status: 409 });
    }
    const soldCount = Math.max(0, Math.floor(Number(editionRecord?.sold_count || 0)));
    const editionNumber = soldCount + 1;
    if (editionNumber > editionTotal) {
      return NextResponse.json({ error: `The Grade ${grade} edition cap is already fully allocated (${soldCount} of ${editionTotal}). No next-available edition preview can be generated.` }, { status: 409 });
    }
    const testItem = {
      id: sampleArtwork.id,
      title: artworkTitle,
      artist_id: artist.id,
      artist_name: artistName,
      creator_role: 'Photographer',
      edition_grade: grade,
      edition_grade_name: gradeDetails.label || gradeDetails.name || '',
      photography_substrate_key: substrateKey,
      photography_substrate_label: gradeDetails.label || '',
      photography_material_label: isSovereignTest ? substrate : gradeDetails.name,
      edition_size: size,
      edition_number: editionNumber,
      edition_total: editionTotal,
      edition_limit: editionTotal,
      capture_year: captureYear,
      photography_presentation_format: isSovereignTest ? 'sovereign_museum_edition' : clean(body.presentationFormat),
      frame_finish_name: selectedFrame?.name || '',
      frame_finish_color: selectedFrame?.color || '',
      substrate_specs: substrate,
    };
    const canonicalCoaMetadata = resolvePhotographyCoaMetadata(testItem, settings?.photography_master_gradation_matrix);
    Object.assign(testItem, canonicalCoaMetadata);
    grade = Number(canonicalCoaMetadata.edition_grade || grade);
    if (canonicalCoaMetadata.photography_substrate_key) {
      // Use the same canonical material/grade copy in both the attached PDF
      // and the partner email; never let an older Host label leak into one.
      substrate = canonicalCoaMetadata.substrate_specs || substrate;
      gradeDetails = {
        ...gradeDetails,
        grade,
        label: canonicalCoaMetadata.edition_grade_name,
        name: canonicalCoaMetadata.photography_material_label,
        substrate: canonicalCoaMetadata.substrate_specs,
      };
    }
    const testPdf = await buildCoaPdf(supabase, {
      serial_no: coaSerial,
      issued_at: issuedAt,
      collector_name: 'ARTISTE™ INTERNAL TEST — NOT A CUSTOMER',
      artwork_title: artworkTitle,
      artist_name: artistName,
      artist_id: artist.id,
      signature_storage_path: signaturePath,
      artist_signature_bytes: signatureBytes || undefined,
      artist_signature_owner_id: artist.id,
      require_artist_signature: signatureVerified,
      allow_signature_fallback: !signatureVerified,
      edition_number: editionNumber,
      edition_total: editionTotal,
      edition_grade: canonicalCoaMetadata.edition_grade || grade,
      edition_grade_name: canonicalCoaMetadata.edition_grade_name || gradeDetails.label || gradeDetails.name || '',
      photography_substrate_label: canonicalCoaMetadata.photography_substrate_label || gradeDetails.label || '',
      photography_material_label: canonicalCoaMetadata.photography_material_label || (isSovereignTest ? substrate : gradeDetails.name),
      size,
      substrate: canonicalCoaMetadata.substrate_specs || substrate,
      photography_presentation_format: testItem.photography_presentation_format,
      frame_finish_name: testItem.frame_finish_name,
      frame_finish_color: testItem.frame_finish_color,
      test_only: true,
      exact_artwork_test: true,
      photography_master_gradation_matrix: settings?.photography_master_gradation_matrix,
      item: { ...testItem, capture_year: captureYear },
      order: { paid_at: issuedAt, created_at: issuedAt },
    });
    if (!Buffer.isBuffer(testPdf) || !testPdf.length) throw new Error('The COA generator did not return a valid test certificate PDF.');
    const coaSha256 = crypto.createHash('sha256').update(testPdf).digest('hex');

    const masterDelivery = await resolveTestMasterAttachment({
      artwork: sampleArtwork,
      artworkTitle,
      testOrderId,
      origin: new URL(request.url).origin,
      originalMaster,
    });
    const masterUrl = masterDelivery.masterUrl;
    const artworkAttachment = masterDelivery.attachment;

    const packageDetails = gradeDetails.package || {};

    const packageDimensions = {
      length: Number(packageDetails.length_cm || 0),
      breadth: Number(packageDetails.breadth_cm || 0),
      height: Number(packageDetails.height_cm || 0),
      weight_kg: Number(packageDetails.weight || 0),
    };

    const emailContent = buildTestDispatchEmail({
      grade,
      gradeDetails,
      size,
      substrate,
      framing,
      artistName,
      artworkTitle,
      masterUrl,
      artworkAttachment,
      masterSource: `${masterDelivery.bucket}/${masterDelivery.path}`,
      originalMasterLink: masterDelivery.originalMasterLink,
      masterFallbackUsed: masterDelivery.fallbackUsed,
      masterFallbackNotice: masterDelivery.fallbackNotice,
      partner,
      recipient,
      packageDimensions,
      issuedAt,
      testOrderId,
      coaSerial,
      coaFilename,
      presentationFormat,
      frameFinish,
      captureYear,
      selectedSizeTier,
      exactDimension,
      fittedImageDimensions,
      editionTotal,
      editionNumber,
      artistSignatureFallback: !signatureVerified,
      coaSha256,
    });

    const attachments = [{
      filename: coaFilename,
      content: testPdf,
      contentType: 'application/pdf',
    }];

    if (artworkAttachment) attachments.push(artworkAttachment);

    // A test must reach the saved production partner and provide a copy to
    // the Host mailbox. SMTP acceptance is checked per recipient; a resolved
    // sendMail promise alone is not treated as proof of acceptance.
    const copyCandidate = clean(process.env.SMTP_TEST_COPY_TO || process.env.SMTP_USER).toLowerCase();
    const recipients = buildTestDispatchRecipients(recipient, copyCandidate);
    const emailResult = {
      sent: false,
      attempted: true,
      recipient: recipients.to,
      host_copy_recipient: recipients.cc[0] || '',
      accepted: [],
      rejected: [],
      message_id: '',
      smtp_response: '',
      reason: '',
    };
    let transport = null;
    try {
      transport = smtpTransport();
      await transport.verify();
      const info = await transport.sendMail({
        from: process.env.SMTP_FROM || `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
        replyTo: process.env.SMTP_USER,
        to: recipients.to,
        ...(recipients.cc.length ? { cc: recipients.cc } : {}),
        envelope: { from: process.env.SMTP_USER, to: recipients.expected },
        subject: emailContent.subject,
        text: emailContent.text,
        attachments,
      });
      const delivery = evaluateSmtpDelivery(info, recipients.expected);
      Object.assign(emailResult, delivery, {
        recipient: recipients.to,
        host_copy_recipient: recipients.cc[0] || '',
        attempted: true,
      });
      if (!delivery.accepted_all_expected) {
        emailResult.reason = `SMTP did not accept every expected recipient. Accepted: ${delivery.accepted.join(', ') || 'none'}. Rejected or not accepted: ${delivery.not_accepted.join(', ') || 'none reported'}.`;
      }
    } catch (emailError) {
      emailResult.reason = `${emailError.code ? `${emailError.code}: ` : ''}${emailError.message || 'Email test failed.'}`;
      emailResult.failed_stage = transport ? 'smtp_verify_or_send' : 'smtp_configuration';
    } finally {
      try { transport?.close(); } catch { /* Do not mask the SMTP result. */ }
    }
    emailResult.sent = emailResult.accepted_all_expected === true;

    const label = grade === 5 ? 'Grade V bespoke partner' : 'Photo Stop';
    const fallbackSummary = [
      masterDelivery.fallbackUsed ? 'A TEST-ONLY fallback artwork master was attached.' : 'The original artist master was attached.',
      signatureVerified ? 'The selected Artist signature image was embedded.' : 'No signature image was saved; the exact Artist name appears in a restrained calligraphic fallback.',
    ].join(' ');
    const message = `${label} Host Vault test — SMTP relay ${emailResult.sent ? 'accepted the email for all configured recipients' : 'did not accept every configured recipient'}. ${fallbackSummary} This test does not create an order or book a pickup.`;

    return NextResponse.json({
      ok: emailResult.sent,
      test_coa_contract: 'exact-photo-coa-v2',
      message,
      recipient,
      email: emailResult,
      coa_filename: coaFilename,
      coa_test_serial: coaSerial,
      coa_generated_in_memory: true,
      coa_generator: 'lib/coaGenerator.js:buildCoaPdf',
      original_master_link: masterDelivery.originalMasterLink,
      original_master_bucket: masterDelivery.fallbackUsed ? '' : masterDelivery.bucket,
      original_master_path: masterDelivery.fallbackUsed ? '' : masterDelivery.path,
      original_master_expires_in_seconds: SIGNED_MASTER_EXPIRY_SECONDS,
      original_master_attached: masterDelivery.originalMasterAttached,
      master_attachment_source: masterDelivery.source,
      master_attachment_fallback_used: masterDelivery.fallbackUsed,
      master_fallback_notice: masterDelivery.fallbackNotice,
      artwork_title: artworkTitle,
      artist_name: artistName,
      artist_id: artist.id,
      selected_artwork_id: sampleArtwork.id,
      selected_artist_id: artist.id,
      artist_signature_path: signaturePath,
      artist_signature_verified: signatureVerified,
      artist_signature_fallback: !signatureVerified,
      artist_signature_fallback_reason: signatureFallbackReason,
      artist_signature_owner_id: artist.id,
      capture_year: captureYear,
      edition_cap: editionTotal,
      edition_number_preview: editionNumber,
      edition_reserved: false,
      selected_size_tier: selectedSizeTier,
      exact_selected_dimension: exactDimension,
      fitted_image_dimensions: fittedImageDimensions,
      presentation_format: presentationFormat,
      frame_finish: frameFinish,
      coa_pdf_sha256: coaSha256,
      coa_pdf_base64: testPdf.toString('base64'),
      coa_attachment_filename: coaFilename,
      grade: canonicalCoaMetadata.edition_grade || grade,
      grade_label: canonicalCoaMetadata.edition_grade_name || gradeDetails.label || gradeDetails.name,
      photography_substrate_key: canonicalCoaMetadata.photography_substrate_key || substrateKey,
      photography_material: canonicalCoaMetadata.substrate_specs || substrate,
      size,
    }, { status: emailResult.sent ? 200 : 502 });
  } catch (error) {
    console.error('Photography production partner test dispatch failed:', error?.message || error);

    return NextResponse.json({
      error: error.message || 'Could not send the photography partner test email.',
    }, { status: 500 });
  }
}
