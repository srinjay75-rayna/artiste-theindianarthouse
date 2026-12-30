import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { isAdminRequest } from '@/lib/admin-auth';
import {
  assignShiprocketAwb,
  getLowestRateServiceableCourier,
  getRatesForGroup,
  getNextBusinessPickupAt,
  requestShiprocketPickup,
  ensureShiprocketPickupLocation,
  updateShiprocketOrderPickupLocation,
  shiprocketRequest,
  isShiprocketAuthorizationFailure,
  isValidShiprocketId,
} from '@/lib/shiprocket';
import { getGaneshPartnerContact, verifyReadyPickupToken } from '@/lib/packer-dispatch';
import { photographyPartnerForGrade } from '@/lib/photography-partners';
import { fulfilPaidOrder } from '@/lib/order-processing';
import { registerArtOAddaStudioPickup } from '@/lib/art-o-adda-pickup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (value) => String(value ?? '').trim();
const scheduledStates = new Set(['pickup_scheduled', 'shipped', 'in_transit', 'out_for_delivery', 'delivered']);
const lower = (value) => clean(value).toLowerCase();

function resolveCourierName(shiprocketAssignedCourierName, existingOrder) {
  return clean(shiprocketAssignedCourierName)
    || clean(existingOrder?.courier_name)
    || clean(existingOrder?.selected_courier)
    || clean(existingOrder?.shipping_courier)
    || 'Shiprocket Courier';
}

function smtpTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP is not configured for dispatch-label email.');
  }
  return nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465,
    tls: { minVersion: 'TLSv1.2' }, auth: { user, pass },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
  });
}

function responseLabelUrl(result) {
  const value = result?.label_url || result?.response?.data?.label_url || result?.data?.label_url
    || result?.label?.url || result?.response?.label_url || result?.data?.label?.url || '';
  return /^https:\/\//i.test(String(value)) ? String(value) : '';
}
function responseDocumentUrl(result) {
  const value = result?.manifest_url || result?.invoice_url || result?.url
    || result?.response?.data?.manifest_url || result?.response?.data?.invoice_url
    || result?.data?.manifest_url || result?.data?.invoice_url || result?.data?.url || '';
  return /^https:\/\//i.test(String(value)) ? String(value) : '';
}

async function generateShippingDocuments(shipment) {
  const result = { shipping_label_url: shipment.shipping_label_url || null, manifest_url: shipment.manifest_url || null, invoice_url: shipment.invoice_url || null };
  const shiprocketShipmentId = Number(shipment.shiprocket_shipment_id);
  if (!result.shipping_label_url && Number.isSafeInteger(shiprocketShipmentId) && shiprocketShipmentId > 0) {
    try {
      const label = await shiprocketRequest('/courier/generate/label', {
        method: 'POST', body: JSON.stringify({ shipment_id: [shiprocketShipmentId] }),
      });
      result.shipping_label_url = responseLabelUrl(label) || null;
    } catch (error) { console.error('Shiprocket label generation failed:', error.message); }
  }
  if (!result.manifest_url && Number.isSafeInteger(shiprocketShipmentId) && shiprocketShipmentId > 0) {
    try {
      const manifest = await shiprocketRequest('/manifests/generate', {
        method: 'POST', body: JSON.stringify({ shipment_id: [shiprocketShipmentId] }),
      });
      result.manifest_url = responseDocumentUrl(manifest) || null;
    } catch (error) { console.warn('Shiprocket manifest generation failed:', error.message); }
  }
  const shiprocketOrderId = Number(shipment.shiprocket_order_id);
  if (!result.invoice_url && Number.isSafeInteger(shiprocketOrderId) && shiprocketOrderId > 0) {
    try {
      const invoice = await shiprocketRequest('/orders/print/invoice', {
        method: 'POST', body: JSON.stringify({ ids: [shiprocketOrderId] }),
      });
      result.invoice_url = responseDocumentUrl(invoice) || null;
    } catch (error) { console.warn('Shiprocket invoice generation failed:', error.message); }
  }
  return result;
}

