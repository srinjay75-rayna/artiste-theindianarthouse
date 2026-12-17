import crypto from 'node:crypto';
import { toIndianPhone91 } from '@/lib/india-address';

let cachedToken = null;
let tokenExpiresAt = 0;
const pickupLocationCache = new Map();
const BASE_URL = 'https://apiv2.shiprocket.in/v1/external';

async function getShiprocketToken({ forceRefresh = false } = {}) {
  if (!forceRefresh && cachedToken && Date.now() < tokenExpiresAt - 5 * 60 * 1000) return cachedToken;
  if (forceRefresh) { cachedToken = null; tokenExpiresAt = 0; }
  const email = process.env.SHIPROCKET_EMAIL;
  const password = process.env.SHIPROCKET_PASSWORD;
  if (!email || !password) throw new Error('Shiprocket credentials are missing. Set SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD.');
  const response = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token) throw new Error(data.message || 'Shiprocket authentication failed. Check the API user credentials.');
  cachedToken = data.token;
  // Shiprocket tokens are normally valid for ten days. Refresh conservatively.
  tokenExpiresAt = Date.now() + 9 * 24 * 60 * 60 * 1000;
  return cachedToken;
}

export function isShiprocketAuthorizationFailure(value) {
  const status = Number(value?.status || value?.statusCode || 0);
  const message = typeof value === 'string' ? value : String(value?.message || value?.error || value?.last_fulfillment_error || value?.shipment_note || '');
  return status === 401 || status === 403
    || /unauthorized\s*\.?\s*(you do not have permission|not authorized)|you do not have permission for this action|permission denied.*shiprocket|\bforbidden\b|shiprocket rejected the server api credentials\/permissions/i.test(message);
}

export async function shiprocketRequest(path, options = {}) {
  const send = async (token) => {
    try {
      return await fetch(`${BASE_URL}${path}`, {
        ...options,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
        cache: 'no-store',
        signal: options.signal || AbortSignal.timeout(20000),
      });
    } catch (networkError) {
      networkError.shiprocketPath = path;
      networkError.isShiprocketNetworkError = true;
      throw networkError;
    }
  };

  let token = await getShiprocketToken();
  let response = await send(token);
  // A Shiprocket API token can be revoked before its nominal expiry. A 401
  // guarantees that the request was not authorized, so refresh once and retry
  // the exact same request. Do not retry 403 or non-auth failures.
  if (response.status === 401) {
    token = await getShiprocketToken({ forceRefresh: true });
    response = await send(token);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const details = data.message || data.error || data.errors || `Shiprocket returned HTTP ${response.status}.`;
    const detailText = typeof details === 'string' ? details : JSON.stringify(details);
    const authorizationHint = response.status === 401 || response.status === 403
      ? ` Shiprocket rejected the server API credentials/permissions for ${path}; verify SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD and the Shiprocket account's API access.`
      : '';
    const error = new Error(`${detailText}${authorizationHint}`);
    error.status = response.status;
    error.payload = data;
    error.shiprocketPath = path;
    throw error;
  }
  return data;
}

function normalizePickupPhone(value) {
  return toIndianPhone91(value);
}

function pickupAddress2(partner) {
  const address = [partner?.address, partner?.landmark, partner?.locality].map((value) => String(value || '').trim()).filter(Boolean).join(', ');
  const additionalAddress = address.length > 80 ? address.slice(80, 160).trim() : '';
  const contactLine = String(partner?.address_2 || '').trim();
  const savedInstructions = String(partner?.pickup_notes || '').trim();
  // Shiprocket limits address_2 to a short line. Reserve space for both the
  // contact handoff and the opening of Host-saved arrival notes; the complete
  // instructions remain on the Artiste shipment and in partner email/WhatsApp.
  const compactContact = contactLine.slice(0, savedInstructions ? 52 : 80);
  const noteBudget = Math.max(0, 80 - compactContact.length - (savedInstructions && compactContact ? 3 : 0));
  const compactInstructions = savedInstructions.slice(0, noteBudget);
  const coordinationNotes = [compactContact, compactInstructions].filter(Boolean).join(' · ');
  return [coordinationNotes, additionalAddress].filter(Boolean).join(' · ').slice(0, 80);
}

