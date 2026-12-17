import crypto from 'node:crypto';
import { toIndianPhone91 } from '@/lib/india-address';
import { requireServiceRole } from '@/lib/supabase';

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
function getShiprocketPickupLocations(result) {
  const candidates = [
    result?.data?.shipping_address,
    result?.data?.pickup_locations,
    result?.data?.data?.shipping_address,
    result?.shipping_address,
    result?.pickup_locations,
    result?.data,
  ];
  const list = candidates.find(Array.isArray);
  return Array.isArray(list) ? list.filter((entry) => entry && typeof entry === 'object') : [];
}

function isActiveShiprocketPickupLocation(location) {
  if (!location || typeof location !== 'object') return false;
  const explicitFlags = [location.is_active, location.active]
    .filter((value) => value !== undefined && value !== null);
  if (explicitFlags.some((value) => value === false || value === 0 || /^(false|0|no|n|inactive|disabled|deleted)$/i.test(String(value).trim()))) {
    return false;
  }
  const status = String(location.status || location.pickup_status || '').trim().toLowerCase();
  return !['false', '0', 'no', 'n', 'inactive', 'disabled', 'deleted', 'deactivated', 'archived'].includes(status);
}

function shiprocketPickupNickname(location) {
  return String(location?.pickup_location || location?.name || location?.nickname || '').trim();
}

function shiprocketPickupPincode(location) {
  return String(location?.pin_code || location?.pincode || location?.pin || '').trim();
}

function buildPickupAddressNote(partner) {
  const address = [partner?.address, partner?.landmark, partner?.locality].map((value) => String(value || '').trim()).filter(Boolean).join(', ');
  const locality = [partner?.city, partner?.state, partner?.pincode].map((value) => String(value || '').trim()).filter(Boolean).join(', ');
  const instructions = String(partner?.pickup_notes || '').trim();
  return [address, locality, instructions].filter(Boolean).join(' · ').slice(0, 500);
}

