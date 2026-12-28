import 'server-only';
import { createMailTransport, sendMailReliably } from '@/lib/mailer';
import { sendOrderEmailOnce } from '@/lib/order-email-log';
import { buildDispatchReadyUrl } from '@/lib/packer-dispatch';
import { paintingSizeInInches, paintingSurface } from '@/lib/painting-coa';

const safe = (value) => String(value ?? '').trim();
const escapeHtml = (value) => safe(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');
const money = (value) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2,
}).format(Number(value || 0));

function itemBreakdown(item) {
  const gross = Number(item.price || 0);
  const packing = Number(item.self_packing_cost || 0);
  const artistShare = Math.max(0, Number(item.artist_payout || 0) - packing);
  const mentorShare = Number(item.organization_fee || 0);
  const platformShare = Number(item.platform_fee || 0);
  return { gross, packing, artistShare, mentorShare, platformShare };
}

/**
 * Tells Sri Pranab Roy about a paid order, once, and only for Art O Adda
 * paintings. The order email is never held back by a certificate problem: it
 * goes out at once and the certificate follows in its own email.
 */
export async function notifyArtOAddaMentor(supabase, order, paintingItems, coaResults = [], { certificateOnly = false } = {}) {
  const entries = (Array.isArray(paintingItems) ? paintingItems : []).map((item, index) => ({
    item: coaResults[index]?.status === 'fulfilled' ? coaResults[index].value?.artwork || item : item,
    result: coaResults[index],
  })).filter(entry => safe(entry.item?.organization_name) === 'Art O Adda');
  const items = entries.map(entry => entry.item);
  if (!items.length) return { sent: false, alreadySent: true, reason: 'No Art O Adda paintings in this order.' };
  const results = entries.map(entry => entry.result);
  // A personal pickup is the contributing artist's responsibility. Keep a
  // mentor copy, but give each artist only their own paintings and actions.
  const artistIds = [...new Set(items.filter(item => item.pickup_origin !== 'art_o_adda_studio')
    .map(item => safe(item.artist_id || order.artist_id)).filter(Boolean))];
  const deliveries = [{ recipientKey: 'pranab_roy', items, results }];
  for (const id of artistIds) {
    const own = items.filter(item => item.pickup_origin !== 'art_o_adda_studio' && safe(item.artist_id || order.artist_id) === id);
    deliveries.push({ recipientKey: `artist:${id}`, artistId: id, items: own, results: own.map(item => results[items.indexOf(item)]) });
  }
  const outcomes = await Promise.allSettled(deliveries.map(async delivery => {
    const complete = delivery.results.every(result => result?.status === 'fulfilled' && result.value?.bytes?.length);
    if (certificateOnly && !complete) return { sent: false, reason: 'Certificate still unavailable.' };
    const key = { orderId: order.id, kind: certificateOnly ? 'mentor_certificate' : 'mentor_order', recipientKey: delivery.recipientKey };
    if (certificateOnly) {
      const { data: pending, error } = await supabase.from('order_email_log').select('id,sent_at')
        .eq('order_id', order.id).eq('email_kind', key.kind).eq('recipient_key', key.recipientKey).maybeSingle();
      if (error) throw error;
      if (!pending || pending.sent_at) return { sent: false, alreadySent: true };
    }
    const outcome = await sendOrderEmailOnce(supabase, { ...key, untrackedAllowed: !certificateOnly },
      () => sendArtOAddaMentorOrderEmail(supabase, order, delivery.items, delivery.results, { artistId: delivery.artistId }));
    if (outcome.sent && !complete) {
      await sendOrderEmailOnce(supabase, { ...key, kind: 'mentor_certificate', untrackedAllowed: false },
        async () => ({ sent: false, reason: 'Waiting for the certificate to be generated.' }));
    }
    return outcome;
  }));
  const failures = outcomes.filter(result => result.status === 'rejected' || (!result.value.sent && !result.value.alreadySent));
  if (failures.length) return { sent: false, reason: failures.map(result => result.reason?.message || result.value.reason).join(' | ') };
  return { sent: outcomes.some(result => result.value.sent), alreadySent: outcomes.every(result => result.value.alreadySent) };
}

