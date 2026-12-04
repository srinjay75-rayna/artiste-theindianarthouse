import nodemailer from 'nodemailer';
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { buildCoaPdf } from '@/lib/coaGenerator';
import { photographyGrade } from '@/lib/photography-pricing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (value) => String(value ?? '').trim();
const FALLBACK_MASTER_URL = 'https://artiste-theindianarthouse.vercel.app/sample-master-test.tif';
const TEST_ORDER_ID = 'ART-TEST-0001';
const TEST_COA_FILENAME = 'COA_ART-TEST-0001.pdf';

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
  const roman = ['', 'I', 'II', 'III', 'IV', 'V'][Number(grade)] || String(grade || '');
  const gradeName = clean(name);
  return `Grade ${roman}${gradeName ? ` — ${gradeName}` : ''}`;
}

async function findSampleMasterLink(supabase) {
  let sampleArtwork = null;

  try {
    const { data: sampleArtworks, error: artworkError } = await supabase
      .from('paintings')
      .select('id,title,artist_name,high_res_storage_path,master_storage_paths')
      .eq('category', 'Photography')
      .eq('is_approved', true)
      .limit(30);

    if (artworkError) throw artworkError;

    sampleArtwork = (sampleArtworks || []).find((artwork) => (
      artwork.high_res_storage_path
      || (Array.isArray(artwork.master_storage_paths) && artwork.master_storage_paths[0])
    )) || (sampleArtworks || [])[0] || null;
  } catch (artworkLookupError) {
    console.warn(
      'No approved sample artwork master was found for the test dispatch; using the public sample master:',
      artworkLookupError?.message || artworkLookupError,
    );
  }

  const masterPath = normaliseArtistMasterPath(
    sampleArtwork?.high_res_storage_path
      || (Array.isArray(sampleArtwork?.master_storage_paths) ? sampleArtwork.master_storage_paths[0] : '')
      || '',
  );

  if (!masterPath) return { sampleArtwork, masterUrl: FALLBACK_MASTER_URL };

  try {
    const { data, error } = await supabase.storage
      .from('artist-masters')
      .createSignedUrl(masterPath, 7 * 24 * 60 * 60);

    if (!error && data?.signedUrl) {
      return { sampleArtwork, masterUrl: data.signedUrl };
    }

    console.warn(
      'Sample master signed URL unavailable; using the public test master:',
      error?.message || 'Signed URL unavailable',
    );
  } catch (masterSigningError) {
    console.warn(
      'Sample master signing failed; using the public test master:',
      masterSigningError?.message || masterSigningError,
    );
  }

  return { sampleArtwork, masterUrl: FALLBACK_MASTER_URL };
}