/**
 * Shiprocket's add-pickup endpoint is best-effort. Existing account pickup
 * locations are preferred (first by PIN, then by configured/default nickname,
 * then the first active location). A failure to register a new address must
 * never prevent creating the order using an already registered Shiprocket hub.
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
  const addressNote = buildPickupAddressNote(partner);
  const partnerDetailsComplete = Boolean(
    address && city && state && /^\d{6}$/.test(pincode)
    && /^91[6-9]\d{9}$/.test(phone)
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );

  const configuredPickupLocation = String(partner?.shiprocketPickupLocation || '').trim();
  if (configuredPickupLocation.length > 36) {
    console.warn('[Shiprocket] Configured pickup nickname exceeds 36 characters; an existing account pickup location will be used instead.');
  }
  const fingerprint = crypto.createHash('sha256').update([
    partner?.type || 'photo_stop', configuredPickupLocation, name, address, address2,
    String(partner?.pickup_notes || '').trim(), String(partner?.whatsapp || '').trim(),
    city, state, pincode, phone, email,
  ].join('|')).digest('hex');
  const cached = pickupLocationCache.get(fingerprint);
  if (cached) return await cached;

  const generatedPickupLocation = `ART${pickupLocationPrefix(partner?.type)}${fingerprint.slice(0, 12).toUpperCase()}`.slice(0, 36);
  const desiredPickupLocation = configuredPickupLocation.length <= 36 && configuredPickupLocation
    ? configuredPickupLocation
    : generatedPickupLocation;
  const configuredFallback = String(
    process.env.SHIPROCKET_PICKUP_LOCATION || configuredPickupLocation || 'Primary'
  ).trim() || 'Primary';

  const pending = (async () => {
    // Without account credentials, retain the standard configured hub name.
    // The subsequent Shiprocket request will report missing credentials if
    // dispatch is attempted; pickup registration itself remains non-blocking.
    if (!process.env.SHIPROCKET_EMAIL || !process.env.SHIPROCKET_PASSWORD) {
      return {
        pickupLocation: configuredFallback,
        registered: false,
        fallbackUsed: true,
        pickupAddressNote: addressNote,
      };
    }

    let existingLocations = [];
    try {
      const existingResult = await shiprocketRequest('/settings/company/pickup', { method: 'GET' });
      existingLocations = getShiprocketPickupLocations(existingResult).filter(isActiveShiprocketPickupLocation);
    } catch (lookupError) {
      // The lookup endpoint can be unavailable independently of order creation.
      // Continue to best-effort registration and retain a safe account nickname.
      console.warn('[Shiprocket] Could not list existing pickup locations; will try best-effort registration and use the configured hub as fallback:', lookupError?.message || lookupError);
    }

    const matchingPin = pincode
      ? existingLocations.find((location) => shiprocketPickupPincode(location) === pincode)
      : null;
    const matchingDesired = existingLocations.find((location) => shiprocketPickupNickname(location) === desiredPickupLocation);
    const matchingFallback = existingLocations.find((location) => shiprocketPickupNickname(location) === configuredFallback);
    const primaryLocation = existingLocations.find((location) => shiprocketPickupNickname(location).toLowerCase() === 'primary');
    const firstActive = existingLocations[0] || null;
    const registeredFallback = matchingPin || matchingDesired || matchingFallback || primaryLocation || firstActive;

    if (matchingPin || matchingDesired) {
      return {
        pickupLocation: shiprocketPickupNickname(matchingPin || matchingDesired) || desiredPickupLocation,
        registered: true,
        fallbackUsed: false,
        pickupAddressNote: addressNote,
      };
    }

    if (partnerDetailsComplete) {
      const payload = {
        pickup_location: desiredPickupLocation,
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

      try {
        const registrationResult = await shiprocketRequest('/settings/company/addpickup', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const registrationStatus = String(registrationResult?.status || '').trim().toLowerCase();
        if (registrationResult?.success === false || registrationResult?.data?.success === false || registrationResult?.status === false || registrationResult?.status === 0 || ['false', '0', 'error', 'failed', 'failure', 'unsuccessful'].includes(registrationStatus)) {
          throw new Error(registrationResult?.message || registrationResult?.error || 'Shiprocket did not confirm pickup-location registration.');
        }
        return {
          pickupLocation: desiredPickupLocation,
          registered: true,
          fallbackUsed: false,
          pickupAddressNote: addressNote,
        };
      } catch (registrationError) {
        // A duplicate nickname/permission restriction must not abort the order.
        console.warn('[Shiprocket] Pickup-location registration failed; falling back to an existing account pickup location:', registrationError?.message || registrationError);

        // Registration may have succeeded at Shiprocket even if the response
        // was lost. Re-list once to avoid needlessly switching hubs.
        try {
          const refreshedResult = await shiprocketRequest('/settings/company/pickup', { method: 'GET' });
          const refreshedLocations = getShiprocketPickupLocations(refreshedResult).filter(isActiveShiprocketPickupLocation);
          const nowRegistered = refreshedLocations.find((location) => shiprocketPickupNickname(location) === desiredPickupLocation);
          if (nowRegistered) {
            return {
              pickupLocation: shiprocketPickupNickname(nowRegistered),
              registered: true,
              fallbackUsed: false,
              pickupAddressNote: addressNote,
            };
          }
          existingLocations = refreshedLocations.length ? refreshedLocations : existingLocations;
        } catch (refreshError) {
          console.warn('[Shiprocket] Pickup-location refresh failed; retaining the existing fallback hub:', refreshError?.message || refreshError);
        }
      }
    } else {
      console.warn('[Shiprocket] Pickup partner details are incomplete; skipping addpickup and using an existing account pickup location where available.');
    }

    const fallbackLocations = existingLocations.filter(isActiveShiprocketPickupLocation);
    const fallbackEntry = fallbackLocations.find((location) => shiprocketPickupNickname(location) === configuredFallback)
      || fallbackLocations.find((location) => shiprocketPickupNickname(location).toLowerCase() === 'primary')
      || fallbackLocations[0]
      || registeredFallback;
    const fallbackNickname = shiprocketPickupNickname(fallbackEntry) || configuredFallback || 'Primary';

    return {
      pickupLocation: fallbackNickname,
      registered: Boolean(fallbackEntry),
      fallbackUsed: true,
      pickupAddressNote: addressNote,
    };
  })();

  pickupLocationCache.set(fingerprint, pending);
  try {
    const result = await pending;
    pickupLocationCache.set(fingerprint, Promise.resolve(result));
    return result;
  } catch (error) {
    // Unexpected local errors may be retried. Shiprocket addpickup failures
    // themselves are intentionally absorbed by the non-blocking fallback.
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

export async function requestShiprocketPickup(shipmentId, shiprocketOrderId = '') {
  const shipment = Number(shipmentId);
  if (!Number.isSafeInteger(shipment) || shipment <= 0) {
    throw new Error('A valid Shiprocket shipment ID is required before pickup can be scheduled.');
  }

  // Shiprocket's live slot engine chooses the pickup date. Never send a locally
  // calculated, user-selected, or guessed pickup_date to this endpoint.
  const pickupResponse = await shiprocketRequest('/courier/generate/pickup', {
    method: 'POST',
    body: JSON.stringify({ shipment_id: shipment }),
  });

  let srOrder = null;
  const normalizedOrderId = String(shiprocketOrderId || '').trim();
  if (normalizedOrderId) {
    try {
      srOrder = await getShiprocketOrderDetails(normalizedOrderId);
    } catch (orderError) {
      // The generate/pickup response is still an authoritative source for its
      // returned date. Do not discard a confirmed booking if orders/show alone
      // is temporarily unavailable; EDD remains blank until Shiprocket returns it.
      console.warn('[Shiprocket pickup] Parent order details could not be refreshed after pickup booking:', orderError?.message || orderError);
    }
  }

  const srShipment = getShiprocketShipmentFromSources(pickupResponse, srOrder);
  const pickupScheduledDate = extractShiprocketPickupDate(pickupResponse, srShipment, srOrder);
  const edd = parseShiprocketDateOnly(trackingFirstString(
    srOrder?.edd,
    srOrder?.etd,
    srShipment?.edd,
    srShipment?.etd,
    pickupResponse?.response?.edd,
    pickupResponse?.edd,
    pickupResponse?.response?.data?.edd,
    pickupResponse?.data?.edd,
  )) || null;
  const pickupRequestedAt = new Date().toISOString();
  const trackingHistory = [{
    status: 'Pickup Scheduled',
    location: '',
    timestamp: pickupRequestedAt,
    remarks: 'Pickup booking confirmed by Shiprocket.',
  }];

  return {
    pickupScheduledDate,
    edd,
    pickupRequestedAt,
    latestScanAt: pickupRequestedAt,
    trackingHistory,
    shiprocketOrder: srOrder,
    shiprocketShipment: srShipment,
    pickupResponse,
  };
}

export async function requestShiprocketEarlyPickup(shipmentId, paidAt, shiprocketOrderId = '') {
  const shipment = Number(shipmentId);
  if (!Number.isSafeInteger(shipment) || shipment <= 0) throw new Error('A valid Shiprocket shipment ID is required for early pickup.');
  const paid = new Date(paidAt || '');
  if (!Number.isFinite(paid.getTime())) throw new Error('A valid payment confirmation time is required for early pickup.');
  if (Date.now() > paid.getTime() + 72 * 60 * 60 * 1000) {
    throw new Error('The 72-hour pickup ceiling has elapsed. Host scheduling review is required.');
  }

  // Leave same-day / next-business-day slot allocation entirely to Shiprocket.
  const pickupResponse = await shiprocketRequest('/courier/generate/pickup', {
    method: 'POST',
    body: JSON.stringify({ shipment_id: shipment }),
  });
  const normalizedOrderId = String(shiprocketOrderId || '').trim();
  let srOrder = null;
  if (normalizedOrderId) {
    try {
      srOrder = await getShiprocketOrderDetails(normalizedOrderId);
    } catch (orderError) {
      console.warn('[Shiprocket early pickup] Parent order details could not be refreshed after pickup booking:', orderError?.message || orderError);
    }
  }
  const srShipment = getShiprocketShipmentFromSources(pickupResponse, srOrder);
  const pickupScheduledDate = extractShiprocketPickupDate(pickupResponse, srShipment, srOrder);
  const edd = parseShiprocketDateOnly(trackingFirstString(
    srOrder?.edd,
    srOrder?.etd,
    srShipment?.edd,
    srShipment?.etd,
    pickupResponse?.response?.edd,
    pickupResponse?.edd,
    pickupResponse?.response?.data?.edd,
    pickupResponse?.data?.edd,
  )) || null;
  const pickupRequestedAt = new Date().toISOString();
  return {
    pickupScheduledDate,
    edd,
    pickupRequestedAt,
    response: pickupResponse,
    shiprocketOrder: srOrder,
    shiprocketShipment: srShipment,
  };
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
    billing_email: String(order.billing_email || order.customer_email || order.buyer_email || order.email || '').trim().toLowerCase(),
    billing_phone: toIndianPhone91(order.billing_phone || order.customer_phone || order.buyer_phone || order.phone || ''),
    shipping_is_billing: true,
    order_items: items.map((item, index) => ({ name: String(`${item.title || `Artwork ${index + 1}`} — ${item.delivery_format === 'Other (Specify exact format)' ? (item.delivery_format_other || 'Other format') : (item.delivery_format || 'Stretched Canvas (Gallery-Wrapped, Unframed)')}`).slice(0, 200), sku: `ART-${String(item.id || index).slice(0, 30)}`, units: 1, selling_price: Number(item.price || 0), discount: 0, tax: 0 })),
    payment_method: 'Prepaid',
    shipping_charges: Number(shipmentGroup.shipping_amount || 0),
    sub_total: packageData.declaredValue,
    length: packageData.length_cm,
    breadth: packageData.breadth_cm,
    height: packageData.height_cm,
    weight: packageData.weight,
    ...(pickupRegistration?.fallbackUsed && pickupRegistration?.pickupAddressNote
      ? { comment: `Studio pickup address for collection coordination: ${pickupRegistration.pickupAddressNote}`.slice(0, 500) }
      : {}),
  };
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
  return { shiprocketOrderId, shipmentId, awbCode: null, courierName: String(shipmentGroup.courier_name || order.courier_name || order.selected_courier || order.shipping_courier || 'Shiprocket Courier'), awbMessage: '', pickupMessage: '', pickupScheduledDate: null, pickupRequestedAt: null, pickupLocation, trackingUrl: '' };
}


function trackingFirstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function unwrapShiprocketOrder(response) {
  const unwrapped = response?.data?.data || response?.data || response?.order || response;
  return unwrapped && typeof unwrapped === 'object' && !Array.isArray(unwrapped) ? unwrapped : null;
}

async function getShiprocketOrderDetails(shiprocketOrderId) {
  const normalizedOrderId = String(shiprocketOrderId || '').trim();
  if (!normalizedOrderId) return null;
  const response = await shiprocketRequest(`/orders/show/${encodeURIComponent(normalizedOrderId)}`, { method: 'GET' });
  return unwrapShiprocketOrder(response);
}

function parseShiprocketTimestamp(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;

  // Shiprocket scan timestamps without a zone are already IST. Interpret them
  // as +05:30 before converting to UTC for storage; otherwise the UI adds the
  // India offset a second time when it formats the stored timestamp.
  const isoWithoutZone = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)$/);
  if (isoWithoutZone) {
    const parsedIst = new Date(`${isoWithoutZone[1]}T${isoWithoutZone[2]}+05:30`);
    return Number.isFinite(parsedIst.getTime()) ? parsedIst.toISOString() : null;
  }

  const direct = Date.parse(raw);
  if (Number.isFinite(direct)) return new Date(direct).toISOString();

  // Shiprocket also sends scan timestamps as "DD MM YYYY HH:mm:ss".
  const match = raw.match(/^(\d{1,2})[\s/-](\d{1,2})[\s/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return null;
  const [, day, month, year, hour = '00', minute = '00', second = '00'] = match;
  const parsed = new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${minute}:${second}+05:30`);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function parseShiprocketDateOnly(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // Shiprocket may return a calendar date as DD-MM-YYYY / DD/MM/YYYY.
  // Preserve that calendar date directly instead of converting midnight IST
  // to UTC and accidentally moving it to the previous UTC day.
  const dmy = raw.match(/^(\d{1,2})[\s/-](\d{1,2})[\s/-](\d{4})(?:$|[ T])/);
  if (dmy) {
    const day = String(dmy[1]).padStart(2, '0');
    const month = String(dmy[2]).padStart(2, '0');
    const year = dmy[3];
    const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === `${year}-${month}-${day}`) {
      return `${year}-${month}-${day}`;
    }
    return null;
  }

  const namedMonth = raw.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})(?:$|[ T])/);
  if (namedMonth) {
    const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const monthIndex = monthNames.indexOf(namedMonth[2].slice(0, 3).toLowerCase());
    if (monthIndex >= 0) {
      const date = `${namedMonth[3]}-${String(monthIndex + 1).padStart(2, '0')}-${String(namedMonth[1]).padStart(2, '0')}`;
      const parsedDate = new Date(`${date}T00:00:00Z`);
      if (Number.isFinite(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === date) return date;
    }
  }

  const parsed = parseShiprocketTimestamp(raw);
  return parsed ? parsed.slice(0, 10) : null;
}

function getShiprocketShipmentFromSources(...sources) {
  for (const source of sources) {
    const layers = [
      source,
      source?.response,
      source?.response?.data,
      source?.data,
      source?.data?.data,
      source?.tracking_data,
      source?.data?.tracking_data,
      source?.tracking,
      source?.srOrder,
    ].filter((value) => value && typeof value === 'object');
    for (const layer of layers) {
      const direct = layer?.srShipment || layer?.shipment;
      if (direct && typeof direct === 'object') return direct;
      if (Array.isArray(layer?.shipments) && layer.shipments[0] && typeof layer.shipments[0] === 'object') return layer.shipments[0];
    }
  }
  return null;
}

function getShiprocketSourceLayers(...sources) {
  const layers = [];
  const seen = new Set();
  const add = (value) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    layers.push(value);
  };
  for (const source of sources) {
    add(source);
    add(source?.response);
    add(source?.response?.data);
    add(source?.data);
    add(source?.data?.data);
    add(source?.tracking_data);
    add(source?.data?.tracking_data);
    add(source?.tracking);
    add(source?.srOrder);
    add(source?.srShipment);
    add(source?.shipment);
    if (Array.isArray(source?.shipments)) add(source.shipments[0]);
  }
  return layers;
}

function getShiprocketScans(...sources) {
  const scans = [];
  const seen = new Set();
  const addScans = (value) => {
    if (Array.isArray(value)) {
      for (const scan of value) {
        if (scan && typeof scan === 'object' && !seen.has(scan)) {
          seen.add(scan);
          scans.push(scan);
        }
      }
    } else if (value && typeof value === 'object' && !seen.has(value)) {
      seen.add(value);
      scans.push(value);
    }
  };
  for (const layer of getShiprocketSourceLayers(...sources)) {
    addScans(layer?.shipment_track_activities);
    addScans(layer?.tracking_history);
    addScans(layer?.scans);
    addScans(layer?.shipment_track);
    addScans(layer?.tracking?.shipment_track_activities);
    addScans(layer?.tracking?.tracking_history);
    addScans(layer?.tracking?.scans);
    addScans(layer?.tracking?.shipment_track);
    addScans(layer?.tracking_data?.shipment_track_activities);
    addScans(layer?.tracking_data?.tracking_history);
    addScans(layer?.tracking_data?.scans);
    addScans(layer?.tracking_data?.shipment_track);
  }
  return scans;
}

function extractShiprocketPickupDate(...sources) {
  const layers = getShiprocketSourceLayers(...sources);
  const directCandidates = [];
  for (const layer of layers) {
    directCandidates.push(
      layer?.pickup_scheduled_date,
      layer?.pickup_date,
      layer?.pickup_generated_date,
    );
    const shipment = layer?.srShipment || layer?.shipment
      || (Array.isArray(layer?.shipments) ? layer.shipments[0] : null);
    if (shipment && typeof shipment === 'object') {
      directCandidates.push(
        shipment.pickup_scheduled_date,
        shipment.pickup_date,
        shipment.pickup_generated_date,
      );
    }
    const order = layer?.srOrder || layer?.order;
    if (order && typeof order === 'object') {
      directCandidates.push(order.pickup_scheduled_date, order.pickup_date);
    }
  }
  for (const candidate of directCandidates) {
    const parsed = parseShiprocketDateOnly(trackingFirstString(candidate));
    if (parsed) return parsed;
  }

  const allScans = getShiprocketScans(...sources);
  const pickupStatusIsConfirmed = layers.some((layer) => [
    layer?.tracking_status,
    layer?.current_status,
    layer?.status,
    layer?.status_text,
    layer?.shipment_status_text,
  ].some((value) => /^(pickup generated|pickup scheduled)$/i.test(String(value || '').trim())))
    || allScans.some((scan) => [
      scan?.tracking_status,
      scan?.current_status,
      scan?.activity,
      scan?.status,
      scan?.status_text,
    ].some((value) => /^(pickup generated|pickup scheduled)$/i.test(String(value || '').trim())));
  if (!pickupStatusIsConfirmed) return null;

  const matchingScans = allScans
    .filter((scan) => [scan?.activity, scan?.status, scan?.status_text, scan?.current_status]
      .some((value) => /^(pickup generated|pickup scheduled)$/i.test(String(value || '').trim())));
  const datedScans = matchingScans.map((scan) => {
    const rawDate = trackingFirstString(
      scan?.pickup_scheduled_date,
      scan?.pickup_date,
      scan?.pickup_generated_date,
      scan?.date,
      scan?.timestamp,
      scan?.activity_date,
      scan?.created_at,
      scan?.scheduled_date,
    );
    const date = parseShiprocketDateOnly(rawDate);
    const timestamp = parseShiprocketTimestamp(rawDate);
    return date ? { date, time: timestamp ? Date.parse(timestamp) : 0 } : null;
  }).filter(Boolean).sort((a, b) => b.time - a.time);
  return datedScans[0]?.date || null;
}

function isNoTrackingOrInvalidAwbError(error) {
  const detail = [error?.message, error?.payload?.message, error?.payload?.error, error?.payload?.errors]
    .map((value) => typeof value === 'string' ? value : value ? JSON.stringify(value) : '')
    .filter(Boolean).join(' ');
  return /no tracking|tracking (?:data )?(?:not found|unavailable|does not exist)|invalid\s+awb|awb.{0,40}(?:invalid|not found|cancelled|canceled)|(?:cancelled|canceled).{0,40}awb|awb.{0,40}not active/i.test(detail);
}

async function findShiprocketOrderIdForAwb(awb) {
  try {
    const supabase = requireServiceRole();
    const { data: shipment, error } = await supabase.from('order_shipments')
      .select('shiprocket_order_id, order_id')
      .eq('awb_code', awb)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (shipment?.shiprocket_order_id) return String(shipment.shiprocket_order_id).trim();
    if (shipment?.order_id) {
      const { data: order, error: orderError } = await supabase.from('orders')
        .select('shiprocket_order_id')
        .eq('id', shipment.order_id)
        .maybeSingle();
      if (orderError) throw orderError;
      if (order?.shiprocket_order_id) return String(order.shiprocket_order_id).trim();
    }
  } catch (error) {
    console.warn('[Shiprocket tracking] Could not resolve parent Shiprocket order for AWB:', error?.message || error);
  }
  return '';
}

/**
 * Fetch both Shiprocket's AWB tracking response and its parent order whenever
 * a Shiprocket order ID is known. The parent order is required because the AWB
 * endpoint can return a non-error "Tracking update received" response after a
 * dashboard Cancel Shipment action.
 */
