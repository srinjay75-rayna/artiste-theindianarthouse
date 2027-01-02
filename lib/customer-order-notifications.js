import 'server-only';
import nodemailer from 'nodemailer';
import { cleanPublicArtwork } from '@/lib/public-copy';
import { sendMailReliably } from '@/lib/mailer';

const safe = (value) => String(value ?? '').trim();
const escapeHtml = (value) => safe(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\"', '&quot;').replaceAll("'", '&#39;');
const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value || 0));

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

function formatOrderDateIst(value) {
  const date = new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) return 'Date not recorded';
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(date)} IST`;
}

function exactCustomerPaidTotal(order = {}) {
  const paise = Number(order.amount_paise);
  if (Number.isSafeInteger(paise) && paise >= 0) return paise / 100;
  const savedTotal = Number(order.total_amount);
  if (Number.isFinite(savedTotal) && savedTotal >= 0) return savedTotal;
  return 0;
}

function isFineArtPhotography(item = {}) {
  return String(item.category || '').toLowerCase().includes('photography') && item.print_lab_managed !== false;
}

function provenanceForItem(item = {}) {
  return isFineArtPhotography(item)
    ? 'Accompanied by your signed, numbered Artiste™ Certificate of Authenticity (COA) and complimentary white cotton art-handling gloves.'
    : 'Supplied as an authentic, hand-signed original work directly from the artist\'s studio.';
}

function confirmationContent(order, shipments) {
  const items = (Array.isArray(order.items) ? order.items : []).map(cleanPublicArtwork);
  const pickup = pickupSummary(shipments);
  const courierShipments = shipments.filter((shipment) => ![-102, -101, -103, -104, -105].includes(Number(shipment.courier_id))
    && (shipment.courier_name || shipment.awb_code || shipment.shiprocket_awb_code || shipment.shipping_amount != null));
  const courierNames = courierShipments.map((row) => safe(row.courier_name)).filter(Boolean);
  const inclusiveLabel = order.express_delivery ? 'Express delivery' :
    order.delivery_extra > 0 ? 'Delivery to your PIN' : 'Free Insured Shipping Included';
  const deliveryMode = order.shipping_included === true ? inclusiveLabel : pickup
    ? (courierShipments.length ? 'Mixed courier delivery and complimentary Studio / Center Collection' : 'Complimentary Studio / Center Collection')
    : (courierNames.join(' · ') || safe(order.courier_name) || 'Delivery');
  const ref = safe(order.merchant_order_ref || order.id);
  const customerName = safe(order.customer_name || order.buyer_name) || 'Collector';
  const orderDate = formatOrderDateIst(order.paid_at || order.created_at);
  // amount_paise is the exact gross amount charged to the customer by Razorpay.
  // Never use Razorpay settlement/net-of-fees values for the acquisition receipt.
  const total = money(exactCustomerPaidTotal(order));
  const packingAmount = Number(order.insured_packing_amount || 0);
  const packingDisplay = packingAmount > 0 ? money(packingAmount) : 'Included';
  const streetAddress = [order.shipping_address || order.buyer_address, order.landmark, order.locality]
    .map(safe).filter(Boolean).join(', ') || 'Address not recorded';
  const deliveryCity = safe(order.city || order.buyer_city) || 'Not recorded';
  const deliveryState = safe(order.state || order.buyer_state);
  const deliveryPincode = safe(order.pincode || order.buyer_pincode) || 'Not recorded';
  const deliveryPhone = safe(order.customer_phone || order.buyer_phone) || 'Not recorded';

  const itemRows = items.map((item, index) => {
    const title = safe(item.title || item.painting_title) || `Artwork ${index + 1}`;
    const artist = safe(item.artist_name) || 'Artiste™ Artist';
    const format = presentationLabel(item);
    const size = safe(item.edition_size || item.dimensions || 'Dimensions not recorded');
    const provenance = provenanceForItem(item);
    const isPhotography = isFineArtPhotography(item);
    const framed = ['print_1_frame', 'margin_2_frame', 'gallery_wrap_floating_frame'].includes(safe(item.photography_presentation_format));
    const finish = framed ? [safe(item.frame_finish_name), safe(item.frame_finish_color)].filter(Boolean).join(' · ') || 'Selected finish recorded on the order' : '';
    const serial = safe(item.coa_serial || item.certificate_id || '');
    const details = [format, size].filter(Boolean).join(' · ');
    return {
      text: [
        `${index + 1}. ${title}`,
        `   Artist: ${artist}`,
        `   Format / dimensions: ${details}`,
        `   Artwork price: ${money(item.price || item.unit_price || 0)}`,
        ...(isPhotography ? [`   Frame finish: ${finish || 'As selected'}`, `   COA serial: ${serial || 'Assigned on certificate'}`] : []),
        `   ${provenance}`,
      ].join('\n'),
      html: `<tr><td style="padding:14px 12px;border-bottom:1px solid #e4d7c6;vertical-align:top"><b>${escapeHtml(title)}</b><br><span style="font:12px/1.7 Arial,sans-serif;color:#62594f">Artist: ${escapeHtml(artist)}<br>Format / dimensions: ${escapeHtml(details)}${isPhotography ? `<br>Frame finish: ${escapeHtml(finish || 'As selected')}<br>COA serial: ${escapeHtml(serial || 'Assigned on certificate')}` : ''}<br><span style="color:#2F4239">${escapeHtml(provenance)}</span></span></td><td style="padding:14px 12px;border-bottom:1px solid #e4d7c6;text-align:right;white-space:nowrap;vertical-align:top">${escapeHtml(money(item.price || item.unit_price || 0))}</td></tr>`,
    };
  });

  let courierLines = [];
  if (courierShipments.length) {
    courierLines = courierShipments.map((shipment, index) => {
      const name = order.shipping_included === true ? 'Insured delivery' : safe(shipment.courier_name) || 'Selected courier';
      const amount = shipment.shipping_amount == null
        ? (courierShipments.length === 1 ? Number(order.shipping_amount ?? order.shipping_price ?? 0) : null)
        : Number(shipment.shipping_amount);
      return {
        label: `Courier Shipping (${name})`,
        amount: Number.isFinite(amount) ? money(amount) : 'Included in courier total',
        tracking: (() => {
          const awb = safe(shipment.awb_code || shipment.shiprocket_awb_code);
          const track = trackingFor(shipment);
          return `Shipment ${index + 1}: ${name}${awb ? ` · AWB ${awb}` : ' · AWB is being assigned'}${track ? `\nTrack your shipment: ${track}` : ''}`;
        })(),
      };
    });
  } else {
    const shipping = Number(order.shipping_amount ?? order.shipping_price ?? 0);
    const name = safe(order.courier_name) || 'Selected courier';
    courierLines = [{ label: `Courier Shipping (${name})`, amount: money(Number.isFinite(shipping) ? shipping : 0), tracking: '' }];
  }
  if (order.shipping_included === true) {
    courierLines = [{ label: inclusiveLabel, amount: order.delivery_extra > 0 ? money(order.delivery_extra) + ' already in total' : 'Included', tracking: courierLines.map((line) => line.tracking).filter(Boolean).join('\n') }];
  }

  const trackingHtml = courierShipments.map((shipment, index) => {
    const track = trackingFor(shipment);
    const awb = safe(shipment.awb_code || shipment.shiprocket_awb_code);
    return `<p style="margin:8px 0"><b>Shipment ${index + 1}: ${escapeHtml(order.shipping_included === true ? 'Insured delivery' : safe(shipment.courier_name) || 'Selected courier')}</b><br>AWB: ${escapeHtml(awb || 'Being assigned')}${track ? `<br><a href="${escapeHtml(track)}" style="color:#2F4239">Track your shipment</a>` : ''}</p>`;
  }).join('');

  const accountUrl = 'https://artiste-theindianarthouse.vercel.app/account';
  const closingNote = 'Your artwork is now being carefully prepared and packed for dispatch within 72 hours. Live courier tracking and your downloadable receipt are available anytime in your Artiste™ Collector Account. For any assistance, reply to this email or write to artiste.galleryindia@gmail.com.';
  const textLines = [
    `Dear ${customerName},`,
    '',
    'Your payment has been verified and your order is confirmed.',
    '',
    'OFFICIAL ACQUISITION RECEIPT & ORDER CONFIRMATION',
    `Order ID: ${ref}`,
    `Order Date: ${orderDate}`,
    '',
    'ORDER SUMMARY',
    ...(order.offer_summary ? [order.offer_summary] : []),
    ...itemRows.map((row) => row.text),
    '',
    `Artist Protective Packaging: ${packingDisplay}`,
    ...courierLines.map((line) => `${line.label}: ${line.amount}`),
    `Total Paid: ${total}`,
    '',
    'DELIVERY ADDRESS',
    customerName,
    `Address: ${streetAddress}`,
    `City: ${deliveryCity}`,
    ...(deliveryState ? [`State: ${deliveryState}`] : []),
    `PIN Code: ${deliveryPincode}`,
    `Phone: ${deliveryPhone}`,
    ...(courierLines.some((line) => line.tracking) ? ['', 'COURIER TRACKING', ...courierLines.map((line) => line.tracking).filter(Boolean)] : []),
    ...(pickup ? ['', 'PRIVATE STUDIO / CENTRE COLLECTION DETAILS', pickup] : []),
    '',
    closingNote,
    `Track Order & Download Receipt: ${accountUrl}`,
    '',
    'Warm regards,',
    'Artiste™ — THE INDIAN ART HOUSE',
  ];

  const courierTableRows = courierLines.map((line) => `<tr><td style="padding:8px 12px;border-bottom:1px solid #eee4d7">${escapeHtml(line.label)}</td><td style="padding:8px 12px;border-bottom:1px solid #eee4d7;text-align:right;white-space:nowrap">${escapeHtml(line.amount)}</td></tr>`).join('');

  return {
    ref, customerName, artworkTitles: items.map((item) => safe(item.title)).filter(Boolean), pickup, deliveryMode, total,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#ECE2D0;color:#2F4239;font-family:Arial,sans-serif"><div style="max-width:680px;margin:0 auto;padding:30px 26px;background:#fffdf8;border:1px solid #D5C5AA"><p style="margin:0 0 8px;font:700 12px/1.6 Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase">Artiste™<br>THE INDIAN ART HOUSE</p><h1 style="margin:20px 0 12px;font:400 27px/1.25 Georgia,serif">Official Acquisition Receipt &amp; Order Confirmation</h1><p>Dear ${escapeHtml(customerName)},</p><p>Your payment has been verified and your order is confirmed.</p><table role="presentation" style="width:100%;border-collapse:collapse;margin:20px 0"><tr><td style="padding:10px 12px;background:#F7F2E8;border:1px solid #e4d7c6"><b>Order ID</b><br>${escapeHtml(ref)}</td><td style="padding:10px 12px;background:#F7F2E8;border:1px solid #e4d7c6"><b>Order Date (IST)</b><br>${escapeHtml(orderDate)}</td></tr></table>${order.offer_summary ? '<p>' + escapeHtml(order.offer_summary) + '</p>' : ''}<h2 style="margin:24px 0 8px;font:700 12px Arial,sans-serif;letter-spacing:.14em">ORDER SUMMARY</h2><table style="width:100%;border-collapse:collapse;border:1px solid #e4d7c6"><thead><tr style="background:#F7F2E8"><th style="padding:12px;text-align:left">Artwork, artist &amp; format</th><th style="padding:12px;text-align:right">Artwork price</th></tr></thead><tbody>${itemRows.map((row) => row.html).join('')}</tbody><tbody><tr><td style="padding:9px 12px;border-bottom:1px solid #eee4d7">Artist Protective Packaging</td><td style="padding:9px 12px;border-bottom:1px solid #eee4d7;text-align:right">${escapeHtml(packingDisplay)}</td></tr>${courierTableRows}</tbody><tfoot><tr style="background:#F7F2E8"><td style="padding:14px 12px;border-top:2px solid #D5C5AA;font-weight:700">Total Paid</td><td style="padding:14px 12px;border-top:2px solid #D5C5AA;text-align:right;font-weight:700;white-space:nowrap">${escapeHtml(total)}</td></tr></tfoot></table><h2 style="margin:24px 0 8px;font:700 12px Arial,sans-serif;letter-spacing:.14em">DELIVERY ADDRESS</h2><div style="padding:14px;background:#F7F2E8;border:1px solid #e4d7c6;line-height:1.7"><b>${escapeHtml(customerName)}</b><br>Address: ${escapeHtml(streetAddress)}<br>City: ${escapeHtml(deliveryCity)}${deliveryState ? `<br>State: ${escapeHtml(deliveryState)}` : ''}<br>PIN Code: ${escapeHtml(deliveryPincode)}<br>Phone: ${escapeHtml(deliveryPhone)}</div>${trackingHtml ? `<h2 style="margin:24px 0 8px;font:700 12px Arial,sans-serif;letter-spacing:.14em">COURIER DETAILS</h2>${trackingHtml}` : ''}${pickup ? `<hr style="margin:22px 0;border:0;border-top:1px solid #D5C5AA"><h2 style="font:700 12px Arial,sans-serif;letter-spacing:.14em">PRIVATE STUDIO / CENTRE COLLECTION DETAILS</h2><p style="white-space:pre-line;line-height:1.7">${escapeHtml(pickup)}</p>` : ''}<p style="margin:24px 0 14px;font:13px/1.8 Arial,sans-serif">${escapeHtml(closingNote)}</p><p style="margin:22px 0"><a href="${accountUrl}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:#2F4239;color:#ECE2D0;text-decoration:none;font:700 12px Arial,sans-serif;letter-spacing:.04em">Track Order &amp; Download Receipt</a></p><p style="margin:24px 0 0;font:13px/1.7 Arial,sans-serif">Warm regards,<br><b>Artiste™ — THE INDIAN ART HOUSE</b></p></div></body></html>`,
    subject: 'Official Acquisition Receipt & Order Confirmation',
    text: textLines.join('\n'),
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
    await sendMailReliably(transport, {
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
      .select('courier_id,courier_name,shipping_amount,shipment_status,awb_code,tracking_url,shiprocket_order_id,shiprocket_shipment_id,pickup_contact_name,pickup_phone,pickup_address,pickup_landmark,pickup_locality,pickup_city,pickup_state,pickup_pincode,pickup_location,pickup_instructions')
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
    const courier = order.shipping_included === true ? 'Insured delivery' : safe(shipment.courier_name || 'Selected courier');
    const awb = safe(shipment.awb_code || 'Being updated');
    const tracking = safe(shipment.tracking_url) || (awb !== 'Being updated' ? `https://shiprocket.co/tracking/${encodeURIComponent(awb)}` : '');
    const works = (Array.isArray(shipment.items) ? shipment.items : []).map((item) => safe(item.title)).filter(Boolean);
    const html = `<div style="max-width:640px;margin:auto;font-family:Arial,sans-serif;line-height:1.65;color:#2F4239"><h2>Artiste™ — THE INDIAN ART HOUSE</h2><h1>Your order is out for delivery</h1><p>Dear ${escapeHtml(safe(order.customer_name || order.buyer_name || 'Collector'))},</p><p>Your Artiste™ order <b>${escapeHtml(ref)}</b> is now out for delivery.</p><p><b>Artwork:</b> ${escapeHtml(works.join(', ') || 'Your acquired artwork')}<br><b>Courier:</b> ${escapeHtml(courier)}<br><b>AWB:</b> ${escapeHtml(awb)}</p>${tracking ? `<p><a href="${escapeHtml(tracking)}">Track your delivery</a></p>` : ''}<p>Please keep your delivery contact number available for the courier.</p><p>Artiste™ — The Indian Art House</p></div>`;
    const text = `Your Artiste™ order ${ref} is out for delivery.\nArtwork: ${works.join(', ') || 'Your acquired artwork'}\nCourier: ${courier}\nAWB: ${awb}${tracking ? `\nTrack: ${tracking}` : ''}`;
    const transport = makeTransport();
    await sendMailReliably(transport, { from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to: recipient, subject: `Out for delivery · ${ref}`, text, html });
    const { error } = await supabase.from('order_customer_notifications').update({ out_for_delivery_status: 'sent', out_for_delivery_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('order_id', order.id);
    if (error) throw error;
    return { sent: true };
  } catch (error) {
    await supabase.from('order_customer_notifications').update({ out_for_delivery_status: 'failed', last_error: `Out-for-delivery email: ${error.message}`.slice(0, 1800), updated_at: new Date().toISOString() }).eq('order_id', order.id);
    return { sent: false, reason: error.message };
  }
}