function pickupLocationPrefix(type) {
  const value = String(type || '').toLowerCase();
  if (value.includes('ganesh') || value.includes('partner_packing')) return 'GP';
  if (value.includes('painter')) return 'PA';
  if (value.includes('grade_5')) return 'G5';
  return 'PS';
}

/**
 * Shiprocket requires a pickup location to exist in its address book before
 * it can be used for serviceability quotes or order creation. A deterministic
 * vendor/address fingerprint makes edits create a new location without
 * accidentally reusing the vendor's previous warehouse address.
 */
export async function ensureShiprocketPickupLocation(partner) {
  const address = [partner?.address, partner?.landmark, partner?.locality].map((value) => String(value || '').trim()).filter(Boolean).join(', ');
  const city = String(partner?.city || '').trim();
  const state = String(partner?.state || '').trim();
  const pincode = String(partner?.pincode || '').trim();
  const name = String(partner?.name || 'Production Partner').trim();
  const phone = normalizePickupPhone(partner?.phone);
  const email = String(partner?.email || '').trim().toLowerCase();
  const address2 = pickupAddress2(partner);
  if (!address || !city || !state || !/^\d{6}$/.test(pincode) || !/^91[6-9]\d{9}$/.test(phone) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('The selected pickup contact must have a complete address, city, state, six-digit pincode, valid +91 Indian mobile number and email before Shiprocket pickup can be configured.');
  }

  // Contact details and coordination notes are part of the fingerprint. A
  // Host Vault edit therefore creates a fresh Shiprocket pickup location
  // instead of silently reusing an older location with stale phone/email.
  const fingerprint = crypto.createHash('sha256').update([
    partner?.type || 'photo_stop', String(partner?.shiprocketPickupLocation || '').trim(), name, address, address2,
    String(partner?.pickup_notes || '').trim(), String(partner?.whatsapp || '').trim(),
    city, state, pincode, phone, email,
  ].join('|')).digest('hex');
  const cached = pickupLocationCache.get(fingerprint);
  if (cached) return await cached;

  const configuredPickupLocation = String(partner?.shiprocketPickupLocation || '').trim();
  if (configuredPickupLocation.length > 36) throw new Error('Configured Shiprocket hub name must be 36 characters or fewer.');
  const pickupLocation = configuredPickupLocation || `ART${pickupLocationPrefix(partner?.type)}${fingerprint.slice(0, 12).toUpperCase()}`.slice(0, 36);
  const pending = (async () => {
    // Retain the existing deterministic local key when Shiprocket credentials
    // are not configured. Real courier shipment creation still requires them.
    if (!process.env.SHIPROCKET_EMAIL || !process.env.SHIPROCKET_PASSWORD) {
      return { pickupLocation, registered: false };
    }

    const existingResult = await shiprocketRequest('/settings/company/pickup', { method: 'GET' });
    const locations = existingResult?.data?.shipping_address || existingResult?.data?.pickup_locations || existingResult?.shipping_address || [];
    const existing = Array.isArray(locations)
      ? locations.find((location) => String(location.pickup_location || '') === pickupLocation)
      : null;
    if (existing) {
      const registeredPin = String(existing.pin_code || existing.pincode || '').trim();
      if (registeredPin && registeredPin !== pincode) throw new Error(`Shiprocket pickup location “${pickupLocation}” is registered to PIN ${registeredPin}, but Host Vault now specifies ${pincode}. Update the Shiprocket hub address or use a new pickup-location name before checkout.`);
      return { pickupLocation, registered: true };
    }

    const payload = {
      pickup_location: pickupLocation,
      name: name.slice(0, 80),
      email,
      phone: Number(phone),
      address: address.slice(0, 80),
      address_2: address2,
      city: city.slice(0, 50),
      state: state.slice(0, 50),
      country: 'India',
      pin_code: Number(pincode),
      address_type: 'vendor',
      vendor_name: name.slice(0, 80),
    };
    await shiprocketRequest('/settings/company/addpickup', { method: 'POST', body: JSON.stringify(payload) });
    return { pickupLocation, registered: true };
  })();
  pickupLocationCache.set(fingerprint, pending);
  try {
    const result = await pending;
    pickupLocationCache.set(fingerprint, Promise.resolve(result));
    return result;
  } catch (error) {
    pickupLocationCache.delete(fingerprint);
    throw error;
  }
}

