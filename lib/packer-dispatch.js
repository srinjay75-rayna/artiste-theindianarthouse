import nodemailer from 'nodemailer';
import { createHmac, timingSafeEqual } from 'node:crypto';

const DEADLINE_HOURS = 72;
const safe = (value) => String(value ?? '').trim();
const formatIndiaDateTime = (value) => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short', hour12: true,
}).format(new Date(value));

function dimensionsFor(item) {
  const l = Number(item.length_cm) || 0;
  const b = Number(item.breadth_cm) || 0;
  const d = Number(item.height_cm) || 0;
  return `${l} × ${b} × ${d} cm`;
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

function makeTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SMTP is not configured for packer dispatch email.');
  return nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, tls: { minVersion: 'TLSv1.2' }, auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
}

export async function sendPainterSelfPackNotifications(supabase, order, suppliedRows = null) {
  const shipmentRows = suppliedRows || (await supabase.from('order_shipments')
    .select('id,artist_id,artist_name,courier_id,courier_name,items,awb_code,tracking_url,shiprocket_shipment_id,pickup_address,pickup_landmark,pickup_locality,pickup_city,pickup_state,pickup_pincode,pickup_phone,pickup_contact_name,shipment_status,fulfillment_status,packed_at,shipping_label_url,pickup_scheduled_date')
    .eq('order_id', order.id)).data || [];
  const selfPackRows = shipmentRows.filter((row) => Number(row.courier_id) >= 0 && row.shiprocket_shipment_id
    && !row.items?.some(item => item?.organization_name === 'Art O Adda')
    && !row.packed_at && !['pickup_scheduled', 'packed', 'shipped', 'delivered', 'cancelled'].includes(String(row.fulfillment_status || '').toLowerCase())
    && Array.isArray(row.items) && row.items.some((item) => item?.category !== 'Photography' && item?.print_lab_managed !== true));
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
      const artworks = row.items.filter((item) => item?.category !== 'Photography' && item?.print_lab_managed !== true);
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
