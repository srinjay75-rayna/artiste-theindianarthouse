import nodemailer from 'nodemailer';
import { generateAndStoreOrderCoa } from '@/lib/coaGenerator';
import { shiprocketRequest } from '@/lib/shiprocket';
import { buildReadyPickupToken } from '@/lib/packer-dispatch';
import { photographyGrade } from '@/lib/photography-pricing';
import { photographyPartnerForGrade } from '@/lib/photography-partners';
import { resolvePhotographyCoaMetadata, sanitisePhotographyFrameCatalogue } from '@/lib/photography-master-gradation';

const clean = (value) => String(value ?? '').trim();
const safeMoney = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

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

const PRODUCTION_SITE_ORIGIN = 'https://artiste-theindianarthouse.vercel.app';
const PRODUCTION_SITE_HOST = 'artiste-theindianarthouse.vercel.app';

function frameCatalogueCode(frameId, category = '') {
  const id = clean(frameId);
  if (!id) return '';
  const standard = id.match(/^standard[-_ ](?:finish[-_ ]?)?(\d+)$/i);
  if (standard) return `STANDARD FINISH ${String(Number(standard[1])).padStart(2, '0')}`;
  const floating = id.match(/^(?:canvas[-_ ]?float(?:ing)?|canvas[-_ ]?floating[-_ ]?finish)[-_ ]?(\d+)$/i);
  if (floating) return `CANVAS FLOATING FINISH ${String(Number(floating[1])).padStart(2, '0')}`;
  if (category === 'standard' && /^\d+$/.test(id)) return `STANDARD FINISH ${String(Number(id)).padStart(2, '0')}`;
  if (category === 'floating_canvas' && /^\d+$/.test(id)) return `CANVAS FLOATING FINISH ${String(Number(id)).padStart(2, '0')}`;
  return id.replace(/[_-]+/g, ' ').toUpperCase();
}

function resolveSelectedFrame(item, frameCatalogue) {
  const frameId = clean(item?.frame_finish_id);
  const category = clean(item?.frame_catalogue_category || item?.frame_finish_category)
    || (frameId.toLowerCase().startsWith('canvas') ? 'floating_canvas' : 'standard');
  const rows = category === 'floating_canvas'
    ? (frameCatalogue?.floating_canvas || [])
    : (frameCatalogue?.standard || []);
  const selected = rows.find((entry) => String(entry?.id || '') === frameId) || null;
  return {
    id: frameId,
    category,
    code: clean(item?.frame_finish_code) || frameCatalogueCode(frameId, category),
    name: clean(item?.frame_finish_name) || clean(selected?.name),
    imageUrl: clean(item?.frame_finish_image_url) || clean(selected?.image_url),
  };
}

