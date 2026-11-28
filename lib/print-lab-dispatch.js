import nodemailer from 'nodemailer';
import { generateAndStoreOrderCoa } from '@/lib/coaGenerator';
import { shiprocketRequest } from '@/lib/shiprocket';

const clean = (value) => String(value ?? '').trim();
const safeMoney = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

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

function buildPayload(order, item) {
  return {
    order_id: order.id,
    order_reference: order.merchant_order_ref || order.id,
    order_item_id: item.id,
    photograph_title: item.title || 'Fine-Art Photograph',
    high_resolution_image_url: item.high_res_image_url || item.image_url || '',
    grade: Number(item.edition_grade || 1),
    grade_name: item.edition_grade_name || '',
    size: item.edition_size || item.dimensions || '',
    edition_number: Number(item.edition_number || 0),
    edition_total: Number(item.edition_total || item.edition_limit || 0),
    coa_serial: item.coa_serial || item.certificate_id || '',
    substrate: item.substrate_specs || '',
    framing: item.framing_specs || '',
    package_dimensions_cm: {
      length: Number(item.length_cm || 0),
      breadth: Number(item.breadth_cm || 0),
      height: Number(item.height_cm || 0),
      weight_kg: Number(item.weight_kg || 0),
    },
    artist_name: item.artist_name || '',
    artist_id: item.artist_id || null,
    photographer_fee: Number(item.photography_artist_fee ?? item.artist_payout ?? 0),
    print_lab_cost: Number(item.photography_lab_cost || 0),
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
      pincode: process.env.PRINT_LAB_PICKUP_PIN || '',
      location: process.env.PRINT_LAB_PICKUP_LOCATION || 'Primary',
      address: process.env.PRINT_LAB_PICKUP_ADDRESS || '',
      contact_name: process.env.PRINT_LAB_PICKUP_CONTACT || 'Artiste Print Lab',
      phone: process.env.PRINT_LAB_PICKUP_PHONE || '',
      landmark: process.env.PRINT_LAB_PICKUP_LANDMARK || '',
      locality: process.env.PRINT_LAB_PICKUP_LOCALITY || '',
      city: process.env.PRINT_LAB_PICKUP_CITY || '',
      state: process.env.PRINT_LAB_PICKUP_STATE || '',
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

async function loadShiprocketLabel(supabase, order) {
  try {
    const { data: rows, error } = await supabase.from('order_shipments').select('*').eq('order_id', order.id).order('group_index', { ascending: true });
    if (error) throw error;
    const labPin = clean(process.env.PRINT_LAB_PICKUP_PIN);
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

async function deliverPrintLabEmail(supabase, dispatch, certificate, order, payload, coaBytes, serial, label, artworkAttachment) {
  const recipient = clean(process.env.PRINT_LAB_EMAIL);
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
    const lines = [
      'NATURE WORKS INDIA — ARTISTE PRINT LAB PRODUCTION ORDER',
      `Order: ${payload.order_reference}`,
      `Order item: ${payload.order_item_id}`,
      `Photograph: ${payload.photograph_title}`,
      `High-resolution artwork file: ${payload.high_resolution_image_url}`,
      `High-resolution file attachment: ${artworkAttachment ? 'Attached' : 'Not attached; use the source URL above.'}`, 
      `Grade: ${payload.grade} — ${payload.grade_name}`,
      `Print size: ${payload.size}`,
      `Artwork / parcel dimensions: ${payload.package_dimensions_cm.length} × ${payload.package_dimensions_cm.breadth} × ${payload.package_dimensions_cm.height} cm; ${payload.package_dimensions_cm.weight_kg} kg`,
      `Edition: #${payload.edition_number} of ${payload.edition_total}`,
      `COA serial: ${serial}`,
      `Substrate: ${payload.substrate}`,
      `Framing: ${payload.framing}`,
      `Photographer payout (100% of recorded grade fee): ${safeMoney(payload.photographer_fee)}`,
      `Collector: ${payload.collector.name}`,
      `Collector phone: ${payload.collector.phone}`,
      `Collector email: ${payload.collector.email}`,
      `Delivery address: ${[payload.collector.address, payload.collector.landmark, payload.collector.locality, payload.collector.city, payload.collector.state].filter(Boolean).join(', ')} — ${payload.collector.pincode}`,
      `Shiprocket pickup PIN: ${payload.pickup.pincode}`,
      `Shiprocket pickup location: ${payload.pickup.location}`,
      `Print Lab pickup address: ${[payload.pickup.address, payload.pickup.landmark, payload.pickup.locality, payload.pickup.city, payload.pickup.state].filter(Boolean).join(', ')} — ${payload.pickup.pincode}`,
      `Print Lab pickup contact: ${payload.pickup.contact_name} · ${payload.pickup.phone}`,
      `Shiprocket AWB: ${label.awb || 'Not yet assigned'}`,
      `Shiprocket label: ${label.attachment ? 'Attached PDF' : 'Not available yet; use the shipment/AWB record in Shiprocket.'}`,
      'COA PRINT & PACKING INSTRUCTIONS:',
      '1. Print the attached A5 Certificate of Authenticity PDF on 300–350 GSM warm ivory cardstock.',
      '2. Apply exactly one physical 30 mm metallic gold-foil sticker in the intentionally blank centre seal zone.',
      '3. Pack the certificate with clean cotton gloves; do not cover or alter the printed artist signature.',
      '4. Match the COA serial number exactly on the reverse of the certificate / serial plaque.',
      '5. Keep the COA protected and include it with the corresponding framed / finished photograph.',
      'Shiprocket pickup is scheduled directly from the configured Print Lab pickup location, with the established 72-hour post-payment buffer.',
    ];
    const attachments = [{ filename: `COA-${serial}.pdf`, content: coaBytes, contentType: 'application/pdf' }];
    if (label.attachment) attachments.push(label.attachment);
    if (artworkAttachment) attachments.push(artworkAttachment);
    const transport = smtpTransport();
    await transport.sendMail({
      from: process.env.SMTP_FROM || `Artiste <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: `Artiste Print Lab · Nature Works India · ${payload.order_reference} · ${payload.photograph_title}`,
      text: lines.join('\n'),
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
      'Thank you for acquiring a Fine-Art Photography edition from Artiste — The Indian Art House.',
      `Order: ${payload.order_reference}`,
      'Payment status: Confirmed',
      `Order total paid: ${safeMoney(order.total_amount ?? (Number(order.amount_paise || 0) / 100))}`,
      `Artwork: ${payload.photograph_title}`,
      `Artist: ${payload.artist_name}`,
      `Collector grade: Grade ${payload.grade} — ${payload.grade_name}`,
      `Size: ${payload.size}`,
      `Edition: #${payload.edition_number} of ${payload.edition_total}`,
      `Certificate serial: ${serial}`,
      `Archival substrate: ${payload.substrate}`,
      `Delivery address: ${[payload.collector.address, payload.collector.landmark, payload.collector.locality, payload.collector.city, payload.collector.state].filter(Boolean).join(', ')} — ${payload.collector.pincode}`,
      '',
      'Your A5 Certificate of Authenticity is attached as a PDF. Please retain it with the artwork as part of its permanent provenance dossier.',
      'Your work is being prepared by our specialist Print Lab. Dispatch follows the established production and 72-hour pickup buffer.',
      '',
      'With regards,',
      'Artiste · The Indian Art House',
    ];
    await transport.sendMail({
      from: process.env.SMTP_FROM || `Artiste <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: `Your Artiste Certificate of Authenticity · ${payload.photograph_title} · ${serial}`,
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

export async function sendPrintLabFulfilment(supabase, order, items) {
  const photographyItems = (Array.isArray(items) ? items : []).filter((item) => item?.print_lab_managed && item?.category === 'Photography');
  for (const item of photographyItems) {
    const payload = buildPayload(order, item);
    try {
      const dispatch = await ensureDispatch(supabase, order, item, payload);
      if (!dispatch) continue;
      const { certificate, bytes } = await generateAndStoreOrderCoa(supabase, order, item);
      const label = await loadShiprocketLabel(supabase, order);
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
