import nodemailer from 'nodemailer';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { generateAndStoreOrderCoa } from '@/lib/coaGenerator';
import { shiprocketRequest } from '@/lib/shiprocket';
import { photographyGrade } from '@/lib/photography-pricing';
import { photographyPartnerForGrade } from '@/lib/photography-partners';
import { toIndianPhone91 } from '@/lib/india-address';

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
  if (item.photography_substrate_key) {
    const formats = { only_print:'Only Print (unframed)', print_1_frame:'Print + 1-inch Frame', margin_2_frame:'2-inch Margin + 1-inch Frame', gallery_wrap:'Gallery Wrap', floating_frame:'Grade II Canvas Floating Frame' };
    const frame = [clean(item.frame_finish_name), clean(item.frame_finish_color)].filter(Boolean).join(' · ');
    return [clean(item.substrate_specs), formats[item.photography_presentation_format] || clean(item.photography_presentation_format), frame ? `Selected finish: ${frame}` : 'No frame finish selected'].filter(Boolean).join(' | ');
  }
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
    frame_finish_id: item.frame_finish_id || '',
    frame_finish_name: item.frame_finish_name || '',
    frame_finish_color: item.frame_finish_color || '',
    frame_finish_category: item.frame_catalogue_category || '',
    frame_finish_image_url: item.frame_finish_image_url || '',
    photography_substrate_key: item.photography_substrate_key || '',
    photography_presentation_format: item.photography_presentation_format || '',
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