export function aggregatePackage(paintings) {
  if (!Array.isArray(paintings) || !paintings.length) throw new Error('Add at least one available artwork to your cart.');
  // Send the saved packed/dead weight plus exact parcel dimensions. Shiprocket
  // calculates carrier-specific volumetric/applied weight from L × B × H; do
  // not substitute a single guessed divisor here because courier factors vary.
  const weight = paintings.reduce((sum, item) => { const raw = item.weight_kg; const parsed = raw === null || raw === undefined || raw === '' ? NaN : Number(raw); return sum + (Number.isFinite(parsed) && parsed > 0 ? parsed : 0.5); }, 0);
  const dimensions = ['length_cm', 'breadth_cm', 'height_cm'];
  // Combined parcels use summed packed weight and the largest dimension on each axis.
  const box = Object.fromEntries(dimensions.map((key) => [key, Math.max(...paintings.map((item) => Number(item[key] || 0)))]));
  const declaredValue = paintings.reduce((sum, item) => sum + Number(item.price || 0), 0);
  for (const [key, value] of Object.entries({ weight, declaredValue, ...box })) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`A valid ${key.replaceAll('_', ' ')} is missing from one of the artworks.`);
  }
  return { weight: Number(weight.toFixed(3)), ...box, declaredValue: Number(declaredValue.toFixed(2)) };
}