export async function getShiprocketTrackingByAwb(awb, options = {}) {
  const normalizedAwb = String(awb ?? '').trim();
  const suppliedOrderId = String(
    options?.shiprocketOrderId
      || options?.shipment?.shiprocket_order_id
      || options?.order?.shiprocket_order_id
      || '',
  ).trim();

  let trackingResponse = {};
  let trackingError = null;
  if (normalizedAwb) {
    try {
      trackingResponse = await shiprocketRequest(`/courier/track/awb/${encodeURIComponent(normalizedAwb)}`, { method: 'GET' });
    } catch (error) {
      trackingError = error;
    }
  }

  const shiprocketOrderId = suppliedOrderId || (normalizedAwb ? await findShiprocketOrderIdForAwb(normalizedAwb) : '');
  let srOrder = null;
  let parentOrderError = null;
  if (shiprocketOrderId) {
    try {
      srOrder = await getShiprocketOrderDetails(shiprocketOrderId);
    } catch (error) {
      parentOrderError = error;
    }
  }

  if (trackingError && !isNoTrackingOrInvalidAwbError(trackingError)) {
    if (!srOrder) throw trackingError;
    console.warn('[Shiprocket tracking] AWB tracking request failed; parent order details were still retrieved:', trackingError?.message || trackingError);
  }
  if (parentOrderError) {
    if (!trackingResponse || !Object.keys(trackingResponse).length) throw parentOrderError;
    console.warn('[Shiprocket tracking] Parent-order status could not be refreshed:', parentOrderError?.message || parentOrderError);
  }
  if (!normalizedAwb && !srOrder) {
    throw parentOrderError || trackingError || new Error('A Shiprocket AWB or parent order ID is required to fetch live tracking.');
  }
  if (trackingError && !srOrder) throw trackingError;

  const rawTrackingData = trackingResponse?.tracking_data
    || trackingResponse?.data?.tracking_data
    || trackingResponse?.data?.data?.tracking_data
    || trackingResponse?.response?.tracking_data
    || trackingResponse?.tracking
    || trackingResponse?.data?.tracking
    || trackingResponse?.data?.data?.tracking
    || trackingResponse?.response?.tracking
    || trackingResponse;
  const srShipment = trackingResponse?.shipment
    || trackingResponse?.response?.shipment
    || trackingResponse?.response?.data?.shipment
    || trackingResponse?.data?.shipment
    || trackingResponse?.data?.data?.shipment
    || rawTrackingData?.shipment
    || getShiprocketShipmentFromSources(srOrder)
    || null;

  return {
    ...trackingResponse,
    tracking_data: rawTrackingData || {},
    srOrder,
    srShipment,
    srOrderId: shiprocketOrderId || '',
    trackingFetchError: trackingError?.message || '',
  };
}