async function notifyPacker(supabase, order, shipment, documents) {
  const hasLabel = Boolean(clean(documents.shipping_label_url));
  if (shipment.dispatch_email_sent_at && (!hasLabel || shipment.dispatch_email_label_sent_at)) return { sent: false, alreadySent: true };
  const items = Array.isArray(shipment.items) ? shipment.items : [];
  const photography = items.some((item) => item?.category === 'Photography' || item?.print_lab_managed === true);
  let recipient = '';
  let packerName = '';
  const copyAddresses = [];
  if (photography) {
    const { data: settings, error } = await supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle();
    if (error) throw error;
    const grade = Number(items.find((item) => item?.category === 'Photography' || item?.print_lab_managed === true)?.edition_grade || 1);
    const partner = photographyPartnerForGrade(settings || {}, grade);
    recipient = clean(partner.email || (grade >= 1 && grade <= 4 ? process.env.PHOTOSTOP_EMAIL : ''));
    packerName = clean(partner.name || (grade === 5 ? 'Photography production partner' : 'PhotoStop'));
  } else if (items.some(item => item?.organization_name === 'Art O Adda')) {
    const { data: settings, error } = await supabase.from('photography_global_settings').select('art_o_adda_mentor_contact').eq('id', 1).maybeSingle();
    if (error) throw error;
    recipient = clean(settings?.art_o_adda_mentor_contact?.email);
    packerName = 'Sri Pranab Roy / Art O Adda';
  } else {
    if (!shipment.artist_id) throw new Error('Painter profile is missing for this shipment; label email could not be addressed.');
    const { data: artist, error } = await supabase.from('artists').select('email,artist_name').eq('id', shipment.artist_id).maybeSingle();
    if (error) throw error;
    const artistEmail = clean(artist?.email);
    const partnerPackedPainting = items.some((item) => item?.packing_mode === 'partner')
      && !items.some(item => item?.organization_name === 'Art O Adda');
    if (partnerPackedPainting) {
      const contact = await getGaneshPartnerContact(supabase);
      recipient = clean(contact.partner_email);
      packerName = clean(contact.partner_business_name || contact.ledger_name || 'Ganesh Packers and Movers');
      if (artistEmail) copyAddresses.push(artistEmail);
    } else {
      recipient = artistEmail;
      packerName = clean(artist?.artist_name || shipment.artist_name || 'Painter');
    }
  }
  if (!recipient) throw new Error('The responsible Painter / production-partner email is not configured.');
  const hostEmail = clean(process.env.HOST_ALERT_EMAIL || process.env.SMTP_USER);
  if (!items.some(item => item?.organization_name === 'Art O Adda')) copyAddresses.push(hostEmail);
  const cc = [...new Set(copyAddresses.map((email) => email.toLowerCase()).filter((email) => email && email !== recipient.toLowerCase()))];
  const labelUrl = clean(documents.shipping_label_url);
  const attachments = [];
  if (labelUrl) {
    try {
      const parsed = new URL(labelUrl);
      if (parsed.protocol === 'https:') {
        const response = await fetch(parsed.toString(), { cache: 'no-store', signal: AbortSignal.timeout(15000) });
        if (response.ok && (response.headers.get('content-type') || '').toLowerCase().includes('pdf')) {
          const bytes = Buffer.from(await response.arrayBuffer());
          if (bytes.length > 0 && bytes.length <= 15 * 1024 * 1024) attachments.push({ filename: `Artiste-Shipping-Label-${clean(order.merchant_order_ref || order.id)}.pdf`, content: bytes, contentType: 'application/pdf' });
        }
      }
    } catch (error) { console.warn('Could not attach Shiprocket label PDF; secure download link remains in email:', error.message); }
  }
  const subject = `Shipping label & courier pickup · ${clean(order.merchant_order_ref || order.id)}`;
  const message = [
    `Artiste™ — THE INDIAN ART HOUSE`,
    `Hello ${packerName},`,
    `Order: ${clean(order.merchant_order_ref || order.id)}`,
    `Artwork(s): ${items.map((item) => clean(item.title)).filter(Boolean).join('; ') || clean(order.painting_title)}`,
    `Assigned courier: ${clean(shipment.courier_name)}`,
    `AWB tracking number: ${clean(shipment.awb_code)}`,
    `Scheduled pickup date: ${clean(shipment.pickup_scheduled_date)}`,
    `Download / print 1-page shipping label: ${labelUrl || 'Label URL was not returned by Shiprocket; contact Artiste™ Host.'}`,
    '',
    'Please print the 1-page AWB shipping label, tape it flat and securely on the outside of the packed box, and hand the parcel to the assigned courier rider at the scheduled pickup. Keep the AWB visible and do not cover the barcode.',
  ].join('\n');
  const transport = smtpTransport();
  await transport.sendMail({
    from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
    replyTo: process.env.SMTP_USER,
    to: recipient,
    ...(cc.length ? { cc } : {}),
    subject,
    text: message,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.65"><pre style="white-space:pre-wrap;font-family:Arial,sans-serif">${message.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))}</pre>${labelUrl ? `<p><a href="${labelUrl}">Download / Print Shipping Label (PDF)</a></p>` : ''}</div>`,
    attachments,
  });
  const emailSentAt = new Date().toISOString();
  const emailPatch = { dispatch_email_sent_at: shipment.dispatch_email_sent_at || emailSentAt, last_fulfillment_error: null };
  if (hasLabel) emailPatch.dispatch_email_label_sent_at = emailSentAt;
  const { error: emailSaveError } = await supabase.from('order_shipments')
    .update(emailPatch)
    .eq('id', shipment.id);
  if (emailSaveError) console.warn('Dispatch email sent, but sent marker could not be saved:', emailSaveError.message);
  return { sent: true };
}

