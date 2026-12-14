import 'server-only';
import nodemailer from 'nodemailer';
import { cleanPublicArtwork } from '@/lib/public-copy';

const safe = (value) => String(value ?? '').trim();
const escapeHtml = (value) => safe(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\"', '&quot;').replaceAll("'", '&#39;');
const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value || 0));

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
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data, error } = await supabase.from('order_customer_notifications')
    .update({ [`${channel}_status`]: 'sending', updated_at: new Date().toISOString() })
    .eq('order_id', orderId)
    .is(sentField, null)
    .or(`${channel}_status.in.(pending,failed,not_configured),and(${channel}_status.eq.sending,updated_at.lt.${staleBefore})`)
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

function presentationLabel(item = {}) {
  const labels = {
    only_print: 'Only Print',
    print_1_frame: 'Print + 1" Frame',
    margin_2_frame: '2" Margin + 1" Frame',
    gallery_wrap: 'Gallery Wrap',
    floating_frame: 'Gallery Wrap',
    gallery_wrap_floating_frame: 'Gallery Wrap + Floating Frame',
  };
  return labels[safe(item.photography_presentation_format)] || safe(item.photography_presentation_format || item.delivery_format || 'Not recorded');
}

function trackingFor(shipment) {
  const awb = safe(shipment.awb_code || shipment.shiprocket_awb_code);
  if (!awb) return '';
  return safe(shipment.tracking_url) || `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`;
}