/** Sends a certificate that was not ready when the order email went out. */
export async function sendPendingMentorCertificate(supabase, order, items, coaResults) {
  return notifyArtOAddaMentor(supabase, order, items, coaResults, { certificateOnly: true });
}

export async function sendArtOAddaMentorOrderEmail(supabase, order, paintingItems, coaResults = [], { artistId } = {}) {
  const items = Array.isArray(paintingItems) ? paintingItems : [];
  if (!items.length) return { sent: false, reason: 'This order contains no Art O Adda original paintings.' };
  const testOnly = safe(order.id).startsWith('TEST-ONLY');
  if (!testOnly && items.some(item => (artistId || item.pickup_origin === 'art_o_adda_studio') &&
    !order.shipments?.some(row => row.id && row.items?.some(entry => String(entry?.id) === String(item.id))))) {
    return { sent: false, reason: 'Waiting for the saved painting shipment before sending the pickup action.' };
  }

  const { data: settings, error: settingsError } = await supabase.from('photography_global_settings')
    .select('art_o_adda_mentor_contact').eq('id', 1).maybeSingle();
  if (settingsError) throw settingsError;
  const contact = settings?.art_o_adda_mentor_contact && typeof settings.art_o_adda_mentor_contact === 'object'
    ? settings.art_o_adda_mentor_contact : {};
  let recipient = safe(contact.email).toLowerCase();
  if (artistId) {
    const { data: artist, error } = await supabase.from('artists').select('email,user_id').eq('id', artistId).maybeSingle();
    if (error) throw error;
    recipient = safe(artist?.email).toLowerCase();
    if (!recipient && artist?.user_id && supabase.auth?.admin?.getUserById) {
      const { data, error: authError } = await supabase.auth.admin.getUserById(artist.user_id);
      if (authError) throw authError;
      recipient = safe(data?.user?.email).toLowerCase();
    }
  }
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return { sent: false, reason: artistId ? 'No valid pickup artist email is saved.' : 'No valid Sri Pranab Roy mentor email is saved in Host Vault.' };
  }

  const attachments = [];
  const coaMissing = [];
  for (let index = 0; index < items.length; index += 1) {
    const result = coaResults[index];
    if (result?.status === 'fulfilled' && result.value?.bytes?.length) {
      const serial = safe(result.value.certificate?.serial_no || items[index].coa_serial || items[index].certificate_id || `painting-${index + 1}`)
        .replace(/[^a-z0-9._-]+/gi, '-').slice(0, 100);
      attachments.push({
        filename: `Artiste-Painting-COA-${serial}.pdf`,
        content: Buffer.from(result.value.bytes),
        contentType: 'application/pdf',
      });
    } else {
      coaMissing.push(safe(items[index].title || items[index].id || `Painting ${index + 1}`));
    }
  }
  const certificateNote = !coaMissing.length
    ? `The signed Certificate of Authenticity for ${items.length === 1 ? 'this painting is' : 'each painting is'} attached, ready to print.`
    : `The Certificate of Authenticity for ${coaMissing.join(', ')} is still being prepared and will follow in a separate email.`;

  const rows = items.map((item, index) => {
    const title = safe(item.title || item.painting_title || `Art O Adda painting ${index + 1}`);
    const artist = safe(item.artist_name || 'Art O Adda Artist');
    const exactSize = paintingSizeInInches(item);
    const dims = exactSize ? `${exactSize} inches` : safe(item.dimensions || 'Dimensions not recorded');
    const certificate = coaResults[index]?.status === 'fulfilled' ? coaResults[index].value?.certificate : null;
    const serial = safe(certificate?.serial_no || item.coa_serial) || 'Pending certificate generation';
    const presentation = safe(item.art_o_adda_presentation_label || item.presentation_label || item.delivery_format_other || item.delivery_format) || 'Not recorded';
    const frame = item.art_o_adda_frame;
    const frameDetails = frame ? [frame.id, frame.name, frame.finish, frame.color].map(safe).filter(Boolean).join(' · ') : '';
    const split = itemBreakdown(item);
    return {
      title, artist, dims, split,
      text: [
        `${index + 1}. ${title}`,
        `   Contributing artist: ${artist}`,
        `   Medium / dimensions: ${safe(item.medium) || 'Medium not recorded'} · ${dims}`,
        `   Surface: ${paintingSurface(item)}`,
        `   Presentation: ${safe(item.delivery_format_other || item.delivery_format) || 'Not recorded'}`,
        `   Collector-selected presentation: ${presentation}`,
        ...(frameDetails ? [`   Selected frame: ${frameDetails}`] : []),
        `   COA serial: ${serial}`,
        `   Artwork sale value (excl. packing): ${money(split.gross - split.packing)}`,
        `   Artist share (70%): ${money(split.artistShare)}`,
        `   Mentor share (15%): ${money(split.mentorShare)}`,
        `   Artiste platform share (15%): ${money(split.platformShare)}`,
        ...(split.packing > 0 ? [`   Artist protective packing recovery: ${money(split.packing)}`] : []),
        `   Total artwork line: ${money(split.gross)}`,
      ].join('\n'),
      html: `<tr><td style="padding:13px 10px;border-bottom:1px solid #e7ddce"><b>${escapeHtml(title)}</b><br><span style="color:#655b50">Artist: ${escapeHtml(artist)}<br>Medium / dimensions: ${escapeHtml(safe(item.medium) || 'Not recorded')} · ${escapeHtml(dims)}<br>COA serial: ${escapeHtml(serial)}<br>Collector-selected presentation: ${escapeHtml(presentation)}${frameDetails ? "<br>Selected frame: " + escapeHtml(frameDetails) : ""}<br>Surface: ${escapeHtml(paintingSurface(item))}<br>Presentation: ${escapeHtml(safe(item.delivery_format_other || item.delivery_format) || 'Not recorded')}</span></td><td style="padding:13px 10px;border-bottom:1px solid #e7ddce;text-align:right;white-space:nowrap">${escapeHtml(money(split.gross))}<br><small style="display:block;color:#665d52;text-align:right">Artist 70%: ${escapeHtml(money(split.artistShare))}<br>Mentor 15%: ${escapeHtml(money(split.mentorShare))}<br>Artiste 15%: ${escapeHtml(money(split.platformShare))}${split.packing > 0 ? `<br>Packing recovery: ${escapeHtml(money(split.packing))}` : ''}</small></td></tr>`,
    };
  });

  const orderRef = safe(order.merchant_order_ref || order.order_ref || order.id);
  const buyerName = safe(order.customer_name || order.buyer_name || 'Collector');
  const buyerEmail = safe(order.customer_email || order.buyer_email || 'Not supplied');
  const buyerPhone = safe(order.customer_phone || order.buyer_phone || 'Not supplied');
  const address = [
    order.shipping_address || order.buyer_address,
    order.locality,
    order.city,
    order.state,
    order.pincode || order.buyer_pincode,
    order.buyer_country || order.country,
  ].map(safe).filter(Boolean).join(', ') || 'Not recorded';
  const paidAt = order.paid_at ? new Date(order.paid_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : 'Verified payment';
  const shipping = Number(order.shipping_amount ?? order.shipping_price ?? 0);
  const packingTotal = items.reduce((sum, item) => sum + Number(item.self_packing_cost || 0), 0);
  const totalMentorShare = items.reduce((sum, item) => sum + Number(item.organization_fee || 0), 0);
  const payoutNote = safe(contact.payout_note);
  const phone = safe(contact.phone);
  const whatsapp = safe(contact.whatsapp);

  const actions = new Map();
  const pickups = items.map(item => {
    const shipment = order.shipments?.find(row => Array.isArray(row.items) &&
      row.items.some(entry => entry?.id && String(entry.id) === String(item.id)));
    const date = new Date(shipment?.pickup_not_before_at || '');
    const earliest = Number.isFinite(date.getTime())
      ? date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
      : order.earliestPickup;
    const studio = item.pickup_origin === 'art_o_adda_studio';
    const responsible = studio ? 'Sri Pranab Roy / Art O Adda' : safe(item.artist_name) || 'Contributing artist';
    const certificatesReady = items.every((entry, index) => !shipment?.items?.some(line => String(line?.id) === String(entry.id))
      || (coaResults[index]?.status === 'fulfilled' && coaResults[index].value?.bytes?.length));
    if (shipment?.id && certificatesReady && Number(shipment.courier_id) >= 0 && (artistId || studio) && !testOnly) {
      actions.set(shipment.id, { title: safe(item.title), url: buildDispatchReadyUrl(order.id, shipment.id, order.paid_at) });
    }
    return [safe(item.title), safe(item.artist_name),
      `Print the COA, pack and schedule pickup: ${responsible}`,
      safe(shipment?.pickup_location),
      [shipment?.pickup_address, shipment?.pickup_landmark, shipment?.pickup_locality, shipment?.pickup_city, shipment?.pickup_state, shipment?.pickup_pincode].map(safe).filter(Boolean).join(', '),
      shipment?.pickup_phone && `Pickup phone: ${safe(shipment.pickup_phone)}`,
      shipment?.courier_name && `Selected courier: ${safe(shipment.courier_name)}`,
      earliest && 'Earliest pickup (IST): ' + earliest,
      shipment?.awb_code ? 'AWB: ' + safe(shipment.awb_code) : 'Courier confirmation pending'].filter(Boolean).join(' / ');
  });
  const responsibility = artistId
    ? 'Your personal address was selected for pickup. Print the attached A5 Certificate of Authenticity at actual size, include it with the painting, pack and seal the parcel, then confirm packed to schedule Shiprocket pickup. You are responsible for printing and courier handover.'
    : 'For Art O Adda studio pickups, Sri Pranab Roy / Art O Adda must print the attached A5 certificate at actual size, include it with the painting, pack and seal the parcel, and confirm packed to schedule Shiprocket pickup. For personal-address pickups, the contributing artist receives their own certificate and pickup action and is responsible for printing, scheduling and handover. This mentor copy does not include actions for personal-address pickups.';
  const printInstructions = 'COA printing: single-sided A5 portrait (148 × 210 mm), at 100% actual size, on 300–350 GSM archival cotton rag / warm ivory matte cardstock, as in the PhotoStop workflow. Check the artwork title, artist, dimensions and COA serial against the painting before enclosing it. Confirm packed only after the painting and its certificate are safely packed and sealed.';
  const actionText = [...actions.values()].map(action => `${action.title} · Confirm Packed & Schedule Courier Pickup: ${action.url}`);
  const actionHtml = [...actions.values()].map(action => `<p>${escapeHtml(action.title)}</p><p style="margin:22px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#2F4239;color:#F7F1E3;padding:14px 20px;text-decoration:none;font-weight:bold">Confirm Packed &amp; Schedule Courier Pickup</a></p>`).join('');

  const text = [
    'Art O Adda — New Paid Painting Order',
    `Order reference: ${orderRef}`,
    `Payment verified: ${paidAt}`,
    '',
    'COLLECTOR DETAILS',
    `Name: ${buyerName}`,
    `Email: ${buyerEmail}`,
    `Phone: ${buyerPhone}`,
    `Delivery address: ${address}`,
    '',
    'ART O ADDA PAINTINGS & SALE BREAKDOWN',
    ...rows.map((row) => row.text),
    'PICKUP SUMMARY', ...pickups,
    responsibility, printInstructions, ...actionText,
    '',
    `Total Art O Adda mentor share (15%): ${money(totalMentorShare)}`,
    `Artist protective packing recovery: ${money(packingTotal)}`,
    `Courier shipping: ${money(shipping)}`,
    `Order total paid: ${money(order.total_amount ?? order.amount_paise / 100)}`,
    '',
    `Mentor phone: ${phone || 'Not saved'}`,
    `Mentor WhatsApp: ${whatsapp || 'Not saved'}`,
    ...(payoutNote ? ['', 'PAYOUT UPI / BANK NOTE', payoutNote] : []),
    '',
    certificateNote,
    '',
    'Warm regards,',
    'Artiste™ — THE INDIAN ART HOUSE',
  ].join('\n');

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#ECE2D0;color:#2F4239;font-family:Arial,sans-serif"><div style="max-width:760px;margin:0 auto;padding:28px;background:#fffdf8;border:1px solid #D5C5AA"><p style="font-size:11px;font-weight:bold;letter-spacing:.18em;text-transform:uppercase">Artiste™ · THE INDIAN ART HOUSE</p><h1 style="font:400 28px Georgia,serif">New Paid Art O Adda Painting Order</h1><p>A new collector order containing Art O Adda original painting(s) has been paid and verified.</p><table style="width:100%;border-collapse:collapse;margin:18px 0"><tr><td style="padding:10px;background:#F7F2E7;border:1px solid #e7ddce"><b>Order reference</b><br>${escapeHtml(orderRef)}</td><td style="padding:10px;background:#F7F2E7;border:1px solid #e7ddce"><b>Payment verified (IST)</b><br>${escapeHtml(paidAt)}</td></tr></table><h2 style="font-size:12px;letter-spacing:.13em">COLLECTOR DETAILS</h2><div style="padding:14px;background:#F7F2E7;line-height:1.7">${escapeHtml(buyerName)}<br>${escapeHtml(buyerEmail)}<br>${escapeHtml(buyerPhone)}<br>${escapeHtml(address)}</div><h2 style="margin-top:24px;font-size:12px;letter-spacing:.13em">ARTWORK &amp; SALE BREAKDOWN</h2><table style="width:100%;border-collapse:collapse"><thead><tr style="background:#F7F2E7"><th style="padding:10px;text-align:left">Painting &amp; contributing artist</th><th style="padding:10px;text-align:right">Sale value &amp; share split</th></tr></thead><tbody>${rows.map((row) => row.html).join('')}</tbody></table><div style="margin-top:16px;padding:15px;background:#F7F2E7;line-height:1.8"><b>Total mentor 15% share: ${escapeHtml(money(totalMentorShare))}</b><br>Artist protective packing recovery: ${escapeHtml(money(packingTotal))}<br>Courier shipping: ${escapeHtml(money(shipping))}<br>Order total paid: <b>${escapeHtml(money(order.total_amount ?? order.amount_paise / 100))}</b></div><h2 style="margin-top:24px;font-size:12px;letter-spacing:.13em">PICKUP SUMMARY</h2><p>${pickups.map(escapeHtml).join('<br>')}</p><p>${escapeHtml(responsibility)}</p><p>${escapeHtml(printInstructions)}</p>${actionHtml}<h2>MENTOR PAYOUT DETAILS</h2><p style="line-height:1.7">Phone: ${escapeHtml(phone || 'Not saved')}<br>WhatsApp: ${escapeHtml(whatsapp || 'Not saved')}${payoutNote ? `<br>UPI / Bank note: ${escapeHtml(payoutNote)}` : ''}</p><p style="margin-top:24px;padding:13px;border-left:3px solid #B88746;background:#F9F4EA">${escapeHtml(certificateNote)}</p><p style="margin-top:25px;font-size:12px">Warm regards,<br><b>Artiste™ — THE INDIAN ART HOUSE</b></p></div></body></html>`;

  await sendMailReliably(createMailTransport('Art O Adda mentor emails'), {
    from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
    replyTo: process.env.SMTP_USER,
    to: recipient,
    subject: `New paid Art O Adda order · ${orderRef}${coaMissing.length ? '' : ' · Certificate attached'}`,
    text,
    html,
    attachments,
  });
  return { sent: true, recipient, attachmentCount: attachments.length, mentorShare: money(totalMentorShare) };
}
