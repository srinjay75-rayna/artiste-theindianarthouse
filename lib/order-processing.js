import { after } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { createShiprocketShipment, ensureShiprocketPickupLocation, getNextBusinessPickupAt, getShiprocketPickupDate, isShiprocketAuthorizationFailure, isValidShiprocketId } from '@/lib/shiprocket';
import { getGaneshPartnerContact, sendPartnerPackingNotifications, sendPainterSelfPackNotifications } from '@/lib/packer-dispatch';
import { photographyPartnerForGrade, validatePhotographyPartner } from '@/lib/photography-partners';
import { settleSale } from '@/lib/commission';
import { postPaidOrderAccounting } from '@/lib/accounting';
import { sendPrintLabFulfilment } from '@/lib/print-lab-dispatch';
import { sendCustomerOrderConfirmation } from '@/lib/customer-order-notifications';
import { sendArtistOrderSaleNotification } from '@/lib/artist-order-notifications';
import { normaliseIndianPhone } from '@/lib/india-address';
import { syncPhotographyStockForOrder } from '@/lib/photography-inventory';
import { generateAndStorePaintingCoa } from '@/lib/coaGenerator';
import { notifyArtOAddaMentor, sendPendingMentorCertificate } from '@/lib/art-o-adda-mentor-notifications';
import { MAX_EMAIL_ATTEMPTS, planOrderEmails } from '@/lib/order-email-log';
import { verifyInclusiveOrderSnapshot } from '@/lib/inclusive-order-snapshot';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const clean = (value) => String(value ?? '').trim();
const isFineArtPhotographyItem = (item) => {
  const category = String(item?.category || '').trim().toLowerCase();
  const medium = String(item?.medium || '').trim().toLowerCase();
  return Boolean(item?.print_lab_managed)
    || category.includes('photography')
    || medium.includes('photography')
    || Number(item?.edition_grade || 0) >= 1;
};

const isArtOAddaPainting = (item) => clean(item?.organization_name) === 'Art O Adda'
  && item?.print_lab_managed !== true
  && String(item?.category || 'Painting').trim().toLowerCase() !== 'photography';

/** Issues the certificates, then tells the Mentor. Only Art O Adda paintings qualify. */
async function runArtOAddaAutomation(supabase, order, items, { certificateOnly = false } = {}) {
  const paintings = (items || []).filter(isArtOAddaPainting);
  if (!paintings.length) return { sent: false, alreadySent: true, reason: 'No Art O Adda paintings in this order.' };
  if (!certificateOnly) {
    const personalArtists = [...new Set(paintings.filter(item => item.pickup_origin !== 'art_o_adda_studio')
      .map(item => clean(item.artist_id || order.artist_id)).filter(Boolean))];
    await planOrderEmails(supabase, order.id, [
      { kind: 'mentor_order', recipientKey: 'pranab_roy' },
      ...personalArtists.map(id => ({ kind: 'mentor_order', recipientKey: `artist:${id}` })),
    ]);
  }
  const mentorOrder = { ...order, earliestPickup: formatPickupWindow(exactPickupNotBeforeAt(order.paid_at)) };
  // One at a time, so certificate numbers are issued in order.
  const certificates = [];
  for (const item of paintings) {
    let outcome = null;
    for (let attempt = 0; attempt < 2 && outcome?.status !== 'fulfilled'; attempt += 1) {
      [outcome] = await Promise.allSettled([generateAndStorePaintingCoa(supabase, order, item)]);
    }
    if (outcome.status === 'rejected') console.error(`Painting certificate failed for ${item.title || item.id}:`, outcome.reason?.message || outcome.reason);
    certificates.push(outcome);
  }
  if (certificateOnly) return sendPendingMentorCertificate(supabase, mentorOrder, paintings, certificates);
  return notifyArtOAddaMentor(supabase, mentorOrder, paintings, certificates);
}

async function recordPhotographyDispatchFailure(supabase, orderId, shipmentRows, photographyItems, detail) {
  const itemIds = new Set((photographyItems || []).map((item) => String(item?.id || '')).filter(Boolean));
  let rows = (Array.isArray(shipmentRows) ? shipmentRows : []).filter((row) => (
    Array.isArray(row?.items) && row.items.some((entry) => itemIds.has(String(entry?.id || '')))
  ));

  if (!rows.length) {
    const { data, error } = await supabase.from('order_shipments')
      .select('id,shipment_note,items').eq('order_id', orderId);
    if (error) {
      console.error('PhotoStop dispatch failure could not be loaded for shipment-note logging:', error.message);
      return;
    }
    const allRows = data || [];
    rows = allRows.filter((row) => Array.isArray(row?.items) && row.items.some((entry) => itemIds.has(String(entry?.id || ''))));
    if (!rows.length) rows = allRows;
  }

  const message = `PhotoStop production email / A5 COA dispatch failed: ${clean(detail) || 'No detailed error was returned.'}`.slice(0, 1500);
  if (!rows.length) {
    console.error(`PhotoStop dispatch failure for order ${orderId} could not be written to order_shipments.shipment_note because no shipment row exists: ${message}`);
    return;
  }

  for (const row of rows) {
    const previous = clean(row.shipment_note);
    if (previous.includes(message)) continue;
    const combined = [previous, message].filter(Boolean).join(' | ');
    const shipmentNote = combined.length > 1800 ? combined.slice(combined.length - 1800) : combined;
    const { error } = await supabase.from('order_shipments').update({ shipment_note: shipmentNote }).eq('id', row.id);
    if (error) console.error(`PhotoStop dispatch failure note could not be saved for shipment ${row.id}:`, error.message);
  }
};
const phoneDigits = (value) => normaliseIndianPhone(value);
const formattedPhone = (value) => {
  const digits = phoneDigits(value);
  return digits ? `+91${digits}` : 'Not supplied';
};

function formatPickupWindow(value) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short', hour12: true,
  }).format(new Date(value));
}

function exactPickupNotBeforeAt(paidAt) {
  return getNextBusinessPickupAt(paidAt || new Date().toISOString());
}

/**
 * Restore the full catalogue metadata for legacy/single-item orders and older
 * shipment snapshots before any PhotoStop dispatch or COA generation runs.
 * Order and shipment snapshots remain authoritative when they already contain
 * a value; the paintings row fills only missing fields.
 */
