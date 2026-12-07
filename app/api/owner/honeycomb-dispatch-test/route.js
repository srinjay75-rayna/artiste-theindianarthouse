import nodemailer from 'nodemailer';
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { buildCoaPdf } from '@/lib/coaGenerator';
import { photographyGrade } from '@/lib/photography-pricing';
import { photographyPartnerForGrade } from '@/lib/photography-partners';
import { sendPrintLabPartnerWhatsAppTest } from '@/lib/print-lab-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (value) => String(value ?? '').trim();
const TEST_ORDER_ID = 'ART-TEST-0001';
const TEST_COA_SERIAL = 'ART-SAMPLE-COA-G1-01';
const TEST_COA_FILENAME = 'COA_ART-SAMPLE-COA-G1-01.pdf';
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

function storageReferenceFromImageUrl(value) {
  const source = clean(value);
  if (!source) return null;

  try {
    const parsed = new URL(source);
    if (parsed.protocol !== 'https:') return null;

    const configuredSupabaseUrl = clean(
      process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL,
    );

    if (configuredSupabaseUrl) {
      const configuredOrigin = new URL(configuredSupabaseUrl).origin;
      if (parsed.origin !== configuredOrigin) return null;
    } else if (!/\.supabase\.(co|in)$/i.test(parsed.hostname)) {
      return null;
    }

    const match = parsed.pathname.match(
      /^\/storage\/v1\/object\/public\/(artworks|paintings)\/(.+)$/i,
    );
    if (!match) return null;

    const path = decodeURIComponent(match[2]).replace(/^\/+/, '');
    if (!path || path.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
      return null;
    }

    return {
      bucket: match[1].toLowerCase(),
      path,
    };
  } catch {
    return null;
  }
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
  const roman = ['', 'I', 'II', 'III', 'IV', 'V'][Number(grade)] || String(grade || '');
  const gradeName = clean(name);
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

async function findSignedArtworkMaster(supabase, artwork) {
  for (const path of artworkMasterPaths(artwork)) {
    const signed = await createSignedStorageDownload(supabase, 'artist-masters', path);

    if (signed) {
      return {
        ...signed,
        artwork,
        source: 'artist-masters',
      };
    }
  }

  return null;
}

async function findSignedArtworkImage(supabase, artwork) {
  const imageReference = storageReferenceFromImageUrl(artwork?.image_url);
  if (!imageReference) return null;

  const signed = await createSignedStorageDownload(
    supabase,
    imageReference.bucket,
    imageReference.path,
  );

  if (!signed) return null;

  return {
    ...signed,
    artwork,
    source: 'uploaded-artwork-image',
  };
}

async function queryRecentArtworkRows(supabase, photographyOnly) {
  let query = supabase
    .from('paintings')
    .select('id,title,artist_name,medium,category,high_res_storage_path,master_storage_paths,image_url,created_at')
    .order('created_at', { ascending: false })
    .limit(100);

  if (photographyOnly) {
    query = query.eq('category', 'Photography');
  }

  const { data, error } = await query;
  if (error) throw error;

  return Array.isArray(data) ? data : [];
}

async function findSampleMasterLink(supabase) {
  // This repository stores gallery records in public.paintings (not public.artworks).
  // Prefer the newest Fine-Art Photography original master across all photo records.
  const photographyRows = await queryRecentArtworkRows(supabase, true);

  for (const artwork of photographyRows) {
    const signed = await findSignedArtworkMaster(supabase, artwork);
    if (signed) return signed;
  }

  // If no photography master can be signed, use an uploaded photography image
  // only after checking every photography master path.
  for (const artwork of photographyRows) {
    const signed = await findSignedArtworkImage(supabase, artwork);
    if (signed) return signed;
  }

  // Last-resort fallback: another real uploaded artwork in this gallery. Check
  // its original artist-masters object before considering its gallery image.
  const allArtworkRows = await queryRecentArtworkRows(supabase, false);

  for (const artwork of allArtworkRows) {
    const signed = await findSignedArtworkMaster(supabase, artwork);
    if (signed) return signed;
  }

  for (const artwork of allArtworkRows) {
    const signed = await findSignedArtworkImage(supabase, artwork);
    if (signed) return signed;
  }

  return null;
}

async function fetchArtworkAttachment(url, artworkTitle) {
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
      filename: `${safeTitle}-Original-Master-${TEST_ORDER_ID}.${extension}`,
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
  partner,
  recipient,
  packageDimensions,
  issuedAt,
}) {
  const gradeName = gradeLabelForDispatch(grade, gradeDetails.name);

  const editionText = grade === 5
    ? 'Edition 1 of 1'
    : `Edition 1 of ${Number(gradeDetails.edition || 1)}`;

  const frameFinish = grade === 1 || grade === 3
    ? 'Not applicable — unframed presentation.'
    : (grade === 5 ? 'Host-selected bespoke test finish · Antique gold' : 'Not recorded on the order');

  const masterAttachmentStatus = artworkAttachment
    ? 'The real uploaded artwork file is attached to this email.'
    : 'The real uploaded artwork is available through the 7-day signed download link above.';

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
    `- Test Order ID: #${TEST_ORDER_ID}`,
    `- Dispatch Test Timestamp: ${formatDispatchTimestamp(issuedAt)}`,
    `- Edition Grade: ${gradeName}`,
    `- Artwork Title: ${clean(artworkTitle)}`,
    `- Artist Name: ${clean(artistName)}`,
    `- Edition Number: ${editionText}`,
    '',
    '2. TECHNICAL MATERIAL & FRAME SPECIFICATIONS',
    '',
    `- Print Dimensions: ${printDimensions}`,
    `- Archival Media & Print: ${clean(substrate)}`,
    `- Margin / Mounting: ${clean(framing)}`,
    `- Frame Finish: ${frameFinish}`,
    '- Master Print File: Real uploaded artwork file selected from the Artiste™ vault.',
    `- Master File Source: ${clean(masterSource)}`,
    `- DOWNLOAD REAL UPLOADED MASTER FILE (7-DAY SIGNED LINK): ${clean(masterUrl)}`,
    `- Original artwork attachment: ${masterAttachmentStatus}`,
    '',
    '3. MANDATORY COA, SEAL & WHITE-GLOVE PROTOCOL (ALL GRADES I–V)',
    'Every order across Grades I, II, III, IV and V must strictly follow this 3-step white-glove assembly checklist without exception:',
    '',
    `- STEP 1 — A5 ARCHIVAL COA PRINTING: Print the attached sample COA PDF (${TEST_COA_FILENAME}) single-sided in A5 Portrait (148 × 210 mm) on heavy 300–350 GSM 100% Cotton Rag or Acid-Free Warm Ivory / Off-White Textured Matte Cardstock (minimum 300 GSM archival cardstock — never standard office paper).`,
    `  COA PREVIEW ARCHIVE SERIAL: ${TEST_COA_SERIAL}`,
    '',
    '- STEP 2 — CENTER METALLIC FOIL SEAL PLACEMENT: Peel and affix one pre-stocked ARTISTE™ metallic foil seal sticker strictly in the BLANK CENTER SEAL ZONE directly in the middle between the Artist Signature (left) and the Curatorial Authority Signature (right) at the bottom of the A5 COA. Ensure zero overlap with either signature, the QR code, or edition text.',
    '',
    '- STEP 3 — UNIVERSAL WHITE ART-HANDLING GLOVES (NO EXCEPTIONS): Enclose the sealed A5 COA together with ONE pre-stocked, sealed pair of lint-free 100% white cotton art-handling gloves placed neatly inside the collector package. This applies to ALL grades (Grades I, II, III, IV and V) without exclusion.',
    '',
    'TEST DISPATCH ONLY — THIS EMAIL DOES NOT CREATE A CUSTOMER ORDER, BOOK A PICKUP OR AUTHORISE PRODUCTION.',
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
    const requestedGrade = Number(body.grade);

    const grade = Number.isInteger(requestedGrade) && requestedGrade >= 1 && requestedGrade <= 5
      ? requestedGrade
      : 3;

    const supabase = requireServiceRole();

    const { data: settings, error: settingsError } = await supabase
      .from('photography_global_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (settingsError) throw settingsError;

    // Host Vault is the single source of truth for both production partners.
    // Environment variables are deliberately not used as recipient fallbacks:
    // saving a new Host contact must immediately control the next test/dispatch.
    const partner = photographyPartnerForGrade(settings || {}, grade);

    const recipient = clean(partner.email);
    const partnerLabel = grade === 5 ? 'Grade V bespoke vendor' : 'Photo Stop Grades I–IV';

    if (!recipient) {
      return NextResponse.json({
        error: `Save the ${partnerLabel} email in the Host Vault before sending a test.`,
      }, { status: 400 });
    }

    if (
      !partner.address
      || !partner.city
      || !partner.state
      || !/^\d{6}$/.test(String(partner.pincode || ''))
      || !/^\d{10,12}$/.test(String(partner.phone || '').replace(/\D/g, ''))
    ) {
      return NextResponse.json({
        error: `Save the complete ${grade === 5 ? 'Grade V vendor' : 'Photo Stop'} pickup name, phone, address, city, state and six-digit pincode before sending a test.`,
      }, { status: 400 });
    }

    const gradeDetails = photographyGrade(grade);
    const issuedAt = new Date().toISOString();

    const size = grade === 5
      ? '24 × 36 Inches'
      : clean(gradeDetails.size || '12 × 18 Inches');

    const realMaster = await findSampleMasterLink(supabase);

    if (!realMaster?.signedUrl) {
      return NextResponse.json({
        error: 'No real uploaded artwork master or gallery image could be signed. Upload an artwork photograph before sending a test dispatch.',
      }, { status: 409 });
    }

    const sampleArtwork = realMaster.artwork;
    const artistName = clean(sampleArtwork?.artist_name || 'Artiste™ Artist');
    const artworkTitle = clean(sampleArtwork?.title || 'Fine-Art Photograph');

    const substrate = grade === 5
      ? '325 GSM German Hahnemühle Photo Rag Baryta · 3 mm Aluminum Dibond'
      : clean(gradeDetails.substrate);

    const framing = grade === 5
      ? '325 GSM Photo Rag Baryta, 3 mm Aluminum Dibond 3D float-mounted in bespoke solid hardwood shadow box with Tru Vue Optium Museum Acrylic.'
      : clean(gradeDetails.framing);

    // Exact payload and artist lookup used by app/api/owner/coa-preview/route.js.
    // The resulting file is the original Artiste sample COA, not a test-layout PDF.
    const { data: sampleCoaArtist, error: sampleCoaArtistError } = await supabase.from('artists')
      .select('id,artist_name,signature_storage_path')
      .eq('is_approved', true)
      .eq('is_suspended', false)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (sampleCoaArtistError) throw sampleCoaArtistError;

    const sampleCoaDate = new Date();

    const sampleCoaPayload = {
      serial_no: 'ART-SAMPLE-COA-G1-01',
      issued_at: sampleCoaDate.toISOString(),
      collector_name: 'Artiste™ Collector Sample',
      artwork_title: 'The Stillness of Monsoon Light',
      artist_name: sampleCoaArtist?.artist_name || 'Artiste™ Sample Artist',
      artist_id: sampleCoaArtist?.id || null,
      signature_storage_path: sampleCoaArtist?.signature_storage_path || (sampleCoaArtist?.id ? `signatures/artist_${sampleCoaArtist.id}_sign.png` : ''),
      edition_number: 1,
      edition_total: 30,
      size: '12 × 18',
      substrate: '308 GSM Hahnemühle Photo Rag® · 100% pure German cotton rag',
      item: { artwork_year: String(sampleCoaDate.getFullYear()), created_at: sampleCoaDate.toISOString() },
      order: { paid_at: sampleCoaDate.toISOString(), created_at: sampleCoaDate.toISOString() },
    };

    const testPdf = await buildCoaPdf(supabase, sampleCoaPayload);

    if (!Buffer.isBuffer(testPdf) || !testPdf.length) {
      throw new Error('The original COA generator did not return a valid sample preview PDF attachment.');
    }

    const masterUrl = realMaster.signedUrl;
    const artworkAttachment = await fetchArtworkAttachment(masterUrl, artworkTitle);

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
      masterSource: `${realMaster.bucket}/${realMaster.path}`,
      partner,
      recipient,
      packageDimensions,
      issuedAt,
    });

    const attachments = [{
      filename: TEST_COA_FILENAME,
      content: testPdf,
      contentType: 'application/pdf',
    }];

    if (artworkAttachment) attachments.push(artworkAttachment);

    const samplePickup = {
      address: partner.address,
      landmark: partner.landmark,
      locality: partner.locality,
      city: partner.city,
      state: partner.state,
      pincode: partner.pincode,
      contact_name: partner.contactName || partner.name,
      phone: partner.phone,
      location: [partner.city, partner.state].filter(Boolean).join(', '),
    };
    const samplePayload = {
      order_reference: TEST_ORDER_ID,
      order_item_id: 'ART-TEST-ITEM-0001',
      photograph_title: artworkTitle,
      grade,
      grade_name: gradeDetails.name,
      size,
      package_dimensions_cm: packageDimensions,
      pickup: samplePickup,
      collector: {
        name: 'Artiste™ Internal Test Only',
        phone: 'TEST ONLY — no collector phone',
        address: 'TEST ONLY — no collector address',
        city: 'Not applicable',
        state: 'Not applicable',
        pincode: '',
      },
    };
    const sampleOrder = {
      id: TEST_ORDER_ID,
      merchant_order_ref: TEST_ORDER_ID,
      customer_phone: 'TEST ONLY — no collector phone',
    };

    // Test the two existing channels independently. A failure in one must not
    // suppress the other, and neither test creates an order or books pickup.
    const emailResult = { sent: false, reason: '' };
    try {
      await smtpTransport().sendMail({
        from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
        to: recipient,
        subject: emailContent.subject,
        text: emailContent.text,
        attachments,
      });
      emailResult.sent = true;
    } catch (emailError) {
      emailResult.reason = emailError.message || 'Email test failed.';
    }

    const whatsappResult = await sendPrintLabPartnerWhatsAppTest({
      order: sampleOrder,
      payload: samplePayload,
      partner,
    });

    const label = grade === 5 ? 'Grade V bespoke partner' : 'Photo Stop';
    const successful = emailResult.sent || whatsappResult.sent;
    const failureDetails = [
      !emailResult.sent && emailResult.reason ? `Email detail: ${emailResult.reason}` : '',
      !whatsappResult.sent && whatsappResult.reason ? `WhatsApp detail: ${whatsappResult.reason}` : '',
    ].filter(Boolean).join(' ');
    const message = `${label} Host Vault test — Email: ${emailResult.sent ? 'sent' : 'not sent'}; WhatsApp: ${whatsappResult.sent ? 'sent' : 'not sent'}. ${failureDetails} This test does not create an order or book a pickup.`;

    return NextResponse.json({
      ok: successful,
      message,
      recipient,
      email: emailResult,
      whatsapp: whatsappResult,
      coa_filename: TEST_COA_FILENAME,
      coa_sample_serial: TEST_COA_SERIAL,
      coa_generated_in_memory: true,
      coa_generator: 'lib/coaGenerator.js:buildCoaPdf',
      original_master_link: masterUrl,
      original_master_bucket: realMaster.bucket,
      original_master_path: realMaster.path,
      original_master_expires_in_seconds: SIGNED_MASTER_EXPIRY_SECONDS,
      original_master_attached: Boolean(artworkAttachment),
      artwork_title: artworkTitle,
      artist_name: artistName,
      grade,
    }, { status: successful ? 200 : 502 });
  } catch (error) {
    console.error('Photography production partner test dispatch failed:', error?.message || error);

    return NextResponse.json({
      error: error.message || 'Could not send the photography partner test email.',
    }, { status: 500 });
  }
}
