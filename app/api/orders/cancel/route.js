import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { shiprocketRequest } from '@/lib/shiprocket';
import { syncPhotographyStockForOrder } from '@/lib/photography-inventory';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const clean = (value) => String(value ?? '').trim();
const lower = (value) => clean(value).toLowerCase();
const allowedPrePacking = new Set(['', 'awaiting_packing', 'in_preparation', 'in preparation', 'in_production']);
const PRE_PACKING_CLAIM_GRACE_MS = 5 * 60 * 1000;
const CANCELLATION_REASON = 'Customer pre-packing cancellation';

function httpError(message, status = 500) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function orderAmountInPaise(order = {}) {
  const rupees = Number(order.total_amount);
  const amount = Number.isFinite(rupees) && rupees > 0
    ? Math.round(rupees * 100)
    : Math.round(Number(order.amount_paise || 0));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : 0;
}

function storedRefundId(order = {}) {
  const direct = clean(order.refund_id);
  if (direct) return direct;
  const markerText = [order.cancellation_reason, order.shipment_note].map(clean).filter(Boolean).join(' ');
  return markerText.match(/razorpay\s+refund\s+(?:id|reference)\s*[:#=]\s*([A-Za-z0-9_-]+)/i)?.[1] || '';
}

function isPrePackingRecord(record = {}) {
  const fulfillment = lower(record.fulfillment_status);
  if (!allowedPrePacking.has(fulfillment)) return false;

  if (
    clean(record.awb_code)
    || clean(record.shiprocket_awb_code)
    || clean(record.packed_at)
    || clean(record.pickup_requested_at)
  ) return false;

  const operationalState = [
    record.shipment_status,
    record.tracking_status,
    record.pickup_operation_status,
  ].map(lower).join(' ');

  if (/(?:pickup[_ ]+(?:scheduled|generated)|awb[_ ]+(?:assigning|assigned)|packed|shipped|in[_ ]transit|out[_ ]for[_ ]delivery|delivered|collection[_ ]+completed)/i.test(operationalState)) {
    return false;
  }

  if (['awb_assigning', 'awb_assigned', 'pickup_submitting', 'uncertain', 'pickup_scheduled'].includes(lower(record.pickup_operation_status))) {
    return false;
  }

  return true;
}

const PHOTOGRAPHY_CANCELLATION_WINDOW_MS = 2 * 60 * 60 * 1000;
const PAINTING_CANCELLATION_WINDOW_MS = 24 * 60 * 60 * 1000;
const PHOTOGRAPHY_WINDOW_CLOSED_MESSAGE = 'The 2-hour pre-production cancellation window for custom Fine-Art Photography editions has closed.';
const PAINTING_WINDOW_CLOSED_MESSAGE = 'The 24-hour pre-packing cancellation window has closed.';

function orderContainsFineArtPhotography(order = {}) {
  const items = Array.isArray(order.items) ? order.items : [];
  return items.some((item) => {
    const category = lower(item?.category);
    const hasEditionGrade = item?.edition_grade !== undefined
      && item?.edition_grade !== null
      && clean(item.edition_grade) !== '';
    return category === 'photography'
      || category === 'fine-art photography'
      || item?.print_lab_managed === true
      || hasEditionGrade;
  });
}

function cancellationWindowClosedMessage(order = {}) {
  const isPhotographyOrder = orderContainsFineArtPhotography(order);
  const createdAt = Date.parse(clean(order.created_at));
  const elapsed = Date.now() - createdAt;
  const windowMs = isPhotographyOrder
    ? PHOTOGRAPHY_CANCELLATION_WINDOW_MS
    : PAINTING_CANCELLATION_WINDOW_MS;
  if (!Number.isFinite(createdAt) || elapsed < 0 || elapsed > windowMs) {
    return isPhotographyOrder ? PHOTOGRAPHY_WINDOW_CLOSED_MESSAGE : PAINTING_WINDOW_CLOSED_MESSAGE;
  }
  return '';
}

function isOriginalPaintingAwaitingPackingRecord(record = {}) {
  const fulfillment = lower(record.fulfillment_status);
  if (!['', 'awaiting_packing'].includes(fulfillment)) return false;

  const operationalState = [
    record.shipment_status,
    record.tracking_status,
    record.pickup_operation_status,
  ].map(lower).join(' ');
  if (/in[_ ]+preparation|in[_ ]+production/i.test(operationalState)) return false;

  return isPrePackingRecord(record);
}

function isOrderEligibleForPrePackingCancellation(order = {}, shipments = []) {
  if (lower(order.status) !== 'paid') return false;
  if (['cancelled', 'canceled'].includes(lower(order.fulfillment_status))) return false;
  if (cancellationWindowClosedMessage(order)) return false;

  const isPhotographyOrder = orderContainsFineArtPhotography(order);
  const isEligiblePrePackingRecord = isPhotographyOrder
    ? isPrePackingRecord
    : isOriginalPaintingAwaitingPackingRecord;
  if (!isEligiblePrePackingRecord(order)) return false;

  const rows = Array.isArray(shipments) && shipments.length ? shipments : [order];
  return rows.every((shipment) => isEligiblePrePackingRecord(shipment));
}

function collectShiprocketDraftIds(order = {}, shipments = []) {
  const values = [order.shiprocket_order_id, ...(Array.isArray(shipments) ? shipments.map((row) => row.shiprocket_order_id) : [])];
  return [...new Set(values.map((value) => Number(value)).filter((value) => Number.isSafeInteger(value) && value > 0))];
}

function razorpayCredentials() {
  const keyId = clean(process.env.RAZORPAY_KEY_ID);
  const keySecret = clean(process.env.RAZORPAY_KEY_SECRET);
  if (!keyId || !keySecret) throw httpError('Razorpay refund credentials are not configured on the server.', 500);
  return Buffer.from(`${keyId}:${keySecret}`).toString('base64');
}

async function razorpayRequest(path, { method = 'GET', body } = {}) {
  const authorization = `Basic ${razorpayCredentials()}`;
  let response;
  try {
    response = await fetch(`https://api.razorpay.com/v1${path}`, {
      method,
      headers: {
        Authorization: authorization,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    const wrapped = httpError(`Razorpay could not be reached: ${error?.message || 'network error'}`, 502);
    wrapped.cause = error;
    throw wrapped;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data?.error?.description || data?.error?.reason || data?.message || `Razorpay returned HTTP ${response.status}.`;
    throw httpError(`Razorpay request failed: ${detail}`, response.status >= 500 ? 502 : 409);
  }
  return data;
}

async function resolveRazorpayPaymentId(order, amountPaise) {
  const savedPaymentId = clean(order.razorpay_payment_id);
  if (savedPaymentId) return savedPaymentId;

  const razorpayOrderId = clean(order.razorpay_order_id);
  if (!razorpayOrderId) {
    throw httpError('This legacy paid order has no Razorpay payment or order reference. Artiste™ support must verify the payment before cancellation.', 409);
  }

  const paymentCollection = await razorpayRequest(`/orders/${encodeURIComponent(razorpayOrderId)}/payments?count=100`);
  const payments = Array.isArray(paymentCollection.items) ? paymentCollection.items : [];
  const captured = payments
    .filter((payment) => (
      lower(payment.status) === 'captured'
      || payment.captured === true
    ) && (!payment.order_id || String(payment.order_id) === razorpayOrderId)
      && Number(payment.amount) === amountPaise)
    .sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));

  if (!captured.length || !clean(captured[0]?.id)) {
    throw httpError('Razorpay could not identify a captured payment matching this order total. No cancellation or inventory change was committed.', 409);
  }
  return clean(captured[0].id);
}

async function getPaymentRefunds(paymentId) {
  const result = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}/refunds?count=100`);
  return Array.isArray(result.items) ? result.items : [];
}

function matchingCancellationRefund(refunds, order, amountPaise) {
  const orderRef = clean(order.merchant_order_ref || order.id);
  return (Array.isArray(refunds) ? refunds : []).find((refund) => {
    const notes = refund?.notes || {};
    return clean(refund.id)
      && Number(refund.amount) === amountPaise
      && clean(notes.order_ref) === orderRef
      && clean(notes.reason) === CANCELLATION_REASON
      && lower(refund.status) !== 'failed';
  }) || null;
}

function hasOtherSuccessfulRefund(refunds) {
  return (Array.isArray(refunds) ? refunds : []).some((refund) => (
    lower(refund?.status) !== 'failed'
    && Number(refund?.amount) > 0
  ));
}

async function verifyCapturedPayment(paymentId, order, amountPaise) {
  const payment = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}`);
  if (lower(payment.status) !== 'captured' || Number(payment.amount) !== amountPaise) {
    throw httpError('The Razorpay payment is not in a refundable captured state for the full order amount. Please contact Artiste™ support.', 409);
  }
  if (order.razorpay_order_id && payment.order_id && String(payment.order_id) !== String(order.razorpay_order_id)) {
    throw httpError('The saved Razorpay payment does not match this Artiste™ order.', 409);
  }
  return payment;
}

async function createOrRecoverFullRefund(paymentId, order, amountPaise, existingRefunds) {
  const priorRefund = matchingCancellationRefund(existingRefunds, order, amountPaise);
  if (priorRefund) return clean(priorRefund.id);

  // Never add a full refund on top of a different existing partial/full refund.
  // A matching cancellation refund is reusable above; other refunds require review.
  if (hasOtherSuccessfulRefund(existingRefunds)) {
    throw httpError('Razorpay already shows another refund for this payment. The order was not refunded again; Artiste™ support must reconcile the existing refund.', 409);
  }

  await verifyCapturedPayment(paymentId, order, amountPaise);
  const payload = {
    amount: amountPaise,
    speed: 'normal',
    notes: {
      order_ref: clean(order.merchant_order_ref || order.id),
      reason: CANCELLATION_REASON,
    },
  };

  try {
    const created = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}/refund`, {
      method: 'POST',
      body: payload,
    });
    if (clean(created.id)) return clean(created.id);
    throw httpError('Razorpay did not return a refund reference.', 502);
  } catch (refundError) {
    // A timeout can occur after Razorpay has accepted the refund. Reconcile by
    // the stable order_ref/reason notes before reporting failure or retrying.
    try {
      const recoveredRefunds = await getPaymentRefunds(paymentId);
      const recovered = matchingCancellationRefund(recoveredRefunds, order, amountPaise);
      if (recovered) return clean(recovered.id);
    } catch (reconcileError) {
      console.error('Razorpay refund result could not be reconciled:', reconcileError?.message || reconcileError);
    }
    throw refundError;
  }
}

async function persistRefundReference(supabase, orderId, paymentId, refundId) {
  const { error } = await supabase.from('orders')
    .update({ refund_id: refundId, razorpay_payment_id: paymentId })
    .eq('id', orderId);

  if (!error) return { dedicatedRefundColumn: true };

  // The checked-in V52 schema does not define orders.refund_id. Newer hosted
  // databases may already have it; when they do not, retain the same reference
  // in the existing cancellation_reason field so the operation remains
  // recoverable without requiring an unrequested SQL migration.
  if (!/refund_id|schema cache|column/i.test(error.message || '')) throw error;

  const marker = `Customer pre-packing cancellation; Razorpay refund ID: ${refundId}`;
  const { error: fallbackError } = await supabase.from('orders')
    .update({ razorpay_payment_id: paymentId, cancellation_reason: marker })
    .eq('id', orderId);
  if (fallbackError) throw fallbackError;
  return { dedicatedRefundColumn: false };
}

async function renewStaleCancellationClaim(supabase, orderId, previousClaimAt) {
  const previousValue = clean(previousClaimAt);
  if (!previousValue) {
    throw httpError('This cancellation is already reserved for processing. Refresh My Orders or contact Artiste™ support.', 409);
  }

  // Compare-and-set the existing claim timestamp. When two retries arrive for
  // the same old claim, only one can renew it and proceed to create a refund.
  const renewedAt = new Date().toISOString();
  const { data, error } = await supabase.from('orders')
    .update({ cancellation_claimed_at: renewedAt })
    .eq('id', orderId)
    .eq('cancellation_claimed_at', previousValue)
    .select('id,cancellation_claimed_at')
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw httpError('Another cancellation retry has already taken ownership of this order. Refresh My Orders shortly.', 409);
  }
  return renewedAt;
}

function smtpTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('SMTP is not configured for cancellation notices.');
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

async function sendCancellationNotices(supabase, order, email, refundId) {
  if (order.cancellation_email_sent_at) return false;
  const hostEmail = clean(process.env.HOST_ALERT_EMAIL || process.env.SMTP_USER);
  const collectorEmail = clean(email || order.customer_email || order.buyer_email);
  if (!collectorEmail && !hostEmail) return false;

  const ref = clean(order.merchant_order_ref || order.id);
  const body = [
    'Artiste™ — THE INDIAN ART HOUSE',
    `Order ${ref} has been cancelled by the collector before packing began.`,
    '',
    'The full Razorpay refund has been initiated to the original payment method. Banks generally reflect the amount within 5–7 business days.',
    `Razorpay refund reference: ${clean(refundId || 'See Artiste™ order record')}`,
    `Razorpay order: ${clean(order.razorpay_order_id || 'See Artiste™ order record')}`,
    `Razorpay payment: ${clean(order.razorpay_payment_id || 'See Artiste™ order record')}`,
    `Order total: ₹${Number(order.total_amount ?? Number(order.amount_paise || 0) / 100).toLocaleString('en-IN')}`,
  ].join('\n');

  const transport = smtpTransport();
  if (collectorEmail) {
    await transport.sendMail({
      from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
      replyTo: process.env.SMTP_USER,
      to: collectorEmail,
      subject: `Cancellation confirmed · ${ref}`,
      text: body,
    });
  }
  if (hostEmail && hostEmail.toLowerCase() !== collectorEmail.toLowerCase()) {
    await transport.sendMail({
      from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`,
      replyTo: process.env.SMTP_USER,
      to: hostEmail,
      subject: `REFUND INITIATED · Collector cancelled ${ref}`,
      text: body,
    });
  }

  const { error } = await supabase.from('orders')
    .update({ cancellation_email_sent_at: new Date().toISOString() })
    .eq('id', order.id)
    .is('cancellation_email_sent_at', null);
  if (error) console.warn('Cancellation notices were sent, but the sent marker could not be saved:', error.message);
  return true;
}