async function hydrateOrderItems(supabase, order) {
  let sourceItems = Array.isArray(order?.items) && order.items.length
    ? order.items
    : (order?.painting_id ? [{
      id: order.painting_id,
      title: order.painting_title,
      price: order.artwork_price,
      artist_id: order.artist_id || null,
      artist_name: order.artist_name || null,
    }] : []);

  const metadataFields = [
    'artist_id', 'category', 'medium', 'edition_grade',
    'high_res_storage_path', 'image_url',
  ];
  const shipmentItemById = new Map();

  if (order?.id) {
    const { data: shipmentRows, error: shipmentItemsError } = await supabase
      .from('order_shipments').select('items').eq('order_id', order.id);
    if (shipmentItemsError) {
      console.error('Order item hydration could not read shipment snapshots:', shipmentItemsError.message);
    } else {
      for (const shipment of shipmentRows || []) {
        for (const shipmentItem of Array.isArray(shipment?.items) ? shipment.items : []) {
          const itemId = clean(shipmentItem?.id);
          if (!itemId) continue;
          shipmentItemById.set(itemId, {
            ...(shipmentItemById.get(itemId) || {}),
            ...shipmentItem,
          });
        }
      }
    }
  }

  // Some older paid orders have neither order.items nor a single painting_id;
  // their immutable per-shipment item snapshots are then the only item source.
  if (!sourceItems.length && shipmentItemById.size) {
    sourceItems = [...shipmentItemById.values()];
  }
  if (!sourceItems.length) return [];

  const ids = [...new Set(sourceItems.map((item) => clean(item?.id)).filter(Boolean))];
  const mergedItems = sourceItems.map((item) => {
    const snapshot = shipmentItemById.get(clean(item?.id)) || {};
    const merged = { ...snapshot, ...item };
    for (const field of metadataFields) {
      if (merged[field] == null || merged[field] === '') {
        if (snapshot[field] != null && snapshot[field] !== '') merged[field] = snapshot[field];
      }
    }
    return merged;
  });

  const lookupIds = [...new Set(mergedItems
    .filter((item) => item?.id && metadataFields.some((field) => item[field] == null || item[field] === ''))
    .map((item) => clean(item.id)))];
  if (lookupIds.length) {
    const columns = 'id,title,artist_id,artist_name,category,medium,edition_grade,edition_size,edition_limit,high_res_storage_path,master_storage_paths,image_url,gallery_images,substrate_specs,framing_specs';
    const { data: paintings, error: paintingsError } = await supabase
      .from('paintings').select(columns).in('id', lookupIds);
    if (paintingsError) {
      console.error('Order item hydration could not read catalogue artwork metadata:', paintingsError.message);
    } else {
      const paintingById = new Map((paintings || []).map((painting) => [clean(painting.id), painting]));
      for (const item of mergedItems) {
        const painting = paintingById.get(clean(item?.id));
        if (!painting) continue;
        for (const [field, value] of Object.entries(painting)) {
          if (item[field] == null || item[field] === '') item[field] = value;
        }
      }
    }
  }

  // Older dispatch code and newer catalogue rows use both names.
  return mergedItems.map((item) => ({
    ...item,
    high_res_storage_path: item.high_res_storage_path || item.high_resolution_storage_path || null,
    high_resolution_storage_path: item.high_resolution_storage_path || item.high_res_storage_path || null,
  }));
}

function compactAddress2(primaryLabel, primaryPhone, secondaryLabel = '', secondaryPhone = '', primaryWhatsapp = '') {
  const primary = `${clean(primaryLabel).slice(0, 12)} ${formattedPhone(primaryPhone)}`.trim();
  const whatsapp = primaryWhatsapp ? `WA ${formattedPhone(primaryWhatsapp)}` : '';
  const secondary = secondaryLabel ? `${clean(secondaryLabel).slice(0, 12)} ${formattedPhone(secondaryPhone)}` : '';
  return [primary, whatsapp, secondary].filter(Boolean).join(' | ').slice(0, 80);
}

/** Resolve live courier pickup contacts only from the current private records.
 *  Painter address snapshots keep the courier quote aligned with checkout;
 *  Host-managed Ganesh / Photo Stop contacts are freshly read at dispatch time.
 */
async function resolveCourierPickupPartner(supabase, row, pickupNotBeforeAt) {
  const items = Array.isArray(row.items) ? row.items : [];
  const printLabItem = items.find((item) => item?.print_lab_managed === true || item?.category === 'Photography');
  const partnerPackingItem = items.find((item) => (
    item?.packing_mode === 'partner'
    && item?.category !== 'Photography'
    && item?.print_lab_managed !== true
  ));
  const pickupWindow = formatPickupWindow(pickupNotBeforeAt);
  const pickupDate = getShiprocketPickupDate(pickupNotBeforeAt);

  if (printLabItem) {
    const { data: settings, error } = await supabase.from('photography_global_settings')
      .select('*').eq('id', 1).maybeSingle();
    if (error) throw error;
    const grade = Number(printLabItem.edition_grade || 1);
    const photoPartner = photographyPartnerForGrade(settings || {}, grade);
    const partner = validatePhotographyPartner({ ...photoPartner, shiprocketPickupLocation: grade <= 4 ? process.env.PHOTOSTOP_HUB : '' });
    if (grade === 5 && !clean(partner.email)) throw new Error('Save the live Grade V vendor email address in the Host Vault before Shiprocket pickup.');
    const label = partner.name || (grade === 5 ? 'Grade V Bespoke Vendor' : 'Photo Stop');
    const contactName = clean(partner.contactName || label);
    const contactWhatsapp = clean(partner.whatsapp || partner.phone);
    const pickupAddress = [partner.address, partner.landmark, partner.locality].map(clean).filter(Boolean).join(', ');
    const fullAddress = [pickupAddress, partner.city, partner.state, partner.pincode].map(clean).filter(Boolean).join(', ');
    const instructions = `${label} production-hub pickup. Host-saved contact person: ${contactName}. Primary courier phone: ${formattedPhone(partner.phone)}; WhatsApp: ${formattedPhone(contactWhatsapp)}; email: ${partner.email}. Pickup address: ${fullAddress}. Host pickup notes: ${clean(partner.pickupInstructions) || 'No additional instructions saved.'} Coordinate directly with ${contactName} / ${label} for arrival on ${pickupDate} IST (${pickupWindow}); schedule pickup for the next eligible business day after packing is confirmed, strictly within 72 hours of payment confirmation.`;
    return {
      partner: {
        type: partner.type || 'photo_stop', name: `${label} — ${contactName}`.slice(0, 80), email: partner.email,
        phone: partner.phone, address: partner.address, landmark: partner.landmark, locality: partner.locality, city: partner.city,
        state: partner.state, pincode: partner.pincode,
        address_2: compactAddress2(`${label} ${contactName}`, partner.phone, 'WhatsApp', contactWhatsapp),
        pickup_notes: clean(partner.pickupInstructions),
      },
      instructions,
      contactName,
      contactPhone: partner.phone,
      address: pickupAddress,
      city: partner.city,
      state: partner.state,
      pincode: partner.pincode,
    };
  }

  if (!row.artist_id) throw new Error('The Painter profile linked to this pickup could not be resolved. Host review is required before Shiprocket dispatch.');
  const { data: artist, error: artistError } = await supabase.from('artists')
    .select('id,email,artist_name,pickup_contact_name,pickup_phone,pickup_address,pickup_landmark,pickup_locality,city,state,pickup_pincode')
    .eq('id', row.artist_id).maybeSingle();
  if (artistError) throw artistError;
  if (!artist) throw new Error('The Painter pickup profile was not found. Host review is required before Shiprocket dispatch.');

  const painterName = clean(artist.artist_name || row.artist_name || 'Artiste™ Painter');
  const painterContactName = clean(artist.pickup_contact_name || painterName);
  const painterPhone = clean(artist.pickup_phone || row.pickup_phone);
  const painterEmail = clean(artist.email).toLowerCase();
  const address = clean(artist.pickup_address || row.pickup_address);
  const city = clean(artist.city || row.pickup_city);
  const state = clean(artist.state || row.pickup_state);
  const pincode = clean(row.pickup_pincode || artist.pickup_pincode);
  const landmark = clean(artist.pickup_landmark || row.pickup_landmark);
  const locality = clean(artist.pickup_locality || row.pickup_locality);
  const fullPainterPickupAddress = [address, landmark, locality].map(clean).filter(Boolean).join(', ');
  if (artist.pickup_pincode && row.pickup_pincode && String(artist.pickup_pincode) !== String(row.pickup_pincode)) {
    throw new Error(`The Painter ${painterName} changed the pickup PIN code after the courier quote. Refresh checkout / obtain a new rate before booking pickup.`);
  }
  if (!painterEmail) throw new Error(`Save ${painterName}'s email address in the Artist profile before Shiprocket pickup can be registered.`);
  if (!address || !city || !state || !/^\d{6}$/.test(pincode) || !/^\d{10}$/.test(phoneDigits(painterPhone))) {
    throw new Error(`The Painter ${painterName}'s pickup address, city, state, PIN code and 10-digit contact number must be complete before Shiprocket pickup can be registered.`);
  }

  if (partnerPackingItem) {
    const contact = await getGaneshPartnerContact(supabase);
    const partnerPhone = clean(contact.partner_phone || contact.partner_whatsapp);
    const partnerWhatsapp = clean(contact.partner_whatsapp || contact.partner_phone);
    const partnerEmail = clean(contact.partner_email).toLowerCase();
    const partnerName = clean(contact.partner_business_name) || clean(contact.ledger_name).replace(/\s+Payable$/i, '') || 'Ganesh Packers and Movers';
    const partnerContactName = clean(contact.partner_contact_name || partnerName);
    const partnerNotes = clean(contact.partner_pickup_instructions);
    if (!partnerEmail || !/^\d{10}$/.test(phoneDigits(partnerPhone))) {
      throw new Error('Update Ganesh Packers and Movers phone and email in the Host Vault (ledger code 2020) before courier pickup can be registered.');
    }
    const shipAddress = fullPainterPickupAddress;
    const shipCity = city;
    const shipState = state;
    const shipPincode = pincode;
    const instructions = `On-site packing by ${partnerName} at the Painter's registered studio / home. Shiprocket pickup address remains the Painter's studio / home: ${shipAddress}, ${shipCity}, ${shipState} ${shipPincode}. Host-saved partner coordinator: ${partnerContactName}, phone ${formattedPhone(partnerPhone)}, WhatsApp ${formattedPhone(partnerWhatsapp)}, email ${partnerEmail}. Painter: ${painterName}, contact ${painterContactName}, phone ${formattedPhone(painterPhone)}, email ${painterEmail}. Partner coordination notes: ${partnerNotes || 'Coordinate arrival with the Painter and pack on-site.'}. Courier must coordinate with the partner team and Painter before arrival on ${pickupDate} IST (${pickupWindow}); schedule pickup for the next eligible business day after packing is confirmed, strictly within 72 hours of payment confirmation.`;
    return {
      partner: {
        type: `ganesh_partner_painter_${row.artist_id}`,
        name: `${partnerName} — ${partnerContactName}`.slice(0, 80), email: partnerEmail, phone: partnerPhone, whatsapp: partnerWhatsapp,
        address: shipAddress, city: shipCity, state: shipState, pincode: shipPincode,
        shiprocketPickupLocation: '',
        address_2: compactAddress2(partnerName, partnerPhone, `Painter ${painterName}`, painterPhone, partnerWhatsapp),
        pickup_notes: partnerNotes,
      },
      instructions,
      contactName: partnerContactName,
      contactPhone: partnerPhone,
      address: shipAddress,
      city: shipCity,
      state: shipState,
      pincode: shipPincode,
    };
  }

  const instructions = `Painter self-packed painting pickup. Courier primary contact: ${painterContactName}, ${painterName}, phone ${formattedPhone(painterPhone)}, email ${painterEmail}. Pickup address: ${fullPainterPickupAddress}, ${city}, ${state} ${pincode}. Coordinate directly with the Painter for arrival on ${pickupDate} IST (${pickupWindow}); schedule pickup for the next eligible business day after packing is confirmed, strictly within 72 hours of payment confirmation.`;
  return {
    partner: {
      type: `painter_self_${row.artist_id}`,
      name: painterContactName, email: painterEmail, phone: painterPhone,
      address: fullPainterPickupAddress, city, state, pincode,
      address_2: compactAddress2(`Painter ${painterName}`, painterPhone),
    },
    instructions,
    contactName: painterContactName,
    contactPhone: painterPhone,
    address: fullPainterPickupAddress,
    city,
    state,
    pincode,
  };
}