export function extractShiprocketTrackingSnapshot(payload = {}) {
  const tracking = payload?.tracking_data || payload?.tracking
    || payload?.data?.tracking_data || payload?.data?.tracking
    || payload?.data?.data?.tracking_data || payload?.data?.data?.tracking
    || payload?.response?.tracking_data || payload?.response?.tracking || {};
  const shipment = payload?.srShipment || tracking?.shipment || payload?.shipment
    || payload?.data?.shipment || payload?.data?.data?.shipment || payload?.response?.shipment || {};
  const srOrder = payload?.srOrder || unwrapShiprocketOrder(payload?.shiprocket_order_response)
    || unwrapShiprocketOrder(payload?.data?.data) || unwrapShiprocketOrder(payload?.data) || {};
  const parentOrderStatus = trackingFirstString(srOrder?.status, srOrder?.order_status).toUpperCase();
  const parentOrderAwb = trackingFirstString(srOrder?.awb_code, srOrder?.awb, srOrder?.awb_number);
  const shipmentStatusText = trackingFirstString(shipment?.status, shipment?.current_status, shipment?.shipment_status_text);
  const trackRows = Array.isArray(tracking?.shipment_track) ? tracking.shipment_track
    : Array.isArray(payload?.shipment_track) ? payload.shipment_track
      : Array.isArray(tracking?.track) ? tracking.track
        : (tracking?.shipment_track && typeof tracking.shipment_track === 'object' ? [tracking.shipment_track] : []);
  const scans = getShiprocketScans(payload, tracking, shipment, srOrder);
  const normalizedScans = scans.map((scan, index) => {
    const timestamp = trackingFirstString(scan?.date, scan?.timestamp, scan?.activity_date, scan?.created_at);
    return {
      status: trackingFirstString(scan?.activity, scan?.status, scan?.status_text, scan?.current_status) || 'Tracking update',
      location: trackingFirstString(scan?.location, scan?.location_name, scan?.city, scan?.origin),
      timestamp: parseShiprocketTimestamp(timestamp) || timestamp || null,
      remarks: trackingFirstString(scan?.remarks, scan?.remark, scan?.message, scan?.status_description),
      sequence: index,
    };
  }).filter((scan) => scan.status || scan.location || scan.timestamp || scan.remarks);
  const sortedScans = sortAndDedupeShiprocketTrackingHistory(normalizedScans);
  const trackRow = trackRows[0] || {};
  const lastScan = sortedScans[0] || {};
  const status = trackingFirstString(
    payload?.tracking_status, payload?.current_status, payload?.status, payload?.shipment_status_text, payload?.status_text, payload?.awb_status,
    tracking?.tracking_status, tracking?.current_status, tracking?.status, tracking?.shipment_status_text, tracking?.track_status_text,
    trackRow?.current_status, trackRow?.status, trackRow?.activity, shipment?.tracking_status, shipment?.status, shipment?.current_status,
    srOrder?.tracking_status, srOrder?.current_status, srOrder?.status, srOrder?.order_status,
    payload?.data?.current_status, payload?.data?.status, payload?.data?.shipment_status_text,
    payload?.shipment_status, tracking?.shipment_status, tracking?.track_status,
  );
  const statusCode = Number(trackingFirstString(
    payload?.shipment_status_id, payload?.current_status_id, payload?.status_id,
    tracking?.shipment_status_id, tracking?.current_status_id,
    trackRow?.shipment_status_id, trackRow?.current_status_id, shipment?.status_id,
    payload?.data?.shipment_status_id, payload?.data?.current_status_id,
  )) || null;
  const rawShipmentStatusCode = trackingFirstString(
    payload?.shipment_status, payload?.data?.shipment_status,
    tracking?.shipment_status,
  );
  const shipmentStatusCode = /^\d+$/.test(rawShipmentStatusCode) ? Number(rawShipmentStatusCode) : null;
  const scanLocation = trackingFirstString(
    lastScan?.location, lastScan?.location_name, lastScan?.city, lastScan?.origin,
    payload?.location, tracking?.current_location, trackRow?.current_location,
    trackRow?.origin, trackRow?.destination, trackRow?.delivered_to,
  );
  const scanTimestamp = trackingFirstString(
    lastScan?.date, lastScan?.timestamp, lastScan?.activity_date,
    payload?.current_timestamp, payload?.current_status_date, payload?.timestamp,
    tracking?.current_timestamp, tracking?.current_status_date,
    trackRow?.current_status_date, trackRow?.delivered_date, trackRow?.pickup_date,
  );
  const awb = trackingFirstString(
    payload?.awb, payload?.awb_code, payload?.awb_number,
    tracking?.awb_code, tracking?.awb, shipment?.awb_code, shipment?.awb,
    srOrder?.awb_code, srOrder?.awb, srOrder?.awb_number,
    trackRow?.awb_code, payload?.data?.awb_code, payload?.data?.awb,
  );
  const courierName = trackingFirstString(payload?.courier_name, tracking?.courier_name, trackRow?.courier_name, shipment?.courier_name, srOrder?.courier_name);
  const shiprocketOrderId = trackingFirstString(
    payload?.sr_order_id, payload?.shiprocket_order_id, payload?.data?.sr_order_id,
    tracking?.sr_order_id, shipment?.order_id,
  );
  const shiprocketShipmentId = trackingFirstString(
    payload?.shipment_id, tracking?.shipment_id, shipment?.shipment_id,
    shipment?.id, payload?.data?.shipment_id,
  );
  const pickupScheduledDate = extractShiprocketPickupDate(
    payload,
    tracking,
    shipment,
    srOrder,
    { tracking_status: status, current_status: tracking?.current_status || payload?.current_status, scans },
  );
  const edd = parseShiprocketDateOnly(trackingFirstString(
    srOrder?.edd, srOrder?.etd, shipment?.edd, shipment?.etd,
    payload?.edd, payload?.etd, tracking?.edd, tracking?.etd,
  )) || null;
  const cancelledByShiprocket = /cancel/i.test(parentOrderStatus)
    || /cancel/i.test(shipmentStatusText)
    || /cancel/i.test(String(status || ''));
  const deliveryExecutiveName = trackingFirstString(
    payload?.delivery_executive_name, payload?.delivery_person_name, payload?.delivery_boy_name, payload?.rider_name,
    tracking?.delivery_executive_name, tracking?.delivery_person_name, tracking?.delivery_boy_name,
    trackRow?.delivery_executive_name, trackRow?.delivery_person_name, trackRow?.delivery_boy_name,
    lastScan?.delivery_executive_name, lastScan?.delivery_person_name, lastScan?.rider_name,
    payload?.delivery_boy?.name, tracking?.delivery_boy?.name, tracking?.delivery_executive?.name,
  );
  const deliveryExecutivePhone = trackingFirstString(
    payload?.delivery_executive_phone, payload?.delivery_person_phone, payload?.delivery_boy_phone, payload?.rider_phone,
    tracking?.delivery_executive_phone, tracking?.delivery_person_phone, tracking?.delivery_boy_phone,
    trackRow?.delivery_executive_phone, trackRow?.delivery_person_phone, trackRow?.delivery_boy_phone,
    lastScan?.delivery_executive_phone, lastScan?.delivery_person_phone, lastScan?.rider_phone,
    payload?.delivery_boy?.phone, tracking?.delivery_boy?.phone, tracking?.delivery_executive?.phone,
  );
  const reason = trackingFirstString(
    payload?.reason, payload?.remarks, payload?.message, payload?.status_description,
    tracking?.reason, tracking?.remarks, tracking?.message,
    lastScan?.reason, lastScan?.remarks, lastScan?.message, lastScan?.activity,
  );
  const trackingHistory = sortedScans;

  return {
    status, statusCode, shipmentStatusCode, scanLocation, scanTimestamp, awb, courierName,
    shiprocketOrderId: shiprocketOrderId || String(payload?.srOrderId || ''),
    shiprocketShipmentId, pickupScheduledDate, edd,
    parentOrderStatus, parentOrderAwb, shipmentStatusText, cancelledByShiprocket,
    deliveryExecutiveName, deliveryExecutivePhone, reason, trackingHistory, raw: payload,
  };
}