function buildProductionDispatchReadyUrl(orderId, shipmentId, paidAt) {
  const token = buildReadyPickupToken(orderId, shipmentId, paidAt);
  const configured = clean(process.env.NEXT_PUBLIC_SITE_URL) || PRODUCTION_SITE_ORIGIN;
  let parsed;
  try {
    parsed = new URL(/^https?:\/\//i.test(configured) ? configured : `https://${configured}`);
  } catch {
    parsed = new URL(PRODUCTION_SITE_ORIGIN);
  }
  // Never send production partners to a Vercel preview deployment.
  if (parsed.hostname.endsWith('.vercel.app') && parsed.hostname !== PRODUCTION_SITE_HOST) {
    parsed = new URL(PRODUCTION_SITE_ORIGIN);
  }
  if (parsed.protocol !== 'https:') parsed = new URL(PRODUCTION_SITE_ORIGIN);
  const query = new URLSearchParams({
    orderId: String(orderId),
    shipmentId: String(shipmentId),
    token,
  });
  return `${parsed.origin}/dispatch/ready?${query.toString()}`;
}

async function fetchFrameReferenceAttachment(url, frameCode) {
  const source = clean(url);
  if (!source) return null;
  try {
    const parsed = new URL(source);
    if (parsed.protocol !== 'https:') return null;
    const response = await fetch(parsed.toString(), {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: { Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8' },
    });
    if (!response.ok) throw new Error(`Frame reference photo returned HTTP ${response.status}.`);
    const contentType = clean(response.headers.get('content-type')).split(';')[0].toLowerCase();
    if (!contentType.startsWith('image/')) throw new Error('The selected frame reference URL did not return an image.');
    const declaredSize = Number(response.headers.get('content-length') || 0);
    if (declaredSize > 8 * 1024 * 1024) throw new Error('The selected frame reference photo exceeds the 8 MB email attachment limit.');
    const content = Buffer.from(await response.arrayBuffer());
    if (!content.length || content.length > 8 * 1024 * 1024) throw new Error('The selected frame reference photo is empty or exceeds the 8 MB email attachment limit.');
    const safeCode = clean(frameCode).replace(/[^a-zA-Z0-9_-]+/g, '-') || 'SELECTED-FRAME';
    return {
      filename: `Frame-Reference-${safeCode}.jpg`,
      content,
      contentType,
      cid: 'artiste-selected-frame-reference',
      contentDisposition: 'inline',
    };
  } catch (error) {
    console.warn('Selected frame reference photo could not be attached; the saved Host Vault image URL remains in the email:', error?.message || error);
    return null;
  }
}

function presentationFormatLabel(item = {}) {
  const key = clean(item.photography_presentation_format);
  const labels = {
    only_print: 'Only Print',
    print_1_frame: 'Print + 1" Frame',
    margin_2_frame: '2" Margin + 1" Frame',
    gallery_wrap: 'Gallery Wrap',
    gallery_wrap_floating_frame: 'Gallery Wrap + Floating Frame',
  };
  if (key === 'floating_frame') return item.photography_substrate_key === 'grade_2_canvas' ? 'Gallery Wrap + Floating Frame' : 'Gallery Wrap';
  return labels[key] || clean(key) || 'Not recorded on the order';
}

function substratePaperLabel(payload = {}) {
  const labels = {
    grade_1: 'Canson® Edition Etching Rag 310 gsm',
    grade_2: 'Hahnemühle Photo Rag Ultra Smooth 305 gsm',
    grade_2_canvas: 'Hahnemühle Daguerre Canvas 400 gsm',
    grade_3: 'Hahnemühle Photo Rag 308 gsm',
    grade_4: 'Hahnemühle Photo Rag Baryta 315 gsm',
  };
  return labels[clean(payload.photography_substrate_key)] || clean(payload.substrate || payload.photography_material_label || 'Not recorded');
}

function printDimensionsInches(value) {
  const text = clean(value);
  if (!text) return 'Not recorded';
  const normalised = text.replace(/\s*[x×*]\s*/gi, ' × ').replace(/\s+/g, ' ').trim();
  if (/\b(in|inch|inches)\b|"/i.test(normalised)) return normalised.replace(/\b(inches?)\b/gi, 'in');
  if (/^\d+(?:\.\d+)?\s*×\s*\d+(?:\.\d+)?$/.test(normalised)) return `${normalised} in`;
  return normalised;
}

function exactPresentationConstruction(item) {
  if (item.photography_substrate_key) {
    const formats = { only_print:'Only Print', print_1_frame:'Print + 1" Frame', margin_2_frame:'2" Margin + 1" Frame', gallery_wrap:'Gallery Wrap', floating_frame:'Gallery Wrap', gallery_wrap_floating_frame:'Gallery Wrap + Floating Frame' };
    const defaults = {
      grade_1: 'Unframed archival sheet with 2-inch cotton handling border',
      grade_2: 'Grade II Photo Rag presentation; use the selected frame format recorded on the order',
      grade_2_canvas: '400 gsm Daguerre Canvas · Gallery Wrap presentation',
      grade_3: 'Grade III Photo Rag presentation; use the selected frame format recorded on the order',
      grade_4: '2-inch floating margin + deep L-profile floating frame',
    };
    const frame = [clean(item.frame_finish_name), clean(item.frame_finish_color)].filter(Boolean).join(' · ');
    return [clean(item.substrate_specs), formats[item.photography_presentation_format] || clean(item.photography_presentation_format) || defaults[item.photography_substrate_key], frame ? `Selected finish: ${frame}` : 'No frame finish selected'].filter(Boolean).join(' | ');
  }
  const grade = Number(item.edition_grade || 1);
  if (grade === 1) return 'Canson Edition Etching Rag 310 gsm archival sheet with 2-inch cotton handling border; unframed.';
  if (grade === 2) return `Hahnemühle Photo Rag Ultra Smooth 305 gsm print with 2-inch conservation margin and Standard Gallery Frame${item.frame_finish_name ? `; approved finish: ${item.frame_finish_name} (${item.frame_finish_color || 'colour not recorded'})` : ''}.`;
  if (grade === 3) return 'Hahnemühle Photo Rag 308 gsm fine-art print; use the selected Grade III presentation format.';
  if (grade === 4) return '315 GSM Photo Rag Baryta with 2-inch floating margin and deep L-profile floating frame (36 × 48 inches).';
  if (grade === 5) return `325 GSM Photo Rag Baryta, 3 mm Aluminum Dibond 3D float-mounted in bespoke solid hardwood shadow box with Tru Vue Optium Museum Acrylic; approved finish: ${item.frame_finish_name || 'Host-selected bespoke finish'} (${item.frame_finish_color || 'colour not recorded'}).`;
  return clean(item.framing_specs || 'Use the approved grade presentation specification attached to this order.');
}

function buildPayload(order, item, matrix) {
  const coaMetadata = resolvePhotographyCoaMetadata(item, matrix);
  const selectedFrame = resolveSelectedFrame(item, item.__hostFrameCatalogue || null);
  return {
    order_id: order.id,
    order_reference: order.merchant_order_ref || order.id,
    order_item_id: item.id,
    photograph_title: item.title || 'Fine-Art Photograph',
    capture_year: item.capture_year ?? null,
    high_resolution_image_url: '',
    high_resolution_storage_path: normaliseArtistMasterPath(item.high_res_storage_path || (Array.isArray(item.master_storage_paths) ? item.master_storage_paths[0] : '') || ''),
    grade: Number(coaMetadata.edition_grade || item.edition_grade || 1),
    grade_name: coaMetadata.edition_grade_name || item.edition_grade_name || '',
    photography_substrate_label: coaMetadata.photography_substrate_label || '',
    photography_material_label: coaMetadata.photography_material_label || '',
    size: item.edition_size || item.dimensions || '',
    // Match the COA generator's edition-number fallback when legacy order rows
    // have not persisted the number yet; the certificate itself defaults to 1.
    edition_number: Number(item.edition_number || 1),
    edition_total: Number(item.edition_total || item.edition_limit || photographyGrade(coaMetadata.edition_grade || item.edition_grade).edition || 0),
    coa_serial: item.coa_serial || item.certificate_id || '',
    substrate: coaMetadata.substrate_specs || item.substrate_specs || '',
    framing: exactPresentationConstruction({ ...item, ...coaMetadata }),
    frame_finish_id: selectedFrame.id,
    frame_finish_code: selectedFrame.code,
    frame_finish_name: selectedFrame.name,
    frame_finish_color: item.frame_finish_color || '',
    frame_finish_category: selectedFrame.category,
    frame_finish_image_url: selectedFrame.imageUrl,
    photography_substrate_key: coaMetadata.photography_substrate_key || item.photography_substrate_key || '',
    photography_presentation_format: item.photography_presentation_format || '',
    exact_presentation_construction: exactPresentationConstruction({ ...item, ...coaMetadata }),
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
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data, error } = await supabase.from('print_lab_dispatches')
    .update({ [`${channel}_status`]: 'sending', last_error: null, updated_at: new Date().toISOString() })
    .eq('id', id)
    .or(`${channel}_status.in.(pending,failed,not_configured),and(${channel}_status.eq.sending,updated_at.lt.${staleBefore})`)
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
    if (!shipment) return { attachment: null, awb: '', courierName: '', trackingUrl: '', shiprocketOrderId: '' };
    const awb = clean(shipment.awb_code || '');
    const shipmentDetails = { awb, courierName: clean(shipment.courier_name), trackingUrl: clean(shipment.tracking_url) || (awb ? `https://shiprocket.co/tracking/${encodeURIComponent(awb)}` : ''), shiprocketOrderId: clean(shipment.shiprocket_order_id), pickupDate: clean(shipment.pickup_scheduled_date) };
    if (!shipment.shiprocket_shipment_id) return { attachment: null, ...shipmentDetails };

    const result = await shiprocketRequest('/courier/generate/label', {
      method: 'POST',
      body: JSON.stringify({ shipment_id: [Number(shipment.shiprocket_shipment_id)] }),
    });
    const labelUrl = clean(
      result.label_url || result.response?.data?.label_url || result.data?.label_url ||
      result.label?.url || result.response?.label_url || ''
    );
    if (!labelUrl || !/^https:\/\//i.test(labelUrl)) return { attachment: null, ...shipmentDetails };
    const response = await fetch(labelUrl, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Shiprocket label download returned HTTP ${response.status}.`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error('Shiprocket label PDF was empty or too large.');
    return {
      attachment: { filename: `Shiprocket-Label-${clean(order.merchant_order_ref || order.id)}.pdf`, content: bytes, contentType: 'application/pdf' },
      ...shipmentDetails,
    };
  } catch (error) {
    console.warn('Shiprocket label could not be attached to Print Lab email:', error?.message || error);
    return { attachment: null, awb: '', courierName: '', trackingUrl: '', shiprocketOrderId: '' };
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
  const gradeName = clean(name);
  if (/^Grade\s+(I|II|III|IV|V)\b/i.test(gradeName)) return gradeName;
  const roman = ['', 'I', 'II', 'III', 'IV', 'V'][Number(grade)] || String(grade || '');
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

function buildPhotoStopDispatchEmail({ order, payload, serial, artworkAttachment, frameReferenceAttachment = null }) {
  const orderId = dispatchOrderId(order, serial);
  const collector = payload.collector || {};
  const editionNumber = Number(payload.edition_number || 0);
  const editionTotal = Number(payload.edition_total || 0);
  const editionText = editionNumber > 0
    ? `Edition ${editionNumber}${editionTotal > 0 ? ` of ${editionTotal}` : ''}`
    : 'Not yet assigned';
  const format = presentationFormatLabel(payload);
  const frameRequired = ['print_1_frame', 'margin_2_frame', 'gallery_wrap_floating_frame'].includes(clean(payload.photography_presentation_format))
    || (clean(payload.photography_presentation_format) === 'floating_frame' && payload.photography_substrate_key === 'grade_2_canvas');
  const frameCode = clean(payload.frame_finish_code) || frameCatalogueCode(payload.frame_finish_id, payload.frame_finish_category);
  const frameTitle = clean(payload.frame_finish_name);
  const frameCatalogueText = frameRequired
    ? [frameCode, frameTitle].filter(Boolean).join(' — ') || 'Selected frame catalogue entry not recorded'
    : (format === 'Only Print' ? 'Not Applicable — Unframed' : 'Not Applicable — Unframed');
  const printDimensions = printDimensionsInches(payload.size);
  const substrate = substratePaperLabel(payload);
  const masterUrl = clean(payload.high_resolution_image_url);
  const masterLinkIsHttps = /^https:\/\//i.test(masterUrl);
  const dateValue = order?.paid_at || order?.created_at || payload.created_at;
  const coaFilename = `COA_${orderId}.pdf`;
  const masterAttachmentStatus = artworkAttachment ? 'Attached to this email.' : 'Not attached because the source file was unavailable or exceeded the attachment limit; use the direct download link.';
  const frameReferenceText = frameReferenceAttachment
    ? `Attached as ${frameReferenceAttachment.filename} and embedded below.`
    : (clean(payload.frame_finish_image_url) ? `Reference image: ${clean(payload.frame_finish_image_url)}` : 'No frame reference photo is recorded for this selection.');
  const dispatchReadyUrl = clean(payload.dispatch_ready_url);

  const lines = [
    'ARTISTE™ — THE INDIAN ART HOUSE',
    'PHOTOSTOP · PRODUCTION WORK ORDER',
    '',
    'ORDER & EDITION SUMMARY',
    `Order ID: #${orderId}`,
    `Order Date & Time: ${formatDispatchTimestamp(dateValue)}`,
    'Turnaround Deadline: Ready for pickup within 72 hours of payment confirmation.',
    `Edition Grade: ${gradeLabelForDispatch(payload.grade, payload.grade_name)}`,
    `Artwork Title: ${clean(payload.photograph_title || 'Fine-Art Photograph')}`,
    `Artwork Capture Year: ${clean(payload.capture_year || 'Year not recorded')}`,
    `Artist Name: ${clean(payload.artist_name || 'Not recorded')}`,
    `Edition Number: ${editionText}`,
    `COA Serial: ${clean(serial || payload.coa_serial || 'Not recorded')}`,
    `Collector Name: ${clean(collector.name || 'Not recorded')}`,
    '',
    'PRINT & FRAME CATALOGUE SPECIFICATIONS',
    `Substrate / Paper: ${substrate}`,
    `Print Dimensions: ${printDimensions}`,
    `Presentation Format: ${format}`,
    `Selected Frame Catalogue: ${frameCatalogueText}`,
    `Selected Frame Reference Photo: ${frameReferenceText}`,
    `Master Print File: ${masterAttachmentStatus}`,
    `Direct High-Resolution Master Download: ${masterLinkIsHttps ? masterUrl : 'Not available — contact Artiste™ production support.'}`,
    '',
    'MANDATORY WHITE-GLOVE & BLIND PACKING PROTOCOL (GRADES I–IV)',
    `1. Print attached ${coaFilename} single-sided in A5 Portrait (148 × 210 mm) on 300–350 GSM archival cotton rag / warm ivory matte cardstock.`,
    '2. Affix one 38 mm ARTISTE™ metallic gold-foil seal dead-centre between the Artist signature (left) and Curatorial signatures (right).',
    '3. Enclose one sealed pair of lint-free white cotton art-handling gloves with the COA, and pack in damage-proof blind white-label transit packaging (zero vendor logos, lab labels, or invoices).',
  ];

  const subject = `PHOTOSTOP PRODUCTION ORDER #${orderId} — ${clean(payload.photograph_title || 'Fine-Art Photograph')} · ${gradeLabelForDispatch(payload.grade, payload.grade_name)}`;
  const frameImageHtml = frameReferenceAttachment
    ? `<section style="margin:20px 0"><h3 style="font-size:14px;color:#2F4239">Selected frame reference photo</h3><img src="cid:${escapeHtml(frameReferenceAttachment.cid)}" alt="Selected frame reference ${escapeHtml(frameCode)}" style="display:block;max-width:100%;width:480px;height:auto;border:1px solid #d8c9b2;border-radius:6px" /></section>`
    : (clean(payload.frame_finish_image_url) && /^https:\/\//i.test(clean(payload.frame_finish_image_url))
      ? `<p><a href="${escapeHtml(payload.frame_finish_image_url)}">Open selected frame reference photo</a></p>`
      : '');
  const masterLinkHtml = masterLinkIsHttps
    ? `<p><a href="${escapeHtml(masterUrl)}">Download original full-resolution master print file</a></p>`
    : '<p>Original master download link is not available.</p>';
  const dispatchAction = dispatchReadyUrl
    ? `<p style="margin:24px 0"><a href="${escapeHtml(dispatchReadyUrl)}" style="display:inline-block;background:#2F4239;color:#F7F2E7;padding:14px 22px;border-radius:999px;text-decoration:none;font-weight:700">Confirm Packed &amp; Schedule Courier Pickup</a></p>`
    : '';
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.65;color:#2B231D;max-width:720px"><h2 style="font-size:19px;color:#2F4239">ARTISTE™ — THE INDIAN ART HOUSE</h2><p style="font-weight:700;letter-spacing:.08em">PHOTOSTOP · PRODUCTION WORK ORDER</p><pre style="white-space:pre-wrap;font-family:Arial,sans-serif;font-size:13px;line-height:1.65">${escapeHtml(lines.join('\n'))}</pre>${frameImageHtml}${masterLinkHtml}${dispatchAction}</div>`;
  return { subject, text: lines.join('\n'), html, coaFilename };
}

async function deliverPrintLabEmail(supabase, dispatch, certificate, order, payload, coaBytes, serial, label, artworkAttachment, frameReferenceAttachment = null) {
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
    const shipmentId = clean(payload.shipment_details?.shipmentId);
    if (shipmentId) {
      const { data: productionState, error: productionStateError } = await supabase.rpc('claim_artiste_photo_order_production', { p_order_id: order.id, p_shipment_id: shipmentId });
      if (productionStateError) throw new Error(`Could not safely mark photography as in production: ${productionStateError.message}`);
      if (['cancelled', 'not_paid', 'not_found'].includes(productionState)) throw new Error('This photography order is no longer eligible for production dispatch.');
    }
    const isPhotoStopGrade = Number(payload.grade) >= 1 && Number(payload.grade) <= 4;
    let emailContent;
    if (isPhotoStopGrade) {
      emailContent = buildPhotoStopDispatchEmail({ order, payload, serial, artworkAttachment, frameReferenceAttachment });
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
        'Shiprocket pickup target: next eligible business day after pack confirmation, and strictly within 72 hours of payment confirmation.',
        `Shiprocket pickup location: ${payload.pickup.location}`,
        `Production partner pickup address: ${[payload.pickup.address, payload.pickup.landmark, payload.pickup.locality, payload.pickup.city, payload.pickup.state].filter(Boolean).join(', ')} — ${payload.pickup.pincode}`,
        `Production partner pickup contact: ${payload.pickup.contact_name} · ${payload.pickup.phone}`,
        `Shiprocket AWB: ${label.awb || 'Not yet assigned'}`,
        `Shiprocket label: ${label.attachment ? 'Attached PDF' : 'Not available yet; use the shipment/AWB record in Shiprocket.'}`,
        'COA PRINT & PACKING INSTRUCTIONS:',
        '1. Print the attached A5 Certificate of Authenticity PDF on 300–350 GSM archival cotton rag or acid-free warm ivory matte cardstock.',
        '2. Affix one pre-stocked 38 mm Artiste™ metallic gold-foil seal dead-centre between the left Artist and right Curatorial signatures.',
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

    const attachments = [{ filename: emailContent.coaFilename, content: coaBytes, contentType: 'application/pdf' }];
    if (label.attachment) attachments.push(label.attachment);
    if (artworkAttachment) attachments.push(artworkAttachment);
    if (frameReferenceAttachment) attachments.push(frameReferenceAttachment);
    const transport = smtpTransport();
    await transport.sendMail({
      from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
      replyTo: process.env.SMTP_USER,
      to: recipient,
      subject: emailContent.subject,
      text: emailContent.text,
      ...(emailContent.html ? { html: emailContent.html } : {}),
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
      from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
      replyTo: process.env.SMTP_USER,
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

/**
 * Deprecated legacy test dispatch disabled intentionally. It used a separate
 * Grade I–V catalogue and a static sample COA, which could disagree with the
 * selected artwork, artist, substrate and saved signature. Host tests must use
 * /api/owner/honeycomb-dispatch-test, which binds those records explicitly.
 */
export async function sendHoneycombTestDispatchEmail() {
  throw new Error('The legacy Photo Stop test-dispatch helper is disabled because it could attach a COA unrelated to the selected artwork. Use Host Vault → Fine-Art Photography → TEST SELECTED PHOTO & COA.');
}

export async function sendPrintLabFulfilment(supabase, order, items, options = {}) {
  const forceResend = options?.forceResend === true;
  const itemResults = [];
  const photographyItems = (Array.isArray(items) ? items : []).filter((item) => {
    const category = String(item?.category || '').trim().toLowerCase();
    const medium = String(item?.medium || '').trim().toLowerCase();
    return Boolean(item?.print_lab_managed)
      || category.includes('photography')
      || medium.includes('photography')
      || Number(item?.edition_grade || 0) >= 1;
  });

  if (!photographyItems.length) {
    return { dispatchCount: 0, forceResend, sentCount: 0, failedCount: 0, sent: true, results: [] };
  }

  const { data: partnerSettings, error: partnerSettingsError } = await supabase.from('photography_global_settings')
    .select('*').eq('id', 1).maybeSingle();
  if (partnerSettingsError) throw partnerSettingsError;
  const frameCatalogue = sanitisePhotographyFrameCatalogue(partnerSettings?.photography_frame_catalogue);
  const { data: orderShipments, error: shipmentRowsError } = await supabase.from('order_shipments')
    .select('*').eq('order_id', order.id).order('group_index', { ascending: true });
  if (shipmentRowsError) throw shipmentRowsError;

  for (const item of photographyItems) {
    let dispatchId = '';
    try {
      if (!item.artist_id) throw new Error(`Photography order item “${item.title || item.id}” has no saved Artist ID; COA and production email were not sent.`);
      const { data: linkedArtist, error: linkedArtistError } = await supabase.from('artists')
        .select('id,artist_name,creator_role,signature_storage_path')
        .eq('id', item.artist_id)
        .maybeSingle();
      if (linkedArtistError) throw linkedArtistError;
      if (!linkedArtist || linkedArtist.creator_role !== 'Photographer' || !clean(linkedArtist.artist_name)) {
        throw new Error(`The exact Photographer linked to “${item.title || item.id}” could not be verified. No COA or production email was sent.`);
      }

      const masterMatrix = partnerSettings?.photography_master_gradation_matrix;
      const canonicalMetadata = resolvePhotographyCoaMetadata(item, masterMatrix);
      const selectedFrame = resolveSelectedFrame(item, frameCatalogue);
      const canonicalItem = {
        ...item,
        ...canonicalMetadata,
        artist_name: linkedArtist.artist_name,
        frame_finish_id: item.frame_finish_id || selectedFrame.id,
        frame_finish_code: selectedFrame.code,
        frame_catalogue_category: item.frame_catalogue_category || item.frame_finish_category || selectedFrame.category,
        frame_finish_name: item.frame_finish_name || selectedFrame.name,
        frame_finish_image_url: item.frame_finish_image_url || selectedFrame.imageUrl,
      };
      Object.defineProperty(canonicalItem, '__hostFrameCatalogue', { value: frameCatalogue, enumerable: false });
      const payload = buildPayload(order, canonicalItem, masterMatrix);
      const itemShipment = (orderShipments || []).find((row) => Array.isArray(row.items) && row.items.some((entry) => String(entry.id) === String(item.id)));
      if (itemShipment?.id) {
        payload.shipment_details = { shipmentId: itemShipment.id };
        try { payload.dispatch_ready_url = buildProductionDispatchReadyUrl(order.id, itemShipment.id, order.paid_at || order.created_at); }
        catch (linkError) { console.warn('Could not create signed PhotoStop dispatch link:', linkError.message); }
        payload.shipment_details = {
          shipmentId: itemShipment.id,
          courierName: clean(itemShipment.courier_name),
          awb: clean(itemShipment.awb_code),
          trackingUrl: clean(itemShipment.tracking_url),
          shiprocketOrderId: clean(itemShipment.shiprocket_order_id),
          pickupDate: clean(itemShipment.pickup_scheduled_date),
        };
      }

      const partner = photographyPartnerForGrade(partnerSettings || {}, payload.grade);
      payload.partner_name = partner.name;
      payload.partner_contact_name = partner.contactName || partner.name;
      payload.partner_email = partner.email || (Number(payload.grade) >= 1 && Number(payload.grade) <= 4 ? (clean(process.env.PHOTOSTOP_EMAIL) || 'sreekumar@honeycombindia.net') : '');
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

           const fallbackArtworkUrl = clean(
        item.high_res_image_url ||
        (Array.isArray(item.gallery_images) && item.gallery_images[0]) ||
        item.image_url ||
        ''
      );
      if (payload.high_resolution_storage_path) {
        const masterBucket = 'artist-masters';
        const { data: masterLink } = await supabase.storage.from(masterBucket)
          .createSignedUrl(payload.high_resolution_storage_path, 7 * 24 * 60 * 60);
        payload.high_resolution_image_url = clean(masterLink?.signedUrl) || fallbackArtworkUrl;
      } else {
        payload.high_resolution_image_url = fallbackArtworkUrl;
      }


      const dispatch = await ensureDispatch(supabase, order, item, payload);
      if (!dispatch) throw new Error('No Print Lab dispatch record could be created or loaded.');
      dispatchId = dispatch.id;
      if (forceResend) {
        const { error: resetDispatchError } = await supabase.from('print_lab_dispatches').update({
          email_status: 'pending', email_sent_at: null, last_error: null, updated_at: new Date().toISOString(),
        }).eq('id', dispatch.id);
        if (resetDispatchError) throw new Error(`Could not release the existing Print Lab email for forced resend: ${resetDispatchError.message}`);
      }

      const { certificate, bytes } = await generateAndStoreOrderCoa(supabase, order, canonicalItem, masterMatrix);
      if (forceResend) {
        const { error: resetCertificateError } = await supabase.from('certificates').update({
          print_lab_email_status: 'pending', print_lab_email_sent_at: null,
          collector_email_status: 'pending', collector_email_sent_at: null,
          last_error: null, updated_at: new Date().toISOString(),
        }).eq('id', certificate.id);
        if (resetCertificateError) throw new Error(`Could not release the existing COA email for forced resend: ${resetCertificateError.message}`);
      }
      const { data: coaLink } = await supabase.storage.from('coa-assets').createSignedUrl(certificate.storage_path, 7 * 24 * 60 * 60);
      payload.coa_pdf_url = coaLink?.signedUrl || '';
      const label = await loadShiprocketLabel(supabase, order, payload.pickup.pincode);
      payload.shipment_details = {
        shipmentId: itemShipment?.id || '',
        awb: label.awb || '',
        courierName: label.courierName || '',
        trackingUrl: label.trackingUrl || '',
        shiprocketOrderId: label.shiprocketOrderId || '',
        pickupDate: label.pickupDate || '',
      };
      const { error: payloadUpdateError } = await supabase.from('print_lab_dispatches')
        .update({ payload, updated_at: new Date().toISOString() }).eq('id', dispatch.id);
      if (payloadUpdateError) throw payloadUpdateError;

      const artworkAttachment = await fetchHighResolutionArtwork(payload.high_resolution_image_url, certificate.serial_no || payload.coa_serial);
      const frameRequired = ['print_1_frame', 'margin_2_frame', 'gallery_wrap_floating_frame'].includes(clean(payload.photography_presentation_format))
        || (clean(payload.photography_presentation_format) === 'floating_frame' && payload.photography_substrate_key === 'grade_2_canvas');
      const frameReferenceAttachment = frameRequired
        ? await fetchFrameReferenceAttachment(payload.frame_finish_image_url, payload.frame_finish_code || frameCatalogueCode(payload.frame_finish_id, payload.frame_finish_category))
        : null;
      await Promise.allSettled([
        deliverPrintLabEmail(supabase, dispatch, certificate, order, payload, bytes, certificate.serial_no || payload.coa_serial, label, artworkAttachment, frameReferenceAttachment),
        deliverCollectorEmail(supabase, certificate, order, payload, bytes, certificate.serial_no || payload.coa_serial),
        deliverWebhook(supabase, dispatch, { ...payload, coa_storage_path: certificate.storage_path, coa_serial: certificate.serial_no || payload.coa_serial, shiprocket_awb: label.awb || '', shiprocket_tracking_url: label.trackingUrl || '' }),
      ]);

      const { data: dispatchState, error: dispatchStateError } = await supabase.from('print_lab_dispatches')
        .select('id,email_status,email_sent_at,last_error').eq('id', dispatch.id).maybeSingle();
      const { data: certificateState, error: certificateStateError } = await supabase.from('certificates')
        .select('collector_email_status,collector_email_sent_at,print_lab_email_status,print_lab_email_sent_at,last_error')
        .eq('id', certificate.id).maybeSingle();
      if (dispatchStateError) throw dispatchStateError;
      if (certificateStateError) throw certificateStateError;
      const emailStatus = clean(dispatchState?.email_status || 'unknown');
      itemResults.push({
        orderItemId: item.id,
        title: clean(item.title),
        dispatchId: dispatch.id,
        emailStatus,
        collectorEmailStatus: clean(certificateState?.collector_email_status || 'unknown'),
        sent: emailStatus === 'sent',
        status: emailStatus,
        error: emailStatus === 'sent' ? null : clean(dispatchState?.last_error || certificateState?.last_error || 'Print Lab email was not confirmed as sent.'),
      });
    } catch (error) {
      console.error('Could not prepare Photography COA / Print Lab dispatch:', error?.message || error);
      try {
        await supabase.from('print_lab_dispatches').update({ email_status: 'failed', last_error: `COA / dispatch: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() })
          .eq('order_id', order.id).eq('order_item_id', item.id).neq('email_status', 'sent');
      } catch {}
      itemResults.push({ orderItemId: item.id, title: clean(item.title), dispatchId, status: 'failed', sent: false, error: error?.message || String(error) });
    }
  }

  const sentCount = itemResults.filter((entry) => entry.sent === true).length;
  const failedCount = itemResults.filter((entry) => entry.sent !== true).length;
  return { dispatchCount: photographyItems.length, forceResend, sentCount, failedCount, sent: failedCount === 0, results: itemResults };
}
