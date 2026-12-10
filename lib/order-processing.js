import { requireServiceRole } from '@/lib/supabase';
import { createShiprocketShipment, ensureShiprocketPickupLocation, getShiprocketPickupDate, requestShiprocketPickup, updateShiprocketOrderPickupLocation } from '@/lib/shiprocket';
import { getGaneshPartnerContact, sendPartnerPackingNotifications } from '@/lib/packer-dispatch';
import { photographyPartnerForGrade, validatePhotographyPartner } from '@/lib/photography-partners';
import { postPaidOrderAccounting } from '@/lib/accounting';
import { sendPrintLabFulfilment } from '@/lib/print-lab-dispatch';
import { sendCustomerOrderConfirmation } from '@/lib/customer-order-notifications';
import { normaliseIndianPhone } from '@/lib/india-address';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const clean = (value) => String(value ?? '').trim();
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
  const paid = new Date(paidAt || Date.now());
  if (!Number.isFinite(paid.getTime())) throw new Error('A valid paid_at timestamp is required to calculate the strict 72-hour Shiprocket pickup window.');
  return new Date(paid.getTime() + 72 * 60 * 60 * 1000).toISOString();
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
    const partner = validatePhotographyPartner(photographyPartnerForGrade(settings || {}, grade));
    if (!clean(partner.email)) throw new Error(`Save the live ${grade === 5 ? 'Grade V vendor' : 'Photo Stop'} email address in the Host Vault before Shiprocket pickup.`);
    const label = partner.name || (grade === 5 ? 'Grade V Bespoke Vendor' : 'Photo Stop');
    const contactName = clean(partner.contactName || label);
    const contactWhatsapp = clean(partner.whatsapp || partner.phone);
    const pickupAddress = [partner.address, partner.landmark, partner.locality].map(clean).filter(Boolean).join(', ');
    const fullAddress = [pickupAddress, partner.city, partner.state, partner.pincode].map(clean).filter(Boolean).join(', ');
    const instructions = `${label} production-hub pickup. Host-saved contact person: ${contactName}. Primary courier phone: ${formattedPhone(partner.phone)}; WhatsApp: ${formattedPhone(contactWhatsapp)}; email: ${partner.email}. Pickup address: ${fullAddress}. Host pickup notes: ${clean(partner.pickupInstructions) || 'No additional instructions saved.'} Coordinate directly with ${contactName} / ${label} for arrival on ${pickupDate} IST (${pickupWindow}); pickup must not be requested before paid_at + 72 hours.`;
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
    const partnerOfficeAddress = [contact.partner_address, contact.partner_landmark, contact.partner_locality, contact.partner_city, contact.partner_state, contact.partner_pincode].map(clean).filter(Boolean).join(', ');
    const partnerNotes = clean(contact.partner_pickup_instructions);
    if (!partnerEmail || !/^\d{10}$/.test(phoneDigits(partnerPhone))) {
      throw new Error('Update Ganesh Packers and Movers phone and email in the Host Vault (ledger code 2020) before courier pickup can be registered.');
    }
    const instructions = `Painting packed by ${partnerName} at the Painter's studio / home. Host-saved primary partner contact: ${partnerContactName}, phone ${formattedPhone(partnerPhone)}, WhatsApp ${formattedPhone(partnerWhatsapp)}, email ${partnerEmail}. Partner office / dispatch address: ${partnerOfficeAddress || 'Not supplied'}. Partner coordination notes: ${partnerNotes || 'No additional instructions saved.'}. Painter: ${painterName}, contact ${painterContactName}, phone ${formattedPhone(painterPhone)}, email ${painterEmail}. Shiprocket pickup location remains the Painter's studio / home: ${fullPainterPickupAddress}, ${city}, ${state} ${pincode}. Courier must coordinate with BOTH ${partnerContactName} at ${formattedPhone(partnerPhone)} and ${painterName} at ${formattedPhone(painterPhone)} before arrival on ${pickupDate} IST (${pickupWindow}); do not request pickup before paid_at + 72 hours.`;
    return {
      partner: {
        type: `ganesh_partner_painter_${row.artist_id}`,
        name: `${partnerName} — ${partnerContactName}`.slice(0, 80), email: partnerEmail, phone: partnerPhone, whatsapp: partnerWhatsapp,
        // Ganesh packs at the Painter's address; the Host Vault partner
        // office address is retained in the coordination instructions only.
        address: fullPainterPickupAddress, city, state, pincode,
        address_2: compactAddress2(partnerName, partnerPhone, `Painter ${painterName}`, painterPhone, partnerWhatsapp),
        pickup_notes: partnerNotes,
      },
      instructions,
      contactName: partnerContactName,
      contactPhone: partnerPhone,
      address: fullPainterPickupAddress,
      city,
      state,
      pincode,
    };
  }

  const instructions = `Painter self-packed painting pickup. Courier primary contact: ${painterContactName}, ${painterName}, phone ${formattedPhone(painterPhone)}, email ${painterEmail}. Pickup address: ${fullPainterPickupAddress}, ${city}, ${state} ${pincode}. Coordinate directly with the Painter for arrival on ${pickupDate} IST (${pickupWindow}); do not request pickup before paid_at + 72 hours.`;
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
      commission_rate: item.creator_role === 'Photographer' ? 0 : Number(item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25)),
      gross_amount: 0,
      platform_fee: 0,
      artist_payout: 0,
      payout_status: 'Pending',
    };
    row.creator_role = item.creator_role === 'Photographer' ? 'Photographer' : row.creator_role;
    row.commission_rate = row.creator_role === 'Photographer' ? 0 : Math.max(Number(row.commission_rate || 0), Number(item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25)));
    const artistSaleValue = item.print_lab_managed ? Number(item.photography_artist_fee || item.artist_payout || 0) : Number(item.price || 0);
    row.gross_amount = money(row.gross_amount + artistSaleValue);
    row.platform_fee = money(row.platform_fee + Number(item.platform_fee || 0));
    row.artist_payout = money(row.artist_payout + Number(item.artist_payout || 0));
    byArtist.set(item.artist_id, row);
  }
  if (!byArtist.size) return;
  const { error } = await supabase.from('artist_payouts').upsert([...byArtist.values()], { onConflict: 'order_id,artist_id' });
  if (error) throw new Error(`Paid order saved, but Artist earnings ledger could not be saved: ${error.message}`);
}

