import 'server-only';
import nodemailer from 'nodemailer';

const safe = (value) => String(value ?? '').trim();
const money = (value) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2,
}).format(Number(value || 0));
const escapeHtml = (value) => safe(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

function artistPortalUrl() {
  const configured = safe(process.env.NEXT_PUBLIC_SITE_URL);
  const origin = configured
    ? new URL(/^https?:\/\//i.test(configured) ? configured : `https://${configured}`).origin
    : 'https://artiste-theindianarthouse.vercel.app';
  return `${origin}/artist`;
}

function smtpTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP is not configured for Artist sale notifications.');
  }
  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    tls: { minVersion: 'TLSv1.2' },
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

function itemDimensions(item = {}) {
  const explicit = safe(item.dimensions || item.exact_dimensions || item.artwork_dimensions);
  if (explicit) return explicit;
  const width = Number(item.artwork_width_in || item.width_in || item.width || 0);
  const height = Number(item.artwork_height_in || item.height_in || item.height || 0);
  return width > 0 && height > 0 ? `${width} × ${height} in` : 'As recorded in the Artist Portal';
}

function isPhotography(item = {}, artist = {}) {
  return String(item.category || '').toLowerCase() === 'photography'
    || item.print_lab_managed === true
    || String(item.creator_role || artist.creator_role || '').toLowerCase() === 'photographer';
}

async function ensureArtistNotificationRow(supabase, orderId) {
  const { error } = await supabase.from('order_customer_notifications').upsert(
    { order_id: orderId },
    { onConflict: 'order_id', ignoreDuplicates: true },
  );
  if (error) throw error;
}

async function claimArtistNotification(supabase, orderId) {
  // A single order-level claim serializes webhook and browser-verification
  // delivery. We deliberately do not reclaim an ambiguous `sending` state:
  // SMTP cannot offer exactly-once delivery after a process crash.
  const { data, error } = await supabase.from('order_customer_notifications')
    .update({
      artist_email_status: 'sending',
      artist_email_last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('order_id', orderId)
    .is('artist_email_sent_at', null)
    .in('artist_email_status', ['pending', 'failed', 'not_configured'])
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function loadArtistsAndRecipients(supabase, order, items) {
  const artistIds = [...new Set([
    ...items.map((item) => safe(item?.artist_id)).filter(Boolean),
    safe(order.artist_id),
  ])];
  if (!artistIds.length) return [];

  const { data: artists, error } = await supabase.from('artists')
    .select('id,user_id,artist_name,email,creator_role')
    .in('id', artistIds);
  if (error) throw error;

  const rows = new Map((artists || []).map((artist) => [String(artist.id), artist]));
  const results = [];
  for (const artistId of artistIds) {
    const artist = rows.get(String(artistId));
    if (!artist) continue;
    let email = safe(artist.email).toLowerCase();
    if (!email && artist.user_id && supabase.auth?.admin?.getUserById) {
      const { data: authData, error: authError } = await supabase.auth.admin.getUserById(artist.user_id);
      if (authError) console.warn(`Could not resolve Artist auth email for ${artistId}:`, authError.message);
      email = safe(authData?.user?.email).toLowerCase();
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    results.push({ ...artist, email });
  }
  return results;
}

function buildArtistSaleContent(order, items, artists) {
  const ref = safe(order.merchant_order_ref || order.id);
  const portal = artistPortalUrl();
  const collectorCity = safe(order.city || order.buyer_city || order.shipping_city) || 'Not recorded';
  const collectorPin = safe(order.pincode || order.buyer_pincode || order.shipping_pincode) || 'Not recorded';
  const artistById = new Map(artists.map((artist) => [String(artist.id), artist]));
  const lines = [
    'Artiste™ — THE INDIAN ART HOUSE',
    'A new artwork sale has been confirmed. Congratulations!',
    `Order ID: ${ref}`,
    `Collector city / PIN: ${collectorCity} / ${collectorPin}`,
    '',
  ];
  const htmlRows = [];

  for (const item of items) {
    const artist = artistById.get(String(item.artist_id || order.artist_id || ''));
    if (!artist) continue;
    const title = safe(item.title || item.painting_title) || 'Artwork';
    const photo = isPhotography(item, artist);
    const payout = Number(item.artist_payout ?? Math.max(0, Number(item.price || 0) - Number(item.platform_fee || 0)));
    lines.push(`${photo ? 'FINE-ART PHOTOGRAPHY' : 'ORIGINAL PAINTING'}: ${title}`);
    if (photo) {
      lines.push(`Chosen edition size: ${safe(item.edition_size || item.edition_limit || item.edition || item.dimensions) || 'As selected by the collector'}`);
      lines.push(`Photography grade: ${safe(item.edition_grade_name || item.edition_grade || item.photography_grade || item.grade_label) || 'As selected at checkout'}`);
    } else {
      lines.push(`Dimensions: ${itemDimensions(item)}`);
      lines.push(`Packaging method: ${safe(item.packing_method || item.packaging_method || item.packing_mode) || 'As recorded in the Artist Portal'}`);
      lines.push(`Net Artist payout recorded: ${money(payout)} (pending release according to the Artist payout ledger).`);
    }
    lines.push('');
    htmlRows.push(`<tr><td style="padding:13px 14px;border-bottom:1px solid #dfd3c0"><b>${escapeHtml(title)}</b><br><span style="font:12px Arial,sans-serif;color:#59675e">${photo ? `Fine-Art Photography · Edition: ${escapeHtml(safe(item.edition_size || item.edition_limit || item.edition || 'As selected'))} · Grade: ${escapeHtml(safe(item.edition_grade_name || item.edition_grade || item.photography_grade || item.grade_label || 'As selected'))}` : `Original Painting · ${escapeHtml(itemDimensions(item))}<br>Packaging: ${escapeHtml(safe(item.packing_method || item.packaging_method || item.packing_mode || 'As recorded'))}<br>Net Artist payout recorded: ${escapeHtml(money(payout))} (pending release per payout ledger)`}</span></td></tr>`);
  }

  lines.push(
    'Open your Artist Portal to review the sale and, for original paintings, use “Mark Packed & Schedule Courier Pickup” when the parcel is fully packed.',
    portal,
    '',
    'With regards,',
    'Artiste™ — The Indian Art House',
  );

  const html = `<div style="max-width:680px;margin:0 auto;padding:30px 24px;background:#ECE2D0;color:#2F4239;font-family:Georgia,serif;line-height:1.65"><p style="font:700 11px Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase">Artiste™<br>THE INDIAN ART HOUSE</p><h1 style="font-size:27px;font-weight:400">A new artwork sale is confirmed</h1><p>Congratulations. A collector has acquired your work through Artiste™.</p><div style="padding:16px;background:#fffdf8;border:1px solid #d5c5aa"><p><b>Order ID:</b> ${escapeHtml(ref)}<br><b>Collector city / PIN:</b> ${escapeHtml(collectorCity)} / ${escapeHtml(collectorPin)}</p><table style="width:100%;border-collapse:collapse">${htmlRows.join('')}</table></div><p>Open your Artist Portal to review your sale${items.some((item) => !isPhotography(item, artistById.get(String(item.artist_id || order.artist_id || '')) || {})) ? ' and, once the original painting is fully packed, select “Mark Packed &amp; Schedule Courier Pickup”.' : '.'}</p><p style="margin:26px 0"><a href="${escapeHtml(portal)}" style="display:inline-block;padding:13px 20px;background:#2F4239;color:#fffdf8;text-decoration:none;font:700 12px Arial,sans-serif;letter-spacing:.06em">OPEN ARTIST PORTAL</a></p><p style="font:12px Arial,sans-serif;color:#59675e">${escapeHtml(portal)}</p><p>With regards,<br><b>Artiste™ — The Indian Art House</b></p></div>`;
  return {
    subject: `A new artwork sale · ${ref}`,
    text: lines.join('\n'),
    html,
  };
}

export async function sendArtistOrderSaleNotification(supabase, order) {
  if (!order?.id || String(order.status || '').toLowerCase() !== 'paid') {
    return { sent: false, reason: 'Only paid orders receive Artist sale notifications.' };
  }

  try {
    await ensureArtistNotificationRow(supabase, order.id);
    const items = Array.isArray(order.items) ? order.items.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) : [];
    const artists = await loadArtistsAndRecipients(supabase, order, items);
    if (!artists.length) {
      await supabase.from('order_customer_notifications').update({
        artist_email_status: 'not_configured',
        artist_email_last_error: 'No registered Painter / Photographer email address could be resolved for this order.',
        updated_at: new Date().toISOString(),
      }).eq('order_id', order.id);
      return { sent: false, reason: 'No registered Artist email address could be resolved.' };
    }

    const claim = await claimArtistNotification(supabase, order.id);
    if (!claim) return { sent: false, alreadySent: true, reason: 'Artist sale notification was already sent or is currently processing.' };

    try {
      const content = buildArtistSaleContent(order, items, artists);
      const recipients = [...new Set(artists.map((artist) => artist.email))];
      if (!recipients.length) throw new Error('No valid Artist email recipient was found.');
      const transport = smtpTransport();
      await transport.sendMail({
        from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
        replyTo: process.env.SMTP_USER,
        to: recipients[0],
        ...(recipients.length > 1 ? { bcc: recipients.slice(1) } : {}),
        subject: content.subject,
        text: content.text,
        html: content.html,
      });
      const { error: sentError } = await supabase.from('order_customer_notifications').update({
        artist_email_status: 'sent',
        artist_email_sent_at: new Date().toISOString(),
        artist_email_last_error: null,
        updated_at: new Date().toISOString(),
      }).eq('order_id', order.id);
      if (sentError) throw sentError;
      return { sent: true, recipientCount: recipients.length };
    } catch (sendError) {
      await supabase.from('order_customer_notifications').update({
        artist_email_status: 'failed',
        artist_email_last_error: safe(sendError.message).slice(0, 1800),
        updated_at: new Date().toISOString(),
      }).eq('order_id', order.id);
      throw sendError;
    }
  } catch (error) {
    console.error('Artist sale notification failed:', error?.message || error);
    return { sent: false, reason: error?.message || 'Artist sale notification failed.' };
  }
}
