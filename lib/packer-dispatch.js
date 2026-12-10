import nodemailer from 'nodemailer';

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
    .select('id,ledger_code,ledger_name,partner_business_name,partner_contact_name,partner_phone,partner_whatsapp,partner_email,partner_address,partner_landmark,partner_locality,partner_city,partner_state,partner_pincode,partner_pickup_instructions,partner_packing_buffer_rupees')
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
    `Office: ${[contact.partner_address, contact.partner_landmark, contact.partner_locality, contact.partner_city, contact.partner_state, contact.partner_pincode].map(safe).filter(Boolean).join(', ') || 'Not supplied'}`,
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

export function buildPackerDispatchSummary(order) {
  const items = partnerItems(order);
  if (!items.length) return null;
  const confirmedAt = new Date(order.paid_at || order.created_at || Date.now());
  const deadline = new Date(confirmedAt.getTime() + DEADLINE_HOURS * 60 * 60 * 1000);
  const lines = [
    `Order ID: ${safe(order.merchant_order_ref || order.id)}`,
    `Order confirmation date: ${formatIndiaDateTime(order.paid_at || order.created_at || Date.now())} IST`,
    `Collector name: ${safe(order.customer_name || order.buyer_name || 'Not recorded')}`,
    `Collector phone: ${safe(order.customer_phone || order.buyer_phone || 'Not recorded')}`,
    `Full collector delivery address: ${deliveryAddress(order)}`,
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
      from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
      replyTo: process.env.SMTP_USER,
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

export async function sendPartnerPackingNotifications(supabase, order) {
  const { data: shipmentRows, error: shipmentError } = await supabase.from('order_shipments')
    .select('courier_id,courier_name,items,awb_code,tracking_url,shiprocket_order_id,shiprocket_shipment_id,pickup_scheduled_date,shipment_status')
    .eq('order_id', order.id);
  if (shipmentError) throw shipmentError;
  const excludedPartnerDispatchItemIds = (shipmentRows || []).filter((row) => Number(row.courier_id) === -102)
    .flatMap((row) => (Array.isArray(row.items) ? row.items : []).map((item) => item?.id).filter(Boolean));
  const dispatchOrder = { ...order, excludedPartnerDispatchItemIds };
  const summary = buildPackerDispatchSummary(dispatchOrder);
  if (!summary) return { partnerPacking: false };
  const relatedShipments = (shipmentRows || []).filter((row) =>
    Number(row.courier_id) > 0 && (Array.isArray(row.items) ? row.items : []).some((shipmentItem) =>
      summary.items.some((partnerItem) => String(partnerItem.id) === String(shipmentItem.id))
    )
  );
  const courierBlock = relatedShipments.map((row, index) => {
    const awb = safe(row.awb_code);
    const track = safe(row.tracking_url) || (awb ? `https://shiprocket.co/tracking/${encodeURIComponent(awb)}` : '');
    return [
      `Courier shipment ${index + 1}: ${safe(row.courier_name) || 'Selected courier'}`,
      `Shiprocket order: ${safe(row.shiprocket_order_id) || 'Not yet created'}`,
      `AWB: ${awb || 'Pending assignment'}`,
      `Tracking: ${track || 'Available after AWB assignment'}`,
      `Pickup date: ${safe(row.pickup_scheduled_date) || 'Next business day target; within 72 hours'}`,
    ].join('\n');
  }).join('\n\n');
  if (courierBlock) summary.message += `\n\nSELECTED COURIER / AWB\n${courierBlock}`;
  try {
    const contact = await getGaneshPartnerContact(supabase);
    if (process.env.GANESH_STUDIO_HUB) {
      const hubAddress = [contact.partner_address, contact.partner_landmark, contact.partner_locality, contact.partner_city, contact.partner_state, contact.partner_pincode].map(safe).filter(Boolean).join(', ');
      summary.message += `\n\nGANESH STUDIO HUB — SHIPROCKET PICKUP\nRegistered Shiprocket hub name: ${safe(process.env.GANESH_STUDIO_HUB)}\nPhysical pickup address: ${hubAddress || 'Complete the Ganesh Host Vault ledger 2020 address before dispatch.'}\nPickup contact: ${safe(contact.partner_contact_name || contact.partner_business_name || 'Ganesh Packers and Movers')} · ${safe(contact.partner_phone || contact.partner_whatsapp || 'Phone not saved')}`;
    }
    await ensureDispatchRow(supabase, dispatchOrder, summary);
    const email = await sendEmail(supabase, dispatchOrder, summary, contact);
    return { partnerPacking: true, email };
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