function inventoryItemsForOrder(order = {}, shipments = []) {
  const byId = new Map();
  const rows = [
    ...(Array.isArray(order.items) ? order.items : []),
    ...(Array.isArray(shipments) ? shipments.flatMap((shipment) => Array.isArray(shipment.items) ? shipment.items : []) : []),
  ];

  for (const item of rows) {
    const id = clean(item?.id || item?.painting_id);
    if (id) byId.set(id, { ...(byId.get(id) || {}), ...item, id });
  }

  if (!byId.size && order.painting_id) {
    const id = clean(order.painting_id);
    byId.set(id, {
      id,
      category: order.category,
      medium: order.medium,
      creator_role: order.creator_role,
      print_lab_managed: order.print_lab_managed,
      edition_grade: order.edition_grade,
    });
  }
  return [...byId.values()];
}

async function restoreOriginalPaintingStock(supabase, order, shipments) {
  const items = inventoryItemsForOrder(order, shipments);
  const ids = items.map((item) => clean(item.id)).filter(Boolean);
  if (!ids.length) return;

  const { data: catalogueRows, error: catalogueError } = await supabase.from('paintings')
    .select('id,category,medium,print_lab_managed')
    .in('id', ids);
  if (catalogueError) throw catalogueError;

  const catalogueById = new Map((catalogueRows || []).map((row) => [clean(row.id), row]));
  const originalIds = items.filter((item) => {
    const catalogue = catalogueById.get(clean(item.id)) || {};
    const category = lower(item.category || catalogue.category);
    const medium = lower(item.medium || catalogue.medium);
    const isPhotography = category.includes('photography')
      || medium.includes('photography')
      || lower(item.creator_role) === 'photographer'
      || Boolean(item.print_lab_managed || catalogue.print_lab_managed)
      || Number(item.edition_grade || 0) >= 1;
    return !isPhotography;
  }).map((item) => clean(item.id));

  if (!originalIds.length) return;
  const { error } = await supabase.from('paintings').update({
    is_sold: false,
    stock_quantity: 1,
    updated_at: new Date().toISOString(),
  }).in('id', originalIds);
  if (error) throw error;
}