export async function saveArtistLedger(supabase, order, items) {
  const byArtist = new Map();
  for (const item of items) {
    if (!item.artist_id) continue;
    const row = byArtist.get(item.artist_id) || {
      order_id: order.id,
      order_ref: order.merchant_order_ref,
      artist_id: item.artist_id,
      artist_name: item.artist_name || 'Artiste™ Artist',
      creator_role: item.creator_role === 'Photographer' ? 'Photographer' : 'Painter',
      commission_rate: Number(item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25)),
      gross_amount: 0,
      platform_fee: 0,
      artist_payout: 0,
      payout_status: 'Pending',
      organization_name: String(item.organization_name || ''),
      organization_fee: 0,
    };
    row.creator_role = item.creator_role === 'Photographer' ? 'Photographer' : row.creator_role;
    row.commission_rate = Math.max(Number(row.commission_rate || 0), Number(item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25)));
    const artistSaleValue = item.print_lab_managed && !item.commission_version ? Number(item.photography_artist_fee || item.artist_payout || 0) : Number(item.price || 0);
    row.gross_amount = money(row.gross_amount + artistSaleValue);
    row.platform_fee = money(row.platform_fee + Number(item.platform_fee || 0));
    row.artist_payout = money(row.artist_payout + Number(item.artist_payout || 0));
    if (String(item.organization_name || '') === 'Art O Adda') { row.organization_name = 'Art O Adda'; row.organization_fee = money(row.organization_fee + Number(item.organization_fee || 0)); }
    byArtist.set(item.artist_id, row);
  }
  if (!byArtist.size) return;
  const { error } = await supabase.from('artist_payouts').upsert([...byArtist.values()], { onConflict: 'order_id,artist_id', ignoreDuplicates:true });
  if (error) throw new Error(`Paid order saved, but Artist earnings ledger could not be saved: ${error.message}`);
}

