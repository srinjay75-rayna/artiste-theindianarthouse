import 'server-only';
import { createMailTransport, sendMailReliably } from '@/lib/mailer';
import { planOrderEmails, sendOrderEmailOnce } from '@/lib/order-email-log';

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
    .select('id,user_id,artist_name,email,creator_role,organization_name')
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
  const ownTotal = items.reduce((sum, item) => sum + Number(item.price || 0), 0);
  const lines = [
    'Artiste™ — THE INDIAN ART HOUSE',
    'A new artwork sale has been confirmed. Congratulations!',
    `Order ID: ${ref}`,
    'Total allocated to your works: ' + money(ownTotal),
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

      if (item.international_export) lines.push('International order: supply the painting unframed and rolled in a heavy-duty protective tube.');
    }
    const sale = [order.offer_summary, item.bundle_discount_name,
      item.coupon_discount_amount > 0 && 'Coupon ' + item.coupon_code + ' · ' + money(item.coupon_discount_amount) + ' off',
      item.painting_discount_amount > 0 && money(item.painting_discount_amount) + ' artwork discount',
      'Amount allocated to this work: ' + money(item.price),
      'Artist payout: ' + money(payout)].filter(Boolean).join(' · ');
    lines.push(sale, '');
    htmlRows.push(`<tr><td style="padding:13px 14px;border-bottom:1px solid #dfd3c0"><b>${escapeHtml(title)}</b><br>${escapeHtml(sale)}<br><span style="font:12px Arial,sans-serif;color:#59675e">${photo ? `Fine-Art Photography · Edition: ${escapeHtml(safe(item.edition_size || item.edition_limit || item.edition || 'As selected'))} · Grade: ${escapeHtml(safe(item.edition_grade_name || item.edition_grade || item.photography_grade || item.grade_label || 'As selected'))}` : `Original Painting · ${escapeHtml(itemDimensions(item))}<br>Packaging: ${escapeHtml(safe(item.packing_method || item.packaging_method || item.packing_mode || 'As recorded'))}${item.international_export ? '<br><b>International order:</b> supply unframed, rolled in a heavy-duty protective tube.' : ''}`}</span></td></tr>`);
  }

  const pickupAdvice = items.some(item => item.organization_name === 'Art O Adda')
    ? 'For Art O Adda studio pickup, Sri Pranab Roy / Art O Adda handles certificate printing and courier scheduling. For personal-address pickup, use the certificate and pickup action sent in your painting dispatch email; you handle printing, packing and courier handover.'
    : 'For original paintings, use Mark Packed & Schedule Courier Pickup in your Artist Portal when the parcel is fully packed.';
  lines.push(
    'Open your Artist Portal to review the sale. ' + pickupAdvice,
    portal,
    '',
    'With regards,',
    'Artiste™ — The Indian Art House',
  );

  const html = `<div style="max-width:680px;margin:0 auto;padding:30px 24px;background:#ECE2D0;color:#2F4239;font-family:Georgia,serif;line-height:1.65"><p style="font:700 11px Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase">Artiste™<br>THE INDIAN ART HOUSE</p><h1 style="font-size:27px;font-weight:400">A new artwork sale is confirmed</h1><p>Congratulations. A collector has acquired your work through Artiste™.</p><div style="padding:16px;background:#fffdf8;border:1px solid #d5c5aa"><p><b>Order ID:</b> ${escapeHtml(ref)}<br><b>Collector city / PIN:</b> ${escapeHtml(collectorCity)} / ${escapeHtml(collectorPin)}</p><table style="width:100%;border-collapse:collapse">${htmlRows.join('')}<tr><td>Total allocated to your works: ${escapeHtml(money(ownTotal))}</td></tr></table></div><p>Open your Artist Portal to review your sale. ${escapeHtml(pickupAdvice)}</p><p style="margin:26px 0"><a href="${escapeHtml(portal)}" style="display:inline-block;padding:13px 20px;background:#2F4239;color:#fffdf8;text-decoration:none;font:700 12px Arial,sans-serif;letter-spacing:.06em">OPEN ARTIST PORTAL</a></p><p style="font:12px Arial,sans-serif;color:#59675e">${escapeHtml(portal)}</p><p>With regards,<br><b>Artiste™ — The Indian Art House</b></p></div>`;
  return {
    subject: `A new artwork sale · ${ref}`,
    text: lines.join('\n'),
    html,
  };
}