async function cancelShiprocketDraftsBestEffort(order, shipments) {
  const ids = collectShiprocketDraftIds(order, shipments);
  if (!ids.length) return;
  try {
    await shiprocketRequest('/orders/cancel', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    });
  } catch (error) {
    // An already-cancelled or unavailable Shiprocket draft must never prevent
    // the customer from receiving the valid full Razorpay refund.
    console.warn(`Shiprocket draft cancellation was not confirmed for order ${order.id}; continuing with the full refund:`, error?.message || error);
  }
}


const SHIPMENT_CANCELLATION_REASON = 'Customer shipment cancellation';
const SHIPMENT_CANCELLATION_RPC = 'artiste_cancel_order_shipment_v56';

function isPhotographyShipment(shipment = {}) {
  const dispatchType = lower(shipment.dispatch_type);
  if (dispatchType === 'print_lab' || dispatchType.includes('photograph')) return true;
  return (Array.isArray(shipment.items) ? shipment.items : []).some((item) => {
    const category = lower(item?.category);
    return category.includes('photography')
      || lower(item?.creator_role) === 'photographer'
      || item?.print_lab_managed === true
      || (item?.edition_grade !== undefined && item?.edition_grade !== null && clean(item.edition_grade) !== '');
  });
}

const ARTWORK_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPhotographyOrderItem(item = {}) {
  const category = lower(item.category);
  const medium = lower(item.medium);
  return category.includes('photography')
    || medium.includes('photography')
    || lower(item.creator_role) === 'photographer'
    || item.print_lab_managed === true
    || (item.edition_grade !== undefined && item.edition_grade !== null && clean(item.edition_grade) !== '');
}

function shipmentDispatchMatchesItem(shipment = {}, item = {}) {
  const dispatchType = lower(shipment.dispatch_type);
  if (!dispatchType) return true;
  if (dispatchType.includes('print') || dispatchType.includes('photograph')) return isPhotographyOrderItem(item);
  if (dispatchType.includes('painting') || dispatchType.includes('painter') || dispatchType.includes('artist') || dispatchType.includes('original')) {
    return !isPhotographyOrderItem(item);
  }
  return true;
}

function resolveShipmentItemsFromOrder(shipment = {}, order = {}, allShipments = []) {
  const currentItems = Array.isArray(shipment.items) ? shipment.items : [];
  const hasCompleteUuidSnapshot = currentItems.length > 0 && currentItems.every((item) =>
    ARTWORK_UUID_PATTERN.test(clean(item?.id || item?.painting_id))
  );
  if (hasCompleteUuidSnapshot) return { ...shipment, items: currentItems, itemsResolvedFromOrder: false };

  const orderItems = Array.isArray(order.items) ? order.items : [];
  const dispatchCandidates = orderItems.filter((item) => shipmentDispatchMatchesItem(shipment, item));
  let candidates = dispatchCandidates;
  const shipmentArtistId = clean(shipment.artist_id);
  const shipmentArtistName = lower(shipment.artist_name || shipment.artist?.artist_name || shipment.artist?.name);
  let artistMatchIsAmbiguous = false;

  if (shipmentArtistId) {
    const byArtistId = candidates.filter((item) => clean(item?.artist_id || item?.artistId) === shipmentArtistId);
    if (byArtistId.length) {
      candidates = byArtistId;
    } else {
      const byArtistName = shipmentArtistName
        ? candidates.filter((item) => lower(item?.artist_name || item?.creator_name) === shipmentArtistName)
        : [];
      if (byArtistName.length) {
        candidates = byArtistName;
      } else if (candidates.some((item) => clean(item?.artist_id || item?.artistId))) {
        candidates = [];
      } else {
        artistMatchIsAmbiguous = (Array.isArray(allShipments) ? allShipments : []).some((other) => (
          String(other?.id || '') !== String(shipment.id || '')
          && lower(other?.dispatch_type) === lower(shipment.dispatch_type)
          && clean(other?.artist_id)
          && clean(other.artist_id) !== shipmentArtistId
        ));
      }
    }
  } else if (shipmentArtistName) {
    const byArtistName = candidates.filter((item) => lower(item?.artist_name || item?.creator_name) === shipmentArtistName);
    if (byArtistName.length) candidates = byArtistName;
  }

  const snapshotTitles = new Set(currentItems.map((item) => lower(item?.title)).filter(Boolean));
  if (snapshotTitles.size) {
    candidates = candidates.filter((item) => snapshotTitles.has(lower(item?.title)));
  } else if (artistMatchIsAmbiguous || (!shipmentArtistId && !shipmentArtistName && (Array.isArray(allShipments) ? allShipments : []).some((other) => (
    String(other?.id || '') !== String(shipment.id || '')
    && lower(other?.dispatch_type) === lower(shipment.dispatch_type)
  )))) {
    // Never assign every same-dispatch order item to multiple legacy shipment
    // rows when the artist cannot be identified safely.
    candidates = [];
  }

  const resolvedById = new Map();
  for (const item of candidates) {
    const id = clean(item?.id || item?.painting_id);
    if (!ARTWORK_UUID_PATTERN.test(id)) continue;
    const resolvedItem = { ...item, id };
    if (lower(shipment.dispatch_type).includes('print') && !isPhotographyOrderItem(resolvedItem)) {
      resolvedItem.category = resolvedItem.category || 'Photography';
      resolvedItem.creator_role = resolvedItem.creator_role || 'Photographer';
      resolvedItem.print_lab_managed = true;
    }
    resolvedById.set(id, { ...(resolvedById.get(id) || {}), ...resolvedItem });
  }

  const resolvedItems = [...resolvedById.values()];
  if (!resolvedItems.length) return { ...shipment, items: currentItems, itemsResolvedFromOrder: false };
  return { ...shipment, items: resolvedItems, itemsResolvedFromOrder: true };
}