async function fetchArtworkAttachment(url) {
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
      throw new Error('The high-resolution artwork URL did not return an image.');
    }

    const declaredSize = Number(response.headers.get('content-length') || 0);
    if (declaredSize > 30 * 1024 * 1024) {
      throw new Error('The high-resolution artwork file exceeds the 30 MB email attachment limit.');
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 30 * 1024 * 1024) {
      throw new Error('The high-resolution artwork file is empty or exceeds the 30 MB limit.');
    }

    const extensionByType = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/avif': 'avif',
      'image/tiff': 'tif',
    };
    const extension = extensionByType[contentType] || 'img';

    return {
      filename: `High-Resolution-Artwork-${TEST_ORDER_ID}.${extension}`,
      content: bytes,
      contentType,
    };
  } catch (error) {
    console.warn(
      'Sample master could not be attached; the original-master link remains in the test email:',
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
  partner,
  recipient,
  packageDimensions,
  issuedAt,
}) {
  const order = {
    id: TEST_ORDER_ID,
    merchant_order_ref: TEST_ORDER_ID,
    created_at: issuedAt,
    paid_at: issuedAt,
  };

  const gradeName = gradeLabelForDispatch(grade, gradeDetails.name);
  const editionText = grade === 5
    ? 'Edition 1 of 1'
    : `Edition 1 of ${Number(gradeDetails.edition || 1)}`;

  const frameFinish = grade === 1 || grade === 3
    ? 'Not applicable — unframed presentation.'
    : (grade === 5 ? 'Host-selected bespoke test finish · Antique gold' : 'Not recorded on the order');

  const masterAttachmentStatus = artworkAttachment
    ? 'Attached to this email.'
    : 'Not attached; download using the original-master link above.';

  const printDimensions = size || 'Not recorded';
  const partnerAddress = [clean(partner.address), clean(partner.city), clean(partner.state)].filter(Boolean).join(', ');

  const lines = [
    'ARTISTE™ — THE INDIAN ART HOUSE',
    'AUTOMATED POST-PAYMENT PRODUCTION & FULFILLMENT ORDER',
    '',
    '1. ORDER & EDITION SUMMARY',
    '',
    `- Order ID: #${order.id}`,
    `- Order Date & Timestamp: ${formatDispatchTimestamp(order.paid_at)}`,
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
    '- Master Print File: Original uncompressed, full-resolution artist master file.',
    `  DOWNLOAD ORIGINAL FULL-RESOLUTION MASTER FILE: ${clean(masterUrl) || 'MASTER FILE LINK UNAVAILABLE — contact ARTISTE™ before production.'}`,
    `  Original full-resolution master attachment: ${masterAttachmentStatus}`,
    '',
    '3. MANDATORY COA, SEAL & WHITE-GLOVE PROTOCOL (ALL GRADES I–V)',
    'Every order across Grades I, II, III, IV and V must strictly follow this 3-step white-glove assembly checklist without exception:',
    '',
    `- STEP 1 — A5 ARCHIVAL COA PRINTING: Print the attached buyer COA PDF (${TEST_COA_FILENAME}) single-sided in A5 Portrait (148 × 210 mm) on heavy 300–350 GSM 100% Cotton Rag or Acid-Free Warm Ivory / Off-White Textured Matte Cardstock (minimum 300 GSM archival cardstock — never standard office paper).`,
    '',
    '- STEP 2 — CENTER METALLIC FOIL SEAL PLACEMENT: Peel and affix one pre-stocked ARTISTE™ metallic foil seal sticker strictly in the BLANK CENTER SEAL ZONE directly in the middle between the Artist Signature (left) and the Curatorial Authority Signature (right) at the bottom of the A5 COA. Ensure zero overlap with either signature, the QR code, or edition text.',
    '',
    '- STEP 3 — UNIVERSAL WHITE ART-HANDLING GLOVES (NO EXCEPTIONS): Enclose the sealed A5 COA together with ONE pre-stocked, sealed pair of lint-free 100% white cotton art-handling gloves placed neatly inside the collector package. This applies to ALL grades (Grades I, II, III, IV and V) without exclusion.',
    '',
    '',
    'TEST DISPATCH ONLY — THIS EMAIL DOES NOT CREATE A CUSTOMER ORDER, BOOK A PICKUP OR AUTHORISE PRODUCTION.',
    `- Production Partner: ${clean(partner.name || (grade === 5 ? 'Grade V Bespoke Vendor' : 'Photo Stop'))}`,
    `- Partner Email: ${clean(recipient)}`,
    `- Partner Phone: ${clean(partner.phone || 'Not configured')}`,
    `- Partner Warehouse / Pickup Address: ${partnerAddress || 'Not configured'}`,
    `- Partner Pickup PIN: ${clean(partner.pincode || 'Not configured')}`,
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
    subject: `[TEST DISPATCH] ${clean(partner.name || (grade === 5 ? 'Grade V Bespoke Vendor' : 'Photo Stop'))} — ${gradeName} | ARTISTE™ Photo Stop Protocol`,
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
      .select('photo_stop_partner_name,photo_stop_partner_email,photo_stop_partner_phone,photo_stop_partner_warehouse_address,photo_stop_partner_city,photo_stop_partner_state,photo_stop_partner_pincode,grade_5_vendor_name,grade_5_bespoke_partner_email,grade_5_vendor_phone,grade_5_vendor_warehouse_address,grade_5_vendor_city,grade_5_vendor_state,grade_5_vendor_pincode')
      .eq('id', 1)
      .maybeSingle();

    if (settingsError) throw settingsError;

    const partner = grade === 5
      ? {
        name: settings?.grade_5_vendor_name || 'Grade V Bespoke Vendor',
        email: settings?.grade_5_bespoke_partner_email || process.env.GRADE5_BESPOKE_PARTNER_EMAIL || '',
        phone: settings?.grade_5_vendor_phone || '',
        address: settings?.grade_5_vendor_warehouse_address || '',
        city: settings?.grade_5_vendor_city || '',
        state: settings?.grade_5_vendor_state || '',
        pincode: settings?.grade_5_vendor_pincode || '',
      }
      : {
        name: settings?.photo_stop_partner_name || 'Photo Stop',
        email: settings?.photo_stop_partner_email || process.env.PHOTO_STOP_PARTNER_EMAIL || '',
        phone: settings?.photo_stop_partner_phone || process.env.PHOTO_STOP_PARTNER_PHONE || '',
        address: settings?.photo_stop_partner_warehouse_address || '',
        city: settings?.photo_stop_partner_city || '',
        state: settings?.photo_stop_partner_state || '',
        pincode: settings?.photo_stop_partner_pincode || '',
      };

    const recipient = clean(partner.email);
    const partnerLabel = grade === 5 ? 'Grade V bespoke vendor' : 'Photo Stop Grades I–IV';

    if (!recipient) {
      return NextResponse.json({
        error: `Save the ${partnerLabel} email before sending a test.`,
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

    const { masterUrl } = await findSampleMasterLink(supabase);

    const { data: sampleCoaArtist, error: sampleCoaArtistError } = await supabase.from('artists')
      .select('id,artist_name,signature_storage_path')
      .eq('is_approved', true)
      .eq('is_suspended', false)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (sampleCoaArtistError) throw sampleCoaArtistError;

    const artistName = clean(sampleCoaArtist?.artist_name || 'Artiste™ Sample Artist');
    const artworkTitle = 'The Stillness of Monsoon Light';

    const substrate = grade === 5
      ? '325 GSM German Hahnemühle Photo Rag Baryta · 3 mm Aluminum Dibond'
      : clean(gradeDetails.substrate);

    const framing = grade === 5
      ? '325 GSM Photo Rag Baryta, 3 mm Aluminum Dibond 3D float-mounted in bespoke solid hardwood shadow box with Tru Vue Optium Museum Acrylic.'
      : clean(gradeDetails.framing);

    // Match /api/owner/coa-preview exactly: use its original sample data,
    // approved-artist signature lookup, and the untouched COA generator.
    // ART-TEST-0001 remains the dispatch reference and attachment filename;
    // the printed COA archive serial intentionally remains ART-SAMPLE-COA-G1-01.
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

    const artworkAttachment = await fetchArtworkAttachment(masterUrl);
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

    await smtpTransport().sendMail({
      from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: emailContent.subject,
      text: emailContent.text,
      attachments,
    });

    const label = grade === 5 ? 'Grade V bespoke partner' : 'Photo Stop';

    return NextResponse.json({
      ok: true,
      message: `Test dispatch email sent to ${label} (${recipient}).`,
      recipient,
      coa_filename: TEST_COA_FILENAME,
      coa_generated_in_memory: true,
      coa_generator: 'lib/coaGenerator.js:buildCoaPdf',
      coa_sample_serial: 'ART-SAMPLE-COA-G1-01',
      original_master_link: masterUrl,
      original_master_attached: Boolean(artworkAttachment),
      grade,
    });
  } catch (error) {
    console.error('Photography production partner test dispatch failed:', error?.message || error);

    return NextResponse.json({
      error: error.message || 'Could not send the photography partner test email.',
    }, { status: 500 });
  }
}