async function updateOrderShipmentSummary(supabase, orderId) {
  const { data: rows, error } = await supabase.from('order_shipments')
    .select('shiprocket_order_id,shiprocket_shipment_id,awb_code,courier_name,tracking_url,shipment_status,shipment_note,fulfillment_status,packed_at,pickup_scheduled_date,pickup_requested_at')
    .eq('order_id', orderId)
    .order('group_index', { ascending: true });
  if (error) throw error;
  const completed = (rows || []).filter((row) => isValidShiprocketId(row.shiprocket_order_id) || isValidShiprocketId(row.shiprocket_shipment_id));
  const localModes = (rows || []).filter((row) => row.shipment_status === 'Local delivery arranged' || row.shipment_status === 'Studio pickup selected' || row.shipment_status === 'Studio collection completed' || row.shipment_status === 'International export dispatch pending · DDU');
  const needsAttention = (rows || []).some((row) => row.shipment_status === 'Needs attention');
  const allCreated = rows?.length > 0 && rows.every((row) => isValidShiprocketId(row.shiprocket_order_id) || isValidShiprocketId(row.shiprocket_shipment_id) || row.shipment_status === 'Needs attention' || row.shipment_status === 'Local delivery arranged' || row.shipment_status === 'Studio pickup selected' || row.shipment_status === 'Studio collection completed' || row.shipment_status === 'International export dispatch pending · DDU');
  const { data: existingOrder, error: existingOrderError } = await supabase.from('orders')
    .select('*')
    .eq('id', orderId)
    .maybeSingle();
  if (existingOrderError) throw existingOrderError;
  const resolvedCourierName = (rows || []).map((row) => clean(row.courier_name)).find(Boolean)
    || clean(existingOrder?.courier_name)
    || clean(existingOrder?.selected_courier)
    || clean(existingOrder?.shipping_courier)
    || 'Shiprocket Courier';
  const notes = (rows || []).map((row) => row.shipment_note).filter(Boolean);
  const scheduledRows = (rows || []).filter((row) => row.pickup_requested_at || row.fulfillment_status === 'pickup_scheduled');
  const anyScheduled = scheduledRows.length > 0;
  const anyInProduction = (rows || []).some((row) => row.fulfillment_status === 'in_production');
  const summaryStatus = needsAttention
    ? 'Paid — dispatch needs attention'
    : allCreated && localModes.length === rows.length
      ? 'Local delivery / studio collection selected'
      : allCreated && localModes.length > 0
        ? 'Courier shipments and local arrangements saved'
        : allCreated
          ? 'Shipments created'
          : 'Dispatch processing';
  const { error: updateError } = await supabase.from('orders').update({
    shiprocket_order_id: completed[0]?.shiprocket_order_id ? String(completed[0].shiprocket_order_id) : null,
    shiprocket_shipment_id: completed[0]?.shiprocket_shipment_id ? String(completed[0].shiprocket_shipment_id) : null,
    shiprocket_awb_code: completed[0]?.awb_code || null,
    courier_name: resolvedCourierName,
    tracking_url: completed[0]?.tracking_url || (completed[0]?.awb_code ? `https://shiprocket.co/tracking/${encodeURIComponent(completed[0].awb_code)}` : null),
    shipment_status: anyScheduled ? 'Pickup scheduled' : anyInProduction ? 'In Production' : summaryStatus,
    fulfillment_status: anyScheduled ? 'pickup_scheduled' : anyInProduction ? 'in_production' : 'awaiting_packing',
    packed_at: anyScheduled ? (scheduledRows.map((row) => row.packed_at || row.pickup_requested_at).filter(Boolean).sort()[0] || null) : null,
    pickup_scheduled_date: anyScheduled ? (scheduledRows.map((row) => row.pickup_scheduled_date).filter(Boolean).sort()[0] || null) : null,
    shipment_note: notes.length ? notes.join(' | ').slice(0, 1800) : null,
    shiprocket_error: null,
    dispatch_note: notes.length ? notes.join(' | ').slice(0, 1800) : null,
  }).eq('id', orderId).is('cancellation_claimed_at', null).neq('status', 'Cancelled');
  if (updateError) throw updateError;
  return { shipments: rows || [], allCreated, needsAttention };
}