function originForPainting(painting) {
  const fallbackPin = String(process.env.PICKUP_PINCODE || '');
  const fallbackLocation = String(process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary');
  const pickupPincode = String(painting.pickup_pincode || painting.origin_pincode || fallbackPin);
  const pickupLocation = String(painting.pickup_location || painting.origin_location || fallbackLocation);
  if (!/^\d{6}$/.test(pickupPincode)) throw new Error(`A valid 6-digit Artist pickup PIN code is missing for “${painting.title || 'an artwork'}”.`);
  if (!pickupLocation || pickupLocation.length > 100) throw new Error(`A valid Shiprocket pickup-location name is missing for “${painting.title || 'an artwork'}”.`);
  return { pickupPincode, pickupLocation, pickupCity: String(painting.pickup_city || painting.city || process.env.PICKUP_CITY || ''), pickupState: String(painting.pickup_state || painting.state || process.env.PICKUP_STATE || '') };
}

export function groupPaintingsByPickup(paintings) {
  if (!Array.isArray(paintings) || !paintings.length) throw new Error('No artworks were selected.');
  const groups = new Map();
  for (const painting of paintings) {
    const origin = originForPainting(painting);
    const artistKey = painting.print_lab_managed ? 'artiste-print-lab' : String(painting.artist_id || 'artiste-owner');
    const groupKey = crypto.createHash('sha256').update(`${artistKey}|${origin.pickupPincode}|${origin.pickupLocation}`).digest('hex').slice(0, 24);
    if (!groups.has(groupKey)) groups.set(groupKey, {
      groupKey,
      // Partner packing is performed on-site at the Painter's studio / home; the Artist pickup remains the Shiprocket origin.
      artist_id: painting.print_lab_managed ? null : (painting.artist_id || null),
      artist_name: painting.print_lab_managed ? 'Fine-Art Photography' : (painting.artist_name || 'Artiste™ Studio'),
      print_lab_managed: Boolean(painting.print_lab_managed),
      ...origin,
      items: [],
    });
    groups.get(groupKey).items.push(painting);
  }
  return [...groups.values()].map((group, index) => ({ ...group, groupIndex: index + 1, package: aggregatePackage(group.items) }));
}

async function getRatesForGroup(group, deliveryPincode) {
  const params = new URLSearchParams({
    pickup_postcode: group.pickupPincode,
    delivery_postcode: String(deliveryPincode),
    weight: String(group.package.weight),
    cod: '0',
    length: String(group.package.length_cm),
    breadth: String(group.package.breadth_cm),
    height: String(group.package.height_cm),
    declared_value: String(group.package.declaredValue),
  });
  const result = await shiprocketRequest(`/courier/serviceability/?${params.toString()}`, { method: 'GET' });
  const companies = result?.data?.available_courier_companies || result?.available_courier_companies || [];
  const byCourierId = new Map();
  for (const courier of companies) {
    const courierId = Number(courier.courier_company_id);
    // Number(null) and Number('') are both zero. Neither is a valid live quote;
    // reject missing rates rather than accidentally displaying a free courier.
    if (courier?.rate === null || courier?.rate === undefined || courier?.rate === '') continue;
    const rate = Number(courier.rate);
    if (!Number.isInteger(courierId) || courierId <= 0 || !Number.isFinite(rate) || rate < 0) continue;
    const optionalQuoteValue = (value) => {
      if (value === undefined || value === null || value === '') return null;
      const numeric = Number(value);
      return Number.isFinite(numeric) ? numeric : String(value).slice(0, 80);
    };
    const entry = {
      courier_company_id: courierId,
      courier_name: String(courier.courier_name || courier.name || 'Courier'),
      rate: Math.round(rate * 100) / 100,
      etd: String(courier.etd || courier.estimated_delivery_days || ''),
      estimated_delivery_days: optionalQuoteValue(courier.estimated_delivery_days ?? courier.etd),
      charge_weight: optionalQuoteValue(courier.charge_weight ?? courier.applied_weight),
      freight_charge: optionalQuoteValue(courier.freight_charge),
      cod_charges: optionalQuoteValue(courier.cod_charges),
      coverage_charges: optionalQuoteValue(courier.coverage_charges),
      other_charges: optionalQuoteValue(courier.other_charges),
      entry_tax: optionalQuoteValue(courier.entry_tax),
      rto_charges: optionalQuoteValue(courier.rto_charges),
      zone: String(courier.zone || '').slice(0, 40),
      rating: optionalQuoteValue(courier.rating),
      is_surface: typeof courier.is_surface === 'boolean' ? courier.is_surface : null,
    };
    const existing = byCourierId.get(courierId);
    if (!existing || entry.rate < existing.rate) byCourierId.set(courierId, entry);
  }
  return [...byCourierId.values()].sort((a, b) => a.rate - b.rate || a.courier_name.localeCompare(b.courier_name));
}

/** Return only genuine Shiprocket serviceability quotes. Never invent fallback prices. */
export async function getCourierRatesByPickup(paintings, deliveryPincode) {
  if (!/^\d{6}$/.test(String(deliveryPincode || ''))) throw new Error('Enter a valid 6-digit delivery PIN code.');
  const groups = groupPaintingsByPickup(paintings);
  return Promise.all(groups.map(async (group) => {
    let couriers = [];
    try {
      couriers = (await getRatesForGroup(group, deliveryPincode)).map((courier) => ({ ...courier, delivery_mode: 'shiprocket' }));
    } catch (error) {
      // A failed live quote is not a price. Keep the group empty so checkout
      // can explain that no confirmed serviceability quote was returned.
      console.warn(`Shiprocket live quote unavailable for ${group.print_lab_managed ? 'Fine-Art Photography' : group.artist_name}:`, error.message);
    }

    // Studio / Center Collection is a Painter-only option. Photography prints
    // are dispatched by the print partner and cannot be collected from a studio.
    if (!group.print_lab_managed) {
      couriers.push({
        courier_company_id: -102,
        courier_name: 'Complimentary Studio / Center Collection',
        rate: 0,
        etd: 'By private collection appointment',
        delivery_mode: 'studio_pickup',
        description: 'A complimentary, considered collection experience. Arrange a private collection appointment with the Artist / studio.',
      });
    }

    couriers.sort((a, b) => (a.delivery_mode === 'studio_pickup' ? 1 : 0) - (b.delivery_mode === 'studio_pickup' ? 1 : 0) || a.rate - b.rate || a.courier_name.localeCompare(b.courier_name));
    return {
      groupKey: group.groupKey,
      artistName: group.print_lab_managed ? 'Fine-Art Photography' : group.artist_name,
      dispatchType: group.print_lab_managed ? 'photography' : 'artist',
      itemCount: group.items.length,
      package: group.package,
      shippingZone: 'shiprocket',
      couriers,
    };
  }));
}

/** Re-quote an existing courier shipment and return the genuine lowest-rate serviceable option. */
export async function getLowestRateServiceableCourier(shipmentRow, order) {
  const packageData = {
    weight: Number(shipmentRow.package_weight_kg || 0),
    length_cm: Number(shipmentRow.package_length_cm || 0),
    breadth_cm: Number(shipmentRow.package_breadth_cm || 0),
    height_cm: Number(shipmentRow.package_height_cm || 0),
    declaredValue: (Array.isArray(shipmentRow.items) ? shipmentRow.items : []).reduce((sum, item) => sum + Number(item.price || 0), 0),
  };
  const group = {
    pickupPincode: String(shipmentRow.pickup_pincode || ''),
    package: packageData,
  };
  const deliveryPincode = String(order.pincode || order.buyer_pincode || '');
  if (!/^\d{6}$/.test(group.pickupPincode) || !/^\d{6}$/.test(deliveryPincode)
    || !Number.isFinite(packageData.weight) || packageData.weight <= 0
    || ![packageData.length_cm, packageData.breadth_cm, packageData.height_cm, packageData.declaredValue].every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error('A fresh courier quote cannot be requested because the saved pickup, delivery or parcel details are incomplete.');
  }
  const couriers = await getRatesForGroup(group, deliveryPincode);
  if (!couriers.length) throw new Error('Shiprocket returned no serviceable courier for this parcel and destination.');
  return couriers[0];
}

export function getNextBusinessPickupAt(paidAt) {
  const paid = new Date(paidAt || Date.now());
  if (!Number.isFinite(paid.getTime())) throw new Error('A valid paid_at timestamp is required to schedule the next-business-day pickup.');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(paid);
  const value = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  let cursor = new Date(`${value.year}-${value.month}-${value.day}T12:00:00+05:30`);
  // Indian courier pickups normally operate Monday–Saturday. Sunday is skipped.
  do {
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000);
  } while (cursor.getUTCDay() === 0);
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(cursor);
  const date = Object.fromEntries(dateParts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const pickupAt = new Date(`${date.year}-${date.month}-${date.day}T10:00:00+05:30`);
  if (pickupAt.getTime() <= paid.getTime() || pickupAt.getTime() - paid.getTime() > 72 * 60 * 60 * 1000) {
    throw new Error('The next-business-day pickup target is outside the 72-hour dispatch limit. Host scheduling review is required.');
  }
  return pickupAt.toISOString();
}

export async function assignShiprocketAwb(shipmentId, courierCompanyId) {
  const shipment = Number(shipmentId);
  const courier = Number(courierCompanyId);
  if (!Number.isSafeInteger(shipment) || shipment <= 0) throw new Error('A valid Shiprocket shipment ID is required to retry AWB assignment.');
  if (!Number.isSafeInteger(courier) || courier <= 0) throw new Error('The exact selected Shiprocket courier company ID is missing; choose a courier again before retrying AWB.');
  const assigned = await shiprocketRequest('/courier/assign/awb', {
    method: 'POST',
    body: JSON.stringify({ shipment_id: shipment, courier_id: courier }),
  });
  const awbCode = assigned?.response?.data?.awb_code || assigned?.awb_code || assigned?.data?.awb_code || '';
  const courierName = assigned?.response?.data?.courier_name || assigned?.courier_name || assigned?.data?.courier_name || '';
  if (!awbCode) {
    const message = String(assigned?.message || assigned?.response?.message || assigned?.data?.message || 'Shiprocket did not return an AWB for the selected courier.');
    const error = new Error(message);
    error.payload = assigned;
    if (/courier.*(unavailable|not available|not serviceable|invalid|not found)|(?:unavailable|not available|not serviceable).*courier/i.test(message)) error.status = 409;
    throw error;
  }
  return { awbCode: String(awbCode), courierName: String(courierName || '') };
}

export function getShiprocketPickupDate(notBeforeAt) {
  const threshold = new Date(notBeforeAt || Date.now());
  if (!Number.isFinite(threshold.getTime())) throw new Error('The packing deadline timestamp is invalid.');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(threshold);
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  // Shiprocket accepts a calendar date; callers supply the next-business-day target.
  return `${values.year}-${values.month}-${values.day}`;
}

export async function requestShiprocketPickup(shipmentId, notBeforeAt, scheduledDate = null, paidAt = null) {
  if (!shipmentId) throw new Error('Shiprocket shipment ID is required before pickup can be scheduled.');
  const pickupDate = getShiprocketPickupDate(notBeforeAt);
  const todayInIndia = getShiprocketPickupDate(new Date().toISOString());
  if (pickupDate < todayInIndia) {
    throw new Error(`The strict 72-hour pickup date (${pickupDate} IST) has elapsed. No later pickup date was booked; Host review is required.`);
  }
  if (paidAt) {
    const paid = new Date(paidAt);
    const pickupAt = new Date(`${pickupDate}T10:00:00+05:30`);
    if (!Number.isFinite(paid.getTime()) || pickupAt.getTime() <= paid.getTime() || pickupAt.getTime() - paid.getTime() > 72 * 60 * 60 * 1000) {
      throw new Error(`The next-business-day pickup date ${pickupDate} does not fall within 72 hours of payment confirmation.`);
    }
  }
  if (scheduledDate && scheduledDate !== pickupDate) {
    console.warn(`Ignoring stale stored Shiprocket pickup date ${scheduledDate}; using next-business-day date ${pickupDate}.`);
  }
  await shiprocketRequest('/courier/generate/pickup', {
    method: 'POST',
    body: JSON.stringify({ shipment_id: Number(shipmentId), pickup_date: [pickupDate] }),
  });
  return { pickupScheduledDate: pickupDate, pickupRequestedAt: new Date().toISOString() };
}

export async function requestShiprocketEarlyPickup(shipmentId, paidAt) {
  const shipment = Number(shipmentId);
  if (!Number.isSafeInteger(shipment) || shipment <= 0) throw new Error('A valid Shiprocket shipment ID is required for early pickup.');
  const paid = new Date(paidAt || '');
  if (!Number.isFinite(paid.getTime())) throw new Error('A valid payment confirmation time is required for early pickup.');
  const now = new Date();
  const localParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const values = Object.fromEntries(localParts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  let date = new Date(`${values.year}-${values.month}-${values.day}T12:00:00+05:30`);
  const hour = Number(values.hour || 0);
  // Same-day pickup can be requested before the local courier cutoff; otherwise
  // choose the next operating date. Sunday is never selected.
  if (hour >= 16 || date.getUTCDay() === 0) {
    do { date = new Date(date.getTime() + 24 * 60 * 60 * 1000); } while (date.getUTCDay() === 0);
  }
  const dateParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const day = Object.fromEntries(dateParts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const pickupDate = `${day.year}-${day.month}-${day.day}`;
  const scheduledPickupAt = new Date(`${pickupDate}T10:00:00+05:30`);
  const projectedPickupAt = Math.max(now.getTime(), scheduledPickupAt.getTime());
  if (now.getTime() > paid.getTime() + 72 * 60 * 60 * 1000 || projectedPickupAt > paid.getTime() + 72 * 60 * 60 * 1000) {
    throw new Error('The 72-hour pickup ceiling has elapsed or cannot be met on the next operating date. Host scheduling review is required.');
  }
  const result = await shiprocketRequest('/courier/generate/pickup', {
    method: 'POST',
    body: JSON.stringify({ shipment_id: shipment, pickup_date: [pickupDate] }),
  });
  return { pickupScheduledDate: pickupDate, pickupRequestedAt: new Date().toISOString(), response: result };
}

export async function updateShiprocketOrderPickupLocation(shiprocketOrderId, pickupLocation) {
  const orderId = Number(shiprocketOrderId);
  const location = String(pickupLocation || '').trim();
  if (!Number.isSafeInteger(orderId) || orderId <= 0 || !location) {
    throw new Error('A valid Shiprocket order ID and registered pickup location are required to refresh courier pickup details.');
  }
  return shiprocketRequest('/orders/address/pickup', {
    method: 'PATCH',
    body: JSON.stringify({ order_id: [orderId], pickup_location: location }),
  });
}

export function isValidShiprocketId(value) {
  const text = String(value ?? '').trim();
  if (!/^[1-9]\d*$/.test(text)) return false;
  const numeric = Number(text);
  return Number.isSafeInteger(numeric) && numeric > 0;
}

export async function createShiprocketShipment(order, shipmentGroup) {
  const items = Array.isArray(shipmentGroup.items) && shipmentGroup.items.length ? shipmentGroup.items : [];
  const packageData = aggregatePackage(items);
  const [firstName, ...rest] = String(order.customer_name || order.buyer_name || '').trim().split(/\s+/);
  const orderDate = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const fullAddress = [order.shipping_address || order.buyer_address, order.locality, order.landmark].filter(Boolean).join(', ');
  const shiprocketRef = String(shipmentGroup.shiprocket_reference || `${order.merchant_order_ref}-${String(shipmentGroup.group_index || 1).padStart(2, '0')}`).slice(0, 50);
  const pickupRegistration = shipmentGroup.pickupPartner
    ? await ensureShiprocketPickupLocation(shipmentGroup.pickupPartner)
    : null;
  const pickupLocation = pickupRegistration?.pickupLocation || shipmentGroup.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || 'Primary';
  const payload = {
    order_id: shiprocketRef,
    order_date: orderDate,
    pickup_location: pickupLocation,
    billing_customer_name: firstName || 'Artiste',
    billing_last_name: rest.join(' ') || 'Customer',
    billing_address: fullAddress,
    billing_city: order.city || order.buyer_city,
    billing_pincode: Number(order.pincode || order.buyer_pincode),
    billing_state: order.state || order.buyer_state,
    billing_country: 'India',
    billing_email: order.customer_email || order.buyer_email,
    billing_phone: toIndianPhone91(order.customer_phone || order.buyer_phone || ''),
    shipping_is_billing: true,
    order_items: items.map((item, index) => ({ name: String(`${item.title || `Artwork ${index + 1}`} — ${item.delivery_format === 'Other (Specify exact format)' ? (item.delivery_format_other || 'Other format') : (item.delivery_format || 'Stretched Canvas (Gallery-Wrapped, Unframed)')}`).slice(0, 200), sku: `ART-${String(item.id || index).slice(0, 30)}`, units: 1, selling_price: Number(item.price || 0), discount: 0, tax: 0 })),
    payment_method: 'Prepaid',
    shipping_charges: Number(shipmentGroup.shipping_amount || 0),
    sub_total: packageData.declaredValue,
    length: packageData.length_cm,
    breadth: packageData.breadth_cm,
    height: packageData.height_cm,
    weight: packageData.weight,
  };
  const paidAt = new Date(order.paid_at || Date.now());
  if (!Number.isFinite(paidAt.getTime())) throw new Error('A valid paid_at timestamp is required to calculate the strict 72-hour Shiprocket pickup window.');
  const notBeforeAt = getNextBusinessPickupAt(paidAt.toISOString());
  const created = await shiprocketRequest('/orders/create/adhoc', { method: 'POST', body: JSON.stringify(payload) });
  const shiprocketOrderId = created?.order_id || created?.data?.order_id || created?.response?.data?.order_id || null;
  const shipmentId = created?.shipment_id || created?.data?.shipment_id || created?.response?.data?.shipment_id || null;
  if (shiprocketOrderId && !isValidShiprocketId(shiprocketOrderId)) {
    throw new Error('Shiprocket returned an invalid order ID. The draft result requires Host verification before retrying.');
  }
  if (shipmentId && !isValidShiprocketId(shipmentId)) {
    throw new Error('Shiprocket returned an invalid shipment ID. The draft result requires Host verification before retrying.');
  }
  if (!shiprocketOrderId && !shipmentId) {
    const error = new Error('Shiprocket accepted the order request but returned neither a valid order ID nor a shipment ID. Host verification is required before retrying to prevent duplicate drafts.');
    error.shiprocketResponse = created;
    error.shiprocketDraftOutcomeUncertain = true;
    throw error;
  }
  // Payment creates the Shiprocket draft only. The customer-selected courier is
  // assigned and pickup booked after the Painter / production partner confirms
  // that the parcel is packed, via /api/shipping/schedule-pickup.
  return { shiprocketOrderId, shipmentId, awbCode: null, courierName: String(shipmentGroup.courier_name || order.courier_name || order.selected_courier || order.shipping_courier || 'Shiprocket Courier'), awbMessage: '', pickupMessage: '', pickupScheduledDate: null, pickupRequestedAt: null, pickupNotBeforeAt: notBeforeAt, pickupLocation, trackingUrl: '' };
}
