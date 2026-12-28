import nodemailer from 'nodemailer';
import { createHmac, timingSafeEqual } from 'node:crypto';

const DEADLINE_HOURS = 72;
const safe = (value) => String(value ?? '').trim();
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
    .select('id,ledger_code,ledger_name,partner_business_name,partner_contact_name,partner_phone,partner_whatsapp,partner_email,partner_pickup_instructions,partner_packing_buffer_rupees')
    .eq('ledger_code', '2020')
    .eq('ledger_name', 'Ganesh Packers and Movers Payable')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('The existing Ganesh Packers and Movers ledger entry (code 2020) was not found. No partner record was created.');
  return data;
}

function partnerContactBlock(contact = {}) {
  return [
    'HOST VAULT — GANESH PACKERS AND MOVERS CONTACT',
    `Business: ${safe(contact.partner_business_name || contact.ledger_name || 'Ganesh Packers and Movers')}`,
    `Contact: ${safe(contact.partner_contact_name || 'Not supplied')}`,
    `Phone: ${safe(contact.partner_phone || 'Not supplied')}`,
    `Email: ${safe(contact.partner_email || 'Not supplied')}`,
    'Packing method: Ganesh Packers and Movers attends the Painter’s registered studio / home and packs on-site. Courier pickup remains at that Painter address; no Ganesh office pickup is used.',
    `Pickup notes: ${safe(contact.partner_pickup_instructions || 'No additional instructions saved.')}`,
  ].join('\n');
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

function fulfillmentSigningSecret() {
  return process.env.FULFILLMENT_ACTION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.RAZORPAY_KEY_SECRET || '';
}

export function buildReadyPickupToken(orderId, shipmentId, paidAt) {
  const secret = fulfillmentSigningSecret();
  if (!secret || !orderId || !paidAt) throw new Error('Fulfillment action signing is not configured.');
  const payload = `${orderId}:${shipmentId || 'all'}:${paidAt}`;
  return createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyReadyPickupToken(orderId, shipmentId, paidAt, token) {
  try {
    const expected = Buffer.from(buildReadyPickupToken(orderId, shipmentId, paidAt));
    const supplied = Buffer.from(String(token || ''));
    return expected.length === supplied.length && timingSafeEqual(expected, supplied);
  } catch {
    return false;
  }
}

export function buildReadyPickupUrl(orderId, shipmentId, paidAt) {
  const configuredOrigin = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '');
  if (!configuredOrigin) throw new Error('Set NEXT_PUBLIC_SITE_URL (or SITE_URL) so signed pickup links use the production Artiste™ domain.');
  const parsedOrigin = new URL(/^https?:\/\//i.test(configuredOrigin) ? configuredOrigin : `https://${configuredOrigin}`);
  const localDevelopment = process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(parsedOrigin.hostname);
  if (parsedOrigin.protocol !== 'https:' && !localDevelopment) throw new Error('Fulfillment action links must use HTTPS.');
  const token = buildReadyPickupToken(orderId, shipmentId, paidAt);
  const query = new URLSearchParams({ orderId: String(orderId), token });
  if (shipmentId) query.set('shipmentId', String(shipmentId));
  return `${parsedOrigin.origin}/api/fulfillment/ready-pickup?${query.toString()}`;
}

export function buildDispatchReadyUrl(orderId, shipmentId, paidAt) {
  const productionOrigin = 'https://artiste-theindianarthouse.vercel.app';
  const configuredOrigin = process.env.NEXT_PUBLIC_SITE_URL || productionOrigin;
  let resolvedOrigin = productionOrigin;
  try {
    const candidate = new URL(/^https?:\/\//i.test(configuredOrigin) ? configuredOrigin : `https://${configuredOrigin}`);
    // Dispatch links must never point to Vercel preview deployments or another
    // host. Accept the configured value only when it is the exact production host.
    if (candidate.protocol === 'https:' && candidate.hostname.toLowerCase() === 'artiste-theindianarthouse.vercel.app') {
      resolvedOrigin = productionOrigin;
    }
  } catch {
    resolvedOrigin = productionOrigin;
  }
  if (!orderId || !shipmentId || !paidAt) throw new Error('A paid order, shipment and payment timestamp are required for a signed dispatch link.');
  const token = buildReadyPickupToken(orderId, shipmentId, paidAt);
  const query = new URLSearchParams({ orderId: String(orderId), shipmentId: String(shipmentId), token });
  return `${resolvedOrigin}/dispatch/ready?${query.toString()}`;
}

function buildArtistPortalUrl() {
  const configuredOrigin = safe(process.env.NEXT_PUBLIC_SITE_URL)
    || 'https://artiste-theindianarthouse.vercel.app';
  const parsedOrigin = new URL(/^https?:\/\//i.test(configuredOrigin) ? configuredOrigin : `https://${configuredOrigin}`);
  return `${parsedOrigin.origin}/artist`;
}

function exactArtworkDimensions(item) {
  const display = safe(item.dimensions || item.exact_dimensions || item.artwork_dimensions);
  if (display) return display;
  const length = Number(item.artwork_width_in || item.width_in || 0);
  const breadth = Number(item.artwork_height_in || item.height_in || 0);
  if (length > 0 && breadth > 0) return `${length} × ${breadth} in`;
  return dimensionsFor(item);
}

export function buildPackerDispatchSummary(order) {
  const items = partnerItems(order);
  if (!items.length) return null;
  const confirmedAt = new Date(order.paid_at || order.created_at || Date.now());
  const deadline = new Date(confirmedAt.getTime() + DEADLINE_HOURS * 60 * 60 * 1000);
  const lines = [
    `Order ID: ${safe(order.merchant_order_ref || order.id)}`,
    `Studio pickup address & PIN: ${items.map((item) => { const pickup = pickupDetails(item); return `${pickup.address}, PIN ${pickup.pincode || 'not recorded'}`; }).filter(Boolean).join(' | ')}`,
    `Collector delivery address & PIN: ${deliveryAddress(order)}`,
    ...items.map((item, index) => `Painting ${index + 1}: ${safe(item.title) || 'Original painting'} · ${exactArtworkDimensions(item)}`),
    `Packing completion deadline: ${formatIndiaDateTime(deadline)} IST (maximum 72 hours from payment confirmation)`,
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
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data, error } = await supabase.from('packer_dispatches')
    .update({ [`${field}_status`]: 'sending', last_error: null })
    .eq('order_id', orderId)
    .or(`${field}_status.in.(pending,failed,not_configured),and(${field}_status.eq.sending,updated_at.lt.${staleBefore})`)
    .select(`id,${field}_status`)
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

async function sendEmail(supabase, order, summary, contact, shipmentRows = []) {
  const recipient = safe(contact?.partner_email);
  if (!recipient) {
    await supabase.from('packer_dispatches').update({ email_status: 'not_configured' }).eq('order_id', order.id);
    return { sent: false, reason: 'Partner packing email is not configured in the Host Vault.' };
  }
  const claim = await claimChannel(supabase, order.id, 'email');
  if (!claim) return { sent: false, reason: 'Email dispatch already sent or currently processing.' };
  try {
    const transport = makeTransport();
    const paidAt = order.paid_at || order.created_at || new Date().toISOString();
    const courierRows = shipmentRows.map((row) => {
      const awb = safe(row.awb_code);
      const itemTitles = (Array.isArray(row.items) ? row.items : []).map((item) => `${safe(item.title) || 'Original painting'} · ${exactArtworkDimensions(item)}`).join('; ');
      const pickup = [row.pickup_address, row.pickup_landmark, row.pickup_locality, row.pickup_city, row.pickup_state, row.pickup_pincode].map(safe).filter(Boolean).join(', ');
      return [
        `Studio pickup: ${pickup || 'As registered in Shiprocket'}`,
        `Assigned courier: ${safe(row.courier_name) || 'Selected courier'}`,
        `AWB: ${awb || 'Pending assignment'}`,
        `Painting(s): ${itemTitles || 'Original painting'}`,
        `Mark Packed & Schedule Courier Pickup: ${buildDispatchReadyUrl(order.id, row.id, paidAt)}`,
      ].join('\n');
    });
    const body = [
      'Artiste™ — The Indian Art House',
      summary.message,
      `Assigned courier / AWB:\n${courierRows.join('\n\n') || 'Courier details are being registered.'}`,
      'Pickup coordination: Complete packing within 72 hours of payment confirmation. Use the signed one-click confirmation link only when the parcel is fully packed and ready for the customer-selected courier.',
    ].join('\n\n');
    const html = `<div style="font-family:Arial,sans-serif;line-height:1.6"><pre style="white-space:pre-wrap;font-family:Arial,sans-serif">${body.replace(/[&<>]/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[ch]))}</pre>${courierRows.map((row) => { const match = row.match(/Mark Packed & Schedule Courier Pickup: (https?:\/\/\S+)/); return match ? `<p><a href="${match[1]}">Mark Packed &amp; Schedule Courier Pickup</a></p>` : ''; }).join('')}</div>`;
    await transport.sendMail({
      from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
      replyTo: process.env.SMTP_USER,
      to: recipient,
      subject: `Packing pickup · ${safe(order.merchant_order_ref || order.id)}`,
      text: body,
      html,
    });
    const { error } = await supabase.from('packer_dispatches').update({ email_status: 'sent', email_sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('order_id', order.id);
    if (error) throw error;
    return { sent: true };
  } catch (error) {
    await supabase.from('packer_dispatches').update({ email_status: 'failed', last_error: `Email: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('order_id', order.id);
    return { sent: false, reason: error.message };
  }
}

export async function sendPainterSelfPackNotifications(supabase, order, suppliedRows = null) {
  const shipmentRows = suppliedRows || (await supabase.from('order_shipments')
    .select('id,artist_id,artist_name,courier_id,courier_name,items,awb_code,tracking_url,shiprocket_shipment_id,pickup_address,pickup_landmark,pickup_locality,pickup_city,pickup_state,pickup_pincode,pickup_phone,pickup_contact_name,shipment_status,fulfillment_status,packed_at,shipping_label_url,pickup_scheduled_date')
    .eq('order_id', order.id)).data || [];
  const selfPackRows = shipmentRows.filter((row) => Number(row.courier_id) >= 0 && row.shiprocket_shipment_id
    && !row.items?.some(item => item?.organization_name === 'Art O Adda' && item?.pickup_origin === 'art_o_adda_studio')
    && !row.packed_at && !['pickup_scheduled', 'packed', 'shipped', 'delivered', 'cancelled'].includes(String(row.fulfillment_status || '').toLowerCase())
    && Array.isArray(row.items) && row.items.some((item) => item?.category !== 'Photography' && item?.print_lab_managed !== true && item?.packing_mode !== 'partner'));
  if (!selfPackRows.length) return { painterSelfPack: false, sent: 0 };
  const artistIds = [...new Set(selfPackRows.map((row) => row.artist_id).filter(Boolean))];
  const { data: artists, error: artistError } = artistIds.length
    ? await supabase.from('artists').select('id,email,artist_name').in('id', artistIds)
    : { data: [], error: null };
  if (artistError) throw artistError;
  const artistById = new Map((artists || []).map((artist) => [String(artist.id), artist]));
  const outcomes = await Promise.allSettled(selfPackRows.map(async (row) => {
    if (!row.artist_id) return { sent: false, reason: 'Painter profile is missing on this pickup shipment.' };
    const artist = artistById.get(String(row.artist_id));
    const recipient = safe(artist?.email).toLowerCase();
    const base = { order_id: order.id, shipment_id: row.id, artist_id: row.artist_id };
    const { error: upsertError } = await supabase.from('painter_self_pack_dispatches').upsert(base, { onConflict: 'order_id,shipment_id', ignoreDuplicates: true });
    if (upsertError) throw upsertError;
    if (!recipient) {
      await supabase.from('painter_self_pack_dispatches').update({ email_status: 'not_configured', last_error: 'Painter email is not saved on the Artist profile.', updated_at: new Date().toISOString() }).eq('order_id', order.id).eq('shipment_id', row.id);
      return { sent: false, reason: 'Painter email is not saved on the Artist profile.' };
    }
    const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: claimed, error: claimError } = await supabase.from('painter_self_pack_dispatches')
      .update({ email_status: 'sending', last_error: null, updated_at: new Date().toISOString() })
      .eq('order_id', order.id).eq('shipment_id', row.id)
      .or(`email_status.in.(pending,failed,not_configured),and(email_status.eq.sending,updated_at.lt.${staleBefore})`)
      .select('id').maybeSingle();
    if (claimError) throw claimError;
    if (!claimed) return { sent: false, reason: 'Painter dispatch email already sent or in progress.' };
    try {
      const transport = makeTransport();
      const paidAt = order.paid_at || order.created_at || new Date().toISOString();
      const address = [order.shipping_address || order.buyer_address, order.landmark, order.locality, order.city, order.state, order.pincode || order.buyer_pincode].map(safe).filter(Boolean).join(', ');
      const artworks = row.items.filter((item) => item?.category !== 'Photography' && item?.print_lab_managed !== true && item?.packing_mode !== 'partner');
      const actionUrl = buildArtistPortalUrl();
      const lines = [
        `Order ID: ${safe(order.merchant_order_ref || order.id)}`,
        `Painter: ${safe(artist.artist_name || row.artist_name)}`,
        `Studio pickup address: ${[row.pickup_address,row.pickup_landmark,row.pickup_locality,row.pickup_city,row.pickup_state].map(safe).filter(Boolean).join(', ')}`,
        `Pickup PIN: ${safe(row.pickup_pincode)}`,
        `Painter contact phone: ${safe(row.pickup_phone)}`,
        `Collector delivery address: ${address}`,
        ...artworks.map((item, index) => `Painting ${index + 1}: ${safe(item.title) || 'Original painting'} · ${exactArtworkDimensions(item)}`),
        `Customer-selected courier: ${safe(row.courier_name)}`,
        'AWB: Assigned only after you confirm that the parcel is packed.',
        `Packing deadline / latest pickup ceiling: ${formatIndiaDateTime(new Date(new Date(paidAt).getTime() + 72 * 60 * 60 * 1000))} IST (within 72 hours of payment)`,
        `Open Artist Portal to Mark Packed & Schedule Courier Pickup: ${actionUrl}`,
        'After packing, open the Artist Portal and select “Mark Packed & Schedule Courier Pickup”. The exact courier selected by the collector will be assigned and the label will be shown for download.',
      ];
      await transport.sendMail({
        from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
        replyTo: process.env.SMTP_USER,
        to: recipient,
        subject: `Your artwork pickup · ${safe(order.merchant_order_ref || order.id)}`,
        text: lines.join('\n\n'),
        html: `<div style="font-family:Arial,sans-serif;line-height:1.6"><pre style="white-space:pre-wrap;font-family:Arial,sans-serif">${lines.join('\n\n').replace(/[&<>]/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[ch]))}</pre><p><a href="${actionUrl}">Open Artist Portal · Mark Packed &amp; Schedule Courier Pickup</a></p></div>`,
      });
      const { error: sentError } = await supabase.from('painter_self_pack_dispatches').update({ email_status: 'sent', email_sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() }).eq('order_id', order.id).eq('shipment_id', row.id);
      if (sentError) throw sentError;
      return { sent: true };
    } catch (error) {
      await supabase.from('painter_self_pack_dispatches').update({ email_status: 'failed', last_error: error.message.slice(0, 1800), updated_at: new Date().toISOString() }).eq('order_id', order.id).eq('shipment_id', row.id);
      throw error;
    }
  }));
  const sent = outcomes.filter((result) => result.status === 'fulfilled' && result.value?.sent).length;
  outcomes.filter((result) => result.status === 'rejected').forEach((result) => console.error('Painter self-pack email failed:', result.reason?.message || result.reason));
  return { painterSelfPack: true, sent, outcomes };
}

export async function sendPartnerPackingNotifications(supabase, order) {
  const { data: shipmentRows, error: shipmentError } = await supabase.from('order_shipments')
    .select('id,courier_id,courier_name,items,awb_code,tracking_url,shiprocket_order_id,shiprocket_shipment_id,pickup_scheduled_date,shipment_status,pickup_address,pickup_landmark,pickup_locality,pickup_city,pickup_state,pickup_pincode')
    .eq('order_id', order.id);
  if (shipmentError) throw shipmentError;
  const excludedPartnerDispatchItemIds = (shipmentRows || []).filter((row) => Number(row.courier_id) === -102)
    .flatMap((row) => (Array.isArray(row.items) ? row.items : []).map((item) => item?.id).filter(Boolean));
  const dispatchOrder = { ...order, excludedPartnerDispatchItemIds };
  const summary = buildPackerDispatchSummary(dispatchOrder);
  if (!summary) return { partnerPacking: false };
  const relatedShipments = (shipmentRows || []).filter((row) => Number(row.courier_id) >= 0 && (Array.isArray(row.items) ? row.items : []).some((shipmentItem) =>
    summary.items.some((partnerItem) => String(partnerItem.id) === String(shipmentItem.id))));
  if (!relatedShipments.length) return { partnerPacking: true, email: { sent: false, reason: 'Courier shipment is not yet available; retry dispatch after AWB assignment.' } };
  try {
    const contact = await getGaneshPartnerContact(supabase);
    const paidAt = dispatchOrder.paid_at || dispatchOrder.created_at || new Date().toISOString();
    const pickupAddresses = [...new Set(relatedShipments.map((row) => [row.pickup_address, row.pickup_landmark, row.pickup_locality, row.pickup_city, row.pickup_state, row.pickup_pincode].map(safe).filter(Boolean).join(', ')).filter(Boolean))];
    const itemPickupFallbacks = [...new Set(summary.items.map((item) => { const pickup = pickupDetails(item); return [pickup.address, pickup.pincode ? `PIN ${pickup.pincode}` : ''].filter(Boolean).join(', '); }).filter(Boolean))];
    const pickupText = pickupAddresses.length ? pickupAddresses.join(' | ') : (itemPickupFallbacks.join(' | ') || 'Painter pickup address must be confirmed from the Artist profile before courier booking.');
    summary.message = [
      `Order ID: ${safe(dispatchOrder.merchant_order_ref || dispatchOrder.id)}`,
      `On-site packing partner: ${safe(contact.partner_business_name || contact.ledger_name) || 'Ganesh Packers and Movers'} attends the Painter’s registered studio / home.`,
      `Painter studio / home courier pickup address & PIN: ${pickupText}`,
      `Partner coordinator: ${safe(contact.partner_contact_name || 'Ganesh Packers and Movers')} · Phone ${safe(contact.partner_phone || 'Not supplied')} · WhatsApp ${safe(contact.partner_whatsapp || contact.partner_phone || 'Not supplied')} · Email ${safe(contact.partner_email || 'Not supplied')}`,
      `Collector delivery address & PIN: ${deliveryAddress(dispatchOrder)}`,
      ...summary.items.map((item, index) => `Painting ${index + 1}: ${safe(item.title) || 'Original painting'} · ${exactArtworkDimensions(item)}`),
      `Packing instructions: ${safe(contact.partner_pickup_instructions) || 'Coordinate arrival with the Painter and pack on-site.'}`,
      `Packing deadline: ${formatIndiaDateTime(summary.deadline)} IST (within 72 hours of payment confirmation)`,
    ].join('\n');
    await ensureDispatchRow(supabase, dispatchOrder, summary);
    const email = await sendEmail(supabase, dispatchOrder, summary, contact, relatedShipments);
    return { partnerPacking: true, email };
  } catch (error) {
    console.error('Partner packing dispatch record failed:', error?.message || error);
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
  const results = { email: { sent: false } };

  if (safe(contact.partner_email)) {
    try {
      const transport = makeTransport();
      await transport.sendMail({
        from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
        replyTo: process.env.SMTP_USER,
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


  return {
    ...results,
    partnerName: safe(contact.partner_business_name) || 'Ganesh Packers and Movers',
    message: `Test dispatch — Email: ${results.email.sent ? 'sent' : 'not sent'}. No automated WhatsApp API is used.`,
  };
}
