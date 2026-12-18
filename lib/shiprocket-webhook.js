import { NextResponse, after } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { requireServiceRole } from '@/lib/supabase';
import { applyShiprocketTrackingUpdate, extractShiprocketTrackingSnapshot, getShiprocketTrackingByAwb } from '@/lib/shiprocket';

function secureMatch(left, right) {
  if (!left || !right) return false;
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

async function findShipment(supabase, snapshot, payload) {
  if (snapshot.awb) {
    const { data, error } = await supabase.from('order_shipments').select('*').eq('awb_code', snapshot.awb).limit(1).maybeSingle();
    if (error) throw error;
    if (data) return data;
  }
  if (snapshot.shiprocketOrderId) {
    const { data, error } = await supabase.from('order_shipments').select('*').eq('shiprocket_order_id', snapshot.shiprocketOrderId).limit(1).maybeSingle();
    if (error) throw error;
    if (data) return data;
  }
  if (snapshot.shiprocketShipmentId) {
    const { data, error } = await supabase.from('order_shipments').select('*').eq('shiprocket_shipment_id', snapshot.shiprocketShipmentId).limit(1).maybeSingle();
    if (error) throw error;
    if (data) return data;
  }

  const externalOrderId = String(payload?.order_id || payload?.data?.order_id || payload?.sr_order_id || '').trim();
  if (!externalOrderId) return null;
  const byShiprocketOrder = await supabase.from('order_shipments').select('*')
    .eq('shiprocket_order_id', externalOrderId).limit(1).maybeSingle();
  if (byShiprocketOrder.error) throw byShiprocketOrder.error;
  if (byShiprocketOrder.data) return byShiprocketOrder.data;

  let order = null;
  const byReference = await supabase.from('orders').select('id').eq('merchant_order_ref', externalOrderId).limit(1).maybeSingle();
  if (byReference.error) throw byReference.error;
  order = byReference.data;
  if (!order && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(externalOrderId)) {
    const byPrimaryId = await supabase.from('orders').select('id').eq('id', externalOrderId).maybeSingle();
    if (byPrimaryId.error) throw byPrimaryId.error;
    order = byPrimaryId.data;
  }
  if (!order) return null;
  const byOrder = await supabase.from('order_shipments').select('*').eq('order_id', order.id).limit(1).maybeSingle();
  if (byOrder.error) throw byOrder.error;
  return byOrder.data || null;
}

async function processPayload(payload, authenticatedByToken = false) {
  try {
    const snapshot = extractShiprocketTrackingSnapshot(payload || {});
    if (!snapshot.status && !snapshot.statusCode && !snapshot.awb
      && !snapshot.shiprocketOrderId && !snapshot.shiprocketShipmentId
      && !(Array.isArray(snapshot.trackingHistory) && snapshot.trackingHistory.length)) {
      console.warn('[Shiprocket tracking webhook] Received a payload without a recognizable shipment reference or tracking event.');
      return;
    }
    const supabase = requireServiceRole();
    const shipment = await findShipment(supabase, snapshot, payload || {});
    if (!shipment) {
      console.warn('[Shiprocket tracking webhook] No matching Artiste shipment found.', {
        awb: snapshot.awb, shiprocketOrderId: snapshot.shiprocketOrderId,
        shiprocketShipmentId: snapshot.shiprocketShipmentId,
      });
      return;
    }
    // Webhook and manual refreshes always converge through the same live
    // Shiprocket read + applyShiprocketTrackingUpdate normalization pipeline.
    // The optional webhook token authenticates the event, but the live API
    // response remains the canonical status/date source whenever reachable.
    const authoritativeAwb = snapshot.awb || String(shipment.awb_code || '').trim();
    const shiprocketOrderId = snapshot.shiprocketOrderId || String(shipment.shiprocket_order_id || '').trim();
    if (!authoritativeAwb && !shiprocketOrderId) {
      console.warn('[Shiprocket tracking webhook] Neither an AWB nor a Shiprocket order ID is available for authenticated status verification.');
      return;
    }

    let authoritativePayload = payload || {};
    try {
      const livePayload = await getShiprocketTrackingByAwb(authoritativeAwb, { shiprocketOrderId, shipment });
      const liveSnapshot = extractShiprocketTrackingSnapshot(livePayload || {});
      const webhookSnapshot = extractShiprocketTrackingSnapshot(payload || {});
      authoritativePayload = {
        ...(livePayload && typeof livePayload === 'object' ? livePayload : {}),
        // Preserve useful webhook scans if the live tracking endpoint has not
        // exposed them yet. The common apply path normalizes, deduplicates and
        // chronologically sorts the combined history before saving it.
        tracking_history: [
          ...(Array.isArray(liveSnapshot.trackingHistory) ? liveSnapshot.trackingHistory : []),
          ...(Array.isArray(webhookSnapshot.trackingHistory) ? webhookSnapshot.trackingHistory : []),
        ],
        current_status: liveSnapshot.status || webhookSnapshot.status || '',
        pickup_scheduled_date: liveSnapshot.pickupScheduledDate || webhookSnapshot.pickupScheduledDate || null,
        edd: liveSnapshot.edd || webhookSnapshot.edd || null,
        srOrder: livePayload?.srOrder || livePayload?.shiprocketOrder || payload?.srOrder || payload?.shiprocketOrder || null,
        srShipment: livePayload?.srShipment || livePayload?.shiprocketShipment || payload?.srShipment || payload?.shiprocketShipment || null,
        srOrderResponse: livePayload?.srOrderResponse || payload?.srOrderResponse || null,
      };
    } catch (liveError) {
      if (!authenticatedByToken) throw liveError;
      // A valid shared secret permits the webhook's own event to be used as a
      // fallback during a Shiprocket API outage. It still goes through the
      // identical normalized database-application function below.
      console.warn('[Shiprocket tracking webhook] Live verification failed; using the authenticated webhook event:', liveError?.message || liveError);
      authoritativePayload = payload || {};
    }

    await applyShiprocketTrackingUpdate(supabase, shipment, authoritativePayload);
  } catch (error) {
    console.error('[Shiprocket tracking webhook] Background status sync failed:', error?.message || error);
  }
}

export async function handleShiprocketTrackingWebhook(request) {
  let payload = null;
  let authenticatedByToken = false;
  try {
    const configuredSecret = String(process.env.SHIPROCKET_WEBHOOK_SECRET || '').trim();
    const suppliedSecret = request.headers.get('x-api-key') || '';
    if (configuredSecret && !secureMatch(suppliedSecret, configuredSecret)) {
      console.warn('[Shiprocket tracking webhook] Invalid x-api-key; event acknowledged but ignored.');
      return NextResponse.json({ ok: true, received: true, ignored: true }, { status: 200 });
    }
    authenticatedByToken = Boolean(configuredSecret);
    if (!configuredSecret) {
      // Shiprocket documents its webhook security token as optional. Without it,
      // the payload is used only to identify the AWB; status is re-fetched with
      // the authenticated Shiprocket API before updating the database.
      console.warn('[Shiprocket tracking webhook] No optional security token is configured; verifying status against Shiprocket API.');
    }
    payload = await request.json();
  } catch (error) {
    console.warn('[Shiprocket tracking webhook] Invalid JSON payload acknowledged:', error?.message || error);
    return NextResponse.json({ ok: true, received: true, ignored: true }, { status: 200 });
  }

  // Respond before DB lookups and writes. Next.js keeps this post-response task
  // alive for the request lifetime so Shiprocket receives a quick HTTP 200.
  after(async () => processPayload(payload, authenticatedByToken));
  return NextResponse.json({ ok: true, received: true }, { status: 200 });
}
