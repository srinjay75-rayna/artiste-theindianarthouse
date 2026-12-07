import nodemailer from 'nodemailer';

const DEADLINE_HOURS = 72;
const safe = (value) => String(value ?? '').trim();
const normalizeIndianContact = (value) => {
  const digits = safe(value).replace(/\D/g, '');
  if (/^\d{10}$/.test(digits)) return `91${digits}`;
  if (/^91\d{10}$/.test(digits)) return digits;
  return '';
};
const formatIndiaDateTime = (value) => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short', hour12: true,
}).format(new Date(value));

function partnerItems(order) {
  const excluded = new Set((Array.isArray(order?.excludedPartnerDispatchItemIds) ? order.excludedPartnerDispatchItemIds : []).map(String));
  return (Array.isArray(order?.items) ? order.items : []).filter((item) => (
    item?.packing_mode === 'partner'
    && item?.category !== 'Photography'
    && item?.print_lab_managed !== true
    && !excluded.has(String(item.id))
  ));
}

export async function getGaneshPartnerContact(supabase) {
  const { data, error } = await supabase.from('accounting_ledgers')
    .select('id,ledger_code,ledger_name,partner_business_name,partner_contact_name,partner_phone,partner_whatsapp,partner_email,partner_address,partner_landmark,partner_locality,partner_city,partner_state,partner_pincode,partner_pickup_instructions')
    .eq('ledger_code', '2020')
    .eq('ledger_name', 'Ganesh Packers and Movers Payable')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('The existing Ganesh Packers and Movers ledger entry (code 2020) was not found. No partner record was created.');
  return data;
}

function dimensionsFor(item) {
  const l = Number(item.length_cm) || 0;
  const b = Number(item.breadth_cm) || 0;
  const d = Number(item.height_cm) || 0;
  return `${l} × ${b} × ${d} cm`;
}

function formatFor(item) {
  const base = safe(item.delivery_format) || 'Stretched Canvas (Gallery-Wrapped, Unframed)';
  if (base === 'Other (Specify exact format)') return safe(item.delivery_format_other) || 'Other format (details not supplied)';
  return base;
}

function pickupDetails(item) {
  const snapshot = item.pickup_snapshot || {};
  const address = [snapshot.pickup_address, snapshot.pickup_landmark, snapshot.pickup_locality, snapshot.pickup_city, snapshot.pickup_state].map(safe).filter(Boolean).join(', ');
  return {
    seller: safe(snapshot.pickup_contact_name || snapshot.artist_name || item.artist_name || 'Artiste™ Artist'),
    address: address || 'Pickup address not supplied',
    phone: safe(snapshot.pickup_phone) || 'Not supplied',
    pincode: safe(snapshot.pickup_pincode),
  };
}

export function buildPackerDispatchSummary(order) {
  const items = partnerItems(order);
  if (!items.length) return null;
  const confirmedAt = new Date(order.paid_at || order.created_at || Date.now());
  const deadline = new Date(confirmedAt.getTime() + DEADLINE_HOURS * 60 * 60 * 1000);
  const lines = [
    `Order ID: ${safe(order.merchant_order_ref || order.id)}`,
    ...items.flatMap((item, index) => {
      const pickup = pickupDetails(item);
      return [
        `Painting ${index + 1}: ${safe(item.title) || 'Artwork'}`,
        `Medium: ${safe(item.medium) || 'Not supplied'}`,
        `Exact dimensions (Length × Breadth × Height): ${dimensionsFor(item)}`,
        `Presentation & delivery format: ${formatFor(item)}`,
        `Painter's Full Name: ${pickup.seller}`,
        `Painter's Phone Number: ${pickup.phone}`,
        `Exact Painter Studio / Home Pickup Address: ${pickup.address}`,
        `Painter Pickup Pincode: ${pickup.pincode || 'Not supplied'}`,
        'Packing SLA: Must be packed at the painter’s home within 72 hours from order confirmation and ready before Shiprocket courier arrival.',
      ];
    }),
    `Packing completion deadline: ${formatIndiaDateTime(deadline)} IST (within 72 hours of order confirmation)`,
  ];
  return { message: lines.join('\n'), deadline: deadline.toISOString(), items };
}

function makeTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SMTP is not configured for packer dispatch email.');
  return nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, tls: { minVersion: 'TLSv1.2' }, auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
}

async function ensureDispatchRow(supabase, order, summary) {
  const { error } = await supabase.from('packer_dispatches').upsert({
    order_id: order.id,
    order_ref: safe(order.merchant_order_ref || order.id),
    dispatch_summary: summary.message,
    packing_deadline_at: summary.deadline,
  }, { onConflict: 'order_id', ignoreDuplicates: true });
  if (error) throw error;
}