async function persistResolvedShipmentItems(supabase, orderId, shipments = []) {
  for (const shipment of Array.isArray(shipments) ? shipments : []) {
    if (!shipment.itemsResolvedFromOrder) continue;
    const { data, error } = await supabase.from('order_shipments')
      .update({ items: shipment.items })
      .eq('id', shipment.id)
      .eq('order_id', orderId)
      .eq('shipment_status', 'Cancellation Processing')
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      throw httpError('The selected shipment changed while its legacy artwork snapshot was being repaired. Refresh My Orders before retrying cancellation.', 409);
    }
  }
}

function isGradeFivePhotographyItem(item = {}) {
  return Number(item.edition_grade || item.grade || 0) === 5
    || /grade\s*v\b|sovereign museum/i.test(`${clean(item.edition_grade)} ${clean(item.grade)} ${clean(item.edition_grade_name)} ${clean(item.edition_label)} ${clean(item.edition_name)}`);
}

async function restoreGradeFivePhotographyPaintingStock(supabase, items = []) {
  const ids = [...new Set((Array.isArray(items) ? items : [])
    .filter((item) => isPhotographyOrderItem(item) && isGradeFivePhotographyItem(item))
    .map((item) => clean(item.id || item.painting_id))
    .filter((id) => ARTWORK_UUID_PATTERN.test(id)))];
  if (!ids.length) return;
  const { error } = await supabase.from('paintings').update({
    is_sold: false,
    stock_quantity: 1,
    updated_at: new Date().toISOString(),
  }).in('id', ids);
  if (error) throw error;
}

function shipmentWindowMessage(shipment = {}) {
  return isPhotographyShipment(shipment)
    ? PHOTOGRAPHY_WINDOW_CLOSED_MESSAGE
    : PAINTING_WINDOW_CLOSED_MESSAGE;
}

function shipmentEligibleForPrePacking(order = {}, shipment = {}) {
  const photo = isPhotographyShipment(shipment);
  const fulfillment = lower(shipment.fulfillment_status);
  const allowed = photo
    ? ['', 'awaiting_packing', 'in_preparation', 'in preparation', 'in_production'].includes(fulfillment)
    : ['', 'awaiting_packing'].includes(fulfillment);
  if (!allowed) return false;
  if (clean(shipment.awb_code) || clean(shipment.shiprocket_awb_code) || clean(shipment.packed_at) || clean(shipment.pickup_requested_at)) return false;
  if (['submitting', 'uncertain'].includes(lower(shipment.shipment_creation_status))) return false;
  const operationalState = [shipment.shipment_status, shipment.tracking_status, shipment.pickup_operation_status].map(lower).join(' ');
  if (/(?:pickup[_ ]+(?:scheduled|generated)|awb[_ ]+(?:assigning|assigned)|packed|shipped|in[_ ]transit|out[_ ]for[_ ]delivery|delivered|collection[_ ]+completed)/i.test(operationalState)) return false;
  if (['awb_assigning', 'awb_assigned', 'pickup_submitting', 'uncertain', 'pickup_scheduled'].includes(lower(shipment.pickup_operation_status))) return false;
  const createdAt = Date.parse(clean(order.created_at));
  const windowMs = photo ? PHOTOGRAPHY_CANCELLATION_WINDOW_MS : PAINTING_CANCELLATION_WINDOW_MS;
  const elapsed = Date.now() - createdAt;
  return Number.isFinite(createdAt) && elapsed >= 0 && elapsed <= windowMs;
}

function shipmentWindowClosed(order = {}, shipment = {}) {
  const createdAt = Date.parse(clean(order.created_at));
  const photo = isPhotographyShipment(shipment);
  const elapsed = Date.now() - createdAt;
  const windowMs = photo ? PHOTOGRAPHY_CANCELLATION_WINDOW_MS : PAINTING_CANCELLATION_WINDOW_MS;
  return !Number.isFinite(createdAt) || elapsed < 0 || elapsed > windowMs;
}

function matchingShipmentRefund(refunds, order, shipmentKey, amountPaise) {
  const orderRef = clean(order.merchant_order_ref || order.id);
  return (Array.isArray(refunds) ? refunds : []).find((refund) => {
    const notes = refund?.notes || {};
    return clean(refund.id)
      && Number(refund.amount) === amountPaise
      && clean(notes.order_ref) === orderRef
      && clean(notes.reason) === SHIPMENT_CANCELLATION_REASON
      && clean(notes.shipment_id) === String(shipmentKey)
      && lower(refund.status) !== 'failed';
  }) || null;
}

function totalNonFailedRefundsPaise(refunds) {
  return (Array.isArray(refunds) ? refunds : []).reduce((sum, refund) => (
    lower(refund?.status) === 'failed' ? sum : sum + Math.max(0, Math.round(Number(refund?.amount || 0)))
  ), 0);
}

function shipmentItemPricePaise(shipment, order) {
  const orderItems = Array.isArray(order.items) ? order.items : [];
  const orderById = new Map(orderItems.map((item) => [clean(item.id || item.painting_id), item]));
  const shipmentItems = Array.isArray(shipment.items) ? shipment.items : [];
  if (!shipmentItems.length) throw httpError('This shipment has no saved artwork item snapshot. Artiste™ support must verify its contents before issuing a shipment refund.', 409);
  let total = 0;
  for (const shipmentItem of shipmentItems) {
    const id = clean(shipmentItem.id || shipmentItem.painting_id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw httpError(`The artwork reference for ${clean(shipmentItem.title || 'this shipment item')} is missing or invalid. Artiste™ support must verify the shipment before refunding.`, 409);
    }
    const source = orderById.get(id) || shipmentItem;
    const price = Number(source.price ?? shipmentItem.price ?? source.item_price ?? NaN);
    if (!Number.isFinite(price) || price < 0) throw httpError(`The item price for ${clean(source.title || shipmentItem.title || 'this artwork')} is missing or invalid. Artiste™ support must verify the shipment before refunding.`, 409);
    total += Math.round(price * 100);
  }
  return total;
}