function buildPhotoStopDispatchEmail({ order, payload, serial, artworkAttachment, isTest = false, partnerName = '', partnerPhone = '' }) {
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
  const frameRequired = ['print_1_frame','margin_2_frame','floating_frame'].includes(clean(payload.photography_presentation_format));
  const frameFinish = payload.photography_substrate_key
    ? (frameRequired ? [clean(payload.frame_finish_name), clean(payload.frame_finish_color)].filter(Boolean).join(' · ') || 'Not recorded on the order' : 'Not applicable — selected format is unframed / gallery wrap.')
    : (Number(payload.grade) === 1 || Number(payload.grade) === 3 ? 'Not applicable — unframed presentation.' : [clean(payload.frame_finish_name), clean(payload.frame_finish_color)].filter(Boolean).join(' · ') || 'Not recorded on the order');
  const masterUrl = clean(payload.high_resolution_image_url);
  const masterAttachmentStatus = artworkAttachment ? 'Attached to this email.' : (isTest ? 'Not attached; download using the original-master link above.' : 'Not attached; download using the signed original-master link above.');
  const address = collectorDestination(collector);
  const packagingSize = printDimensions || 'the ordered fine-art photograph';
  const coaFilename = clean(payload.coa_filename) || `COA_${orderId}.pdf`;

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
    `- Selected Substrate: ${clean(payload.photography_substrate_key || 'Legacy Grade Configuration')}`,
    `- Presentation Format: ${clean(payload.photography_presentation_format || 'As specified in legacy order')}`,
    `- Archival Media & Print: ${clean(payload.substrate || 'Not recorded in the order')}`,
    `- Margin / Mounting: ${clean(payload.framing || payload.exact_presentation_construction || 'Not recorded in the order')}`,
    `- Frame Finish: ${frameFinish}`,
    `- Frame Catalogue Category: ${clean(payload.frame_finish_category || 'Not applicable')}`,
    `- Frame Finish Reference Image: ${clean(payload.frame_finish_image_url || 'Not supplied')}`,
    '- Master Print File: Original uncompressed, full-resolution artist master file.',
    `  DOWNLOAD ORIGINAL FULL-RESOLUTION MASTER FILE: ${masterUrl || 'MASTER FILE LINK UNAVAILABLE — contact ARTISTE™ before production.'}`,
    `  Original full-resolution master attachment: ${masterAttachmentStatus}`,
    '',
    isTest ? '3. MANDATORY COA, SEAL & WHITE-GLOVE PROTOCOL (ALL GRADES I–V)' : '3. MANDATORY COA, SEAL & WHITE-GLOVE PROTOCOL (ALL GRADES I–IV)',
    isTest ? 'Every order across Grades I, II, III, IV and V must strictly follow this 3-step white-glove assembly checklist without exception:' : 'Every order across Grades I, II, III, and IV must strictly follow this 3-step white-glove assembly checklist without exception:',
    '',
    `- STEP 1 — A5 ARCHIVAL COA PRINTING: Print the attached buyer COA PDF (${coaFilename}) single-sided in A5 Portrait (148 × 210 mm) on heavy 300–350 GSM 100% Cotton Rag or Acid-Free Warm Ivory / Off-White Textured Matte Cardstock (minimum 300 GSM archival cardstock — never standard office paper).`,
    '',
    '- STEP 2 — CENTER METALLIC FOIL SEAL PLACEMENT: Peel and affix one pre-stocked ARTISTE™ metallic foil seal sticker strictly in the BLANK CENTER SEAL ZONE directly in the middle between the Artist Signature (left) and the Curatorial Authority Signature (right) at the bottom of the A5 COA. Ensure zero overlap with either signature, the QR code, or edition text.',
    '',
    isTest ? '- STEP 3 — UNIVERSAL WHITE ART-HANDLING GLOVES (NO EXCEPTIONS): Enclose the sealed A5 COA together with ONE pre-stocked, sealed pair of lint-free 100% white cotton art-handling gloves placed neatly inside the collector package. This applies to ALL grades (Grades I, II, III, IV and V) without exclusion.' : '- STEP 3 — UNIVERSAL WHITE ART-HANDLING GLOVES (NO EXCEPTIONS): Enclose the sealed A5 COA together with ONE pre-stocked, sealed pair of lint-free 100% white art-handling gloves placed neatly inside the collector package. This applies to ALL grades (Grades I, II, III, and IV) without exclusion.',
    '',
    ...(isTest ? [
      '',
      'TEST DISPATCH ONLY — THIS EMAIL DOES NOT CREATE A CUSTOMER ORDER, BOOK A PICKUP OR AUTHORISE PRODUCTION.',
      `- Production Partner: ${clean(partnerName || pickup.contact_name || 'Production Partner')}`,
      `- Partner Email: ${clean(payload.partner_email || 'This email recipient')}`,
      `- Partner Phone: ${clean(partnerPhone || pickup.phone || 'Not configured')}`,
      `- Partner Warehouse / Pickup Address: ${[clean(pickup.address), clean(pickup.city), clean(pickup.state)].filter(Boolean).join(', ') || 'Not configured'}`,
      `- Partner Pickup PIN: ${clean(pickup.pincode || 'Not configured')}`,
    ] : []),
    '',
    isTest ? '4. TEST PACKAGING & BLIND WHITE-LABEL DISPATCH CHECKLIST PREVIEW' : '4. TRANSIT PACKAGING & BLIND WHITE-LABEL SHIPROCKET DISPATCH',
    '',
    ...(isTest ? [
      `- Protective Packaging Preview: Use the partner's safest, heavy-duty damage-proof transit packaging suitable for ${packagingSize}. Review only; no parcel is being prepared.`,
      '- Blind White-Label Rule: For real orders, include ZERO vendor logos, lab labels, or invoices inside or outside the parcel.',
      '- Collector Destination: TEST ONLY — no customer address or parcel destination is being disclosed or booked.',
      '- Courier Dispatch: TEST ONLY — do not book a Shiprocket pickup, print a label, or dispatch any parcel in response to this email.',
      `- Sample parcel dimensions for checklist review: ${Number(dimensions.length || 0)} × ${Number(dimensions.breadth || 0)} × ${Number(dimensions.height || 0)} cm; ${Number(dimensions.weight_kg || 0)} kg.`,
    ] : [
      `- Protective Packaging: Pack using ${clean(payload.partner_name || 'Production Partner')}'s safest, heavy-duty damage-proof transit packaging suited for ${packagingSize} so the piece arrives completely undamaged under worst-case courier handling.`,
      '- Blind White-Label Rule: Strictly 100% blind white-label shipment. Include ZERO vendor logos, lab labels, or invoices inside or outside the parcel.',
      `- Collector Destination: ${address}`,
      `  Phone: ${clean(collector.phone || 'Not recorded in the order')}`,
      '- Courier Dispatch: Ready for ARTISTE™ Shiprocket studio pickup. Please reply to this thread with parcel dimensions, dead weight (kg), and dispatch confirmation once packed.',
      `  Parcel dimensions on order: ${Number(dimensions.length || 0)} × ${Number(dimensions.breadth || 0)} × ${Number(dimensions.height || 0)} cm; recorded dead weight: ${Number(dimensions.weight_kg || 0)} kg.`,
    ]),
    '',
    'ARTISTE™ — The Indian Art House | Automated Fulfillment Pipeline',
    'Support & Escalations: artiste.galleryindia@gmail.com',
  ];

  const subject = isTest
    ? `[TEST DISPATCH] ${clean(partnerName || 'Production Partner')} — ${gradeName} | ARTISTE™ Production Partner Protocol`
    : `NEW COLLECTOR ORDER #${orderId} — ${gradeName} (${printDimensions}) | ARTISTE™ Automated Production & Dispatch`;
  return { subject, text: lines.join('\n'), coaFilename };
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
        subject: `Artiste™ Production Dispatch · ${clean(payload.partner_name || 'Bespoke Production Partner')} · ${payload.order_reference} · ${payload.photograph_title}`, 
        text: lines.join('\n'),
        coaFilename: `COA-${serial}.pdf`,
      };
    }

    const partnerContactText = [
      '',
      '',
      'HOST VAULT — LIVE PRODUCTION PARTNER CONTACT & PICKUP DETAILS',
      `Production partner: ${clean(payload.partner_name || 'Production Partner')}`,
      `Primary contact person: ${clean(payload.partner_contact_name || payload.pickup.contact_name || 'Not supplied')}`,
      `Phone: ${clean(payload.partner_phone || payload.pickup.phone || 'Not supplied')}`,
      `WhatsApp: ${clean(payload.partner_whatsapp || payload.partner_phone || 'Not supplied')}`,
      `Email: ${clean(payload.partner_email || 'Not supplied')}`,
      `Production hub address: ${[payload.partner_address, payload.partner_landmark, payload.partner_locality, payload.partner_city, payload.partner_state, payload.partner_pincode].map(clean).filter(Boolean).join(', ') || 'Not supplied'}`,
      `Pickup / production instructions: ${clean(payload.partner_pickup_instructions || 'No additional instructions saved.')}`,
      `Courier coordination: Contact ${clean(payload.partner_contact_name || payload.partner_name || 'the production partner')} before arrival and use the saved Host Vault phone / WhatsApp details.`,
    ].join('\n');
    emailContent.text = `${emailContent.text}${partnerContactText}`;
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