async function claimChannel(supabase, orderId, field) {
  const sentField = field === 'email' ? 'email_sent_at' : 'whatsapp_sent_at';
  const { data, error } = await supabase.from('packer_dispatches')
    .update({ [`${field}_status`]: 'sending', last_error: null })
    .eq('order_id', orderId)
    .in(`${field}_status`, ['pending', 'failed', 'not_configured'])
    .select(`id,${field}_status,${sentField}`)
    .maybeSingle();
  if (error) throw error;
  return data;
}

function deliveryAddress(order) {
  const parts = [
    order?.shipping_address || order?.buyer_address,
    order?.landmark,
    order?.locality,
    order?.city || order?.buyer_city,
    order?.state || order?.buyer_state,
    order?.pincode || order?.buyer_pincode,
  ].map(safe).filter(Boolean);
  return parts.length ? parts.join(', ') : 'Delivery address not supplied';
}

function templateText(value, fallback = 'Not supplied') {
  const text = safe(value) || fallback;
  return text.slice(0, 1024);
}

function partnerDispatchAddress(contact = {}) {
  return [contact.partner_address, contact.partner_landmark, contact.partner_locality, contact.partner_city, contact.partner_state, contact.partner_pincode ? `PIN ${contact.partner_pincode}` : '']
    .map(safe).filter(Boolean).join(', ');
}

function partnerContactBlock(contact = {}) {
  return [
    'HOST-VAULT PARTNER CONTACT — LIVE SAVED DETAILS',
    `Partner: ${safe(contact.partner_business_name) || safe(contact.ledger_name).replace(/\s+Payable$/i, '') || 'Ganesh Packers and Movers'}`,
    `Contact person: ${safe(contact.partner_contact_name) || 'Not supplied'}`,
    `Phone: ${safe(contact.partner_phone) || 'Not supplied'}`,
    `WhatsApp: ${safe(contact.partner_whatsapp || contact.partner_phone) || 'Not supplied'}`,
    `Email: ${safe(contact.partner_email) || 'Not supplied'}`,
    `Office / dispatch address: ${partnerDispatchAddress(contact) || 'Not supplied'}`,
    `Packing / pickup notes: ${safe(contact.partner_pickup_instructions) || 'No additional instructions saved.'}`,
  ].join('\n');
}

function buildWhatsAppTemplateParameters(order, summary, contact = {}) {
  const items = summary.items;
  const artworkTitle = items.map((item, index) => {
    const title = safe(item.title) || 'Artwork';
    return items.length > 1 ? `${index + 1}. ${title}` : title;
  }).join(' | ');

  const dimensions = items.map((item, index) => {
    const value = dimensionsFor(item);
    return items.length > 1 ? `${index + 1}. ${value}` : value;
  }).join(' | ');

  const pickupAddress = items.map((item, index) => {
    const pickup = pickupDetails(item);
    const address = [pickup.address, pickup.pincode ? `PIN ${pickup.pincode}` : ''].filter(Boolean).join(', ');
    return items.length > 1 ? `${index + 1}. ${address}` : address;
  }).join(' | ');

  const orderId = safe(order?.merchant_order_ref || order?.id);
  const collectorPhone = safe(order?.customer_phone || order?.buyer_phone);

  return [
    templateText(orderId, 'Order reference unavailable'),
    templateText(artworkTitle, 'Artwork'),
    templateText(dimensions, 'Dimensions not supplied'),
    templateText(pickupAddress, 'Pickup address not supplied'),
    templateText(partnerDispatchAddress(contact), 'Partner dispatch address not supplied'),
    templateText(deliveryAddress(order), 'Delivery address not supplied'),
    templateText(collectorPhone, 'Collector phone not supplied'),
    templateText([contact.partner_business_name || 'Ganesh Packers and Movers', contact.partner_contact_name, contact.partner_phone, `WhatsApp ${contact.partner_whatsapp || contact.partner_phone}`].filter(Boolean).join(' · '), 'Partner contact not supplied'),
    templateText([contact.partner_email, contact.partner_pickup_instructions].filter(Boolean).join(' · '), 'Partner email / pickup instructions not supplied'),
  ];
}