async function loadOrderAndShipment(supabase, orderId, shipmentId) {
  const [{ data: order, error: orderError }, { data: shipment, error: shipmentError }] = await Promise.all([
    supabase.from('orders').select('*').eq('id', orderId).maybeSingle(),
    supabase.from('order_shipments').select('*').eq('id', shipmentId).eq('order_id', orderId).maybeSingle(),
  ]);
  if (orderError) throw orderError;
  if (shipmentError) throw shipmentError;
  if (!order || !shipment) throw new Error('The order or shipment could not be found.');
  return { order, shipment };
}

async function saveDocuments(supabase, orderId, shipmentId, docs) {
  const { error: shipmentError } = await supabase.from('order_shipments').update(docs).eq('id', shipmentId).eq('order_id', orderId);
  if (shipmentError) throw shipmentError;
  const orderPatch = {};
  for (const key of ['shipping_label_url', 'manifest_url', 'invoice_url']) if (docs[key]) orderPatch[key] = docs[key];
  if (Object.keys(orderPatch).length) {
    const { error } = await supabase.from('orders').update(orderPatch).eq('id', orderId);
    if (error) console.warn('Shipment documents saved, but order summary document URLs could not be updated:', error.message);
  }
}

export async function GET(request) {
  try {
    const url = new URL(request.url);
    const orderId = clean(url.searchParams.get('orderId'));
    const shipmentId = clean(url.searchParams.get('shipmentId'));
    const token = clean(url.searchParams.get('token'));
    if (!orderId || !shipmentId || !token) return NextResponse.json({ error: 'The signed dispatch link is incomplete.' }, { status: 400 });
    const supabase = requireServiceRole();
    const { order, shipment } = await loadOrderAndShipment(supabase, orderId, shipmentId);
    if (lower(order.status) !== 'paid' || !order.paid_at || !verifyReadyPickupToken(order.id, shipment.id, order.paid_at, token)) {
      return NextResponse.json({ error: 'This production dispatch link is invalid or no longer available.' }, { status: 401 });
    }
    const items = Array.isArray(shipment.items) ? shipment.items : [];
    const titles = items.map((item) => clean(item?.title || item?.painting_title || item?.name)).filter(Boolean);
    const sizes = items.map((item) => clean(item?.dimensions || item?.print_size || item?.frame_size || item?.selected_size)).filter(Boolean);
    return NextResponse.json({
      ok: true,
      order_id: order.id,
      order_ref: order.merchant_order_ref || order.id,
      shipment_id: shipment.id,
      artwork_title: titles.join(' · ') || clean(order.painting_title) || 'Artwork production order',
      artwork_size: sizes.join(' · ') || 'Refer to the order specification',
      courier_name: clean(shipment.courier_name || order.courier_name || order.selected_courier || order.shipping_courier || 'Selected Shiprocket Courier'),
      awb_code: shipment.awb_code || null,
      shipping_label_url: shipment.shipping_label_url || null,
      fulfillment_status: shipment.fulfillment_status || order.fulfillment_status || 'awaiting_packing',
      pickup_scheduled_date: shipment.pickup_scheduled_date || order.pickup_scheduled_date || null,
    });
  } catch (error) {
    console.error('Signed dispatch details could not be loaded:', error?.message || error);
    return NextResponse.json({ error: 'Could not load the production dispatch details.' }, { status: 500 });
  }
}