async function createTestCertificatePdf({ serial, artworkTitle, artistName, gradeName, grade, size, substrate, issuedAt }) {
  const pdf = await PDFDocument.create();
  const pageWidth = 419.53;
  const pageHeight = 595.28;
  const page = pdf.addPage([pageWidth, pageHeight]);
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const serifBold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const serifItalic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const charcoal = rgb(0.14, 0.12, 0.11);
  const muted = rgb(0.40, 0.36, 0.31);
  const gold = rgb(0.72, 0.53, 0.27);
  const ivory = rgb(0.985, 0.974, 0.947);
  const center = pageWidth / 2;

  page.drawRectangle({ x: 0, y: 0, width: pageWidth, height: pageHeight, color: ivory });
  page.drawRectangle({ x: 23, y: 23, width: pageWidth - 46, height: pageHeight - 46, borderColor: gold, borderWidth: 1.2 });
  page.drawRectangle({ x: 29, y: 29, width: pageWidth - 58, height: pageHeight - 58, borderColor: rgb(0.83, 0.77, 0.66), borderWidth: 0.45 });

  const drawCentered = (text, font, size, y, color = charcoal) => {
    const value = String(text || '');
    const width = font.widthOfTextAtSize(value, size);
    page.drawText(value, { x: (pageWidth - width) / 2, y, size, font, color });
  };

  drawCentered('ARTISTE™', serifBold, 25, 526, charcoal);
  drawCentered('THE INDIAN ART HOUSE', sansBold, 7, 510, muted);
  page.drawLine({ start: { x: 82, y: 493 }, end: { x: pageWidth - 82, y: 493 }, thickness: 0.7, color: gold });
  drawCentered('CERTIFICATE OF AUTHENTICITY', serifBold, 15, 455, charcoal);
  drawCentered('A5 ARCHIVAL PROVENANCE RECORD', sansBold, 6.5, 439, muted);

  drawCentered('This certifies the authenticity of the following fine-art photographic edition:', serif, 9, 398, muted);
  drawCentered(artworkTitle, serifItalic, 15, 364, charcoal);
  drawCentered(`Created by ${artistName}`, serif, 10, 342, muted);
  drawCentered(`${gradeName} · ${size}`, sansBold, 8, 313, charcoal);

  page.drawRectangle({ x: 66, y: 245, width: pageWidth - 132, height: 44, color: rgb(0.96, 0.94, 0.89), borderColor: rgb(0.85, 0.79, 0.68), borderWidth: 0.5 });
  page.drawText(`ARCHIVE SERIAL  ${serial}`, { x: 82, y: 270, size: 8, font: sansBold, color: charcoal });
  page.drawText(`EDITION  ${Number(grade) === 5 ? '1 OF 1' : 'TEST COPY · NOT FOR RESALE'}`, { x: 82, y: 253, size: 7, font: sans, color: muted });
  page.drawText(`ARCHIVAL SUBSTRATE  ${String(substrate || '').slice(0, 65)}`, { x: 82, y: 231, size: 6.2, font: sans, color: muted });

  page.drawText('ISSUED BY ARTISTE™ · THE INDIAN ART HOUSE', { x: 75, y: 152, size: 6.5, font: sansBold, color: muted });
  page.drawText('ARTIST SIGNATURE', { x: 66, y: 92, size: 6, font: sansBold, color: muted });
  page.drawLine({ start: { x: 64, y: 105 }, end: { x: 151, y: 105 }, thickness: 0.55, color: muted });
  page.drawText('CURATORIAL AUTHORITY', { x: 272, y: 92, size: 6, font: sansBold, color: muted });
  page.drawLine({ start: { x: 268, y: 105 }, end: { x: 355, y: 105 }, thickness: 0.55, color: muted });
  page.drawCircle({ x: center, y: 105, size: 19, borderColor: gold, borderWidth: 1.1, color: ivory, opacity: 0.25 });
  page.drawCircle({ x: center, y: 105, size: 14, borderColor: rgb(0.83, 0.72, 0.53), borderWidth: 0.45 });
  const sealLabel = 'FOIL SEAL';
  page.drawText(sealLabel, { x: center - sansBold.widthOfTextAtSize(sealLabel, 4.5) / 2, y: 103, size: 4.5, font: sansBold, color: gold });
  drawCentered('PRIVATE COLLECTION · ARCHIVE COPY', serifItalic, 7, 67, muted);
  drawCentered(`Issued ${new Date(issuedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })}`, sans, 6, 51, muted);

  return Buffer.from(await pdf.save());
}

