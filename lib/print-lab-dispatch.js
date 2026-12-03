import nodemailer from 'nodemailer';
import { generateAndStoreOrderCoa, buildCoaPdf } from '@/lib/coaGenerator';
import { shiprocketRequest } from '@/lib/shiprocket';
import { photographyGrade } from '@/lib/photography-pricing';

const clean = (value) => String(value ?? '').trim();
const safeMoney = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function normaliseArtistMasterPath(value) {
  let path = clean(value).replace(/^\/+/, '');
  if (path.toLowerCase().startsWith('artist-masters/')) path = path.slice('artist-masters/'.length);
  if (!path || path.split('/').some((segment) => !segment || segment === '.' || segment === '..')) return '';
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

function exactPresentationConstruction(item) {
  const grade = Number(item.edition_grade || 1);
  if (grade === 1) return 'Unframed 308 GSM Photo Rag archival sheet with 2-inch cotton handling border; no frame or glazing.';
  if (grade === 2) return `310 GSM German Etching print with 2-inch conservation margin and 2-inch Standard Gallery Frame${item.frame_finish_name ? `; approved finish: ${item.frame_finish_name} (${item.frame_finish_color || 'colour not recorded'})` : ''}.`;
  if (grade === 3) return '400 GSM Daguerre Canvas, unframed stretched museum gallery wrap (24 × 36 inches / 2 × 3 ft); no external frame.';
  if (grade === 4) return '315 GSM Photo Rag Baryta with 2-inch floating margin and deep L-profile floating frame (36 × 48 inches).';
  if (grade === 5) return `325 GSM Photo Rag Baryta, 3 mm Aluminum Dibond 3D float-mounted in bespoke solid hardwood shadow box with Tru Vue Optium Museum Acrylic; approved finish: ${item.frame_finish_name || 'Host-selected bespoke finish'} (${item.frame_finish_color || 'colour not recorded'}).`;
  return clean(item.framing_specs || 'Use the approved grade presentation specification attached to this order.');
}

function buildPayload(order, item) {
  return {
    order_id: order.id,
    order_reference: order.merchant_order_ref || order.id,
    order_item_id: item.id,
    photograph_title: item.title || 'Fine-Art Photograph',
    high_resolution_image_url: '',
    high_resolution_storage_path: normaliseArtistMasterPath(item.high_res_storage_path || (Array.isArray(item.master_storage_paths) ? item.master_storage_paths[0] : '') || ''),
    grade: Number(item.edition_grade || 1),
    grade_name: item.edition_grade_name || '',
    size: item.edition_size || item.dimensions || '',
    // Match the COA generator's edition-number fallback when legacy order rows
    // have not persisted the number yet; the certificate itself defaults to 1.
    edition_number: Number(item.edition_number || 1),
    edition_total: Number(item.edition_total || item.edition_limit || photographyGrade(item.edition_grade).edition || 0),
    coa_serial: item.coa_serial || item.certificate_id || '',
    substrate: item.substrate_specs || '',
    framing: item.framing_specs || '',
    frame_finish_name: item.frame_finish_name || '',
    frame_finish_color: item.frame_finish_color || '',
    exact_presentation_construction: exactPresentationConstruction(item),
    package_dimensions_cm: {
      length: Number(item.length_cm || 0),
      breadth: Number(item.breadth_cm || 0),
      height: Number(item.height_cm || 0),
      weight_kg: Number(item.weight_kg || 0),
    },
    artist_name: item.artist_name || '',
    artist_id: item.artist_id || null,
    collector: {
      name: order.customer_name || order.buyer_name || '',
      email: order.customer_email || order.buyer_email || '',
      phone: order.customer_phone || order.buyer_phone || '',
      address: order.shipping_address || order.buyer_address || '',
      landmark: order.landmark || '',
      locality: order.locality || '',
      city: order.city || '',
      state: order.state || '',
      pincode: order.pincode || order.buyer_pincode || '',
    },
    pickup: {
      pincode: clean(item.pickup_snapshot?.pickup_pincode || item.print_lab_pickup_pincode || ''),
      location: clean(item.pickup_snapshot?.pickup_location || ''),
      address: clean(item.pickup_snapshot?.pickup_address || ''),
      contact_name: clean(item.pickup_snapshot?.pickup_contact_name || item.artist_name || ''),
      phone: clean(item.pickup_snapshot?.pickup_phone || ''),
      landmark: clean(item.pickup_snapshot?.pickup_landmark || ''),
      locality: clean(item.pickup_snapshot?.pickup_locality || ''),
      city: clean(item.pickup_snapshot?.pickup_city || ''),
      state: clean(item.pickup_snapshot?.pickup_state || ''),
      partner_type: clean(item.pickup_snapshot?.partner_type || ''),
    },
    shipping_buffer_hours: 72,
    created_at: new Date().toISOString(),
  };
}

async function ensureDispatch(supabase, order, item, payload) {
  const { data, error } = await supabase.from('print_lab_dispatches').upsert({
    order_id: order.id,
    order_item_id: item.id,
    order_ref: clean(order.merchant_order_ref || order.id),
    payload,
  }, { onConflict: 'order_id,order_item_id', ignoreDuplicates: true }).select('*').maybeSingle();
  if (error) throw error;
  if (data) return data;
  const prior = await supabase.from('print_lab_dispatches').select('*')
    .eq('order_id', order.id).eq('order_item_id', item.id).maybeSingle();
  if (prior.error) throw prior.error;
  return prior.data;
}

async function claimDispatch(supabase, id, channel) {
  const { data, error } = await supabase.from('print_lab_dispatches')
    .update({ [`${channel}_status`]: 'sending', last_error: null, updated_at: new Date().toISOString() })
    .eq('id', id)
    .in(`${channel}_status`, ['pending', 'failed', 'not_configured'])
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function claimCertificateEmail(supabase, certificate, column) {
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const retryFilter = `${column}.in.(pending,failed,not_configured),and(${column}.eq.sending,updated_at.lt.${staleBefore})`;
  const { data, error } = await supabase.from('certificates')
    .update({ [column]: 'sending', updated_at: new Date().toISOString(), last_error: null })
    .eq('id', certificate.id)
    .or(retryFilter)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

async function fetchHighResolutionArtwork(url, serial) {
  const source = clean(url);
  if (!source) return null;
  try {
    const parsed = new URL(source);
    if (parsed.protocol !== 'https:') return null;
    const response = await fetch(parsed.toString(), { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`High-resolution artwork download returned HTTP ${response.status}.`);
    const contentType = clean(response.headers.get('content-type')).split(';')[0].toLowerCase();
    if (!contentType.startsWith('image/')) throw new Error('The high-resolution artwork URL did not return an image.');
    const declaredSize = Number(response.headers.get('content-length') || 0);
    if (declaredSize > 30 * 1024 * 1024) throw new Error('The high-resolution artwork file exceeds the 30 MB email attachment limit.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 30 * 1024 * 1024) throw new Error('The high-resolution artwork file is empty or exceeds the 30 MB limit.');
    const extensionByType = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/tiff': 'tif' };
    const extension = extensionByType[contentType] || 'img';
    return { filename: `High-Resolution-Artwork-${clean(serial).replace(/[^a-zA-Z0-9_-]/g, '-')}.${extension}`, content: bytes, contentType };
  } catch (error) {
    console.warn('High-resolution artwork could not be attached; the original URL remains in the Print Lab dispatch:', error?.message || error);
    return null;
  }
}

async function loadShiprocketLabel(supabase, order, pickupPin = '') {
  try {
    const { data: rows, error } = await supabase.from('order_shipments').select('*').eq('order_id', order.id).order('group_index', { ascending: true });
    if (error) throw error;
    const labPin = clean(pickupPin || process.env.PRINT_LAB_PICKUP_PIN);
    const shipment = (rows || []).find((row) =>
      String(row.artist_name || '').toLowerCase().includes('print lab') ||
      (!row.artist_id && labPin && String(row.pickup_pincode || '') === labPin)
    ) || (rows || []).find((row) => !row.artist_id && row.shiprocket_shipment_id);
    if (!shipment?.shiprocket_shipment_id) return { attachment: null, awb: shipment?.awb_code || '' };

    const result = await shiprocketRequest('/courier/generate/label', {
      method: 'POST',
      body: JSON.stringify({ shipment_id: [Number(shipment.shiprocket_shipment_id)] }),
    });
    const labelUrl = clean(
      result.label_url || result.response?.data?.label_url || result.data?.label_url ||
      result.label?.url || result.response?.label_url || ''
    );
    if (!labelUrl || !/^https:\/\//i.test(labelUrl)) return { attachment: null, awb: shipment.awb_code || '' };
    const response = await fetch(labelUrl, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Shiprocket label download returned HTTP ${response.status}.`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error('Shiprocket label PDF was empty or too large.');
    return {
      attachment: { filename: `Shiprocket-Label-${clean(order.merchant_order_ref || order.id)}.pdf`, content: bytes, contentType: 'application/pdf' },
      awb: shipment.awb_code || '',
    };
  } catch (error) {
    console.warn('Shiprocket label could not be attached to Print Lab email:', error?.message || error);
    return { attachment: null, awb: '' };
  }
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

function dispatchOrderId(order, serial) {
  return clean(order?.id || order?.merchant_order_ref || serial || 'UNKNOWN')
    .replace(/[^a-zA-Z0-9_-]/g, '-');
}

function collectorDestination(collector = {}) {
  const street = [collector.address, collector.landmark, collector.locality].map(clean).filter(Boolean).join(', ');
  const cityState = [collector.city, collector.state].map(clean).filter(Boolean).join(', ');
  const location = [street, cityState].filter(Boolean).join(', ');
  const pincode = clean(collector.pincode);
  return [location, pincode].filter(Boolean).join(' — ') || 'Not recorded in the order';
}

function buildPhotoStopDispatchEmail({ order, payload, serial, artworkAttachment }) {
  const orderId = dispatchOrderId(order, serial);
  const gradeName = gradeLabelForDispatch(payload.grade, payload.grade_name);
  const collector = payload.collector || {};
  const pickup = payload.pickup || {};
  const dimensions = payload.package_dimensions_cm || {};
  const printDimensions = clean(payload.size || 'Not recorded');
  const dateValue = order?.paid_at || order?.created_at || payload.created_at;
  const editionNumber = Number(payload.edition_number || 0);
  const editionTotal = Number(payload.edition_total || 0);
  const editionText = editionNumber > 0
    ? `Edition ${editionNumber}${editionTotal > 0 ? ` of ${editionTotal}` : ''}`
    : 'Not yet assigned';
  const frameFinish = Number(payload.grade) === 1 || Number(payload.grade) === 3
    ? 'Not applicable — unframed presentation.'
    : [clean(payload.frame_finish_name), clean(payload.frame_finish_color)].filter(Boolean).join(' · ') || 'Not recorded on the order';
  const masterUrl = clean(payload.high_resolution_image_url);
  const masterAttachmentStatus = artworkAttachment ? 'Attached to this email.' : 'Not attached; download using the signed original-master link above.';
  const address = collectorDestination(collector);
  const packagingSize = printDimensions || 'the ordered fine-art photograph';

  const lines = [
    'ARTISTE™ — THE INDIAN ART HOUSE',
    'AUTOMATED POST-PAYMENT PRODUCTION & FULFILLMENT ORDER',
    '',
    '1. ORDER & EDITION SUMMARY',
    '',
    `- Order ID: #${orderId}`,
    `- Order Date & Timestamp: ${formatDispatchTimestamp(dateValue)}`,
    `- Edition Grade: ${gradeName}`,
    `- Artwork Title: ${clean(payload.photograph_title || 'Fine-Art Photograph')}`,
    `- Artist Name: ${clean(payload.artist_name || 'Not recorded')}`,
    `- Edition Number: ${editionText}`,
    '',
    '2. TECHNICAL MATERIAL & FRAME SPECIFICATIONS',
    '',
    `- Print Dimensions: ${printDimensions}`,
    `- Archival Media & Print: ${clean(payload.substrate || 'Not recorded in the order')}`,
    `- Margin / Mounting: ${clean(payload.framing || payload.exact_presentation_construction || 'Not recorded in the order')}`,
    `- Frame Finish: ${frameFinish}`,
    '- Master Print File: Original uncompressed, full-resolution artist master file.',
    `  DOWNLOAD ORIGINAL FULL-RESOLUTION MASTER FILE: ${masterUrl || 'MASTER FILE LINK UNAVAILABLE — contact ARTISTE™ before production.'}`,
    `  Original full-resolution master attachment: ${masterAttachmentStatus}`,
    '',
    '3. MANDATORY COA, SEAL & WHITE-GLOVE PROTOCOL (ALL GRADES I–IV)',
    'Every order across Grades I, II, III, and IV must strictly follow this 3-step white-glove assembly checklist without exception:',
    '',
    `- STEP 1 — A5 ARCHIVAL COA PRINTING: Print the attached buyer COA PDF (COA_${orderId}.pdf) single-sided in A5 Portrait (148 × 210 mm) on heavy 300–350 GSM 100% Cotton Rag or Acid-Free Warm Ivory / Off-White Textured Matte Cardstock (minimum 300 GSM archival cardstock — never standard office paper).`,
    '',
    '- STEP 2 — CENTER METALLIC FOIL SEAL PLACEMENT: Peel and affix one pre-stocked ARTISTE™ metallic foil seal sticker strictly in the BLANK CENTER SEAL ZONE directly in the middle between the Artist Signature (left) and the Curatorial Authority Signature (right) at the bottom of the A5 COA. Ensure zero overlap with either signature, the QR code, or edition text.',
    '',
    '- STEP 3 — UNIVERSAL WHITE ART-HANDLING GLOVES (NO EXCEPTIONS): Enclose the sealed A5 COA together with ONE pre-stocked, sealed pair of lint-free 100% white art-handling gloves placed neatly inside the collector package. This applies to ALL grades (Grades I, II, III, and IV) without exclusion.',
    '',
    '4. TRANSIT PACKAGING & BLIND WHITE-LABEL SHIPROCKET DISPATCH',
    '',
    `- Protective Packaging: Pack using PhotoStop's safest, heavy-duty damage-proof transit packaging suited for ${packagingSize} so the piece arrives completely undamaged under worst-case courier handling.`,
    '- Blind White-Label Rule: Strictly 100% blind white-label shipment. Include ZERO vendor logos, lab labels, or invoices inside or outside the parcel.',
    `- Collector Destination: ${address}`,
    `  Phone: ${clean(collector.phone || 'Not recorded in the order')}`,
    '- Courier Dispatch: Ready for ARTISTE™ Shiprocket studio pickup. Please reply to this thread with parcel dimensions, dead weight (kg), and dispatch confirmation once packed.',
    `  Parcel dimensions on order: ${Number(dimensions.length || 0)} × ${Number(dimensions.breadth || 0)} × ${Number(dimensions.height || 0)} cm; recorded dead weight: ${Number(dimensions.weight_kg || 0)} kg.`,
    '',
    'ARTISTE™ — The Indian Art House | Automated Fulfillment Pipeline',
    'Support & Escalations: artiste.galleryindia@gmail.com',
  ];

  const subject = `NEW COLLECTOR ORDER #${orderId} — ${gradeName} (${printDimensions}) | ARTISTE™ Automated Production & Dispatch`;
  return { subject, text: lines.join('\n'), coaFilename: `COA_${orderId}.pdf` };
}

async function deliverPrintLabEmail(supabase, dispatch, certificate, order, payload, coaBytes, serial, label, artworkAttachment) {
  const recipient = clean(payload.partner_email);
  if (!recipient) {
    await Promise.all([
      supabase.from('print_lab_dispatches').update({ email_status: 'not_configured', updated_at: new Date().toISOString() }).eq('id', dispatch.id),
      supabase.from('certificates').update({ print_lab_email_status: 'not_configured', updated_at: new Date().toISOString() }).eq('id', certificate.id),
    ]);
    return;
  }
  // A dedicated COA dispatch claim prevents V20's earlier generic Print Lab
  // email status from suppressing the new PDF + label + artwork attachment.
  if (!(await claimCertificateEmail(supabase, certificate, 'print_lab_email_status'))) return;
  try {
    const isPhotoStopGrade = Number(payload.grade) >= 1 && Number(payload.grade) <= 4;
    let emailContent;
    if (isPhotoStopGrade) {
      emailContent = buildPhotoStopDispatchEmail({ order, payload, serial, artworkAttachment });
    } else {
      const lines = [
        'ARTISTE™ — THE INDIAN ART HOUSE · PRIVATE PHOTOGRAPHY PRODUCTION DISPATCH',
        `Order: ${payload.order_reference}`,
        `Order item: ${payload.order_item_id}`,
        `Photograph: ${payload.photograph_title}`,
        `DOWNLOAD ORIGINAL FULL-RESOLUTION MASTER FILE: ${payload.high_resolution_image_url || 'MASTER FILE LINK UNAVAILABLE — dispatch held'}`,
        `Original master storage path (artist-masters): ${payload.high_resolution_storage_path || 'Not recorded'}`,
        `Original full-resolution file attachment: ${artworkAttachment ? 'Attached' : 'Not attached; use the 7-day signed master URL above.'}`,
        `Grade: ${payload.grade} — ${payload.grade_name}`,
        `Print size: ${payload.size}`,
        `Artwork / parcel dimensions: ${payload.package_dimensions_cm.length} × ${payload.package_dimensions_cm.breadth} × ${payload.package_dimensions_cm.height} cm; ${payload.package_dimensions_cm.weight_kg} kg`,
        `Edition serial: ${payload.grade === 5 ? 'Single Edition 1 of 1' : `Edition ${payload.edition_number} of ${payload.edition_total}`}`,
        `Collector full name: ${payload.collector.name}`,
        `Photographer name: ${payload.artist_name}`,
        `COA serial: ${serial}`,
        `Substrate: ${payload.substrate}`,
        `Exact presentation construction: ${payload.exact_presentation_construction}`,
        `Framing / presentation instructions: ${payload.framing}`,
        `Collector: ${payload.collector.name}`,
        `Collector phone: ${payload.collector.phone}`,
        `Collector email: ${payload.collector.email}`,
        `Delivery address: ${[payload.collector.address, payload.collector.landmark, payload.collector.locality, payload.collector.city, payload.collector.state].filter(Boolean).join(', ')} — ${payload.collector.pincode}`,
        `Shiprocket pickup PIN: ${payload.pickup.pincode}`,
        'Pickup scheduled via Shiprocket at 72 hours from order finalisation.',
        `Shiprocket pickup location: ${payload.pickup.location}`,
        `Production partner pickup address: ${[payload.pickup.address, payload.pickup.landmark, payload.pickup.locality, payload.pickup.city, payload.pickup.state].filter(Boolean).join(', ')} — ${payload.pickup.pincode}`,
        `Production partner pickup contact: ${payload.pickup.contact_name} · ${payload.pickup.phone}`,
        `Shiprocket AWB: ${label.awb || 'Not yet assigned'}`,
        `Shiprocket label: ${label.attachment ? 'Attached PDF' : 'Not available yet; use the shipment/AWB record in Shiprocket.'}`,
        'COA PRINT & PACKING INSTRUCTIONS:',
        '1. Print the attached A5 Certificate of Authenticity PDF on 300–350 GSM warm ivory cardstock.',
        '2. Apply exactly one physical 30 mm metallic gold-foil sticker in the intentionally blank centre seal zone.',
        '3. Pack the certificate with clean cotton gloves; do not cover or alter the printed artist signature.',
        '4. Match the COA serial number exactly on the reverse of the certificate / serial plaque.',
        '5. Keep the COA protected and include it with the corresponding framed / finished photograph.',
        `A5 Certificate of Authenticity PDF: ${payload.coa_pdf_url || 'Attached to this email'}`,
      ];
      emailContent = {
        subject: `Artiste™ Print Lab · Nature Works India · ${payload.order_reference} · ${payload.photograph_title}`,
        text: lines.join('\n'),
        coaFilename: `COA-${serial}.pdf`,
      };
    }

    const attachments = [{ filename: emailContent.coaFilename, content: coaBytes, contentType: 'application/pdf' }];
    if (label.attachment) attachments.push(label.attachment);
    if (artworkAttachment) attachments.push(artworkAttachment);
    const transport = smtpTransport();
    await transport.sendMail({
      from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: emailContent.subject,
      text: emailContent.text,
      attachments,
    });
    await Promise.all([
      supabase.from('print_lab_dispatches').update({ email_status: 'sent', email_sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('id', dispatch.id),
      supabase.from('certificates').update({ print_lab_email_status: 'sent', print_lab_email_sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('id', certificate.id),
    ]);
  } catch (error) {
    await Promise.all([
      supabase.from('print_lab_dispatches').update({ email_status: 'failed', last_error: `Email: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('id', dispatch.id),
      supabase.from('certificates').update({ print_lab_email_status: 'failed', last_error: `Print Lab email: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('id', certificate.id),
    ]);
    console.error('Print Lab COA email dispatch failed:', error.message);
  }
}

async function deliverCollectorEmail(supabase, certificate, order, payload, coaBytes, serial) {
  const recipient = clean(payload.collector.email || certificate.collector_email || '');
  if (!recipient) {
    await supabase.from('certificates').update({ collector_email_status: 'not_configured', updated_at: new Date().toISOString() }).eq('id', certificate.id);
    return;
  }
  if (!(await claimCertificateEmail(supabase, certificate, 'collector_email_status'))) return;
  try {
    const transport = smtpTransport();
    const lines = [
      `Dear ${payload.collector.name || 'Collector'},`,
      '',
      'Thank you for acquiring a Fine-Art Photography edition from Artiste™ — The Indian Art House.',
      `Order: ${payload.order_reference}`,
      'Payment status: Confirmed',
      `Order total paid: ${safeMoney(order.total_amount ?? (Number(order.amount_paise || 0) / 100))}`,
      `Artwork: ${payload.photograph_title}`,
      `Artist: ${payload.artist_name}`,
      `Collector grade: Grade ${payload.grade} — ${payload.grade_name}`,
      `Size: ${payload.size}`,
      `Edition serial: ${payload.grade === 5 ? 'Single Edition 1 of 1' : `Edition ${payload.edition_number} of ${payload.edition_total}`}`,
      `Collector full name: ${payload.collector.name}`,
      `Photographer name: ${payload.artist_name}`,
      `Certificate serial: ${serial}`,
      `Archival substrate: ${payload.substrate}`,
      `Delivery address: ${[payload.collector.address, payload.collector.landmark, payload.collector.locality, payload.collector.city, payload.collector.state].filter(Boolean).join(', ')} — ${payload.collector.pincode}`,
      '',
      'Your A5 Certificate of Authenticity is attached as a PDF. Please retain it with the artwork as part of its permanent provenance dossier.',
      'Your work is being prepared by our specialist Print Lab. Dispatch follows the established production and 72-hour pickup buffer.',
      '',
      'With regards,',
      'Artiste™ · The Indian Art House',
    ];
    await transport.sendMail({
      from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: `Your Artiste™ Certificate of Authenticity · ${payload.photograph_title} · ${serial}`,
      text: lines.join('\n'),
      attachments: [{ filename: `COA-${serial}.pdf`, content: coaBytes, contentType: 'application/pdf' }],
    });
    await supabase.from('certificates').update({ collector_email_status: 'sent', collector_email_sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('id', certificate.id);
  } catch (error) {
    await supabase.from('certificates').update({ collector_email_status: 'failed', last_error: `Collector email: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('id', certificate.id);
    console.error('Collector COA email dispatch failed:', error.message);
  }
}

async function deliverWebhook(supabase, dispatch, payload) {
  const endpoint = clean(process.env.PRINT_LAB_API_URL);
  const key = clean(process.env.PRINT_LAB_API_KEY);
  if (!endpoint || !key) {
    await supabase.from('print_lab_dispatches').update({ webhook_status: 'not_configured', updated_at: new Date().toISOString() }).eq('id', dispatch.id);
    return;
  }
  if (!(await claimDispatch(supabase, dispatch.id, 'webhook'))) return;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Print Lab webhook returned HTTP ${response.status}.`);
    await supabase.from('print_lab_dispatches').update({ webhook_status: 'sent', webhook_sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('id', dispatch.id);
  } catch (error) {
    await supabase.from('print_lab_dispatches').update({ webhook_status: 'failed', last_error: `Webhook: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('id', dispatch.id);
    console.error('Print Lab webhook dispatch failed:', error.message);
  }
}

export async function sendHoneycombTestDispatchEmail({ supabase, to, warehouseAddress = '', pincode = '', grade = 3, partnerName = '', phone = '', city = '', state = '' }) {
  const recipient = clean(to);
  if (!recipient) throw new Error('Configure the relevant photography production partner email before sending a test.');
  const requestedGrade = Number(grade);
  const selectedGrade = Number.isInteger(requestedGrade) && requestedGrade >= 1 && requestedGrade <= 5 ? requestedGrade : 3;
  const gradeDetails = photographyGrade(selectedGrade);
  const testOrderId = 'ARTISTE-PRODUCTION-TEST';
  const testSerial = selectedGrade === 5 ? 'ART-SOVEREIGN-TEST-G5-01' : `ART-PHOTOSTOP-TEST-G${selectedGrade}-01`;
  const testSize = selectedGrade === 5 ? '24 × 36 Inches' : gradeDetails.size;
  const testTotal = selectedGrade === 5 ? 1 : Number(gradeDetails.edition || 1);
  const testArtistName = 'Artiste™ Test Photographer';
  const testArtworkTitle = 'Artiste™ Production Dispatch Format Test';
  const now = new Date().toISOString();
  const testSubstrate = selectedGrade === 5
    ? '325 GSM German Hahnemühle Photo Rag Baryta · 3 mm Aluminum Dibond'
    : gradeDetails.substrate;
  const testFraming = selectedGrade === 5
    ? 'Bespoke solid hardwood shadow box and Tru Vue Optium Museum Acrylic.'
    : gradeDetails.framing;
  const testPdf = await buildCoaPdf(supabase, {
    serial_no: testSerial,
    issued_at: now,
    collector_name: 'Test Collector',
    artwork_title: testArtworkTitle,
    artist_name: testArtistName,
    edition_number: 1,
    edition_total: testTotal,
    size: testSize,
    substrate: testSubstrate,
    edition_grade: selectedGrade,
    edition_grade_name: gradeDetails.name,
    item: { artwork_year: String(new Date().getFullYear()), edition_grade: selectedGrade, edition_grade_name: gradeDetails.name },
    order: { paid_at: now },
  });
  const testCoaPath = `issued-coas/photography-partner-test-${selectedGrade}-${Date.now()}.pdf`;
  const { error: testUploadError } = await supabase.storage.from('coa-assets').upload(testCoaPath, testPdf, { contentType: 'application/pdf', cacheControl: '3600', upsert: true });
  if (testUploadError) throw testUploadError;
  const { data: testCoaLink, error: testCoaLinkError } = await supabase.storage.from('coa-assets').createSignedUrl(testCoaPath, 7 * 24 * 60 * 60);
  if (testCoaLinkError) throw testCoaLinkError;
  const { data: sampleArtworks, error: artworkError } = await supabase.from('paintings')
    .select('id,title,artist_name,high_res_storage_path,master_storage_paths')
    .eq('category', 'Photography').eq('is_approved', true).limit(30);
  if (artworkError) throw artworkError;
  const sampleArtwork = (sampleArtworks || []).find((artwork) => artwork.high_res_storage_path || (Array.isArray(artwork.master_storage_paths) && artwork.master_storage_paths[0]));
  const masterPath = normaliseArtistMasterPath(sampleArtwork?.high_res_storage_path || (Array.isArray(sampleArtwork?.master_storage_paths) ? sampleArtwork.master_storage_paths[0] : '') || '');
  if (!masterPath) throw new Error('A valid test dispatch requires an approved photograph with an original master in artist-masters. No compressed artworks preview will be substituted.');
  let sampleMasterLink = '';
  let artworkAttachment = null;
  const { data: signedMaster, error: signedMasterError } = await supabase.storage.from('artist-masters').createSignedUrl(masterPath, 7 * 24 * 60 * 60);
  if (signedMasterError) throw signedMasterError;
  sampleMasterLink = signedMaster?.signedUrl || '';
  if (!sampleMasterLink) throw new Error('Could not create a 7-day signed download URL for the original master file.');
  artworkAttachment = await fetchHighResolutionArtwork(sampleMasterLink, testSerial);

  if (selectedGrade === 5) {
    const construction = '325 GSM Photo Rag Baryta, 3 mm Aluminum Dibond float-mounted in bespoke solid hardwood shadow box with museum acrylic.';
    const lines = [
      'ARTISTE™ — THE INDIAN ART HOUSE · PRIVATE PHOTOGRAPHY PRODUCTION DISPATCH TEST',
      'Order reference: ARTISTE-PRODUCTION-TEST',
      'Order finalisation: Test message only · no pickup or customer order is booked.',
      'Pickup scheduling follows the established 72-hour production buffer.',
      '',
      'PRODUCTION SPECIFICATION',
      'Grade V — The Sovereign Museum Edition · Single Edition 1 of 1',
      `Exact print size: ${testSize}`,
      `Presentation: ${construction}`,
      '',
      'EDITION & PROVENANCE',
      'Edition serial: Single Edition 1 of 1',
      'Collector full name: Test Collector',
      `Photographer name: ${testArtistName}`,
      `Certificate serial: ${testSerial}`,
      '',
      `Production Partner: ${clean(partnerName) || 'Grade V Bespoke Vendor'}`,
      `Production Hub Warehouse: ${clean(warehouseAddress) || 'Not configured'}`,
      `Production Hub City / State: ${[clean(city), clean(state)].filter(Boolean).join(', ') || 'Not configured'}`,
      `Production Hub Pincode: ${clean(pincode) || 'Not configured'}`,
      `Production Partner Phone: ${clean(phone) || 'Not configured'}`,
      `DOWNLOAD ORIGINAL FULL-RESOLUTION MASTER FILE: ${sampleMasterLink}`,
      `Original master file attachment: ${artworkAttachment ? 'Attached' : 'Not attached; use the 7-day signed master URL above when available.'}`,
      `A5 Certificate of Authenticity PDF: ${testCoaLink?.signedUrl || 'PDF attached to this email'}`,
      '',
      'This is a test message sent from the Artiste™ Host Vault. No order, customer notification or dispatch was created.',
    ];
    const attachments = [{ filename: `COA-${testSerial}.pdf`, content: testPdf, contentType: 'application/pdf' }];
    if (artworkAttachment) attachments.push(artworkAttachment);
    await smtpTransport().sendMail({
      from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: 'Artiste™ Photography Dispatch · Grade V Bespoke · TEST',
      text: lines.join('\n'),
      attachments,
    });
    return { recipient, coa_storage_path: testCoaPath, original_master_link: sampleMasterLink, original_master_attached: Boolean(artworkAttachment), grade: selectedGrade };
  }

  const gradePayload = {
    order_reference: testOrderId,
    photograph_title: sampleArtwork?.title || testArtworkTitle,
    high_resolution_image_url: sampleMasterLink,
    grade: selectedGrade,
    grade_name: gradeDetails.name,
    size: testSize,
    edition_number: 1,
    edition_total: testTotal,
    coa_serial: testSerial,
    substrate: testSubstrate,
    framing: testFraming,
    frame_finish_name: '',
    frame_finish_color: '',
    exact_presentation_construction: testFraming,
    package_dimensions_cm: {
      length: Number(gradeDetails.package?.length_cm || 0),
      breadth: Number(gradeDetails.package?.breadth_cm || 0),
      height: Number(gradeDetails.package?.height_cm || 0),
      weight_kg: Number(gradeDetails.package?.weight || 0),
    },
    artist_name: clean(sampleArtwork?.artist_name || testArtistName),
    collector: {
      name: 'Test Collector',
      email: '',
      phone: 'Not applicable — test only',
      address: 'TEST ONLY — no collector destination is booked',
      landmark: '',
      locality: '',
      city: '',
      state: '',
      pincode: '',
    },
    pickup: {
      pincode: clean(pincode),
      location: [clean(city), clean(state)].filter(Boolean).join(', '),
      address: clean(warehouseAddress),
      contact_name: clean(partnerName) || 'Photo Stop',
      phone: clean(phone),
      landmark: '',
      locality: '',
      city: clean(city),
      state: clean(state),
      partner_type: 'photo_stop',
    },
    created_at: now,
  };
  const testOrder = {
    id: testOrderId,
    merchant_order_ref: testOrderId,
    created_at: now,
    paid_at: now,
    customer_name: 'Test Collector',
    customer_phone: 'Not applicable — test only',
    shipping_address: 'TEST ONLY — no collector destination is booked',
  };
  const emailContent = buildPhotoStopDispatchEmail({
    order: testOrder,
    payload: gradePayload,
    serial: testSerial,
    artworkAttachment,
  });
  const attachments = [{ filename: emailContent.coaFilename, content: testPdf, contentType: 'application/pdf' }];
  if (artworkAttachment) attachments.push(artworkAttachment);
  await smtpTransport().sendMail({
    from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
    to: recipient,
    subject: emailContent.subject,
    text: emailContent.text,
    attachments,
  });
  return {
    recipient,
    coa_storage_path: testCoaPath,
    original_master_link: sampleMasterLink,
    original_master_attached: Boolean(artworkAttachment),
    grade: selectedGrade,
  };
}

export async function sendPrintLabFulfilment(supabase, order, items) {
  const photographyItems = (Array.isArray(items) ? items : []).filter((item) => item?.print_lab_managed && item?.category === 'Photography');
  const { data: partnerSettings, error: partnerSettingsError } = await supabase.from('photography_global_settings')
    .select('photo_stop_partner_email,grade_5_bespoke_partner_email').eq('id', 1).maybeSingle();
  if (partnerSettingsError) throw partnerSettingsError;
  for (const item of photographyItems) {
    const payload = buildPayload(order, item);
    payload.partner_email = Number(payload.grade) === 5
      ? clean(partnerSettings?.grade_5_bespoke_partner_email || process.env.GRADE5_BESPOKE_PARTNER_EMAIL)
      : clean(partnerSettings?.photo_stop_partner_email || process.env.PHOTO_STOP_PARTNER_EMAIL);
    try {
      if (!payload.high_resolution_storage_path) throw new Error(`Original master file path is missing for “${payload.photograph_title}”. Production dispatch will not use the compressed artworks preview.`);
      if (payload.high_resolution_storage_path) {
        const masterBucket = 'artist-masters';
        const { data: masterLink, error: masterLinkError } = await supabase.storage.from(masterBucket)
          .createSignedUrl(payload.high_resolution_storage_path, 7 * 24 * 60 * 60);
        if (masterLinkError || !masterLink?.signedUrl) throw new Error(`Could not create a 7-day signed URL for the original artist master: ${masterLinkError?.message || 'Signed URL unavailable'}`);
        payload.high_resolution_image_url = masterLink.signedUrl;
      }
      const dispatch = await ensureDispatch(supabase, order, item, payload);
      if (!dispatch) continue;
      const { certificate, bytes } = await generateAndStoreOrderCoa(supabase, order, item);
      const { data: coaLink } = await supabase.storage.from('coa-assets').createSignedUrl(certificate.storage_path, 7 * 24 * 60 * 60);
      payload.coa_pdf_url = coaLink?.signedUrl || '';
      const label = await loadShiprocketLabel(supabase, order, payload.pickup.pincode);
      await supabase.from('print_lab_dispatches').update({ payload, updated_at: new Date().toISOString() }).eq('id', dispatch.id);
      const artworkAttachment = await fetchHighResolutionArtwork(payload.high_resolution_image_url, certificate.serial_no || payload.coa_serial);
      await Promise.all([
        deliverPrintLabEmail(supabase, dispatch, certificate, order, payload, bytes, certificate.serial_no || payload.coa_serial, label, artworkAttachment),
        deliverCollectorEmail(supabase, certificate, order, payload, bytes, certificate.serial_no || payload.coa_serial),
        deliverWebhook(supabase, dispatch, { ...payload, coa_storage_path: certificate.storage_path, coa_serial: certificate.serial_no || payload.coa_serial, shiprocket_awb: label.awb || '' }),
      ]);
    } catch (error) {
      console.error('Could not prepare Photography COA / Print Lab dispatch:', error?.message || error);
      try {
        await supabase.from('print_lab_dispatches').update({ email_status: 'failed', last_error: `COA / dispatch: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() })
          .eq('order_id', order.id).eq('order_item_id', item.id).neq('email_status', 'sent');
      } catch {}
    }
  }
  return { dispatchCount: photographyItems.length };
}