export async function POST(request) {
  let claimedShipmentId = '';
  try {
    const body = await request.json();
    const orderId = clean(body.orderId);
    const shipmentId = clean(body.shipmentId);
    const token = clean(body.token);
    const selectedPickupDate = clean(body.pickup_date || body.pickupDate);
    if (selectedPickupDate && !/^\d{4}-\d{2}-\d{2}$/.test(selectedPickupDate)) return NextResponse.json({ error: 'Choose a valid pickup date.' }, { status: 400 });
    if (!orderId || !shipmentId) return NextResponse.json({ error: 'Order ID and shipment ID are required.' }, { status: 400 });
    const supabase = requireServiceRole();
    let { order, shipment } = await loadOrderAndShipment(supabase, orderId, shipmentId);
    shipment = {
      ...shipment,
      awb_code: clean(shipment.awb_code || order.awb_code || order.shiprocket_awb_code),
      shiprocket_shipment_id: shipment.shiprocket_shipment_id || order.shiprocket_shipment_id || null,
      courier_name: resolveCourierName(shipment.courier_name || order.courier_name, order),
    };
    if (lower(order.status) === 'cancelled' || lower(order.fulfillment_status) === 'cancelled' || order.cancellation_claimed_at) {
      return NextResponse.json({ error: 'This order has been cancelled by the collector and must not be dispatched.' }, { status: 409 });
    }
    if (!['paid', 'confirmed', 'awaiting_packing'].includes(lower(order.status)) && lower(order.fulfillment_status) !== 'awaiting_packing') {
      return NextResponse.json({ error: 'Only a paid order awaiting packing can be dispatched.' }, { status: 409 });
    }

    let authorized = false;
    let authMode = '';
    if (token && verifyReadyPickupToken(order.id, shipment.id, order.paid_at, token)) {
      authorized = true; authMode = 'magic';
    }
    if (!authorized && await isAdminRequest(request)) {
      authorized = true; authMode = 'host';
    }
    if (!authorized) {
      const artistUser = await getUserFromRequest(request, { accountType: 'artist', optional: true });
      if (artistUser && artistUser.profileId && String(artistUser.profileId) === String(shipment.artist_id)
        && artistUser.user_metadata?.creator_role !== 'Photographer') {
        authorized = true; authMode = 'artist';
      }
    }
    if (!authorized) return NextResponse.json({ error: 'Sign in to the linked Painter account or use the signed production-partner link.' }, { status: 401 });

    const itemList = Array.isArray(shipment.items) ? shipment.items : [];
    const photography = itemList.some((item) => item?.category === 'Photography' || item?.print_lab_managed === true);
    if (authMode === 'artist' && (photography || !shipment.artist_id)) {
      return NextResponse.json({ error: 'This shipment is not assigned to your Painter account.' }, { status: 403 });
    }
    const partnerPackedPainting = !photography && itemList.some((item) => item?.packing_mode === 'partner');
    const artOAddaPainting = !photography && itemList.length > 0 && itemList.every(item => item?.organization_name === 'Art O Adda');
    if (authMode === 'magic' && !photography && !partnerPackedPainting && !artOAddaPainting) {
      return NextResponse.json({ error: 'This signed dispatch link is not valid for this production shipment.' }, { status: 403 });
    }

    // Local collection / delivery choices are not Shiprocket shipments and must
    // never trigger a carrier draft as part of this recovery path.
    if (Number(shipment.courier_id) < 0) {
      return NextResponse.json({ error: 'This order uses a local collection / delivery option and does not have a Shiprocket courier pickup.' }, { status: 409 });
    }

    let shiprocketShipmentId = isValidShiprocketId(shipment.shiprocket_shipment_id)
      ? Number(shipment.shiprocket_shipment_id)
      : isValidShiprocketId(order.shiprocket_shipment_id)
        ? Number(order.shiprocket_shipment_id)
        : 0;
    if (shiprocketShipmentId && !isValidShiprocketId(shipment.shiprocket_shipment_id)) {
      const { error: shipmentSyncError } = await supabase.from('order_shipments')
        .update({ shiprocket_shipment_id: String(shiprocketShipmentId) })
        .eq('id', shipment.id);
      if (shipmentSyncError) throw new Error(`Could not sync the previously saved Shiprocket shipment ID: ${shipmentSyncError.message}`);
      shipment.shiprocket_shipment_id = String(shiprocketShipmentId);
    }
    if (!shiprocketShipmentId) {
      const validOrderId = isValidShiprocketId(shipment.shiprocket_order_id) || isValidShiprocketId(order.shiprocket_order_id);
      const oldAuthorizationNote = [
        shipment.last_fulfillment_error, shipment.shipment_note, shipment.dispatch_note,
        shipment.shiprocket_error, shipment.shipment_status,
        order.dispatch_note, order.shiprocket_error, order.shipment_note,
      ].filter(Boolean).join(' ');
      const authRejected = isShiprocketAuthorizationFailure(oldAuthorizationNote);
      const creationState = lower(shipment.shipment_creation_status);
      const mayRecreate = !validOrderId && (
        authRejected
        || !creationState
        || ['pending', 'failed'].includes(creationState)
      );

      // A Shiprocket order ID without a shipment ID may already exist remotely.
      // Do not create another remote order; only Host verification can resolve it.
      if (validOrderId) {
        return NextResponse.json({
          error: 'A Shiprocket order exists but its shipment ID is missing. Host verification is required; a duplicate draft will not be created.',
        }, { status: 409 });
      }

      if (['submitting', 'uncertain'].includes(creationState) && !authRejected) {
        return NextResponse.json({
          error: 'The previous Shiprocket order-creation result is uncertain. Verify the order in Shiprocket before retrying to avoid a duplicate draft.',
        }, { status: 409 });
      }

      if (mayRecreate) {
        if (authRejected) {
          const { error: releaseError } = await supabase.from('order_shipments').update({
            shipment_creation_status: 'failed',
            shipment_creation_started_at: null,
            shipment_claimed_at: null,
            shipment_status: 'Needs attention',
            shipment_note: null,
            last_fulfillment_error: null,
            shiprocket_error: null,
            dispatch_note: null,
          }).eq('id', shipment.id).is('shiprocket_order_id', null).is('shiprocket_shipment_id', null);
          if (releaseError) throw new Error(`Could not safely prepare the rejected Shiprocket draft for retry: ${releaseError.message}`);
          const { error: orderClearError } = await supabase.from('orders').update({
            shiprocket_error: null,
            dispatch_note: null,
            shipment_note: null,
          }).eq('id', order.id);
          if (orderClearError) throw new Error(`Could not clear the previous Shiprocket authorization note: ${orderClearError.message}`);
        }

        // fulfilPaidOrder obtains its own Supabase service-role client and calls
        // Shiprocket server-to-server; no collector/artist session is forwarded.
        const creation = await fulfilPaidOrder(order, { shipmentId: shipment.id });
        const refreshed = await loadOrderAndShipment(supabase, orderId, shipmentId);
        order = refreshed.order;
        shipment = refreshed.shipment;
        shiprocketShipmentId = isValidShiprocketId(shipment.shiprocket_shipment_id)
          ? Number(shipment.shiprocket_shipment_id)
          : 0;
        if (!shiprocketShipmentId && creation?.message) {
          const detail = [creation.message, shipment.shipment_note, shipment.last_fulfillment_error, shipment.dispatch_note, shipment.shiprocket_error]
            .filter(Boolean).join(' ');
          return NextResponse.json({ error: detail }, { status: 502 });
        }
      }

      if (!shiprocketShipmentId) {
        const detail = shipment.last_fulfillment_error || shipment.shiprocket_error || shipment.dispatch_note || shipment.shipment_note
          || 'The Shiprocket shipment draft is missing. Host verification is required before pickup can be scheduled.';
        return NextResponse.json({ error: detail }, { status: 409 });
      }
    }

    let alreadyScheduled = Boolean(String(shipment.awb_code || '').trim()) || Boolean(shipment.pickup_requested_at) || scheduledStates.has(lower(shipment.fulfillment_status)) || lower(shipment.pickup_operation_status) === 'pickup_scheduled';
    // Fine-Art Photography Grades I–IV dispatch only from the Host-configured
    // PhotoStop Bengaluru hub. Re-read the existing Host Engine settings at
    // dispatch time, register that exact address (or reuse a 560095 location),
    // and update the Shiprocket parent order before generating the pickup.
    if (photography && !alreadyScheduled) {
      const photoItem = itemList.find((item) => item?.category === 'Photography' || item?.print_lab_managed === true);
      const photoGrade = Number(photoItem?.edition_grade || 1);
      if (photoGrade >= 1 && photoGrade <= 4) {
        const { data: photoSettings, error: photoSettingsError } = await supabase
          .from('photography_global_settings').select('*').eq('id', 1).maybeSingle();
        if (photoSettingsError) throw photoSettingsError;
        const photoPartner = photographyPartnerForGrade(photoSettings || {}, photoGrade);
        const registration = await ensureShiprocketPickupLocation({
          ...photoPartner,
          type: 'photo_stop',
          shiprocketPickupLocation: 'PhotoStop',
          phone: photoPartner.phone || photoPartner.whatsapp || process.env.PHOTOSTOP_PHONE || '',
          email: photoPartner.email || process.env.PHOTOSTOP_EMAIL || '',
        });
        const parentOrderId = shipment.shiprocket_order_id || order.shiprocket_order_id;
        if (isValidShiprocketId(parentOrderId)) {
          await updateShiprocketOrderPickupLocation(parentOrderId, registration.pickupLocation);
        }
        const photoPickupPatch = {
          pickup_contact_name: photoPartner.contactName || photoPartner.name || 'PhotoStop',
          pickup_phone: photoPartner.phone || photoPartner.whatsapp || '',
          pickup_address: photoPartner.address,
          pickup_landmark: photoPartner.landmark || '',
          pickup_locality: photoPartner.locality || '',
          pickup_city: photoPartner.city,
          pickup_state: photoPartner.state,
          pickup_pincode: photoPartner.pincode,
          pickup_location: registration.pickupLocation,
        };
        const { error: photoPickupSaveError } = await supabase.from('order_shipments')
          .update(photoPickupPatch).eq('id', shipment.id).eq('order_id', order.id);
        if (photoPickupSaveError) throw photoPickupSaveError;
        shipment = { ...shipment, ...photoPickupPatch };
      }
    }
    // Art O Adda original-painting shipments can dispatch from the collective
    // studio when that origin was selected on the individual painting. The
    // regular artist origin and the PhotoStop photography hub remain unchanged.
    if (!photography && !alreadyScheduled && itemList.some((item) => item?.organization_name === 'Art O Adda' && item?.pickup_origin === 'art_o_adda_studio')) {
      const { data: studioSettings, error: studioSettingsError } = await supabase
        .from('photography_global_settings').select('art_o_adda_studio_pickup').eq('id', 1).maybeSingle();
      if (studioSettingsError) throw studioSettingsError;
      const studio = studioSettings?.art_o_adda_studio_pickup || {};
      if (!/^\d{6}$/.test(String(studio.pincode || ''))) {
        throw new Error('The Art O Adda Studio Pickup Address is missing a valid 6-digit PIN code. Save the studio address before dispatching this shipment.');
      }
      const registration = await registerArtOAddaStudioPickup(studio);
      const parentOrderId = shipment.shiprocket_order_id || order.shiprocket_order_id;
      if (isValidShiprocketId(parentOrderId)) {
        await updateShiprocketOrderPickupLocation(parentOrderId, registration.pickup_location);
      }
      const studioPickupPatch = {
        pickup_contact_name: registration.contact_name || registration.full_name || '',
        pickup_phone: registration.phone || '',
        pickup_address: registration.address || '',
        pickup_landmark: registration.landmark || '',
        pickup_locality: registration.locality || '',
        pickup_city: registration.city || '',
        pickup_state: registration.state || '',
        pickup_pincode: registration.pincode || '',
        pickup_location: registration.pickup_location || 'Art O Adda Studio',
      };
      const { error: studioPickupSaveError } = await supabase.from('order_shipments')
        .update(studioPickupPatch).eq('id', shipment.id).eq('order_id', order.id);
      if (studioPickupSaveError) throw studioPickupSaveError;
      shipment = { ...shipment, ...studioPickupPatch };
    }

    if (!alreadyScheduled) {
      const { data: claimState, error: claimError } = await supabase.rpc('claim_artiste_shipment_pickup', { p_order_id: order.id, p_shipment_id: shipment.id });
      if (claimError) throw new Error(`Could not safely claim this shipment for dispatch: ${claimError.message}`);
      if (claimState === 'not_found') return NextResponse.json({ error: 'The order or shipment could not be found.' }, { status: 404 });
      if (claimState === 'cancelled') return NextResponse.json({ error: 'This order has been cancelled by the collector and must not be dispatched.' }, { status: 409 });
      if (claimState === 'not_paid') return NextResponse.json({ error: 'Only a paid order awaiting packing can be dispatched.' }, { status: 409 });
      if (claimState === 'no_shiprocket_shipment') return NextResponse.json({ error: 'The Shiprocket shipment draft is missing. Host review is required before pickup can be scheduled.' }, { status: 409 });
      if (claimState === 'local_delivery') return NextResponse.json({ error: 'This shipment uses a local collection / delivery option and does not have a Shiprocket courier pickup.' }, { status: 409 });
      if (claimState === 'busy') return NextResponse.json({ error: 'A prior Shiprocket request may still be processing. Verify this shipment in Shiprocket before trying again to avoid a duplicate pickup.' }, { status: 409 });
      if (claimState === 'already_scheduled') alreadyScheduled = true;
      else if (!['claimed', 'resume_pickup'].includes(claimState)) return NextResponse.json({ error: 'The shipment is not in a dispatchable state. Host review is required.' }, { status: 409 });
      if (claimState === 'claimed') claimedShipmentId = String(shipment.id);
      const latest = await loadOrderAndShipment(supabase, orderId, shipmentId);
      shipment = latest.shipment;
      if (!alreadyScheduled && !shipment.awb_code) {
          let assigned;
          let selectedCourierId = Number(shipment.courier_id);
          try {
            if (order.shipping_included) {
              const stored = await supabase.from('inclusive_order_snapshots').select('shipment_allocation')
                .eq('order_id', order.id).single();
              if (stored.error) throw stored.error;
              const parcel = stored.data.shipment_allocation[Number(shipment.group_index) - 1];
              if (!parcel?.package || parcel.pickup_pincode !== String(shipment.pickup_pincode)) {
                throw Object.assign(new Error('Review the parcel and pickup address before booking.'), { status: 422 });
              }
              const current = await getRatesForGroup({ pickupPincode: parcel.pickup_pincode, package: parcel.package }, parcel.delivery_pincode);
              const confirmed = current.find(rate => rate.courier_company_id === selectedCourierId);
              if (!confirmed || confirmed.rate > Number(parcel.courier_quote_rupees)) {
                throw Object.assign(new Error('The approved courier or its rate changed. Host review is required before booking.'), { status: 422 });
              }
            }
            if (!Number.isSafeInteger(selectedCourierId) || selectedCourierId <= 0) {
              const fallback = await getLowestRateServiceableCourier(shipment, order);
              selectedCourierId = Number(fallback.courier_company_id);
              if (!selectedCourierId) throw new Error('No serviceable Shiprocket courier is available for this parcel.');
              shipment.courier_name = fallback.courier_name;
            }
            try {
              assigned = await assignShiprocketAwb(shiprocketShipmentId, selectedCourierId);
            } catch (error) {
              const unavailable = error?.status >= 400 && error?.status < 500
                && /courier.*(unavailable|not available|not serviceable|invalid|not found)|(?:unavailable|not available|not serviceable).*courier/i.test(error.message);
              if (!unavailable || order.shipping_included) throw error;
              const fallback = await getLowestRateServiceableCourier(shipment, order);
              const fallbackId = Number(fallback.courier_company_id);
              if (!Number.isSafeInteger(fallbackId) || fallbackId <= 0) throw new Error('The customer-selected courier is unavailable and Shiprocket returned no valid alternative.');
              assigned = await assignShiprocketAwb(shiprocketShipmentId, fallbackId);
              selectedCourierId = fallbackId;
              shipment.courier_name = fallback.courier_name;
            }
          } catch (error) {
            const uncertain = !error?.status || error.status === 408 || error.status === 409 || error.status >= 500 || /timeout|network|fetch failed|socket|aborted/i.test(error.message);
            await supabase.from('order_shipments').update({
              pickup_operation_status: uncertain ? 'uncertain' : 'failed',
              last_fulfillment_error: error.message.slice(0, 1800),
            }).eq('id', shipment.id);
            return NextResponse.json({ error: uncertain ? 'Shiprocket did not confirm the AWB request. Check Shiprocket before retrying to avoid a duplicate assignment.' : error.message }, { status: 502 });
          }
          const trackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(assigned.awbCode)}`;
          const assignedCourierName = resolveCourierName(assigned?.courierName, order);
          const { error: awbSaveError } = await supabase.from('order_shipments').update({
            courier_id: selectedCourierId,
            courier_name: assignedCourierName,
            awb_code: assigned.awbCode,
            tracking_url: trackingUrl,
            pickup_operation_status: 'awb_assigned',
            shipment_status: 'AWB assigned · pickup pending',
          }).eq('id', shipment.id);
          if (awbSaveError) {
            await supabase.from('order_shipments').update({ pickup_operation_status: 'uncertain', last_fulfillment_error: `AWB ${assigned.awbCode} was assigned but could not be saved: ${awbSaveError.message}`.slice(0, 1800) }).eq('id', shipment.id);
            return NextResponse.json({ error: 'Shiprocket assigned an AWB, but the database did not confirm the save. Host verification is required before retrying.' }, { status: 503 });
          }
          shipment = { ...shipment, courier_id: selectedCourierId, courier_name: assignedCourierName, awb_code: assigned.awbCode, tracking_url: trackingUrl, pickup_operation_status: 'awb_assigned' };
      }

      if (!alreadyScheduled) {
      const { data: pickupClaim, error: pickupClaimError } = await supabase.from('order_shipments')
        .update({ pickup_operation_status: 'pickup_submitting', pickup_operation_started_at: new Date().toISOString(), last_fulfillment_error: null })
        .eq('id', shipment.id).eq('pickup_operation_status', 'awb_assigned').select('id').maybeSingle();
      if (pickupClaimError) throw pickupClaimError;
      if (!pickupClaim) return NextResponse.json({ error: 'The AWB is recorded, but another request may be booking the pickup. Refresh the order before continuing.' }, { status: 409 });

      const pickupNotBeforeAt = getNextBusinessPickupAt(new Date().toISOString());
      let pickup;
      try {
        pickup = await requestShiprocketPickup(shiprocketShipmentId, pickupNotBeforeAt, selectedPickupDate || null, order.paid_at || order.created_at);
      } catch (error) {
        const uncertain = !error?.status || error.status === 408 || error.status === 409 || error.status >= 500 || /timeout|network|fetch failed|socket|aborted/i.test(error.message);
        await supabase.from('order_shipments').update({ pickup_operation_status: uncertain ? 'uncertain' : 'awb_assigned', last_fulfillment_error: error.message.slice(0, 1800) }).eq('id', shipment.id);
        return NextResponse.json({ error: uncertain ? 'Shiprocket did not confirm the pickup response. Check the shipment in Shiprocket before retrying so a duplicate pickup is not created.' : error.message }, { status: 502 });
      }
      const bookedAt = new Date().toISOString();
      const { error: pickupSaveError } = await supabase.from('order_shipments').update({
        pickup_requested_at: pickup.pickupRequestedAt,
        pickup_not_before_at: pickupNotBeforeAt,
        pickup_scheduled_date: pickup.pickupScheduledDate,
        packed_at: shipment.packed_at || bookedAt,
        fulfillment_status: 'pickup_scheduled',
        pickup_operation_status: 'pickup_scheduled',
        shipment_status: 'AWB assigned · pickup scheduled',
        shipment_note: null,
      }).eq('id', shipment.id);
      if (pickupSaveError) {
        await supabase.from('order_shipments').update({ pickup_operation_status: 'uncertain', last_fulfillment_error: `Shiprocket pickup was accepted but local state could not be saved: ${pickupSaveError.message}`.slice(0, 1800) }).eq('id', shipment.id);
        return NextResponse.json({ error: 'Shiprocket accepted the pickup, but the database save failed. Host verification is required; do not submit another pickup.' }, { status: 503 });
      }
      const { error: orderSaveError } = await supabase.from('orders').update({
        fulfillment_status: 'pickup_scheduled', packed_at: shipment.packed_at || bookedAt,
        pickup_scheduled_date: pickup.pickupScheduledDate,
        awb_code: shipment.awb_code,
        shiprocket_awb_code: shipment.awb_code,
        courier_name: resolveCourierName(shipment.courier_name, order),
        dispatch_note: null,
        shiprocket_error: null,
      }).eq('id', order.id);
      if (orderSaveError) console.error('Shipment is scheduled, but order-level fulfillment summary could not be updated:', orderSaveError.message);
      shipment = { ...shipment, pickup_requested_at: pickup.pickupRequestedAt, pickup_scheduled_date: pickup.pickupScheduledDate, packed_at: shipment.packed_at || bookedAt, fulfillment_status: 'pickup_scheduled', pickup_operation_status: 'pickup_scheduled' };
      }
    }

    const docs = await generateShippingDocuments(shipment);
    await saveDocuments(supabase, order.id, shipment.id, docs);
    shipment = { ...shipment, ...docs };
    try { await notifyPacker(supabase, order, shipment, docs); }
    catch (emailError) {
      await supabase.from('order_shipments').update({ last_fulfillment_error: `Label email failed: ${emailError.message}`.slice(0, 1800) }).eq('id', shipment.id);
      console.error('Shiprocket label email could not be sent:', emailError.message);
    }
    return NextResponse.json({
      ok: true,
      order_id: order.id,
      shipment_id: shipment.id,
      courier_name: shipment.courier_name,
      awb_code: shipment.awb_code,
      pickup_scheduled_date: shipment.pickup_scheduled_date,
      shipping_label_url: docs.shipping_label_url,
      manifest_url: docs.manifest_url,
      invoice_url: docs.invoice_url,
      fulfillment_status: shipment.fulfillment_status || 'pickup_scheduled',
      packed_at: shipment.packed_at || new Date().toISOString(),
    });
  } catch (error) {
    console.error('Pack-confirmed Shiprocket pickup failed:', error?.message || error);
    if (claimedShipmentId) {
      try {
        const supabase = requireServiceRole();
        await supabase.from('order_shipments').update({ pickup_operation_status: 'uncertain', last_fulfillment_error: String(error?.message || error).slice(0, 1800) }).eq('id', claimedShipmentId);
      } catch {}
    }
    return NextResponse.json({ error: error?.message || 'Could not schedule Shiprocket pickup.' }, { status: 500 });
  }
}