export async function fulfilPaidOrder(order, { shipmentId = null } = {}) {
  // All Shiprocket draft operations are server-to-server. Supabase queries and
  // state claims always use service_role; the Customer session is never used
  // to authorize the Shiprocket API request.
  const supabase = requireServiceRole();
  const { data: allRows, error: rowsError } = await supabase.from('order_shipments').select('*').eq('order_id', order.id).order('group_index', { ascending: true });
  if (rowsError) throw rowsError;
  const rows = shipmentId ? (allRows || []).filter((row) => String(row.id) === String(shipmentId)) : (allRows || []);
  if (shipmentId && !rows.length) throw new Error('The selected order shipment could not be found.');
  if (!rows?.length) {
    // Existing v2 orders can still be fulfilled through their legacy single-shipment columns.
    if (order.shiprocket_order_id || order.shiprocket_shipment_id) return { shipmentCreated: true, message: 'Payment received. Shipment is already recorded.' };
    return { shipmentCreated: false, message: 'Payment received. This legacy order has no saved dispatch group; owner review is required.' };
  }

  const notes = [];
  for (const row of rows) {
    if (isValidShiprocketId(row.shiprocket_order_id) || isValidShiprocketId(row.shiprocket_shipment_id)) {
      // Version 52 no longer books AWB / pickup during payment processing.
      // Preserve any shipment already booked under Version 51; leave every
      // unpaid-to-pack shipment awaiting the packer's explicit confirmation.
      continue;
    }
    if (Number(row.courier_id) === -200 || row.dispatch_type === 'international_export') {
      const { error: exportError } = await supabase.from('order_shipments').update({
        shipment_status: order.shipping_included ? 'International insured dispatch pending' : 'International export dispatch pending · DDU',
        shipment_note: [row.shipment_note, order.shipping_included ? 'Book the measured parcels with the approved insured carrier. Use acrylic glazing for frames. Follow the customs terms in the accepted quote and shipment pickup instructions.' : 'International export is recorded for manual carrier booking. Artwork must ship unframed / rolled in a heavy-duty protective tube. DDU: recipient is responsible for import customs and duties.'].filter(Boolean).join(' '),
        shipment_claimed_at: null,
      }).eq('id', row.id);
      if (exportError) throw exportError;
      continue;
    }
    // Synthetic courier IDs are Artiste™'s low-cost manual local options. They
    // must not be sent to Shiprocket's AWB API as if they were courier IDs.
    if (Number(row.courier_id) === -101) {
      const { error: localError } = await supabase.from('order_shipments').update({
        shipment_status: 'Local delivery arranged',
        shipment_note: [row.shipment_note, 'Manual local dispatch: the Artist / Artiste™ will coordinate delivery timing with the Customer.'].filter(Boolean).join(' '),
        shipment_claimed_at: null,
      }).eq('id', row.id);
      if (localError) throw localError;
      continue;
    }
    if (Number(row.courier_id) === -102) {
      const { error: pickupError } = await supabase.from('order_shipments').update({
        shipment_status: 'Studio pickup selected',
        shipment_note: [row.shipment_note, 'Self-collection: the Artist and Customer should coordinate a studio collection time directly.'].filter(Boolean).join(' '),
        shipment_claimed_at: null,
      }).eq('id', row.id);
      if (pickupError) throw pickupError;
      continue;
    }
    if ([-103, -104, -105].includes(Number(row.courier_id))) {
      const zoneLabel = Number(row.courier_id) === -103 ? 'intracity' : Number(row.courier_id) === -104 ? 'intrastate' : 'interstate';
      const { error: fallbackError } = await supabase.from('order_shipments').update({
        shipment_status: 'Local delivery arranged',
        shipment_note: [row.shipment_note, `Artiste™ low-cost ${zoneLabel} fallback selected; the Artist / Artiste™ will coordinate insured courier delivery with the Customer.`].filter(Boolean).join(' '),
        shipment_claimed_at: null,
      }).eq('id', row.id);
      if (fallbackError) throw fallbackError;
      continue;
    }
    const { data: claimState, error: claimError } = await supabase.rpc('claim_artiste_order_shipment_v52', { p_shipment_id: row.id });
    if (claimError) throw new Error(`Could not safely claim Shiprocket draft creation: ${claimError.message}. Run schema-v52-automated-pickup-and-cancellation.sql.`);
    if (claimState !== 'claimed') {
      if (claimState === 'needs_review' || claimState === 'busy') notes.push(`${row.artist_name || 'Artist'} dispatch: a previous Shiprocket draft request is still processing or has an uncertain result; Host verification is required before retrying.`);
      continue;
    }

    let shiprocketCreateReturned = false;
    let draftResult = null;
    try {
      const pickupNotBeforeAt = exactPickupNotBeforeAt(order.paid_at);
      const pickupScheduledDate = getShiprocketPickupDate(pickupNotBeforeAt);
      const pickupDetails = await resolveCourierPickupPartner(supabase, row, pickupNotBeforeAt);
      const { error: windowError } = await supabase.from('order_shipments').update({
        pickup_contact_name: pickupDetails.contactName,
        pickup_phone: pickupDetails.contactPhone,
        pickup_address: pickupDetails.address,
        pickup_city: pickupDetails.city,
        pickup_state: pickupDetails.state,
        pickup_pincode: pickupDetails.pincode,
        pickup_instructions: pickupDetails.instructions,
        pickup_not_before_at: pickupNotBeforeAt,
        pickup_scheduled_date: pickupScheduledDate,
      }).eq('id', row.id);
      if (windowError) throw windowError;
      const shipment = await createShiprocketShipment(order, {
        ...row,
        pickupPartner: pickupDetails.partner,
        pickup_instructions: pickupDetails.instructions,
        pickup_not_before_at: pickupNotBeforeAt,
        pickup_scheduled_date: pickupScheduledDate,
      });
      shiprocketCreateReturned = true;
      draftResult = shipment;
      const creationStatus = shipment.shipmentId ? 'created' : 'uncertain';
      const { error: saveError } = await supabase.from('order_shipments').update({
        shiprocket_order_id: shipment.shiprocketOrderId ? String(shipment.shiprocketOrderId) : null,
        shiprocket_shipment_id: shipment.shipmentId ? String(shipment.shipmentId) : null,
        awb_code: null,
        courier_name: row.courier_name || '',
        tracking_url: null,
        pickup_not_before_at: shipment.pickupNotBeforeAt || pickupNotBeforeAt,
        pickup_scheduled_date: null,
        pickup_location: shipment.pickupLocation || row.pickup_location,
        pickup_requested_at: null,
        fulfillment_status: 'awaiting_packing',
        pickup_operation_status: 'pending',
        shipment_status: shipment.shipmentId ? 'Awaiting packing confirmation' : 'Needs attention',
        shipment_note: shipment.shipmentId ? null : 'Shiprocket did not return a shipment ID. Host review required; draft creation will not be repeated automatically.',
        shiprocket_error: null,
        dispatch_note: shipment.shipmentId ? null : 'Shiprocket returned an incomplete draft response. Host verification is required.',
        shipment_creation_status: creationStatus,
        shipment_creation_started_at: shipment.shipmentId ? null : new Date().toISOString(),
        shipment_claimed_at: null,
        last_fulfillment_error: null,
      }).eq('id', row.id);
      if (saveError) throw saveError;
      if (shipment.awbMessage) notes.push(shipment.awbMessage);
      if (shipment.pickupMessage) notes.push(shipment.pickupMessage);
      if (!shipment.shipmentId) notes.push(`${row.artist_name || 'Artist'} dispatch: Shiprocket draft outcome needs Host verification; no duplicate draft will be created automatically.`);
    } catch (error) {
      const uncertain = shiprocketCreateReturned || error?.shiprocketDraftOutcomeUncertain || error?.isShiprocketNetworkError || error?.status === 408 || error?.status === 409 || Number(error?.status) >= 500 || /timeout|network|fetch failed|socket|aborted/i.test(String(error?.message || ''));
      const recoveryPatch = {
        shipment_status: 'Needs attention',
        shipment_note: String(error?.message || 'Shiprocket draft creation failed.').slice(0, 1800),
        shipment_creation_status: uncertain ? 'uncertain' : 'failed',
        shipment_creation_started_at: uncertain ? new Date().toISOString() : null,
        shipment_claimed_at: null,
        last_fulfillment_error: String(error?.message || 'Shiprocket draft creation failed.').slice(0, 1800),
        shiprocket_error: String(error?.message || 'Shiprocket draft creation failed.').slice(0, 1800),
        dispatch_note: String(error?.message || 'Shiprocket draft creation failed.').slice(0, 1800),
      };
      if (draftResult?.shiprocketOrderId) recoveryPatch.shiprocket_order_id = String(draftResult.shiprocketOrderId);
      if (draftResult?.shipmentId) recoveryPatch.shiprocket_shipment_id = String(draftResult.shipmentId);
      if (draftResult?.pickupLocation) recoveryPatch.pickup_location = draftResult.pickupLocation;
      const { error: resetError } = await supabase.from('order_shipments').update(recoveryPatch).eq('id', row.id);
      if (resetError) console.error('Could not save Shiprocket draft-creation state:', resetError.message);
      notes.push(`${row.artist_name || 'Artist'} dispatch: ${error.message}${uncertain ? ' Host verification is required before any retry.' : ''}`);
    }
  }

  const summary = await updateOrderShipmentSummary(supabase, order.id);
  return {
    shipmentCreated: summary.shipments.some((row) => row.shiprocket_shipment_id),
    message: notes.length ? `Payment received. Some dispatch steps need attention: ${notes.join(' | ')}` : summary.allCreated ? 'Payment received. Courier, local delivery or studio collection options have been recorded for every Artist pickup location.' : 'Payment received. Dispatch processing is underway.',
  };
}