function whatsappConfiguration() {
  const phoneNumberId = safe(process.env.WHATSAPP_PHONE_NUMBER_ID);
  const token = safe(process.env.WHATSAPP_TOKEN);
  const templateName = safe(process.env.WHATSAPP_TEMPLATE_NAME) || 'artiste_partner_dispatch';
  const language = safe(process.env.WHATSAPP_TEMPLATE_LANGUAGE) || 'en';

  if (!/^\d+$/.test(phoneNumberId)) {
    return { configured: false, reason: 'WHATSAPP_PHONE_NUMBER_ID is not configured.' };
  }
  if (!token) {
    return { configured: false, reason: 'WHATSAPP_TOKEN is not configured.' };
  }
  if (!/^[a-z0-9_]+$/i.test(templateName)) {
    return { configured: false, reason: 'WHATSAPP_TEMPLATE_NAME must be a valid WhatsApp template name.' };
  }

  return { configured: true, phoneNumberId, token, templateName, language };
}

async function postPartnerWhatsAppTemplate(to, order, summary, contact = {}) {
  const configuration = whatsappConfiguration();
  if (!configuration.configured) throw new Error(configuration.reason);
  if (!to) throw new Error('Ganesh Packers and Movers WhatsApp number is not saved or is not a valid Indian mobile number.');

  const parameters = buildWhatsAppTemplateParameters(order, summary, contact);
  const payload = {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name: configuration.templateName,
      language: { code: configuration.language },
      components: [{
        type: 'body',
        parameters: parameters.map((text) => ({ type: 'text', text })),
      }],
    },
  };

  const endpoint = `https://graph.facebook.com/v21.0/${configuration.phoneNumberId}/messages`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${configuration.token}`,
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result?.error?.message || result?.message || `WhatsApp Cloud API returned HTTP ${response.status}.`;
    throw new Error(message);
  }
  return result;
}

async function sendEmail(supabase, order, summary, contact) {
  const recipient = safe(contact?.partner_email);
  if (!recipient) {
    await supabase.from('packer_dispatches').update({ email_status: 'not_configured' }).eq('order_id', order.id);
    return { sent: false, reason: 'Ganesh Packers and Movers email is not configured in the Host vault.' };
  }
  const claim = await claimChannel(supabase, order.id, 'email');
  if (!claim) return { sent: false, reason: 'Email dispatch already sent or currently processing.' };
  try {
    const transport = makeTransport();
    await transport.sendMail({
      from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
      to: recipient,
      subject: `Artiste™ packing pickup · ${safe(order.merchant_order_ref || order.id)}`,
      text: `${summary.message}\n\n${partnerContactBlock(contact)}`,
    });
    await supabase.from('packer_dispatches').update({ email_status: 'sent', email_sent_at: new Date().toISOString(), last_error: null }).eq('order_id', order.id);
    return { sent: true };
  } catch (error) {
    await supabase.from('packer_dispatches').update({ email_status: 'failed', last_error: `Email: ${error.message}`.slice(0, 1800) }).eq('order_id', order.id);
    return { sent: false, reason: error.message };
  }
}

export async function sendPartnerWhatsAppDispatch(supabase, order, suppliedContact = null) {
  const summary = buildPackerDispatchSummary(order);
  if (!summary) return { sent: false, message: 'This order does not contain Ganesh partner packing.' };
  await ensureDispatchRow(supabase, order, summary);

  const { data: priorDispatch, error: priorError } = await supabase.from('packer_dispatches')
    .select('whatsapp_status,whatsapp_sent_at')
    .eq('order_id', order.id)
    .maybeSingle();
  if (priorError) throw priorError;
  if (priorDispatch?.whatsapp_status === 'sent' || priorDispatch?.whatsapp_sent_at) {
    return { sent: false, alreadySent: true, message: 'The WhatsApp packing dispatch has already been sent for this order.' };
  }

  const contact = suppliedContact || await getGaneshPartnerContact(supabase);
  const to = normalizeIndianContact(contact.partner_whatsapp || contact.partner_phone);
  const configuration = whatsappConfiguration();

  if (!to || !configuration.configured) {
    const reason = !to
      ? 'Ganesh Packers and Movers WhatsApp number is not saved or is not a valid Indian mobile number.'
      : configuration.reason;
    await supabase.from('packer_dispatches').update({ whatsapp_status: 'not_configured', last_error: reason }).eq('order_id', order.id);
    return { sent: false, message: reason };
  }

  const claim = await claimChannel(supabase, order.id, 'whatsapp');
  if (!claim) return { sent: false, message: 'WhatsApp dispatch has already been sent or is currently processing.' };

  try {
    const result = await postPartnerWhatsAppTemplate(to, order, summary, contact);
    await supabase.from('packer_dispatches').update({
      whatsapp_status: 'sent',
      whatsapp_sent_at: new Date().toISOString(),
      last_error: null,
    }).eq('order_id', order.id);
    return {
      sent: true,
      message: 'Ganesh Packers and Movers template dispatch was sent on WhatsApp.',
      whatsapp_message_id: result?.messages?.[0]?.id || null,
    };
  } catch (error) {
    await supabase.from('packer_dispatches').update({
      whatsapp_status: 'failed',
      last_error: `WhatsApp: ${error.message}`.slice(0, 1800),
    }).eq('order_id', order.id);
    return { sent: false, message: error.message || 'WhatsApp dispatch failed.' };
  }
}

export async function sendPartnerPackingNotifications(supabase, order) {
  const { data: shipmentRows, error: shipmentError } = await supabase.from('order_shipments').select('courier_id,items').eq('order_id', order.id);
  if (shipmentError) throw shipmentError;
  const excludedPartnerDispatchItemIds = (shipmentRows || []).filter((row) => Number(row.courier_id) === -102).flatMap((row) => (Array.isArray(row.items) ? row.items : []).map((item) => item?.id).filter(Boolean));
  const dispatchOrder = { ...order, excludedPartnerDispatchItemIds };
  const summary = buildPackerDispatchSummary(dispatchOrder);
  if (!summary) return { partnerPacking: false };
  try {
    await ensureDispatchRow(supabase, dispatchOrder, summary);
    const contact = await getGaneshPartnerContact(supabase);
    const emailResult = await sendEmail(supabase, dispatchOrder, summary, contact);
    const whatsappResult = await sendPartnerWhatsAppDispatch(supabase, dispatchOrder, contact);
    return { partnerPacking: true, email: emailResult, whatsapp: whatsappResult };
  } catch (error) {
    console.error('Ganesh Packers and Movers dispatch record failed:', error?.message || error);
    return { partnerPacking: true, error: error.message };
  }
}

export async function sendPartnerTestDispatch(supabase) {
  const contact = await getGaneshPartnerContact(supabase);
  const sampleOrder = {
    id: 'TEST-DISPATCH',
    merchant_order_ref: 'ARTISTE-TEST-DISPATCH',
    paid_at: new Date().toISOString(),
    customer_phone: 'Test only — no collector contact',
    shipping_address: 'TEST ONLY — no delivery will be arranged',
    items: [{
      packing_mode: 'partner',
      title: 'Sample Original Painting (Test Only)',
      medium: 'Oil on canvas',
      length_cm: 60, breadth_cm: 45, height_cm: 5,
      pickup_snapshot: {
        pickup_contact_name: 'Sample Painter',
        pickup_phone: 'Not applicable — test message',
        pickup_address: 'Sample studio address — no customer data',
        pickup_city: 'Kolkata', pickup_state: 'West Bengal', pickup_pincode: '700001',
      },
    }],
  };

  const summary = buildPackerDispatchSummary(sampleOrder);
  const results = { email: { sent: false }, whatsapp: { sent: false } };

  if (safe(contact.partner_email)) {
    try {
      const transport = makeTransport();
      await transport.sendMail({
        from: process.env.SMTP_FROM || `Artiste™ <${process.env.SMTP_USER}>`,
        to: contact.partner_email,
        subject: `Artiste™ · ${safe(contact.partner_business_name) || 'Ganesh Packers and Movers'} · Test Dispatch`,
        text: `THIS IS A TEST — no pickup is booked.\n\n${summary.message}\n\n${partnerContactBlock(contact)}`, 
      });
      results.email = { sent: true };
    } catch (error) {
      results.email = { sent: false, reason: error.message };
    }
  } else {
    results.email = { sent: false, reason: 'Partner Email ID is not saved.' };
  }

  const normalizedWhatsapp = normalizeIndianContact(contact.partner_whatsapp || contact.partner_phone);
  const configuration = whatsappConfiguration();

  if (!normalizedWhatsapp) {
    results.whatsapp = { sent: false, reason: 'Partner WhatsApp number is not saved or is not a valid Indian mobile number.' };
  } else if (!configuration.configured) {
    results.whatsapp = { sent: false, reason: configuration.reason };
  } else {
    try {
      const result = await postPartnerWhatsAppTemplate(normalizedWhatsapp, sampleOrder, summary, contact);
      results.whatsapp = {
        sent: true,
        whatsapp_message_id: result?.messages?.[0]?.id || null,
      };
    } catch (error) {
      results.whatsapp = { sent: false, reason: error.message };
    }
  }

  return {
    ...results,
    partnerName: safe(contact.partner_business_name) || 'Ganesh Packers and Movers',
    message: `Test dispatch — Email: ${results.email.sent ? 'sent' : 'not sent'}; WhatsApp: ${results.whatsapp.sent ? 'sent' : 'not sent'}.`,
  };
}
