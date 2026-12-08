import 'server-only';
import nodemailer from 'nodemailer';
import { toIndianPhone91 } from '@/lib/india-address';

const safe = (value) => String(value ?? '').trim();
const escapeHtml = (value) => safe(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\"', '&quot;').replaceAll("'", '&#39;');
const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));

function normaliseWhatsApp(value) {
  return toIndianPhone91(value);
}

function makeTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP is not configured for customer order confirmations.');
  }
  return nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465,
    tls: { minVersion: 'TLSv1.2' }, auth: { user, pass },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
  });
}

async function ensureNotificationRow(supabase, orderId) {
  const { error } = await supabase.from('order_customer_notifications').upsert(
    { order_id: orderId }, { onConflict: 'order_id', ignoreDuplicates: true },
  );
  if (error) throw error;
}

async function claimChannel(supabase, orderId, channel) {
  const sentField = `${channel}_sent_at`;
  const { data, error } = await supabase.from('order_customer_notifications')
    .update({ [`${channel}_status`]: 'sending', updated_at: new Date().toISOString() })
    .eq('order_id', orderId)
    .in(`${channel}_status`, ['pending', 'failed', 'not_configured'])
    .is(sentField, null)
    .select(`id,${channel}_status,${sentField}`)
    .maybeSingle();
  if (error) throw error;
  return data;
}

function pickupSummary(shipments = []) {
  const selected = shipments.filter((shipment) => Number(shipment.courier_id) === -102 || shipment.shipment_status === 'Studio pickup selected' || shipment.shipment_status === 'Studio collection completed');
  if (!selected.length) return '';
  return selected.map((shipment, index) => {
    const address = [shipment.pickup_address, shipment.pickup_landmark, shipment.pickup_locality, shipment.pickup_city, shipment.pickup_state, shipment.pickup_pincode].map(safe).filter(Boolean).join(', ');
    return [
      `Collection point${selected.length > 1 ? ` ${index + 1}` : ''}: ${address || 'Please contact the studio for the exact address.'}`,
      `Artist / studio contact: ${safe(shipment.pickup_contact_name) || 'Artiste™ Studio'} · ${safe(shipment.pickup_phone) || 'Contact not supplied'}`,
      `Collection instructions: ${safe(shipment.pickup_instructions) || 'Please contact the studio to agree a collection appointment.'}`,
    ].join('\n');
  }).join('\n\n');
}