function confirmationContent(order, shipments) {
  const items = (Array.isArray(order.items) ? order.items : []).map(cleanPublicArtwork);
  const artworkTitles = items.map((item) => safe(item.title)).filter(Boolean);
  const hasFineArtPhotography = items.some((item) => String(item.category || '').toLowerCase() === 'photography' && item.print_lab_managed !== false);
  const handlingNote = hasFineArtPhotography
    ? 'Fine-Art Photography editions include their grade-specific Certificate of Authenticity and white cotton art-handling gloves SOP. Original Paintings are supplied as signed original works and do not include a photography COA.'
    : 'Original Paintings are supplied as signed original works. Photography Certificates of Authenticity are not issued for paintings.';
  const pickup = pickupSummary(shipments);
  const courierShipments = shipments.filter((shipment) => ![ -102, -101, -103, -104, -105 ].includes(Number(shipment.courier_id)) && (shipment.courier_name || shipment.awb_code || shipment.shiprocket_awb_code));
  const deliveryMode = pickup
    ? (courierShipments.length ? 'Mixed courier delivery and complimentary Studio / Center Collection' : 'Complimentary Studio / Center Collection')
    : (courierShipments.map((row) => safe(row.courier_name)).filter(Boolean).join(' · ') || safe(order.courier_name) || 'Delivery');
  const ref = safe(order.merchant_order_ref || order.id);
  const customerName = safe(order.customer_name || order.buyer_name) || 'Collector';
  const total = money(order.total_amount ?? Number(order.amount_paise || 0) / 100);
  const itemRows = items.map((item, index) => {
    const title = safe(item.title || item.painting_title) || `Artwork ${index + 1}`;
    const format = presentationLabel(item);
    const isPhotography = String(item.category || '').toLowerCase() === 'photography' && item.print_lab_managed !== false;
    const framed = ['print_1_frame', 'margin_2_frame', 'gallery_wrap_floating_frame'].includes(safe(item.photography_presentation_format));
    const finish = framed ? [safe(item.frame_finish_name), safe(item.frame_finish_color)].filter(Boolean).join(' · ') || 'Selected finish recorded on the order' : 'Not applicable';
    const size = safe(item.edition_size || item.dimensions || '');
    const serial = safe(item.coa_serial || item.certificate_id || '');
    return {
      text: [
        `${index + 1}. ${title} — ${money(item.price || item.unit_price || 0)}`,
        `   Presentation: ${format}${size ? ` · ${size}` : ''}`,
        ...(isPhotography ? [`   Frame finish: ${finish}`, `   COA serial: ${serial || 'Assigned on certificate'}`] : []),
      ].join('\n'),
      html: `<tr><td style="padding:12px;border-bottom:1px solid #e4d7c6"><b>${escapeHtml(title)}</b><br><span style="font:12px Arial,sans-serif">${escapeHtml(format)}${size ? ` · ${escapeHtml(size)}` : ''}${isPhotography ? `<br>Frame finish: ${escapeHtml(finish)}<br>COA serial: ${escapeHtml(serial || 'Assigned on certificate')}` : ''}</span></td><td style="padding:12px;border-bottom:1px solid #e4d7c6;text-align:right;white-space:nowrap">${escapeHtml(money(item.price || item.unit_price || 0))}</td></tr>`,
    };
  });
  const courierLines = courierShipments.map((shipment, index) => {
    const awb = safe(shipment.awb_code || shipment.shiprocket_awb_code);
    const track = trackingFor(shipment);
    return `Shipment ${index + 1}: ${safe(shipment.courier_name) || 'Selected courier'}${awb ? ` · AWB ${awb}` : ' · AWB is being assigned'}${track ? `\nTrack Your Shipment: ${track}` : ''}`;
  });
  const lines = [
    `Dear ${customerName},`,
    '',
    'Your payment has been verified and your order is confirmed.',
    '',
    'Official Acquisition Receipt & Order Confirmation',
    `Order reference: ${ref}`,
    `Order date: ${new Date(order.paid_at || order.created_at || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`,
    `Collector: ${customerName}`,
    `UDYAM: UDYAM-WB-10-0236579`,
    '',
    'ACQUIRED WORKS',
    ...itemRows.map((row) => row.text),
    '',
    `Total paid: ${total}`,
    `Collection / delivery: ${deliveryMode}`,
    ...(courierLines.length ? ['', 'COURIER & TRACKING', ...courierLines] : []),
    ...(pickup ? ['', 'PRIVATE STUDIO / CENTRE COLLECTION DETAILS', pickup] : []),
    '',
    'Dispatch preparation and pickup are targeted within 72 hours of order confirmation. Courier tracking becomes active once the selected courier registers the shipment.',
    handlingNote,
    'This receipt records the final inclusive amount paid.',
    '',
    'With regards,', 'Artiste™ — The Indian Art House',
  ];
  const trackingHtml = courierShipments.map((shipment, index) => {
    const track = trackingFor(shipment);
    const awb = safe(shipment.awb_code || shipment.shiprocket_awb_code);
    return `<p><b>Shipment ${index + 1}: ${escapeHtml(safe(shipment.courier_name) || 'Selected courier')}</b><br>AWB: ${escapeHtml(awb || 'Being assigned')}${track ? `<br><a href="${escapeHtml(track)}">Track Your Shipment</a>` : ''}</p>`;
  }).join('');
  return {
    ref, customerName, artworkTitles, pickup, deliveryMode, total,
    html: `<div style="max-width:680px;margin:0 auto;padding:32px 24px;background:#ECE2D0;color:#2F4239;font-family:Georgia,serif"><p style="letter-spacing:.18em;text-transform:uppercase;font:700 11px Arial,sans-serif">Artiste™<br>THE INDIAN ART HOUSE</p><h1 style="font-size:28px;font-weight:400">Official Acquisition Receipt &amp; Order Confirmation</h1><p>Dear ${escapeHtml(customerName)},</p><p>Your payment has been verified and your acquisition is confirmed.</p><div style="padding:18px;background:#fffdf8;border:1px solid #D5C5AA"><p><b>Order reference</b><br>${escapeHtml(ref)}</p><p><b>Order date</b><br>${escapeHtml(new Date(order.paid_at || order.created_at || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))} IST</p><p><b>UDYAM Registration</b><br>UDYAM-WB-10-0236579</p><table style="width:100%;border-collapse:collapse"><thead><tr><th style="padding:12px;text-align:left">Acquired work</th><th style="padding:12px;text-align:right">Amount</th></tr></thead><tbody>${itemRows.map((row) => row.html).join('')}</tbody></table><p style="display:flex;justify-content:space-between;border-top:1px solid #D5C5AA;padding-top:14px"><b>Total paid</b><b>${escapeHtml(total)}</b></p><p><b>Collection / delivery</b><br>${escapeHtml(deliveryMode)}</p>${trackingHtml}${pickup ? `<hr style="border:0;border-top:1px solid #D5C5AA"><p style="font:700 11px Arial,sans-serif;letter-spacing:.14em">PRIVATE STUDIO / CENTRE COLLECTION DETAILS</p><p style="white-space:pre-line">${escapeHtml(pickup)}</p>` : ''}</div><p style="font:13px/1.7 Arial,sans-serif">Dispatch preparation and pickup are targeted within 72 hours of order confirmation. Courier tracking becomes active once the selected courier registers the shipment.</p><p style="font:13px/1.7 Arial,sans-serif">${escapeHtml(handlingNote)}</p><p style="font:13px/1.7 Arial,sans-serif">This receipt records the final inclusive amount paid.</p><p>With regards,<br><b>Artiste™ — The Indian Art House</b></p></div>`,
    subject: 'Official Acquisition Receipt & Order Confirmation',
    text: lines.join('\n'),
  };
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
      from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
      replyTo: process.env.SMTP_USER,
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

export async function sendCustomerOrderConfirmation(supabase, order) {
  if (!order?.id || String(order.status || '').toLowerCase() !== 'paid') return { sent: false, reason: 'Only paid orders receive confirmation messages.' };
  try {
    await ensureNotificationRow(supabase, order.id);
    const { data: shipments, error } = await supabase.from('order_shipments')
      .select('courier_id,courier_name,shipment_status,awb_code,tracking_url,shiprocket_order_id,shiprocket_shipment_id,pickup_contact_name,pickup_phone,pickup_address,pickup_landmark,pickup_locality,pickup_city,pickup_state,pickup_pincode,pickup_location,pickup_instructions')
      .eq('order_id', order.id).order('group_index', { ascending: true });
    if (error) throw error;
    const content = confirmationContent(order, shipments || []);
    const email = await sendCustomerEmail(supabase, order, content);
    return { sent: Boolean(email.sent), email };
  } catch (error) {
    console.error('Customer order confirmation could not be prepared:', error.message);
    return { sent: false, error: error.message };
  }
}


export async function sendOutForDeliveryNotification(supabase, order, shipment) {
  if (!order?.id || !shipment?.id) return { sent: false, reason: 'Order and shipment details are required.' };
  try {
    await ensureNotificationRow(supabase, order.id);
    const recipient = safe(order.customer_email || order.buyer_email).toLowerCase();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      await supabase.from('order_customer_notifications').update({ out_for_delivery_status: 'not_configured', updated_at: new Date().toISOString() }).eq('order_id', order.id);
      return { sent: false, reason: 'Customer email is not recorded.' };
    }
    const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: claim, error: claimError } = await supabase.from('order_customer_notifications')
      .update({ out_for_delivery_status: 'sending', updated_at: new Date().toISOString() })
      .eq('order_id', order.id).is('out_for_delivery_sent_at', null)
      .or(`out_for_delivery_status.in.(pending,failed,not_configured),and(out_for_delivery_status.eq.sending,updated_at.lt.${staleBefore})`)
      .select('id').maybeSingle();
    if (claimError) throw claimError;
    if (!claim) return { sent: false, alreadySent: true };
    const ref = safe(order.merchant_order_ref || order.id);
    const courier = safe(shipment.courier_name || 'Selected courier');
    const awb = safe(shipment.awb_code || 'Being updated');
    const tracking = safe(shipment.tracking_url) || (awb !== 'Being updated' ? `https://shiprocket.co/tracking/${encodeURIComponent(awb)}` : '');
    const works = (Array.isArray(shipment.items) ? shipment.items : []).map((item) => safe(item.title)).filter(Boolean);
    const html = `<div style="max-width:640px;margin:auto;font-family:Arial,sans-serif;line-height:1.65;color:#2F4239"><h2>Artiste™ — THE INDIAN ART HOUSE</h2><h1>Your order is out for delivery</h1><p>Dear ${escapeHtml(safe(order.customer_name || order.buyer_name || 'Collector'))},</p><p>Your Artiste™ order <b>${escapeHtml(ref)}</b> is now out for delivery.</p><p><b>Artwork:</b> ${escapeHtml(works.join(', ') || 'Your acquired artwork')}<br><b>Courier:</b> ${escapeHtml(courier)}<br><b>AWB:</b> ${escapeHtml(awb)}</p>${tracking ? `<p><a href="${escapeHtml(tracking)}">Track your delivery</a></p>` : ''}<p>Please keep your delivery contact number available for the courier.</p><p>Artiste™ — The Indian Art House</p></div>`;
    const text = `Your Artiste™ order ${ref} is out for delivery.\nArtwork: ${works.join(', ') || 'Your acquired artwork'}\nCourier: ${courier}\nAWB: ${awb}${tracking ? `\nTrack: ${tracking}` : ''}`;
    const transport = makeTransport();
    await transport.sendMail({ from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to: recipient, subject: `Out for delivery · ${ref}`, text, html });
    const { error } = await supabase.from('order_customer_notifications').update({ out_for_delivery_status: 'sent', out_for_delivery_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('order_id', order.id);
    if (error) throw error;
    return { sent: true };
  } catch (error) {
    await supabase.from('order_customer_notifications').update({ out_for_delivery_status: 'failed', last_error: `Out-for-delivery email: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('order_id', order.id);
    return { sent: false, reason: error.message };
  }
}