export async function processCapturedOrder({ order, paymentId }) {
  const supabase = requireServiceRole();
  if (order.shipping_included === true) await verifyInclusiveOrderSnapshot(supabase, order);
  order = { ...order, items: await hydrateOrderItems(supabase, order) };
  const hasSovereignEdition = Array.isArray(order.items) && order.items.some((item) => (Number(item.edition_grade) === 5 || String(item.photography_substrate_key || '').toLowerCase() === 'grade_5') && item.print_lab_managed);
  const confirmationRpc = hasSovereignEdition ? 'confirm_artiste_payment_v23' : 'confirm_artiste_payment';
  const { data: paymentResult, error: confirmError } = await supabase.rpc(confirmationRpc, { p_order_id: order.id, p_payment_id: paymentId });
  if (confirmError) throw new Error(`Payment confirmation failed: ${confirmError.message}. Run the V23 Honeycomb migration if this order includes the Grade V single edition.`);
  if (paymentResult === 'not_found') throw new Error('Artiste™ order no longer exists.');
  if (paymentResult === 'payment_mismatch') throw new Error('A different payment has already been recorded for this order.');
  if (paymentResult === 'conflict') {
    return { paid: false, needsManualReview: true, message: 'Payment was captured but one or more artworks were no longer available. Refund review is required; contact Artiste™ support.' };
  }
  if (!['paid', 'already_paid'].includes(paymentResult)) throw new Error(`Unexpected payment confirmation result: ${paymentResult}`);

  // The atomic database function attaches edition numbers and COA serials.
  // Re-load the committed order before any external call.
  const { data: confirmedOrder, error: confirmedReadError } = await supabase.from('orders').select('*').eq('id', order.id).maybeSingle();
  if (confirmedReadError) throw confirmedReadError;
  if (!confirmedOrder) throw new Error('The confirmed Artiste™ order could not be reloaded.');
  const hydratedBeforeConfirmation = Array.isArray(order.items) ? order.items : [];
  order = {
    ...order,
    ...confirmedOrder,
    items: Array.isArray(confirmedOrder.items) && confirmedOrder.items.length
      ? confirmedOrder.items
      : hydratedBeforeConfirmation,
  };
  order.items = await hydrateOrderItems(supabase, order);

  const sourceItems = Array.isArray(order.items) && order.items.length ? order.items : [];
  const firstCapture = paymentResult === 'paid';
  const items = sourceItems.map((item) => {
    if (firstCapture && order.shipping_included !== true) return settleSale(item);
    if (order.shipping_included === true) return item;
    if (item.commission_version === 61) return item;
    const price = money(item.price);
    const role = item.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
    const rate = role === 'Photographer' ? 0 : Number(item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25));
    const fee = item.platform_fee == null ? money(price * rate) : money(item.platform_fee);
    return { ...item, creator_role: role, commission_rate: rate, platform_fee: fee, artist_payout: item.artist_payout == null ? money(price - fee) : money(item.artist_payout) };
  });
  const platformFee = money((firstCapture ? null : order.platform_fee) ?? items.reduce((sum, item) => sum + item.platform_fee, 0));
  const artistPayout = money((firstCapture ? null : order.artist_payout) ?? items.reduce((sum, item) => sum + item.artist_payout, 0));
  // An overlapping callback can see the payment before the new allocation
  // has been persisted. Never post a stale quote or reset a paid ledger.
  const postSettlement = order.shipping_included === true || firstCapture || items.some(item => item.commission_version === 61);
  const confirmedPaidAt = order.paid_at || confirmedOrder.paid_at || new Date().toISOString();
  const paidOrder = {
    ...order,
    status: 'Paid',
    payout_status: 'Pending',
    paid_at: confirmedPaidAt,
    items,
    platform_fee: platformFee,
    artist_payout: artistPayout,
    shipping_amount: order.shipping_amount ?? order.shipping_price,
    insured_packing_amount: order.insured_packing_amount || 0,
    total_amount: order.total_amount ?? Number(order.amount_paise) / 100,
  };

  // The payment RPC has atomically recorded payment, sold status, edition count,
  // and COA serials. Defer all secondary DB writes and external integrations so
  // a slow carrier or SMTP server cannot hold the shopper's verification response.
  after(async () => {
    const [orderUpdate, ledgerResult, accountingResult, photographyStockResult] = await Promise.allSettled([
      firstCapture ? supabase.from('orders').update({
        status: 'Paid', shipment_status: 'Dispatch processing',
        razorpay_payment_id: paymentId, paid_at: confirmedPaidAt,
        customer_email: order.customer_email || order.buyer_email,
        customer_name: order.customer_name || order.buyer_name,
        customer_phone: order.customer_phone || order.buyer_phone,
        shipping_address: order.shipping_address || order.buyer_address,
        items, platform_fee: platformFee, artist_payout: artistPayout,
        shipping_amount: paidOrder.shipping_amount,
        insured_packing_amount: paidOrder.insured_packing_amount,
        total_amount: paidOrder.total_amount,
      }).eq('id', order.id).eq('status', 'Paid').is('cancellation_claimed_at', null) : null,
      postSettlement ? saveArtistLedger(supabase, paidOrder, items) : null,
      postSettlement ? postPaidOrderAccounting(supabase, paidOrder, items) : null,
      syncPhotographyStockForOrder(supabase, paidOrder, items),
    ]);
    if (orderUpdate.status === 'rejected') console.error('Paid order detail refresh failed; atomic payment remains authoritative:', orderUpdate.reason?.message || orderUpdate.reason);
    else if (orderUpdate.value?.error) console.error('Paid order detail refresh failed; atomic payment remains authoritative:', orderUpdate.value.error.message);
    if (ledgerResult.status === 'rejected') console.error('Artist earnings ledger needs repair:', ledgerResult.reason?.message || ledgerResult.reason);
    if (accountingResult.status === 'rejected') console.error('Paid order accounting posting needs repair:', accountingResult.reason?.message || accountingResult.reason);
    if (photographyStockResult.status === 'rejected') console.error('Photography Grade I–IV stock projection needs repair after payment:', photographyStockResult.reason?.message || photographyStockResult.reason);
    else if (photographyStockResult.value?.synced) console.info(`Photography stock projection refreshed for ${photographyStockResult.value.synced} artwork(s) after payment.`);

    // Collector confirmations and artist sale notices can go out immediately.
    // Dispatch emails follow the saved shipments so their actions are usable.
    const paintingsForMentor = items.filter(isArtOAddaPainting);
    const mentorTracked = paintingsForMentor.length
      ? await planOrderEmails(supabase, order.id, [{ kind: 'mentor_order', recipientKey: 'pranab_roy' }]) : false;
    const { data: earlyShipments, error: earlyShipmentError } = await supabase.from('order_shipments')
      .select('*').eq('order_id', order.id).order('group_index', { ascending: true });
    if (earlyShipmentError) console.error('Shipment details could not be loaded for the order email:', earlyShipmentError.message);
    const emailOrder = { ...paidOrder, shipments: earlyShipments || [] };
    const [customerEmail, artistEmail] = await Promise.allSettled([
      order.notifications_sent === true ? { sent: false, alreadySent: true } : sendCustomerOrderConfirmation(supabase, emailOrder),
      sendArtistOrderSaleNotification(supabase, emailOrder),
    ]);
    for (const [name, result] of [['Collector confirmation', customerEmail], ['Artist sale', artistEmail]]) {
      if (result.status === 'rejected') console.error(`${name} email failed:`, result.reason?.message || result.reason);
      else if (result.value?.sent === false && !result.value.alreadySent) console.error(`${name} email needs attention:`, result.value.reason || 'Not sent.');
    }

    let shipmentResult = { shipmentCreated: false, message: 'Payment confirmed. Courier fulfilment is being processed.' };
    try { shipmentResult = await fulfilPaidOrder(paidOrder); }
    catch (shipmentError) { console.error('Shiprocket fulfilment failed after payment confirmation:', shipmentError?.message || shipmentError); }
    const { data: latestShipments, error: shipmentReadError } = await supabase.from('order_shipments')
      .select('*').eq('order_id', order.id).order('group_index', { ascending: true });
    if (shipmentReadError) console.error('Shipment details could not be loaded for notifications:', shipmentReadError.message);
    const notificationOrder = { ...paidOrder, shipments: latestShipments || [] };

    // Responsible artists and the mentor need the saved shipment ID for the
    // same signed dispatch confirmation used by PhotoStop.
    if (paintingsForMentor.length && (mentorTracked || paymentResult === 'paid')) {
      try {
        const result = await runArtOAddaAutomation(supabase, notificationOrder, items);
        if (!result?.sent && !result?.alreadySent) console.error('Art O Adda dispatch email needs retry:', result?.reason);
      }
      catch (error) { console.error('Art O Adda dispatch email failed:', error?.message || error); }
    }

    // PhotoStop fulfilment runs independently of the general notification flag.
    // An earlier customer/artist notification must never suppress a paid
    // Fine-Art Photography production email and its A5 COA / dispatch link.
    const photographyItems = items.filter(isFineArtPhotographyItem);
    if (photographyItems.length) {
      try {
        const photoDispatch = await sendPrintLabFulfilment(supabase, notificationOrder, items);
        const failedItems = Array.isArray(photoDispatch?.results)
          ? photoDispatch.results.filter((entry) => entry?.sent !== true)
          : [];
        if (photoDispatch?.sent === false || Number(photoDispatch?.failedCount || 0) > 0 || failedItems.length) {
          const failureDetail = failedItems.map((entry) => `${clean(entry.title || entry.orderItemId || 'Photography item')}: ${clean(entry.error || entry.reason || entry.status || 'Email not confirmed')}`).join('; ')
            || `PhotoStop reported ${Number(photoDispatch?.failedCount || 0)} failed dispatch(es).`;
          console.error('PhotoStop post-payment production dispatch needs attention:', failureDetail);
          await recordPhotographyDispatchFailure(supabase, order.id, latestShipments || [], photographyItems, failureDetail);
        }
      } catch (photoDispatchError) {
        const failureDetail = photoDispatchError?.message || String(photoDispatchError);
        console.error('PhotoStop post-payment production dispatch failed after payment capture:', failureDetail);
        await recordPhotographyDispatchFailure(supabase, order.id, latestShipments || [], photographyItems, failureDetail);
      }
    }

    if (order.notifications_sent !== true) {
      const notificationResults = await Promise.allSettled([
        sendPartnerPackingNotifications(supabase, notificationOrder),
        sendPainterSelfPackNotifications(supabase, notificationOrder, latestShipments || []),
      ]);
      notificationResults.forEach((result, index) => {
        if (result.status === 'rejected') console.error(`Post-payment notification ${index + 1} failed:`, result.reason?.message || result.reason);
      });
    }
    try { await refreshOrderNotificationFlag(supabase, notificationOrder, items); }
    catch (flagError) { console.error('Order notification completion flag could not be updated:', flagError?.message || flagError); }
    try { await updateOrderShipmentSummary(supabase, order.id); }
    catch (summaryError) { console.error('Order shipment summary refresh failed:', summaryError?.message || summaryError); }
  });
  return { paid: true, shipmentCreated: false, message: 'Payment verified. Your order is confirmed; dispatch registration and notifications are processing.' };

}