function normalisePartnerWhatsApp(value) {
  return toIndianPhone91(value);
}

function printLabWhatsAppConfiguration() {
  const phoneNumberId = clean(process.env.WHATSAPP_PHONE_NUMBER_ID);
  const token = clean(process.env.WHATSAPP_TOKEN);
  const templateName = clean(process.env.WHATSAPP_TEMPLATE_NAME) || 'artiste_partner_dispatch';
  const language = clean(process.env.WHATSAPP_TEMPLATE_LANGUAGE) || 'en';
  if (!/^\d+$/.test(phoneNumberId)) return { configured: false, reason: 'WHATSAPP_PHONE_NUMBER_ID is not configured.' };
  if (!token) return { configured: false, reason: 'WHATSAPP_TOKEN is not configured.' };
  if (!/^[a-z0-9_]+$/i.test(templateName)) return { configured: false, reason: 'WHATSAPP_TEMPLATE_NAME is invalid.' };
  return { configured: true, phoneNumberId, token, templateName, language };
}

function partnerTemplateText(value, fallback = 'Not supplied') {
  return (clean(value) || fallback).slice(0, 1024);
}

function buildPrintLabWhatsAppParameters(order, payload) {
  const pickup = payload.pickup || {};
  const partnerAddress = [
    payload.partner_address || pickup.address,
    payload.partner_landmark || pickup.landmark,
    payload.partner_locality || pickup.locality,
    payload.partner_city || pickup.city,
    payload.partner_state || pickup.state,
    payload.partner_pincode || pickup.pincode ? `PIN ${payload.partner_pincode || pickup.pincode}` : '',
  ].map(clean).filter(Boolean).join(', ');
  const collectorAddress = [
    payload.collector?.address, payload.collector?.landmark, payload.collector?.locality,
    payload.collector?.city, payload.collector?.state, payload.collector?.pincode,
  ].map(clean).filter(Boolean).join(', ');
  const dimensions = payload.package_dimensions_cm || {};
  return [
    partnerTemplateText(payload.order_reference || order?.merchant_order_ref || order?.id, 'Order reference unavailable'),
    partnerTemplateText(payload.photograph_title, 'Fine-Art Photograph'),
    partnerTemplateText(payload.size || `${dimensions.length || 0} × ${dimensions.breadth || 0} × ${dimensions.height || 0} cm`, 'Size not supplied'),
    partnerTemplateText(partnerAddress, 'Production pickup address not supplied'),
    partnerTemplateText(partnerAddress, 'Partner dispatch address not supplied'),
    partnerTemplateText(collectorAddress, 'Collector delivery address not supplied'),
    partnerTemplateText(payload.collector?.phone || order?.customer_phone, 'Collector phone not supplied'),
    partnerTemplateText([
      payload.partner_name,
      payload.partner_contact_name,
      `Phone ${payload.partner_phone || pickup.phone || 'not supplied'}`,
      `WhatsApp ${payload.partner_whatsapp || payload.partner_phone || 'not supplied'}`,
    ].filter(Boolean).join(' · '), 'Production partner contact not supplied'),
    partnerTemplateText([
      payload.partner_email,
      payload.partner_pickup_instructions,
    ].filter(Boolean).join(' · '), 'Partner email / pickup instructions not supplied'),
  ];
}