async function getRazorpayCapturedPaymentForShipment(paymentId, order, totalOrderPaise) {
  const payment = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}`);
  const status = lower(payment.status);
  if (!payment.captured || !['captured', 'partially_refunded'].includes(status) || Number(payment.amount) !== totalOrderPaise) {
    throw httpError('The Razorpay payment is not in a refundable captured state matching this Artiste™ order. Please contact support.', 409);
  }
  if (order.razorpay_order_id && payment.order_id && String(payment.order_id) !== String(order.razorpay_order_id)) {
    throw httpError('The saved Razorpay payment does not match this Artiste™ order.', 409);
  }
  return payment;
}

async function createOrRecoverShipmentRefund({ paymentId, order, targetShipments, activeCount, targetCount, totalOrderPaise, payment }) {
  const shipmentKey = targetCount >= activeCount ? 'all' : (targetShipments.length === 1 ? clean(targetShipments[0].id) : targetShipments.map((row) => clean(row.id)).sort().join(','));
  const refunds = await getPaymentRefunds(paymentId);
  const expectedPartialPaise = targetShipments.reduce((sum, shipment) => (
    sum + shipmentItemPricePaise(shipment, order) + Math.round(Math.max(0, Number(shipment.shipping_amount || 0)) * 100)
  ), 0);
  const refundedPaise = Math.max(totalNonFailedRefundsPaise(refunds), Math.max(0, Math.round(Number(payment.amount_refunded || 0))));
  const remainingPaise = totalOrderPaise - refundedPaise;
  if (remainingPaise < 0) throw httpError('Razorpay reports refunds exceeding this order payment. Artiste™ support must reconcile the payment before proceeding.', 409);
  const full = targetCount >= activeCount;
  const amountPaise = full ? remainingPaise : expectedPartialPaise;
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > remainingPaise) {
    throw httpError('The calculated shipment refund does not match the remaining captured Razorpay balance. No additional refund was created; please contact Artiste™ support.', 409);
  }

  const priorRefund = matchingShipmentRefund(refunds, order, shipmentKey, amountPaise);
  if (priorRefund) return { refundId: clean(priorRefund.id), amountPaise, full, shipmentKey, refunds };

  try {
    const created = await razorpayRequest(`/payments/${encodeURIComponent(paymentId)}/refund`, {
      method: 'POST',
      body: {
        amount: amountPaise,
        speed: 'normal',
        notes: {
          order_ref: clean(order.merchant_order_ref || order.id),
          reason: SHIPMENT_CANCELLATION_REASON,
          shipment_id: shipmentKey,
        },
      },
    });
    if (!clean(created.id)) throw httpError('Razorpay did not return a refund reference.', 502);
    return { refundId: clean(created.id), amountPaise, full, shipmentKey, refunds };
  } catch (refundError) {
    // Reconcile a timeout by the stable shipment-level note key before any retry.
    try {
      const recovered = await getPaymentRefunds(paymentId);
      const match = matchingShipmentRefund(recovered, order, shipmentKey, amountPaise);
      if (match) return { refundId: clean(match.id), amountPaise, full, shipmentKey, refunds: recovered };
    } catch (reconcileError) {
      console.error('Shipment-level Razorpay refund could not be reconciled:', reconcileError?.message || reconcileError);
    }
    throw refundError;
  }
}

async function cancelTargetShiprocketDraftsBestEffort(targetShipments, orderId) {
  const ids = [...new Set((Array.isArray(targetShipments) ? targetShipments : [])
    .map((shipment) => Number(shipment.shiprocket_order_id))
    .filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!ids.length) return;
  try {
    await shiprocketRequest('/orders/cancel', { method: 'POST', body: JSON.stringify({ ids }) });
  } catch (error) {
    console.warn(`Shiprocket draft cancellation was not confirmed for target shipment(s) in order ${orderId}; continuing with the Razorpay refund:`, error?.message || error);
  }
}

async function sendShipmentCancellationNotice(supabase, order, email, refundId, amountPaise, shipmentId, full) {
  if (full && order.cancellation_email_sent_at) return false;
  const hostEmail = clean(process.env.HOST_ALERT_EMAIL || process.env.SMTP_USER);
  const collectorEmail = clean(email || order.customer_email || order.buyer_email);
  if (!collectorEmail && !hostEmail) return false;
  const ref = clean(order.merchant_order_ref || order.id);
  const amountLabel = `₹${(amountPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const body = [
    'Artiste™ — THE INDIAN ART HOUSE',
    full ? `Order ${ref} has been cancelled. All remaining shipments were cancelled.` : `Shipment ${clean(shipmentId)} in order ${ref} has been cancelled. Other active shipments remain unchanged.`,
    '',
    `${full ? 'Refund initiated' : 'Shipment refund initiated'}: ${amountLabel} to the original Razorpay payment method. Banks generally reflect refunds within 5–7 business days.`,
    `Razorpay refund reference: ${clean(refundId)}`,
    `Razorpay order: ${clean(order.razorpay_order_id || 'See Artiste™ order record')}`,
    `Razorpay payment: ${clean(order.razorpay_payment_id || 'See Artiste™ order record')}`,
  ].join('\n');
  const transport = smtpTransport();
  if (collectorEmail) await transport.sendMail({ from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to: collectorEmail, subject: `${full ? 'Order cancellation' : 'Shipment cancellation'} confirmed · ${ref}`, text: body });
  if (hostEmail && hostEmail.toLowerCase() !== collectorEmail.toLowerCase()) await transport.sendMail({ from: `"Artiste™ — The Indian Art House" <${process.env.SMTP_USER}>`, replyTo: process.env.SMTP_USER, to: hostEmail, subject: `${full ? 'REFUND INITIATED' : 'PARTIAL REFUND INITIATED'} · ${ref}`, text: body });
  if (full) {
    const { error } = await supabase.from('orders').update({ cancellation_email_sent_at: new Date().toISOString() }).eq('id', order.id).is('cancellation_email_sent_at', null);
    if (error) console.warn('Cancellation notice sent, but the email sent marker could not be saved:', error.message);
  }
  return true;
}

async function cancelShipmentLevelOrder({ supabase, order, shipments, user, shipmentId }) {
  const requestedShipment = shipmentId ? shipments.find((shipment) => String(shipment.id) === String(shipmentId)) : null;
  if (shipmentId && !requestedShipment) throw httpError('The selected shipment does not belong to this order.', 404);
  if (shipmentId && requestedShipment && (['cancelled', 'canceled'].includes(lower(requestedShipment.fulfillment_status)) || ['cancelled', 'canceled', 'cancelled by customer', 'cancelled by collector'].includes(lower(requestedShipment.shipment_status)))) {
    throw httpError('This shipment has already been cancelled. No second refund will be created.', 409);
  }
  const targetPreview = shipmentId ? [requestedShipment] : shipments.filter((shipment) => !['cancelled', 'canceled'].includes(lower(shipment.fulfillment_status)) && !['cancelled', 'canceled', 'cancelled by customer', 'cancelled by collector'].includes(lower(shipment.shipment_status)));
  if (!targetPreview.length) throw httpError('There are no active shipments left to cancel.', 409);
  for (const shipment of targetPreview) {
    if (shipmentWindowClosed(order, shipment)) throw httpError(shipmentWindowMessage(shipment), 409);
    if (!shipmentEligibleForPrePacking(order, shipment)) throw httpError('This shipment can only be cancelled before packing begins. An AWB, packing timestamp, pickup request, or later shipment status prevents cancellation.', 409);
  }

  const rpcArgs = { p_order_id: order.id, p_shipment_id: shipmentId || null, p_action: 'claim', p_refund_id: null, p_refund_amount_paise: null };
  const { data: claim, error: claimError } = await supabase.rpc(SHIPMENT_CANCELLATION_RPC, rpcArgs);
  if (claimError) {
    const missingRpc = /function .*artiste_cancel_order_shipment_v56|schema cache|PGRST202|could not find the function/i.test(`${claimError.message || ''} ${claimError.code || ''}`);
    if (missingRpc) throw httpError('Shipment-level cancellation is not enabled yet. Run schema-v56-shipment-level-cancellation.sql in the Supabase SQL Editor, then retry this cancellation.', 503);
    throw new Error(`Could not safely reserve this shipment cancellation: ${claimError.message}`);
  }
  const claimStatus = clean(claim?.status || (Array.isArray(claim) ? claim[0]?.status : ''));
  if (claimStatus === 'already_processing') throw httpError('A cancellation or refund for this order is already being reconciled. Refresh My Orders shortly and retry only if the shipment remains active.', 409);
  if (claimStatus === 'already_cancelled') throw httpError('This shipment has already been cancelled. No second refund will be created.', 409);
  if (claimStatus === 'not_paid') throw httpError('Only a paid order can be cancelled from My Orders.', 409);
  if (claimStatus === 'not_found') throw httpError('Order or shipment not found.', 404);
  if (claimStatus === 'blocked_packed') throw httpError('Packing or courier pickup has already started for this shipment. It can no longer be cancelled.', 409);
  if (claimStatus === 'dispatch_in_progress') throw httpError('Shiprocket is still registering this shipment. Please retry once its draft is confirmed.', 409);
  if (claimStatus === 'photography_window_closed') throw httpError(PHOTOGRAPHY_WINDOW_CLOSED_MESSAGE, 409);
  if (claimStatus === 'painting_window_closed') throw httpError(PAINTING_WINDOW_CLOSED_MESSAGE, 409);
  if (claimStatus !== 'claimed') throw httpError(`Shipment cancellation could not be reserved (${claimStatus || 'unknown database result'}).`, 409);

  const claimedShipments = Array.isArray(claim.shipments) ? claim.shipments : [];
  const targetShipments = claimedShipments.map((shipment) => resolveShipmentItemsFromOrder(shipment, order, shipments));
  const activeCount = Number(claim.active_count || targetShipments.length);
  const targetCount = Number(claim.target_count || targetShipments.length);
  if (!targetShipments.length) throw httpError('The database did not return the shipment reserved for cancellation. Please contact Artiste™ support before retrying.', 500);

  let paymentId = '';
  let refundResult;
  try {
    // Legacy grouped shipments sometimes contain titles but no artwork UUIDs.
    // Rebuild those snapshots from the order items while the RPC claim is held,
    // so the existing finalize transaction can restore the exact inventory rows.
    await persistResolvedShipmentItems(supabase, order.id, targetShipments);
    const totalOrderPaise = orderAmountInPaise(order);
    if (!totalOrderPaise) throw httpError('The paid order total is missing or invalid. Artiste™ support must verify the payment before issuing a refund.', 409);
    paymentId = await resolveRazorpayPaymentId(order, totalOrderPaise);
    const payment = await getRazorpayCapturedPaymentForShipment(paymentId, order, totalOrderPaise);
    refundResult = await createOrRecoverShipmentRefund({ paymentId, order, targetShipments, activeCount, targetCount, totalOrderPaise, payment });
  } catch (refundError) {
    // Do not release on a network/5xx ambiguity: Razorpay may have accepted the
    // refund. A stale claim can be safely reclaimed after 15 minutes by notes key.
    if (Number(refundError?.status) !== 502) {
      await supabase.rpc(SHIPMENT_CANCELLATION_RPC, { p_order_id: order.id, p_shipment_id: shipmentId || null, p_action: 'release', p_refund_id: null, p_refund_amount_paise: null }).catch(() => {});
    }
    throw refundError;
  }

  await cancelTargetShiprocketDraftsBestEffort(targetShipments, order.id);
  const { data: finalized, error: finalizeError } = await supabase.rpc(SHIPMENT_CANCELLATION_RPC, {
    p_order_id: order.id,
    p_shipment_id: shipmentId || null,
    p_action: 'finalize',
    p_refund_id: refundResult.refundId,
    p_refund_amount_paise: refundResult.amountPaise,
  });
  if (finalizeError) throw new Error(`Razorpay refund ${refundResult.refundId} was initiated, but shipment status and inventory could not be committed. The refund is recoverable by its shipment reference; contact Artiste™ support: ${finalizeError.message}`);
  if (clean(finalized?.status) !== 'finalized') {
    throw new Error(`Razorpay refund ${refundResult.refundId} was initiated, but the shipment cancellation transaction returned ${clean(finalized?.status) || 'an unexpected result'}. Contact Artiste™ support with the refund reference.`);
  }

  let inventoryWarning = '';
  if (!clean(order.razorpay_payment_id) && paymentId) {
    const { error: paymentIdSaveError } = await supabase.from('orders')
      .update({ razorpay_payment_id: paymentId })
      .eq('id', order.id);
    if (paymentIdSaveError) console.warn('Shipment cancellation completed, but the resolved Razorpay payment ID could not be saved:', paymentIdSaveError.message);
  }
  const cancelledItems = targetShipments.flatMap((shipment) => Array.isArray(shipment.items) ? shipment.items : []);
  const photographyItems = cancelledItems.filter((item) => isPhotographyOrderItem(item));
  const originalPaintingItems = cancelledItems.filter((item) => !isPhotographyOrderItem(item));

  if (photographyItems.length) {
    try {
      const inventoryOrder = { ...order, items: photographyItems };
      const photographyShipments = targetShipments.map((shipment) => ({
        ...shipment,
        items: (shipment.items || []).filter((item) => isPhotographyOrderItem(item)),
      })).filter((shipment) => shipment.items.length);
      await syncPhotographyStockForOrder(supabase, inventoryOrder, photographyShipments);
    } catch (stockError) {
      inventoryWarning = 'Photography edition counters were updated by the cancellation transaction, but the paintings stock projection needs a refresh.';
      console.error('Photography stock projection needs refresh after shipment cancellation:', stockError?.message || stockError);
    }
    try {
      // Grade V is a shared 1-of-1 edition. The V56 transaction decrements its
      // sold_count; restore the catalogue's availability projection as well.
      await restoreGradeFivePhotographyPaintingStock(supabase, photographyItems);
    } catch (stockError) {
      inventoryWarning = [inventoryWarning, 'Grade V photography availability needs a stock projection refresh.'].filter(Boolean).join(' ');
      console.error('Grade V photography stock projection needs refresh after shipment cancellation:', stockError?.message || stockError);
    }
  }

  if (originalPaintingItems.length) {
    try {
      const paintingShipments = targetShipments.map((shipment) => ({
        ...shipment,
        items: (shipment.items || []).filter((item) => !isPhotographyOrderItem(item)),
      })).filter((shipment) => shipment.items.length);
      await restoreOriginalPaintingStock(
        supabase,
        { ...order, items: originalPaintingItems },
        paintingShipments,
      );
    } catch (stockError) {
      inventoryWarning = [inventoryWarning, 'Original painting stock restoration needs a refresh.'].filter(Boolean).join(' ');
      console.error('Original painting stock restoration needs refresh after shipment cancellation:', stockError?.message || stockError);
    }
  }

  const { data: latestOrder } = await supabase.from('orders').select('*').eq('id', order.id).maybeSingle();
  const finalOrder = latestOrder || { ...order, status: finalized.order_cancelled ? 'cancelled' : 'paid' };
  try {
    await sendShipmentCancellationNotice(supabase, finalOrder, user.email, refundResult.refundId, refundResult.amountPaise, shipmentId || targetShipments.map((row) => row.id).join(', '), Boolean(finalized.order_cancelled));
  } catch (emailError) {
    console.error('Shipment cancellation completed but its notice email failed:', emailError?.message || emailError);
  }

  return NextResponse.json({
    ok: true,
    refund_id: refundResult.refundId,
    refund_amount_paise: refundResult.amountPaise,
    refund_amount: refundResult.amountPaise / 100,
    cancelled_at: finalized.cancelled_at || new Date().toISOString(),
    order_cancelled: Boolean(finalized.order_cancelled),
    remaining_active_shipments: Number(finalized.remaining_active_shipments || 0),
    cancelled_item_ids: Array.isArray(finalized.cancelled_item_ids) ? finalized.cancelled_item_ids : [],
    cancelled_shipment_ids: targetShipments.map((shipment) => shipment.id),
    message: `${refundResult.full ? 'All remaining shipments have been cancelled' : 'The selected shipment has been cancelled'} and a Razorpay refund of ₹${(refundResult.amountPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} has been initiated to your original payment method. Please allow 5–7 business days for your bank to reflect the refund.${inventoryWarning ? ` ${inventoryWarning}` : ''}`,
    ...(inventoryWarning ? { inventory_warning: inventoryWarning } : {}),
  });
}

export async function POST(request) {
  try {
    const user = await getUserFromRequest(request, { accountType: 'customer' });
    let body = {};
    try {
      body = await request.json();
    } catch {
      throw httpError('A valid cancellation request body is required.', 400);
    }

    const orderId = clean(body.orderId);
    const shipmentId = clean(body.shipmentId);
    if (!orderId) throw httpError('Order ID is required.', 400);

    const supabase = requireServiceRole();
    const { data: order, error: orderError } = await supabase.from('orders')
      .select('*')
      .eq('id', orderId)
      .maybeSingle();
    if (orderError) throw orderError;
    if (!order) throw httpError('Order not found.', 404);

    const userEmail = lower(user.email);
    const orderEmail = lower(order.customer_email || order.buyer_email);
    const belongsToCollector = String(order.user_id || '') === String(user.id)
      || Boolean(userEmail && orderEmail && userEmail === orderEmail);
    if (!belongsToCollector) throw httpError('This order does not belong to your collector account.', 403);

    if (lower(order.status) === 'cancelled' || lower(order.fulfillment_status) === 'cancelled') {
      throw httpError('This order has already been cancelled. No second cancellation or refund will be created.', 409);
    }
    if (lower(order.status) !== 'paid') {
      throw httpError('Only a paid order can be cancelled from My Orders.', 409);
    }

    const { data: initialShipments, error: initialShipmentsError } = await supabase.from('order_shipments')
      .select('*')
      .eq('order_id', order.id)
      .order('group_index', { ascending: true });
    if (initialShipmentsError) throw initialShipmentsError;

    if ((initialShipments || []).length) {
      return await cancelShipmentLevelOrder({
        supabase,
        order,
        shipments: initialShipments || [],
        user,
        shipmentId,
      });
    }
    if (shipmentId) throw httpError('This legacy order has no separate shipment record to cancel.', 409);

    const initialWindowClosedMessage = cancellationWindowClosedMessage(order);
    if (initialWindowClosedMessage) throw httpError(initialWindowClosedMessage, 409);
    if (!isOrderEligibleForPrePackingCancellation(order, initialShipments || [])) {
      const closedWindowMessage = cancellationWindowClosedMessage(order);
      throw httpError(closedWindowMessage || 'This order can only be cancelled before packing begins. An AWB, packing timestamp, pickup request, or later shipment status prevents cancellation.', 409);
    }

    // This existing database claim shares the order-row lock used by dispatch
    // and production-start operations. It prevents a pack/pickup action from
    // starting after this cancellation has been reserved.
    const { data: cancellationClaim, error: claimError } = await supabase.rpc(
      'claim_artiste_order_cancellation',
      { p_order_id: order.id },
    );
    if (claimError) throw new Error(`Could not safely reserve this cancellation: ${claimError.message}`);
    if (cancellationClaim === 'blocked_packed') {
      throw httpError('Packing or courier pickup has already started. This order can no longer be cancelled under the gallery policy.', 409);
    }
    if (cancellationClaim === 'not_paid') throw httpError('Only a paid order can be cancelled from My Orders.', 409);
    if (cancellationClaim === 'not_found') throw httpError('Order not found.', 404);
    if (cancellationClaim === 'dispatch_in_progress') {
      throw httpError('Shiprocket is still registering this shipment. Please retry once the shipment draft is confirmed.', 409);
    }
    if (!['claimed', 'already_claimed'].includes(cancellationClaim)) {
      throw new Error(`Unexpected cancellation claim result: ${cancellationClaim}`);
    }

    const [{ data: freshOrder, error: freshOrderError }, { data: shipments, error: freshShipmentsError }] = await Promise.all([
      supabase.from('orders').select('*').eq('id', order.id).maybeSingle(),
      supabase.from('order_shipments').select('*').eq('order_id', order.id).order('group_index', { ascending: true }),
    ]);
    if (freshOrderError) throw freshOrderError;
    if (freshShipmentsError) throw freshShipmentsError;
    if (!freshOrder) throw httpError('Order not found.', 404);
    if (lower(freshOrder.status) !== 'paid') {
      throw httpError('Packing, pickup, or another order-state change has already started. The order was not cancelled.', 409);
    }
    const freshWindowClosedMessage = cancellationWindowClosedMessage(freshOrder);
    if (freshWindowClosedMessage) throw httpError(freshWindowClosedMessage, 409);
    if (!isOrderEligibleForPrePackingCancellation(freshOrder, shipments || [])) {
      const closedWindowMessage = cancellationWindowClosedMessage(freshOrder);
      throw httpError(closedWindowMessage || 'Packing, pickup, or another order-state change has already started. The order was not cancelled.', 409);
    }

    const amountPaise = orderAmountInPaise(freshOrder);
    if (!amountPaise) throw httpError('The paid order total is missing or invalid. Artiste™ support must verify the order before issuing a refund.', 409);

    const paymentId = await resolveRazorpayPaymentId(freshOrder, amountPaise);
    let refundId = storedRefundId(freshOrder);
    let knownRefunds = null;

    if (!refundId) {
      // Check Razorpay before creating a refund. The notes form a stable recovery
      // key if the network drops after Razorpay accepts a refund but before the
      // refund reference reaches the Artiste database.
      knownRefunds = await getPaymentRefunds(paymentId);
      const priorRefund = matchingCancellationRefund(knownRefunds, freshOrder, amountPaise);
      if (priorRefund) refundId = clean(priorRefund.id);
    }

    if (cancellationClaim === 'already_claimed' && !refundId) {
      const claimedAt = Date.parse(freshOrder.cancellation_claimed_at || order.cancellation_claimed_at || '');
      const claimIsRecent = Number.isFinite(claimedAt) && (Date.now() - claimedAt) < PRE_PACKING_CLAIM_GRACE_MS;
      if (claimIsRecent) {
        throw httpError('This cancellation is already being processed. Refresh My Orders shortly to see the confirmed result.', 409);
      }
      await renewStaleCancellationClaim(
        supabase,
        freshOrder.id,
        freshOrder.cancellation_claimed_at || order.cancellation_claimed_at,
      );
    }

    await cancelShiprocketDraftsBestEffort(freshOrder, shipments || []);

    if (!refundId) {
      if (!knownRefunds) knownRefunds = await getPaymentRefunds(paymentId);
      refundId = await createOrRecoverFullRefund(paymentId, freshOrder, amountPaise, knownRefunds);
    }
    if (!refundId) throw httpError('Razorpay did not confirm a refund reference. The order has not been marked cancelled.', 502);

    const refundStorage = await persistRefundReference(supabase, freshOrder.id, paymentId, refundId);

    // The V52 database function performs the stock-counter restoration and the
    // order/shipment cancellation under a single row-locked transaction. Its
    // status wording is normalized below to the customer-facing contract.
    const { data: cancellationResult, error: cancelError } = await supabase.rpc(
      'cancel_artiste_order_before_packing',
      { p_order_id: freshOrder.id },
    );
    if (cancelError) {
      throw new Error(`Razorpay refund ${refundId} was initiated, but the database cancellation could not be committed: ${cancelError.message}`);
    }
    if (cancellationResult === 'blocked_packed') {
      throw httpError(`Razorpay refund ${refundId} was initiated, but the latest database state reports packing or pickup has started. Contact Artiste™ support immediately.`, 409);
    }
    if (cancellationResult === 'not_paid') throw httpError('The order is no longer in a paid state. Contact Artiste™ support with the refund reference.', 409);
    if (cancellationResult === 'not_found') throw httpError('Order not found after the refund was initiated. Contact Artiste™ support with the refund reference.', 404);
    if (!['cancelled', 'already_cancelled'].includes(cancellationResult)) {
      throw new Error(`Razorpay refund ${refundId} was initiated, but the database returned an unexpected cancellation result: ${cancellationResult}`);
    }

    const cancelledAt = new Date().toISOString();
    let inventoryWarning = '';
    if (cancellationResult === 'cancelled') {
      const { data: inventoryOrder, error: inventoryOrderError } = await supabase.from('orders')
        .select('*')
        .eq('id', freshOrder.id)
        .maybeSingle();
      if (inventoryOrderError) throw inventoryOrderError;
      const restoredOrder = inventoryOrder || freshOrder;

      try {
        await syncPhotographyStockForOrder(supabase, restoredOrder, shipments || []);
      } catch (stockError) {
        inventoryWarning = 'Photography stock counters were restored by the database transaction, but the legacy paintings stock projection needs a refresh.';
        console.error('Photography Grade I–IV stock projection needs repair after cancellation:', stockError?.message || stockError);
      }

      try {
        await restoreOriginalPaintingStock(supabase, restoredOrder, shipments || []);
      } catch (stockError) {
        inventoryWarning = [inventoryWarning, 'Original painting stock projection needs a refresh.'].filter(Boolean).join(' ');
        console.error('Original painting stock restoration needs repair after cancellation:', stockError?.message || stockError);
      }
    }

    const cancellationReason = refundStorage.dedicatedRefundColumn
      ? 'Customer pre-packing cancellation; full Razorpay refund initiated.'
      : `Customer pre-packing cancellation; full Razorpay refund initiated. Razorpay refund ID: ${refundId}`;
    const { error: orderUpdateError } = await supabase.from('orders').update({
      status: 'cancelled',
      fulfillment_status: 'cancelled',
      shipment_status: 'Cancelled by Customer',
      shipment_note: 'Cancelled by customer prior to packing; full refund initiated.',
      cancelled_at: cancelledAt,
      cancellation_reason: cancellationReason,
      razorpay_payment_id: paymentId,
    }).eq('id', freshOrder.id);
    if (orderUpdateError) throw orderUpdateError;

    const { error: shipmentUpdateError } = await supabase.from('order_shipments').update({
      fulfillment_status: 'cancelled',
      shipment_status: 'Cancelled by Customer',
      shipment_note: 'Cancelled by customer prior to packing; full refund initiated.',
      updated_at: cancelledAt,
    }).eq('order_id', freshOrder.id);
    if (shipmentUpdateError) throw shipmentUpdateError;

    const finalOrder = {
      ...freshOrder,
      status: 'cancelled',
      fulfillment_status: 'cancelled',
      shipment_status: 'Cancelled by Customer',
      cancelled_at: cancelledAt,
      razorpay_payment_id: paymentId,
      refund_id: refundId,
      cancellation_reason: cancellationReason,
    };
    try {
      await sendCancellationNotices(supabase, finalOrder, user.email, refundId);
    } catch (emailError) {
      console.error('Cancellation completed but notification email failed:', emailError?.message || emailError);
    }

    return NextResponse.json({
      ok: true,
      refund_id: refundId,
      cancelled_at: cancelledAt,
      message: `Your order has been cancelled and the full Razorpay refund has been initiated to your original payment method. Please allow 5–7 business days for your bank to reflect the refund.${inventoryWarning ? ` ${inventoryWarning}` : ''}`,
      ...(inventoryWarning ? { inventory_warning: inventoryWarning } : {}),
    });
  } catch (error) {
    console.error('Collector cancellation failed:', error?.message || error);
    const status = Number(error?.status) || 500;
    return NextResponse.json({ error: error?.message || 'Could not cancel this order.' }, { status });
  }
}