async function refreshOrderNotificationFlag(supabase, order, items) {
  const orderId = order.id;
  const [customer, packer, photo, shipments, painters] = await Promise.all([
    supabase.from('order_customer_notifications').select('email_status').eq('order_id', orderId).maybeSingle(),
    supabase.from('packer_dispatches').select('email_status').eq('order_id', orderId).maybeSingle(),
    supabase.from('print_lab_dispatches').select('order_item_id,email_status').eq('order_id', orderId),
    supabase.from('order_shipments').select('courier_id,items').eq('order_id', orderId),
    supabase.from('painter_self_pack_dispatches').select('shipment_id,email_status').eq('order_id', orderId),
  ]);
  for (const result of [customer, packer, photo, shipments, painters]) if (result.error) throw result.error;
  const customerRequired = Boolean(clean(order.customer_email || order.buyer_email));
  const partnerItemIds = new Set((items || []).filter((item) => item.packing_mode === 'partner' && !isFineArtPhotographyItem(item)).map((item) => String(item.id)));
  const selfCollectIds = new Set((shipments.data || []).filter((row) => Number(row.courier_id) === -102).flatMap((row) => (Array.isArray(row.items) ? row.items : []).map((item) => String(item.id))));
  const partnerRequired = [...partnerItemIds].some((id) => !selfCollectIds.has(id));
  const photographyItems = (items || []).filter(isFineArtPhotographyItem);
  const printRows = photo.data || [];
  const photoRequired = photographyItems.length > 0;
  const photoSent = photographyItems.every((item) => printRows.some((row) => String(row.order_item_id) === String(item.id) && row.email_status === 'sent'));
  const selfPackShipments = (shipments.data || []).filter((row) => Number(row.courier_id) >= 0 && (Array.isArray(row.items) ? row.items : []).some((item) => !isFineArtPhotographyItem(item) && item?.packing_mode !== 'partner' && !(isArtOAddaPainting(item) && item.pickup_origin === 'art_o_adda_studio')));
  const painterRows = painters.data || [];
  const painterByShipment = new Map(painterRows.map((row) => [String(row.shipment_id), row]));
  const painterSent = selfPackShipments.every((row) => painterByShipment.get(String(row.id))?.email_status === 'sent');
  const allSent = (!customerRequired || customer.data?.email_status === 'sent')
    && (!partnerRequired || packer.data?.email_status === 'sent')
    && (!photoRequired || photoSent)
    && painterSent;
  const { error } = await supabase.from('orders').update({ notifications_sent: allSent, notifications_sent_at: allSent ? new Date().toISOString() : null }).eq('id', orderId);
  if (error) throw error;
  return allSent;
}