function confirmationContent(order, shipments) {
  const items = Array.isArray(order.items) ? order.items : [];
  const artworkTitles = items.map((item) => safe(item.title)).filter(Boolean);
  const hasFineArtPhotography = items.some((item) => String(item.category || '').toLowerCase() === 'photography' && item.print_lab_managed !== false);
  const handlingNote = hasFineArtPhotography
    ? 'Fine-Art Photography editions include their grade-specific Certificate of Authenticity and white cotton art-handling gloves SOP. Original Paintings are supplied as signed original works and do not include a photography COA.'
    : 'Original Paintings are supplied as signed original works. Photography Certificates of Authenticity are not issued for paintings.';
  const pickupShipments = shipments.filter((shipment) => Number(shipment.courier_id) === -102 || shipment.shipment_status === 'Studio pickup selected' || shipment.shipment_status === 'Studio collection completed');
  const pickup = pickupSummary(shipments);
  const hasStandardDelivery = shipments.some((shipment) => !pickupShipments.includes(shipment));
  const deliveryMode = pickup
    ? (hasStandardDelivery ? 'Mixed courier delivery and complimentary Studio / Center Collection' : 'Complimentary Studio / Center Collection')
    : (safe(order.courier_name) || 'Delivery');
  const ref = safe(order.merchant_order_ref || order.id);
  const customerName = safe(order.customer_name || order.buyer_name) || 'Collector';
  const lines = [
    `Dear ${customerName},`,
    '',
    'Your payment has been verified and your order is confirmed.',
    '',
    `Order reference: ${ref}`,
    `Artwork: ${artworkTitles.join(' · ') || safe(order.painting_title) || 'Artiste™ artwork'}`,
    `Order total: ${money(order.total_amount ?? Number(order.amount_paise || 0) / 100)}`,
    `Collection / delivery: ${deliveryMode}`,
  ];
  if (pickup) lines.push('', 'PRIVATE STUDIO / CENTRE COLLECTION DETAILS', pickup);
  lines.push('', handlingNote, 'Please retain this confirmation for your records.', '', 'With regards,', 'Artiste™', 'THE INDIAN ART HOUSE');
  return {
    ref, customerName, artworkTitles, pickup, deliveryMode,
    total: money(order.total_amount ?? Number(order.amount_paise || 0) / 100),
    html: `<div style="max-width:620px;margin:0 auto;padding:32px 24px;background:#ECE2D0;color:#2F4239;font-family:Georgia,serif"><p style="letter-spacing:.18em;text-transform:uppercase;font:700 11px Arial,sans-serif">Artiste™<br>THE INDIAN ART HOUSE</p><h1 style="font-size:30px;font-weight:400">Your order is confirmed</h1><p>Dear ${escapeHtml(customerName)},</p><p>Your payment has been verified and your collection is reserved.</p><div style="padding:18px;background:#fffdf8;border:1px solid #D5C5AA"><p><b>Order reference</b><br>${escapeHtml(ref)}</p><p><b>Artwork</b><br>${escapeHtml(artworkTitles.join(' · ') || safe(order.painting_title) || 'Artiste™ artwork')}</p><p><b>Order total</b><br>${escapeHtml(money(order.total_amount ?? Number(order.amount_paise || 0) / 100))}</p><p><b>Collection / delivery</b><br>${escapeHtml(deliveryMode)}</p>${pickup ? `<hr style="border:0;border-top:1px solid #D5C5AA"><p style="font:700 11px Arial,sans-serif;letter-spacing:.14em">PRIVATE STUDIO / CENTRE COLLECTION DETAILS</p><p style="white-space:pre-line">${escapeHtml(pickup)}</p>` : ''}</div><p style="font:13px/1.7 Arial,sans-serif">${escapeHtml(handlingNote)} Please retain this confirmation for your records.</p><p>With regards,<br><b>Artiste™</b><br>THE INDIAN ART HOUSE</p></div>`,
    subject: `Your Artiste™ order is confirmed · ${ref}`,
    text: lines.join('\n'),
    whatsapp: [
      `Artiste™\nTHE INDIAN ART HOUSE`,
      `Your order ${ref} is confirmed.`,
      `Artwork: ${artworkTitles.join(' · ') || safe(order.painting_title) || 'Artiste™ artwork'}`,
      `Order total: ${money(order.total_amount ?? Number(order.amount_paise || 0) / 100)}`,
      `Collection / delivery: ${deliveryMode}`,
      ...(pickup ? ['', 'PRIVATE COLLECTION DETAILS', pickup] : []),
      'Thank you for collecting with Artiste™.',
    ].join('\n'),
  };
}

function whatsappConfiguration() {
  const phoneNumberId = safe(process.env.WHATSAPP_PHONE_NUMBER_ID);
  const token = safe(process.env.WHATSAPP_TOKEN);
  const templateName = safe(process.env.WHATSAPP_CUSTOMER_ORDER_TEMPLATE_NAME) || 'artiste_order_confirmation';
  const language = safe(process.env.WHATSAPP_CUSTOMER_ORDER_TEMPLATE_LANGUAGE) || 'en';
  if (!/^\d+$/.test(phoneNumberId)) return { configured: false, reason: 'WHATSAPP_PHONE_NUMBER_ID is not configured.' };
  if (!token) return { configured: false, reason: 'WHATSAPP_TOKEN is not configured.' };
  if (!/^[a-z0-9_]+$/i.test(templateName)) return { configured: false, reason: 'WHATSAPP_CUSTOMER_ORDER_TEMPLATE_NAME is invalid.' };
  if (!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)) return { configured: false, reason: 'WHATSAPP_CUSTOMER_ORDER_TEMPLATE_LANGUAGE is invalid.' };
  return { configured: true, phoneNumberId, token, templateName, language };
}

function templateValue(value) { return (safe(value) || 'Not applicable').slice(0, 1024); }