async function postPrintLabPartnerWhatsApp(to, order, payload) {
  const configuration = printLabWhatsAppConfiguration();
  if (!configuration.configured) throw new Error(configuration.reason);
  if (!to) throw new Error('The Host Vault production partner WhatsApp number is missing or invalid.');
  const bodyParameters = buildPrintLabWhatsAppParameters(order, payload);
  const response = await fetch(`https://graph.facebook.com/v21.0/${configuration.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${configuration.token}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: configuration.templateName,
        language: { code: configuration.language },
        components: [{ type: 'body', parameters: bodyParameters.map((text) => ({ type: 'text', text })) }],
      },
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error?.message || result?.message || `WhatsApp Cloud API returned HTTP ${response.status}.`);
  return result;
}

async function deliverPrintLabWhatsApp(supabase, dispatch, order, payload) {
  const recipient = normalisePartnerWhatsApp(payload.partner_whatsapp || payload.partner_phone || payload.pickup?.phone);
  const configuration = printLabWhatsAppConfiguration();
  if (!recipient || !configuration.configured) {
    const reason = !recipient
      ? 'Production partner WhatsApp number is not saved in the Host Vault.'
      : configuration.reason;
    await supabase.from('print_lab_dispatches').update({ whatsapp_status: 'not_configured', last_error: `WhatsApp: ${reason}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('id', dispatch.id);
    return { sent: false, reason };
  }
  if (!(await claimDispatch(supabase, dispatch.id, 'whatsapp'))) return { sent: false, alreadySent: true, reason: 'Production partner WhatsApp dispatch is already sent or processing.' };
  try {
    const result = await postPrintLabPartnerWhatsApp(recipient, order, payload);
    const messageId = result?.messages?.[0]?.id || null;
    const { error } = await supabase.from('print_lab_dispatches').update({
      whatsapp_status: 'sent', whatsapp_sent_at: new Date().toISOString(), whatsapp_message_id: messageId,
      last_error: null, updated_at: new Date().toISOString(),
    }).eq('id', dispatch.id);
    if (error) throw error;
    return { sent: true, whatsapp_message_id: messageId };
  } catch (error) {
    await supabase.from('print_lab_dispatches').update({ whatsapp_status: 'failed', last_error: `WhatsApp: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('id', dispatch.id);
    console.error('Photography production partner WhatsApp dispatch failed:', error.message);
    return { sent: false, reason: error.message };
  }
}

export async function sendPrintLabPartnerWhatsAppTest({ order, payload, partner }) {
  const recipient = normalisePartnerWhatsApp(partner?.whatsapp || partner?.phone);
  if (!recipient) return { sent: false, reason: 'Save a valid production partner WhatsApp number in the Host Vault.' };
  try {
    const testPayload = {
      ...payload,
      partner_name: partner.name,
      partner_contact_name: partner.contactName,
      partner_phone: partner.phone,
      partner_whatsapp: partner.whatsapp,
      partner_email: partner.email,
      partner_address: partner.address,
      partner_landmark: partner.landmark,
      partner_locality: partner.locality,
      partner_city: partner.city,
      partner_state: partner.state,
      partner_pincode: partner.pincode,
      partner_pickup_instructions: partner.pickupInstructions,
    };
    const result = await postPrintLabPartnerWhatsApp(recipient, order, testPayload);
    return { sent: true, whatsapp_message_id: result?.messages?.[0]?.id || null };
  } catch (error) {
    return { sent: false, reason: error.message || 'WhatsApp test dispatch failed.' };
  }
}

export async function sendHoneycombTestDispatchEmail({ supabase, to, warehouseAddress = '', pincode = '', grade = 3, partnerName = '', phone = '', city = '', state = '' }) {
  const recipient = clean(to);
  if (!recipient) throw new Error('Configure the relevant photography production partner email before sending a test.');
  const requestedGrade = Number(grade);
  const selectedGrade = Number.isInteger(requestedGrade) && requestedGrade >= 1 && requestedGrade <= 5 ? requestedGrade : 3;
  const gradeDetails = photographyGrade(selectedGrade);
  const testOrderId = 'ART-TEST-0001';
  const testSerial = 'ART-TEST-0001';
  const testFilename = 'COA_ART-TEST-0001.pdf';
  const testSize = selectedGrade === 5 ? '24 × 36 Inches' : gradeDetails.size;
  const testTotal = selectedGrade === 5 ? 1 : Number(gradeDetails.edition || 1);
  const testArtistName = 'Artiste™ Test Photographer';
  const testArtworkTitle = 'Artiste™ Production Dispatch Format Test';
  const now = new Date().toISOString();
  const testSubstrate = selectedGrade === 5
    ? '325 GSM German Hahnemühle Photo Rag Baryta · 3 mm Aluminum Dibond'
    : gradeDetails.substrate;
  const testFraming = selectedGrade === 5
    ? '325 GSM Photo Rag Baryta, 3 mm Aluminum Dibond 3D float-mounted in bespoke solid hardwood shadow box with Tru Vue Optium Museum Acrylic.'
    : gradeDetails.framing;

  // A sample certificate is generated in memory for every test. It never depends
  // on a previously issued COA or on a Supabase Storage object being present.
  const testPdf = await createTestCertificatePdf({
    serial: testSerial,
    artworkTitle: testArtworkTitle,
    artistName: testArtistName,
    gradeName: gradeDetails.name,
    grade: selectedGrade,
    size: testSize,
    substrate: testSubstrate,
    issuedAt: now,
  });

  let sampleArtwork = null;
  try {
    const { data: sampleArtworks, error: artworkError } = await supabase.from('paintings')
      .select('id,title,artist_name,high_res_storage_path,master_storage_paths')
      .eq('category', 'Photography').eq('is_approved', true).limit(30);
    if (artworkError) throw artworkError;
    sampleArtwork = (sampleArtworks || []).find((artwork) => artwork.high_res_storage_path || (Array.isArray(artwork.master_storage_paths) && artwork.master_storage_paths[0]))
      || (sampleArtworks || [])[0]
      || null;
  } catch (artworkLookupError) {
    console.warn('No approved sample artwork master was found for the test dispatch; using the public sample master:', artworkLookupError?.message || artworkLookupError);
  }

  const masterPath = normaliseArtistMasterPath(sampleArtwork?.high_res_storage_path || (Array.isArray(sampleArtwork?.master_storage_paths) ? sampleArtwork.master_storage_paths[0] : '') || '');
  const fallbackMasterUrl = 'https://artiste-theindianarthouse.vercel.app/sample-master-test.tif';
  let sampleMasterLink = fallbackMasterUrl;
  if (masterPath) {
    try {
      const { data: signedMaster, error: signedMasterError } = await supabase.storage.from('artist-masters')
        .createSignedUrl(masterPath, 7 * 24 * 60 * 60);
      if (!signedMasterError && signedMaster?.signedUrl) {
        sampleMasterLink = signedMaster.signedUrl;
      } else {
        console.warn('Sample master signed URL unavailable; using the public test master:', signedMasterError?.message || 'Signed URL unavailable');
      }
    } catch (masterSigningError) {
      console.warn('Sample master signing failed; using the public test master:', masterSigningError?.message || masterSigningError);
    }
  }

  let artworkAttachment = null;
  try {
    artworkAttachment = await fetchHighResolutionArtwork(sampleMasterLink, testSerial);
  } catch (attachmentError) {
    console.warn('Sample master attachment unavailable; keeping the direct master link in the email:', attachmentError?.message || attachmentError);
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
    coa_filename: testFilename,
    substrate: testSubstrate,
    framing: testFraming,
    frame_finish_name: selectedGrade === 5 ? 'Host-selected bespoke test finish' : '',
    frame_finish_color: selectedGrade === 5 ? 'Antique gold' : '',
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
      contact_name: clean(partnerName) || (selectedGrade === 5 ? 'Grade V Bespoke Vendor' : 'Photo Stop'),
      phone: clean(phone),
      landmark: '',
      locality: '',
      city: clean(city),
      state: clean(state),
      partner_type: selectedGrade === 5 ? 'grade_5_bespoke' : 'photo_stop',
    },
    partner_email: recipient,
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
    isTest: true,
    partnerName,
    partnerPhone: phone,
  });
  const attachments = [{ filename: testFilename, content: testPdf, contentType: 'application/pdf' }];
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
    coa_filename: testFilename,
    coa_generated_in_memory: true,
    original_master_link: sampleMasterLink,
    original_master_attached: Boolean(artworkAttachment),
    grade: selectedGrade,
  };
}

export async function sendPrintLabFulfilment(supabase, order, items) {
  const photographyItems = (Array.isArray(items) ? items : []).filter((item) => item?.print_lab_managed && item?.category === 'Photography');
  const { data: partnerSettings, error: partnerSettingsError } = await supabase.from('photography_global_settings')
    .select('*').eq('id', 1).maybeSingle();
  if (partnerSettingsError) throw partnerSettingsError;
  for (const item of photographyItems) {
    const payload = buildPayload(order, item);
    const partner = photographyPartnerForGrade(partnerSettings || {}, payload.grade);
    payload.partner_name = partner.name;
    payload.partner_contact_name = partner.contactName || partner.name;
    payload.partner_email = partner.email;
    payload.partner_phone = partner.phone;
    payload.partner_whatsapp = partner.whatsapp || partner.phone;
    payload.partner_address = partner.address;
    payload.partner_landmark = partner.landmark;
    payload.partner_locality = partner.locality;
    payload.partner_city = partner.city;
    payload.partner_state = partner.state;
    payload.partner_pincode = partner.pincode;
    payload.partner_pickup_instructions = partner.pickupInstructions;
    payload.pickup = {
      ...payload.pickup,
      address: partner.address,
      landmark: partner.landmark,
      locality: partner.locality,
      city: partner.city,
      state: partner.state,
      pincode: partner.pincode,
      location: [partner.city, partner.state].filter(Boolean).join(', '),
      contact_name: payload.partner_contact_name,
      phone: partner.phone,
      partner_type: partner.type,
    };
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
        deliverPrintLabWhatsApp(supabase, dispatch, order, payload),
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