async function updateOrderShipmentSummary(supabase, orderId) {
  const { data: rows, error } = await supabase.from('order_shipments')
    .select('shiprocket_order_id,shiprocket_shipment_id,awb_code,shipment_status,shipment_note')
    .eq('order_id', orderId)
    .order('group_index', { ascending: true });
  if (error) throw error;
  const completed = (rows || []).filter((row) => row.shiprocket_order_id || row.shiprocket_shipment_id);
  const localModes = (rows || []).filter((row) => row.shipment_status === 'Local delivery arranged' || row.shipment_status === 'Studio pickup selected' || row.shipment_status === 'Studio collection completed');
  const needsAttention = (rows || []).some((row) => row.shipment_status === 'Needs attention');
  const allCreated = rows?.length > 0 && rows.every((row) => row.shiprocket_order_id || row.shiprocket_shipment_id || row.shipment_status === 'Needs attention' || row.shipment_status === 'Local delivery arranged' || row.shipment_status === 'Studio pickup selected' || row.shipment_status === 'Studio collection completed');
  const notes = (rows || []).map((row) => row.shipment_note).filter(Boolean);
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
    shipment_status: summaryStatus,
    shipment_note: notes.length ? notes.join(' | ').slice(0, 1800) : null,
  }).eq('id', orderId);
  if (updateError) throw updateError;
  return { shipments: rows || [], allCreated, needsAttention };
}