export async function retryPaidOrderAutomation(orderId) {
  const supabase = requireServiceRole();
  let { data: order, error } = await supabase.from('orders').select('*').eq('id', orderId).eq('status', 'Paid').maybeSingle();
  if (error) throw error;
  if (!order) throw new Error('A confirmed paid order is required before retrying dispatch or email automation.');
  order = { ...order, items: await hydrateOrderItems(supabase, order) };
  try {
    await syncPhotographyStockForOrder(supabase, order);
  } catch (stockError) {
    console.error('Photography Grade I–IV stock projection needs repair during paid-order retry:', stockError?.message || stockError);
  }

  // A Shiprocket 401/403 is a definite rejection (not an ambiguous timeout).
  // Only these no-ID rows may be released from a historical uncertain state;
  // never clear a network/timeout uncertainty because that could duplicate a draft.
  const { data: beforeRetryRows, error: beforeRetryError } = await supabase.from('order_shipments')
    .select('id,shiprocket_order_id,shiprocket_shipment_id,shipment_creation_status,shipment_status,shipment_note,last_fulfillment_error,shiprocket_error,dispatch_note')
    .eq('order_id', orderId);
  if (beforeRetryError) throw beforeRetryError;
  for (const row of beforeRetryRows || []) {
    const hasShiprocketId = isValidShiprocketId(row.shiprocket_order_id) || isValidShiprocketId(row.shiprocket_shipment_id);
    const authRejected = isShiprocketAuthorizationFailure([
      row.last_fulfillment_error, row.shipment_note, row.shiprocket_error, row.dispatch_note,
      row.shipment_status, order.shiprocket_error, order.dispatch_note, order.shipment_note,
    ].filter(Boolean).join(' '));
    if (!hasShiprocketId && authRejected) {
      const { error: releaseError } = await supabase.from('order_shipments').update({
        shipment_creation_status: 'failed', shipment_creation_started_at: null, shipment_claimed_at: null,
        shipment_status: 'Needs attention', shipment_note: null, last_fulfillment_error: null,
        shiprocket_error: null, dispatch_note: null,
      }).eq('id', row.id).is('shiprocket_order_id', null).is('shiprocket_shipment_id', null);
      if (releaseError) throw new Error(`Could not safely release the previously rejected Shiprocket draft for retry: ${releaseError.message}`);
    }
  }
  const previousAuthorizationNote = isShiprocketAuthorizationFailure([
    order.shiprocket_error, order.dispatch_note, order.shipment_note,
    ...(beforeRetryRows || []).flatMap((row) => [row.last_fulfillment_error, row.shipment_note, row.shiprocket_error, row.dispatch_note]),
  ].filter(Boolean).join(' '));
  if (previousAuthorizationNote) {
    const { error: clearOrderError } = await supabase.from('orders').update({
      shiprocket_error: null, dispatch_note: null, shipment_note: null,
    }).eq('id', orderId);
    if (clearOrderError) throw new Error(`Could not clear the previous Shiprocket authorization note: ${clearOrderError.message}`);
  }

  const now = new Date().toISOString();
  const resetJobs = await Promise.allSettled([
    supabase.from('orders').update({ notifications_sent: false, notifications_sent_at: null }).eq('id', orderId),
    supabase.from('order_customer_notifications').update({ email_status: 'pending', email_sent_at: null, last_error: null, updated_at: now }).eq('order_id', orderId),
    supabase.from('packer_dispatches').update({ email_status: 'pending', email_sent_at: null, last_error: null, updated_at: now }).eq('order_id', orderId),
    supabase.from('print_lab_dispatches').update({ email_status: 'pending', email_sent_at: null, last_error: null, updated_at: now }).eq('order_id', orderId),
    supabase.from('painter_self_pack_dispatches').update({ email_status: 'pending', email_sent_at: null, last_error: null, updated_at: now }).eq('order_id', orderId),
    supabase.from('certificates').update({ print_lab_email_status: 'pending', print_lab_email_sent_at: null, collector_email_status: 'pending', collector_email_sent_at: null, last_error: null, updated_at: now }).eq('order_id', orderId),
  ]);
  const rejectedReset = resetJobs.find((result) => result.status === 'rejected' || result.value?.error);
  if (rejectedReset) throw new Error(`Could not reset every notification status for retry: ${rejectedReset.reason?.message || rejectedReset.value?.error?.message || 'Database update failed'}`);
  // The Host asked for a resend, so the Mentor email is owed again as well.
  const { error: mentorResetError } = await supabase.from('order_email_log')
    .update({ status: 'pending', attempts: 0, sent_at: null, last_error: '' }).eq('order_id', orderId).eq('email_kind', 'mentor_order');
  if (mentorResetError) console.warn('Mentor email status could not be reset:', mentorResetError.message);
  let shipmentResult = { message: 'No courier shipment was created.' };
  try { shipmentResult = await fulfilPaidOrder(order); }
  catch (error) { shipmentResult = { message: error.message || 'Shiprocket retry failed.' }; }
  const { data: shipments, error: shipmentsError } = await supabase.from('order_shipments').select('*').eq('order_id', orderId).order('group_index', { ascending: true });
  if (shipmentsError) throw shipmentsError;
  const notificationOrder = { ...order, shipments: shipments || [] };
  const items = await hydrateOrderItems(supabase, order);
  notificationOrder.items = items;
  const notifications = await Promise.allSettled([
    sendCustomerOrderConfirmation(supabase, notificationOrder),
    sendPartnerPackingNotifications(supabase, notificationOrder),
    sendPainterSelfPackNotifications(supabase, notificationOrder, shipments || []),
    sendPrintLabFulfilment(supabase, notificationOrder, items, { forceResend: true }),
    sendArtistOrderSaleNotification(supabase, notificationOrder),
    runArtOAddaAutomation(supabase, notificationOrder, items),
  ]);
  const notificationResults = notifications.map((result) => result.status === 'fulfilled' ? result.value : { sent: false, reason: result.reason?.message || String(result.reason) });
  const printLabDispatch = notificationResults[3] || { sent: false, reason: 'Print Lab dispatch result was not returned.' };
  const photographyItems = items.filter(isFineArtPhotographyItem);
  if (photographyItems.length && (printLabDispatch.sent === false || Number(printLabDispatch.failedCount || 0) > 0)) {
    const failedItems = Array.isArray(printLabDispatch.results) ? printLabDispatch.results.filter((entry) => entry?.sent !== true) : [];
    const failureDetail = failedItems.map((entry) => `${clean(entry.title || entry.orderItemId || 'Photography item')}: ${clean(entry.error || entry.reason || entry.status || 'Email not confirmed')}`).join('; ')
      || clean(printLabDispatch.reason || 'PhotoStop resend did not confirm delivery.');
    await recordPhotographyDispatchFailure(supabase, orderId, shipments || [], photographyItems, failureDetail);
  }
  await refreshOrderNotificationFlag(supabase, notificationOrder, items);
  return { shipment: shipmentResult, notifications: notificationResults, printLabDispatch };
}

/**
 * Finds sale emails that did not go out and sends them. Runs from the daily
 * schedule, from the open Host Vault and after each new sale. Orders already
 * emailed are never emailed again.
 */
export async function recoverOrderEmails({ limit = 5 } = {}) {
  const supabase = requireServiceRole();
  const settled = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const oldest = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const [log, status] = await Promise.all([
    supabase.from('order_email_log').select('order_id,email_kind,status,attempts,claimed_at,created_at')
      .is('sent_at', null).lt('attempts', MAX_EMAIL_ATTEMPTS).gt('created_at', oldest).lt('created_at', settled).order('created_at', { ascending: true }).limit(50),
    supabase.from('order_customer_notifications').select('order_id,email_status,artist_email_status,created_at,updated_at')
      .gt('created_at', oldest).lt('updated_at', settled).in('email_status', ['pending', 'failed', 'sending']).order('created_at', { ascending: true }).limit(50),
  ]);
  if (log.error && !/42P01|PGRST205/.test(String(log.error.code))) console.error('Order email log could not be read:', log.error.message);
  if (status.error) console.error('Order email status could not be read:', status.error.message);

  const owed = new Map();
  const note = (orderId, kind) => owed.set(String(orderId), new Set([...(owed.get(String(orderId)) || []), kind]));
  for (const row of log.data || []) note(row.order_id, row.email_kind);
  for (const row of status.data || []) {
    // Wait longer after each failure, so a mistyped address is not tried forever.
    const last = new Date(row.updated_at).getTime();
    if (Date.now() - last >= (last - new Date(row.created_at).getTime()) / 2) note(row.order_id, 'customer');
  }

  const outcomes = [];
  for (const [orderId, kinds] of [...owed].slice(0, limit)) {
    const { data: order, error } = await supabase.from('orders').select('*').eq('id', orderId).eq('status', 'Paid').maybeSingle();
    if (error || !order || order.is_test_order === true) continue;
    const items = await hydrateOrderItems(supabase, order);
    const { data: shipments } = await supabase.from('order_shipments').select('*').eq('order_id', orderId).order('group_index', { ascending: true });
    const ready = { ...order, items, shipments: shipments || [] };
    const jobs = [
      kinds.has('customer') && ['customer', () => sendCustomerOrderConfirmation(supabase, ready)],
      kinds.has('artist_sale') && ['artist', () => sendArtistOrderSaleNotification(supabase, ready)],
      kinds.has('mentor_order') && ['mentor', () => runArtOAddaAutomation(supabase, ready, items)],
      kinds.has('mentor_certificate') && ['certificate', () => runArtOAddaAutomation(supabase, ready, items, { certificateOnly: true })],
    ].filter(Boolean);
    for (const [name, run] of jobs) {
      const [result] = await Promise.allSettled([run()]);
      const value = result.status === 'fulfilled' ? result.value : { sent: false, reason: result.reason?.message };
      outcomes.push({ order_ref: order.merchant_order_ref || orderId, email: name, sent: value?.sent === true, reason: value?.sent ? '' : String(value?.reason || '') });
    }
  }
  return outcomes;
}

export async function loadOrderForPayment(razorpayOrderId) {
  const supabase = requireServiceRole();
  const { data, error } = await supabase.from('orders').select('*').eq('razorpay_order_id', razorpayOrderId).maybeSingle();
  if (error) throw error;
  return data;
}