/** Every artist gets a private email holding only their own works and payout. */
async function sendToArtist(order, items, artist) {
  const own = items.filter((item) => String(item.artist_id || order.artist_id || '') === String(artist.id));
  if (!own.length) return { sent: false, reason: `No sold artwork is linked to ${artist.artist_name || 'this artist'}.` };
  const collective = own.filter(item => item.organization_name === 'Art O Adda' ||
    (!item.organization_name && artist.organization_name === 'Art O Adda' && artist.creator_role !== 'Photographer'));
  const ordinary = own.filter(item => !collective.includes(item));
  if (!ordinary.length) return { sent: false, alreadySent: true, reason: 'Handled by the Art O Adda mentor.' };
  const content = buildArtistSaleContent(order, ordinary, [artist]);
  await sendMailReliably(createMailTransport('Artist sale emails'), {
    from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
    replyTo: process.env.SMTP_USER,
    to: artist.email,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
  return { sent: true };
}

export async function sendArtistOrderSaleNotification(supabase, order) {
  if (!order?.id || String(order.status || '').toLowerCase() !== 'paid') {
    return { sent: false, reason: 'Only paid orders receive Artist sale notifications.' };
  }
  const saveStatus = async (status, reason = null) => {
    const { error } = await supabase.from('order_customer_notifications').update({
      artist_email_status: status,
      ...(status === 'sent' ? { artist_email_sent_at: new Date().toISOString() } : {}),
      artist_email_last_error: reason ? safe(reason).slice(0, 1800) : null,
      updated_at: new Date().toISOString(),
    }).eq('order_id', order.id);
    if (error) console.error('Artist email status could not be saved:', error.message);
  };

  try {
    await ensureArtistNotificationRow(supabase, order.id);
    const { data: previous } = await supabase.from('order_customer_notifications').select('artist_email_sent_at').eq('order_id', order.id).maybeSingle();
    if (previous?.artist_email_sent_at) return { sent: false, alreadySent: true, reason: 'Artist sale notification was already sent.' };

    const items = Array.isArray(order.items) ? order.items.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) : [];
    const independent = items.filter(item => item.organization_name !== 'Art O Adda' || item.category === 'Photography');
    if (items.length && !independent.length) return { sent: false, alreadySent: true, reason: 'Mentor handles this order.' };
    const artists = (await loadArtistsAndRecipients(supabase, order, independent)).filter(artist =>
      independent.some(item => String(item.artist_id || order.artist_id) === String(artist.id) &&
        (item.organization_name || artist.organization_name !== 'Art O Adda' || artist.creator_role === 'Photographer')));
    if (!artists.length) {
      const reason = 'No registered Painter / Photographer email address could be resolved for this order.';
      await saveStatus('not_configured', reason);
      return { sent: false, reason };
    }

    const tracked = await planOrderEmails(supabase, order.id, artists.map((artist) => ({ kind: 'artist_sale', recipientKey: artist.id })));
    // Without the log table, one order-level claim still prevents duplicates.
    if (!tracked && !(await claimArtistNotification(supabase, order.id))) {
      return { sent: false, alreadySent: true, reason: 'Artist sale notification was already sent or is currently processing.' };
    }
    const results = await Promise.allSettled(artists.map((artist) => (tracked
      ? sendOrderEmailOnce(supabase, { orderId: order.id, kind: 'artist_sale', recipientKey: artist.id }, () => sendToArtist(order, items, artist))
      : sendToArtist(order, items, artist))));
    const failures = results
      .filter((result) => result.status === 'rejected' || (!result.value.sent && !result.value.alreadySent))
      .map((result) => result.reason?.message || result.value?.reason || 'Not sent');
    if (failures.length) {
      await saveStatus('failed', failures.join(' | '));
      return { sent: false, reason: failures.join(' | ') };
    }
    const sentCount = results.filter((result) => result.value.sent).length;
    if (!sentCount) return { sent: false, alreadySent: true, reason: 'Artist sale notification is already being processed.' };
    await saveStatus('sent');
    return { sent: true, recipientCount: sentCount };
  } catch (error) {
    console.error('Artist sale notification failed:', error?.message || error);
    await saveStatus('failed', error?.message);
    return { sent: false, reason: error?.message || 'Artist sale notification failed.' };
  }
}