async function sendWhatsApp(to, content) {
  const config = whatsappConfiguration();
  if (!config.configured) throw new Error(config.reason);
  if (!to) throw new Error('Customer WhatsApp number is missing or invalid.');
  const parameters = [
    templateValue(content.ref),
    templateValue(content.customerName),
    templateValue(content.artworkTitles.join(' · ')),
    templateValue(content.total),
    templateValue(content.deliveryMode),
    templateValue(content.pickup || 'Not applicable — standard delivery.'),
  ];
  const response = await fetch(`https://graph.facebook.com/v21.0/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.token}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to, type: 'template',
      template: {
        name: config.templateName,
        language: { code: config.language },
        components: [{ type: 'body', parameters: parameters.map((text) => ({ type: 'text', text })) }],
      },
    }),
    cache: 'no-store', signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error?.message || `WhatsApp Cloud API returned HTTP ${response.status}.`);
  return data;
}

async function sendCustomerEmail(supabase, order, content) {
  const recipient = safe(order.customer_email || order.buyer_email).toLowerCase();
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    await supabase.from('order_customer_notifications').update({ email_status: 'not_configured', updated_at: new Date().toISOString() }).eq('order_id', order.id);
    return { sent: false, reason: 'A valid customer email address is not saved on the order.' };
  }
  const claim = await claimChannel(supabase, order.id, 'email');
  if (!claim) return { sent: false, alreadySent: true, reason: 'Customer confirmation email was already sent or is currently processing.' };
  try {
    const transport = makeTransport();
    await transport.sendMail({
      from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    const { error } = await supabase.from('order_customer_notifications').update({ email_status: 'sent', email_sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('order_id', order.id);
    if (error) throw error;
    return { sent: true };
  } catch (error) {
    await supabase.from('order_customer_notifications').update({ email_status: 'failed', last_error: `Email: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('order_id', order.id);
    return { sent: false, reason: error.message };
  }
}

async function sendCustomerWhatsApp(supabase, order, content) {
  const to = normaliseWhatsApp(order.customer_phone || order.buyer_phone);
  const config = whatsappConfiguration();
  if (!to || !config.configured) {
    const reason = !to ? 'Customer WhatsApp number is missing or invalid.' : config.reason;
    await supabase.from('order_customer_notifications').update({ whatsapp_status: 'not_configured', last_error: reason, updated_at: new Date().toISOString() }).eq('order_id', order.id);
    return { sent: false, reason };
  }
  const claim = await claimChannel(supabase, order.id, 'whatsapp');
  if (!claim) return { sent: false, alreadySent: true, reason: 'Customer WhatsApp confirmation was already sent or is currently processing.' };
  try {
    const result = await sendWhatsApp(to, content);
    const { error } = await supabase.from('order_customer_notifications').update({ whatsapp_status: 'sent', whatsapp_sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('order_id', order.id);
    if (error) throw error;
    return { sent: true, whatsapp_message_id: result?.messages?.[0]?.id || null };
  } catch (error) {
    await supabase.from('order_customer_notifications').update({ whatsapp_status: 'failed', last_error: `WhatsApp: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('order_id', order.id);
    return { sent: false, reason: error.message };
  }
}

export async function sendCustomerOrderConfirmation(supabase, order) {
  if (!order?.id || String(order.status || '').toLowerCase() !== 'paid') return { sent: false, reason: 'Only paid orders receive confirmation messages.' };
  try {
    await ensureNotificationRow(supabase, order.id);
    const { data: shipments, error } = await supabase.from('order_shipments')
      .select('courier_id,courier_name,shipment_status,pickup_contact_name,pickup_phone,pickup_address,pickup_landmark,pickup_locality,pickup_city,pickup_state,pickup_pincode,pickup_location,pickup_instructions')
      .eq('order_id', order.id).order('group_index', { ascending: true });
    if (error) throw error;
    const content = confirmationContent(order, shipments || []);
    const [email, whatsapp] = await Promise.all([
      sendCustomerEmail(supabase, order, content),
      sendCustomerWhatsApp(supabase, order, content),
    ]);
    return { sent: Boolean(email.sent || whatsapp.sent), email, whatsapp };
  } catch (error) {
    console.error('Customer order confirmation could not be prepared:', error.message);
    return { sent: false, error: error.message };
  }
}