export async function fulfilPaidOrder(order) {
  const supabase = requireServiceRole();
  const { data: rows, error: rowsError } = await supabase.from('order_shipments').select('*').eq('order_id', order.id).order('group_index', { ascending: true });
  if (rowsError) throw rowsError;
  if (!rows?.length) {
    // Existing v2 orders can still be fulfilled through their legacy single-shipment columns.
    if (order.shiprocket_order_id || order.shiprocket_shipment_id) return { shipmentCreated: true, message: 'Payment received. Shipment is already recorded.' };
    return { shipmentCreated: false, message: 'Payment received. This legacy order has no saved dispatch group; owner review is required.' };
  }

  const notes = [];
  for (const row of rows) {
    if (row.shiprocket_order_id || row.shiprocket_shipment_id) {
      if (row.shiprocket_shipment_id && row.awb_code && !row.pickup_requested_at) {
        try {
          const pickupNotBeforeAt = exactPickupNotBeforeAt(order.paid_at);
          const pickupScheduledDate = getShiprocketPickupDate(pickupNotBeforeAt);
          const pickupDetails = await resolveCourierPickupPartner(supabase, row, pickupNotBeforeAt);
          const pickupRegistration = await ensureShiprocketPickupLocation(pickupDetails.partner);
          if (!row.shiprocket_order_id) throw new Error('Shiprocket order ID is missing, so its pickup location cannot be refreshed safely. Host review is required.');
          await updateShiprocketOrderPickupLocation(row.shiprocket_order_id, pickupRegistration.pickupLocation);
          const { error: contactSaveError } = await supabase.from('order_shipments').update({
            pickup_contact_name: pickupDetails.contactName,
            pickup_phone: pickupDetails.contactPhone,
            pickup_address: pickupDetails.address,
            pickup_city: pickupDetails.city,
            pickup_state: pickupDetails.state,
            pickup_pincode: pickupDetails.pincode,
            pickup_location: pickupRegistration.pickupLocation,
            pickup_instructions: pickupDetails.instructions,
            pickup_not_before_at: pickupNotBeforeAt,
            pickup_scheduled_date: pickupScheduledDate,
          }).eq('id', row.id);
          if (contactSaveError) throw contactSaveError;
          const pickup = await requestShiprocketPickup(row.shiprocket_shipment_id, pickupNotBeforeAt, pickupScheduledDate);
          const { error: retrySaveError } = await supabase.from('order_shipments').update({ pickup_not_before_at: pickupNotBeforeAt, pickup_scheduled_date: pickup.pickupScheduledDate, pickup_requested_at: pickup.pickupRequestedAt, shipment_status: 'AWB assigned · pickup scheduled', shipment_note: null }).eq('id', row.id);
          if (retrySaveError) throw retrySaveError;
        } catch (pickupRetryError) {
          const { error: retryNoteError } = await supabase.from('order_shipments').update({ shipment_note: `Shiprocket pickup scheduling retry required: ${pickupRetryError.message}`.slice(0, 1800) }).eq('id', row.id);
          if (retryNoteError) console.error('Could not save pickup retry note:', retryNoteError.message);
          notes.push(`${row.artist_name || 'Artist'} pickup: ${pickupRetryError.message}`);
        }
      }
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
    const { data: claimed, error: claimError } = await supabase.rpc('claim_artiste_order_shipment', { p_shipment_id: row.id });
    if (claimError) throw new Error(`Could not safely claim Shiprocket shipment: ${claimError.message}. Run database/schema.sql.`);
    if (claimed !== true) continue;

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
      const pickupNote = shipment.pickupMessage || (shipment.pickupRequestedAt ? `Shiprocket pickup requested for ${shipment.pickupScheduledDate}; not before ${pickupNotBeforeAt}.` : 'Shiprocket pickup will be requested once the AWB is available.');
      const { error: saveError } = await supabase.from('order_shipments').update({
        shiprocket_order_id: shipment.shiprocketOrderId ? String(shipment.shiprocketOrderId) : null,
        shiprocket_shipment_id: shipment.shipmentId ? String(shipment.shipmentId) : null,
        awb_code: shipment.awbCode,
        pickup_not_before_at: shipment.pickupNotBeforeAt || pickupNotBeforeAt,
        pickup_scheduled_date: shipment.pickupScheduledDate || pickupScheduledDate,
        pickup_location: shipment.pickupLocation || row.pickup_location,
        pickup_requested_at: shipment.pickupRequestedAt,
        shipment_status: shipment.shipmentId ? (shipment.awbCode ? (shipment.pickupRequestedAt ? 'AWB assigned · pickup scheduled' : 'AWB assigned · pickup pending') : 'Shipment created') : 'Needs attention',
        shipment_note: [shipment.awbMessage, shipment.pickupMessage].filter(Boolean).join(' ').slice(0, 1800) || (!shipment.shipmentId ? 'Shiprocket did not return a shipment ID. Owner review required.' : pickupNote),
        shipment_claimed_at: null,
      }).eq('id', row.id);
      if (saveError) throw saveError;
      if (shipment.awbMessage) notes.push(shipment.awbMessage);
      if (shipment.pickupMessage) notes.push(shipment.pickupMessage);
    } catch (error) {
      const { error: resetError } = await supabase.from('order_shipments').update({ shipment_status: 'Needs attention', shipment_note: error.message, shipment_claimed_at: null }).eq('id', row.id);
      if (resetError) console.error('Could not release shipment claim:', resetError.message);
      notes.push(`${row.artist_name || 'Artist'} dispatch: ${error.message}`);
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
  const confirmedPaidAt = order.paid_at || new Date().toISOString();
  const hasSovereignEdition = Array.isArray(order.items) && order.items.some((item) => Number(item.edition_grade) === 5 && item.print_lab_managed);
  const confirmationRpc = hasSovereignEdition ? 'confirm_artiste_payment_v23' : 'confirm_artiste_payment';
  const { data: paymentResult, error: confirmError } = await supabase.rpc(confirmationRpc, { p_order_id: order.id, p_payment_id: paymentId });
  if (confirmError) throw new Error(`Payment confirmation failed: ${confirmError.message}. Run the V23 Honeycomb migration if this order includes the Grade V single edition.`);
  if (paymentResult === 'not_found') throw new Error('Artiste™ order no longer exists.');
  if (paymentResult === 'payment_mismatch') throw new Error('A different payment has already been recorded for this order.');
  if (paymentResult === 'conflict') {
    return { paid: false, needsManualReview: true, message: 'Payment was captured but one or more artworks were no longer available. Refund review is required; contact Artiste™ support.' };
  }
  if (!['paid', 'already_paid'].includes(paymentResult)) throw new Error(`Unexpected payment confirmation result: ${paymentResult}`);

  // The atomic database function attaches the edition number and COA serial.
  // Reload its committed order row so downstream accounting, documents and
  // Print Lab dispatch all use the same reserved edition metadata.
  const { data: confirmedOrder, error: confirmedReadError } = await supabase.from('orders').select('*').eq('id', order.id).maybeSingle();
  if (confirmedReadError) throw confirmedReadError;
  if (!confirmedOrder) throw new Error('The confirmed Artiste™ order could not be reloaded.');
  order = { ...order, ...confirmedOrder };

  const sourceItems = Array.isArray(order.items) && order.items.length ? order.items : [{ id: order.painting_id, title: order.painting_title, price: order.artwork_price }];
  const items = sourceItems.map((item) => {
    const price = money(item.price);
    const role = item.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
    const rate = role === 'Photographer' ? 0 : Number(item.commission_rate ?? (item.is_founding_artist ? 0.20 : 0.25));
    const fee = item.platform_fee == null ? money(price * rate) : money(item.platform_fee);
    const selfPacking = role === 'Painter' ? money(item.self_packing_amount || 0) : 0;
    return { ...item, creator_role: role, commission_rate: rate, platform_fee: fee, artist_payout: item.artist_payout == null ? money(price - fee + selfPacking) : money(item.artist_payout) };
  });
  const platformFee = money(order.platform_fee ?? items.reduce((sum, item) => sum + item.platform_fee, 0));
  const artistPayout = money(order.artist_payout ?? items.reduce((sum, item) => sum + item.artist_payout, 0));
  const { error: updateError } = await supabase.from('orders').update({
    status: 'Paid',
    payout_status: 'Pending',
    shipment_status: 'Dispatch processing',
    razorpay_payment_id: paymentId,
    paid_at: confirmedPaidAt,
    customer_email: order.customer_email || order.buyer_email,
    customer_name: order.customer_name || order.buyer_name,
    customer_phone: order.customer_phone || order.buyer_phone,
    shipping_address: order.shipping_address || order.buyer_address,
    items,
    platform_fee: platformFee,
    artist_payout: artistPayout,
    shipping_amount: order.shipping_amount ?? order.shipping_price,
    insured_packing_amount: order.insured_packing_amount || 0,
    self_packing_amount: order.self_packing_amount || 0,
    total_amount: order.total_amount ?? Number(order.amount_paise) / 100,
  }).eq('id', order.id);
  if (updateError) throw updateError;

  // Notify both customer channels immediately after the paid order is committed.
  // Pickup details already exist on order_shipments before payment verification.
  try {
    await sendCustomerOrderConfirmation(supabase, { ...order, status: 'Paid', paid_at: confirmedPaidAt, items });
  } catch (customerNotificationError) {
    console.error('Customer order confirmation dispatch failed; confirmed payment remains intact:', customerNotificationError?.message || customerNotificationError);
  }

  await saveArtistLedger(supabase, order, items);
  try {
    await postPaidOrderAccounting(supabase, order, items);
  } catch (accountingError) {
    // Accounting must never interrupt a confirmed Razorpay payment or Shiprocket fulfilment.
    console.error('Automatic sales accounting posting failed; owner reconciliation required:', accountingError?.message || accountingError);
  }
  try {
    await sendPartnerPackingNotifications(supabase, { ...order, paid_at: confirmedPaidAt, items });
  } catch (dispatchError) {
    console.error('Partner packer notification failed; confirmed order remains paid:', dispatchError?.message || dispatchError);
  }
  // Create / update the Print Lab Shiprocket shipment first so the subsequent
  // COA email can attach its generated label when Shiprocket has returned one.
  // A transient courier outage must not suppress the confirmed sale or COA emails.
  let shipmentResult = { shipmentCreated: false, message: 'Payment received. Courier fulfilment is queued for retry / owner review.' };
  try {
    shipmentResult = await fulfilPaidOrder({ ...order, paid_at: confirmedPaidAt, insured_packing_amount: order.insured_packing_amount || 0, items });
  } catch (shipmentError) {
    console.error('Shiprocket fulfilment failed after payment confirmation:', shipmentError?.message || shipmentError);
  }
  try {
    await sendPrintLabFulfilment(supabase, { ...order, paid_at: confirmedPaidAt, items }, items);
  } catch (printLabError) {
    // Payment, shipment and edition reservations remain confirmed even when an
    // email / COA service is temporarily unavailable; retries remain idempotent.
    console.error('Print Lab COA dispatch failed; confirmed payment remains intact:', printLabError?.message || printLabError);
  }
  return { paid: true, ...shipmentResult };
}

export async function loadOrderForPayment(razorpayOrderId) {
  const supabase = requireServiceRole();
  const { data, error } = await supabase.from('orders').select('*').eq('razorpay_order_id', razorpayOrderId).maybeSingle();
  if (error) throw error;
  return data;
}