function shiprocketEventKind(status, statusCode = null, shipmentStatusCode = null) {
  const value = String(status || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (/cancel/.test(value)) return 'cancelled';
  if ([8, 45].includes(Number(shipmentStatusCode))) return 'cancelled';
  if (/pickup exception|pickup failed|pickup error|pickup rescheduled|shipment not ready|not ready for pickup|pickup failure/.test(value)) return 'pickup_failed';
  if (/delivered|delivery complete|successfully delivered/.test(value)) return 'delivered';
  if (/out for delivery|out for deliver|\bofd\b/.test(value)) return 'out_for_delivery';
  if (/in transit|in-transit|reached.*hub|departed.*hub|arrived.*hub|shipment.*transit/.test(value)) return 'in_transit';
  if (/picked up|pickup done|picked-up|shipment picked|shipped/.test(value)) return 'picked_up';

  // Shiprocket shipment-status IDs: 7 Delivered, 8 Cancelled, 13 Pickup Error,
  // 15 Pickup Rescheduled, 17 OFD, 18 In Transit, 20 Pickup Exception,
  // 6 Shipped, 42 Picked Up, and 45 Cancelled Before Dispatched.
  const code = Number(statusCode);
  if ([13, 15, 20].includes(code)) return 'pickup_failed';
  if ([8, 45].includes(code)) return 'cancelled';
  if (code === 7) return 'delivered';
  if (code === 17) return 'out_for_delivery';
  if (code === 18) return 'in_transit';
  if ([6, 42].includes(code)) return 'picked_up';
  return 'other';
}

function normalizeShiprocketHistoryTimestamp(value) {
  const raw = String(value || '').trim();
  if (!raw) return { value: '', milliseconds: Number.NEGATIVE_INFINITY };
  const parsed = parseShiprocketTimestamp(raw);
  if (parsed) return { value: parsed, milliseconds: Date.parse(parsed) };
  const milliseconds = Date.parse(raw);
  return Number.isFinite(milliseconds)
    ? { value: new Date(milliseconds).toISOString(), milliseconds }
    : { value: raw.replace(/\s+/g, ' ').toLowerCase(), milliseconds: Number.NEGATIVE_INFINITY };
}

function sortAndDedupeShiprocketTrackingHistory(history) {
  const unique = new Map();
  for (const scan of Array.isArray(history) ? history : []) {
    if (!scan || typeof scan !== 'object') continue;
    const status = trackingFirstString(scan.status, scan.activity, scan.status_text, scan.current_status);
    const location = trackingFirstString(scan.location, scan.location_name, scan.city, scan.origin);
    const rawTimestamp = trackingFirstString(scan.timestamp, scan.date, scan.activity_date, scan.created_at);
    const normalizedTimestamp = normalizeShiprocketHistoryTimestamp(rawTimestamp);
    const key = [status.toLowerCase().replace(/\s+/g, ' ').trim(), location.toLowerCase().replace(/\s+/g, ' ').trim(), normalizedTimestamp.value].join('|');
    if (unique.has(key)) continue;
    unique.set(key, {
      ...scan,
      status: status || 'Tracking update',
      location,
      timestamp: normalizedTimestamp.value || null,
      _sortTimestamp: normalizedTimestamp.milliseconds,
    });
  }
  return [...unique.values()]
    .sort((a, b) => {
      const difference = b._sortTimestamp - a._sortTimestamp;
      if (difference) return difference;
      return Number(b.sequence ?? -1) - Number(a.sequence ?? -1);
    })
    .slice(0, 100)
    .map(({ _sortTimestamp, ...scan }) => scan);
}

function appendShiprocketTrackingHistory(existingHistory, incomingHistory, rawStatus, location, timestamp, reason) {
  const entry = {
    status: rawStatus || 'Tracking update received',
    location: location || '',
    timestamp: timestamp || new Date().toISOString(),
    remarks: reason || '',
  };
  return sortAndDedupeShiprocketTrackingHistory([
    ...(Array.isArray(existingHistory) ? existingHistory : []),
    ...(Array.isArray(incomingHistory) ? incomingHistory : []),
    entry,
  ]);
}

export async function applyShiprocketTrackingUpdate(supabase, shipment, payload) {
  if (!shipment?.order_id) throw new Error('A matched Artiste order is required to apply Shiprocket tracking.');
  const snapshot = extractShiprocketTrackingSnapshot(payload);
  const parentNewWithoutPreviousAwb = snapshot.parentOrderStatus === 'NEW'
    && !snapshot.parentOrderAwb
    && Boolean(String(shipment.awb_code || '').trim());
  const kind = snapshot.cancelledByShiprocket || parentNewWithoutPreviousAwb
    ? 'cancelled'
    : shiprocketEventKind(snapshot.status, snapshot.statusCode, snapshot.shipmentStatusCode);
  const now = new Date().toISOString();
  const parsedScanAt = parseShiprocketTimestamp(snapshot.scanTimestamp);
  const scanAt = parsedScanAt || now;
  const latestScanLocation = snapshot.scanLocation || null;
  const statusLabels = { 6: 'Shipped', 7: 'Delivered', 8: 'Cancelled', 13: 'Pickup Error', 15: 'Pickup Rescheduled', 17: 'Out for Delivery', 18: 'In Transit', 20: 'Pickup Exception', 42: 'Picked Up', 45: 'Cancelled Before Dispatched' };
  const rawStatus = (snapshot.status && !/^\d+$/.test(String(snapshot.status)))
    ? snapshot.status
    : (statusLabels[Number(snapshot.statusCode)] || (kind === 'cancelled' ? 'Cancelled' : 'Tracking update received'));
  const history = appendShiprocketTrackingHistory(
    shipment.tracking_history,
    snapshot.trackingHistory,
    rawStatus,
    latestScanLocation,
    scanAt,
    snapshot.reason,
  );
  const shipmentPatch = {
    tracking_status: rawStatus,
    tracking_history: history,
    latest_scan_location: latestScanLocation,
    latest_scan_at: scanAt,
    pickup_scheduled_date: snapshot.pickupScheduledDate || null,
    edd: snapshot.edd || null,
    updated_at: now,
  };
  const orderPatch = {
    tracking_status: rawStatus,
    tracking_history: history,
    latest_scan_location: latestScanLocation,
    latest_scan_at: scanAt,
    pickup_scheduled_date: snapshot.pickupScheduledDate || null,
    edd: snapshot.edd || null,
    shipment_status: rawStatus,
  };
  if (snapshot.awb) {
    shipmentPatch.awb_code = snapshot.awb;
    orderPatch.awb_code = snapshot.awb;
    orderPatch.shiprocket_awb_code = snapshot.awb;
  }
  const courierName = snapshot.courierName || shipment.courier_name || '';
  if (courierName) {
    shipmentPatch.courier_name = courierName;
    orderPatch.courier_name = courierName;
  }
  if (snapshot.deliveryExecutiveName) {
    shipmentPatch.delivery_executive_name = snapshot.deliveryExecutiveName;
    orderPatch.delivery_executive_name = snapshot.deliveryExecutiveName;
  }
  if (snapshot.deliveryExecutivePhone) {
    shipmentPatch.delivery_executive_phone = snapshot.deliveryExecutivePhone;
    orderPatch.delivery_executive_phone = snapshot.deliveryExecutivePhone;
  }

  let fulfillmentStatus = shipment.fulfillment_status || 'pickup_scheduled';
  let dispatchNote = null;

  if (kind === 'pickup_failed') {
    fulfillmentStatus = shipment.fulfillment_status || 'pickup_scheduled';
    const reason = snapshot.reason || rawStatus;
    dispatchNote = `Pickup update from Shiprocket: ${reason}`;
    Object.assign(shipmentPatch, {
      shipment_status: rawStatus,
      shipment_note: dispatchNote,
      dispatch_note: dispatchNote,
      fulfillment_status: fulfillmentStatus,
    });
    Object.assign(orderPatch, {
      fulfillment_status: fulfillmentStatus,
      dispatch_note: dispatchNote,
      shipment_status: rawStatus,
    });
  } else if (kind === 'cancelled') {
    fulfillmentStatus = 'awaiting_packing';
    const cancellationTrackingStatus = 'Shipment cancelled in Shiprocket — ready to reschedule';
    dispatchNote = 'Previous shipment cancelled in Shiprocket — choose a new pickup date below to reschedule.';
    Object.assign(shipmentPatch, {
      awb_code: null,
      shipping_label_url: null,
      packed_at: null,
      pickup_requested_at: null,
      pickup_scheduled_date: null,
      edd: null,
      pickup_operation_status: 'pending',
      fulfillment_status: 'awaiting_packing',
      tracking_status: cancellationTrackingStatus,
      shipment_status: 'Shipment cancelled in Shiprocket',
      shipment_note: dispatchNote,
      dispatch_note: dispatchNote,
      last_fulfillment_error: null,
    });
    Object.assign(orderPatch, {
      awb_code: null,
      shiprocket_awb_code: null,
      shipping_label_url: null,
      packed_at: null,
      pickup_scheduled_date: null,
      edd: null,
      fulfillment_status: 'awaiting_packing',
      tracking_status: cancellationTrackingStatus,
      dispatch_note: dispatchNote,
      shipment_status: 'Shipment cancelled in Shiprocket',
    });
  } else if (kind === 'picked_up') {
    fulfillmentStatus = 'shipped';
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, shipment_status: rawStatus, shipment_note: null, dispatch_note: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, dispatch_note: null, shipment_status: rawStatus });
  } else if (kind === 'in_transit') {
    fulfillmentStatus = 'in_transit';
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, shipment_status: rawStatus, shipment_note: null, dispatch_note: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, dispatch_note: null, shipment_status: rawStatus });
  } else if (kind === 'out_for_delivery') {
    fulfillmentStatus = 'shipped';
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, shipment_status: rawStatus, shipment_note: null, dispatch_note: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, dispatch_note: null, shipment_status: rawStatus });
  } else if (kind === 'delivered') {
    fulfillmentStatus = 'delivered';
    const deliveredAt = parsedScanAt || now;
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, shipment_status: 'Delivered', delivered_at: deliveredAt, shipment_note: null, dispatch_note: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, delivered_at: deliveredAt, dispatch_note: null, shipment_status: 'Delivered' });
  } else {
    shipmentPatch.shipment_status = rawStatus;
    orderPatch.shipment_status = rawStatus;
    orderPatch.fulfillment_status = shipment.fulfillment_status || undefined;
  }

  if (shipment.id) {
    const { error: shipmentError } = await supabase.from('order_shipments').update(shipmentPatch).eq('id', shipment.id).eq('order_id', shipment.order_id);
    if (shipmentError) throw shipmentError;
  }
  const cleanOrderPatch = Object.fromEntries(Object.entries(orderPatch).filter(([, value]) => value !== undefined));
  const { error: orderError } = await supabase.from('orders').update(cleanOrderPatch).eq('id', shipment.order_id);
  if (orderError) throw orderError;

  if (kind === 'delivered' && shipment.id) {
    const { data: marked, error: payoutError } = await supabase.rpc('artiste_mark_shipment_delivered', {
      p_shipment_id: shipment.id,
      p_delivered_at: orderPatch.delivered_at,
    });
    if (payoutError) throw payoutError;
    if (marked !== true) throw new Error('The existing delivery/payout timer function did not confirm the delivered shipment.');
  }

  return {
    ok: true,
    shipment_id: shipment.id || null,
    order_id: shipment.order_id,
    event: kind,
    tracking_status: kind === 'cancelled' ? 'Shipment cancelled in Shiprocket — ready to reschedule' : rawStatus,
    fulfillment_status: fulfillmentStatus,
    dispatch_note: dispatchNote,
    awb_code: kind === 'cancelled' ? null : (snapshot.awb || shipment.awb_code || null),
    courier_name: courierName || null,
    pickup_scheduled_date: kind === 'cancelled' ? null : (snapshot.pickupScheduledDate || null),
    edd: kind === 'cancelled' ? null : (snapshot.edd || null),
    shipping_label_url: kind === 'cancelled' ? null : (shipment.shipping_label_url || null),
    latest_scan_location: latestScanLocation,
    latest_scan_at: scanAt,
    tracking_history: history,
    delivery_executive_name: snapshot.deliveryExecutiveName || shipment.delivery_executive_name || null,
    delivery_executive_phone: snapshot.deliveryExecutivePhone || shipment.delivery_executive_phone || null,
    delivered_at: kind === 'delivered' ? orderPatch.delivered_at : (shipment.delivered_at || null),
  };
}
