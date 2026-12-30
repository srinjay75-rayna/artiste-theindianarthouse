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

  const isPhotoStop = String(partner?.type || '').toLowerCase() === 'photo_stop';
  const configuredPickupLocation = isPhotoStop ? 'PhotoStop' : String(partner?.shiprocketPickupLocation || '').trim();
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
  const configuredFallback = isPhotoStop
    ? 'PhotoStop'
    : (String(process.env.SHIPROCKET_PICKUP_LOCATION || configuredPickupLocation || 'Primary').trim() || 'Primary');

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
    const matchingDesired = existingLocations.find((location) => shiprocketPickupNickname(location) === desiredPickupLocation && (!isPhotoStop || shiprocketPickupPincode(location) === (pincode || '560095')));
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
    if (isPhotoStop) {
      const bengaluruFallback = fallbackLocations.find((location) => shiprocketPickupPincode(location) === (pincode || '560095'));
      if (bengaluruFallback) {
        return { pickupLocation: shiprocketPickupNickname(bengaluruFallback), registered: true, fallbackUsed: false, pickupAddressNote: addressNote };
      }
      throw new Error('PhotoStop pickup location could not be registered in Shiprocket and no existing Bengaluru PIN 560095 pickup location was found. Verify the PhotoStop phone, email and Host Vault address details before dispatch.');
    }
    const fallbackEntry = fallbackLocations.find((location) => shiprocketPickupNickname(location) === configuredFallback)
      || fallbackLocations.find((location) => shiprocketPickupNickname(location).toLowerCase() === 'primary')
      || fallbackLocations[0]
      || registeredFallback;
    const fallbackNickname = shiprocketPickupNickname(fallbackEntry) || configuredFallback || 'Primary';

    return { pickupLocation: fallbackNickname, registered: Boolean(fallbackEntry), fallbackUsed: true, pickupAddressNote: addressNote };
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

/**
 * Courier-only Fine-Art Photography parcel envelope. This does not alter
 * photography pricing, edition sizing, or Painter packing rules.
 */
export function calculatePhotographyParcelDimensions({ widthIn, heightIn, presentationFormat = 'only_print', grade = 1, basePackage = {} } = {}) {
  const width = Number(widthIn);
  const height = Number(heightIn);
  const gradeNumber = Number(grade);
  if (gradeNumber >= 5 || !Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) {
    return { length_cm: Number(basePackage.length_cm || 0), breadth_cm: Number(basePackage.breadth_cm || 0), height_cm: Number(basePackage.height_cm || 0) };
  }
  const longSideCm = Math.max(width, height) * 2.54;
  const shortSideCm = Math.min(width, height) * 2.54;
  if (String(presentationFormat || 'only_print').trim().toLowerCase() === 'only_print') {
    return { length_cm: Math.ceil(longSideCm + 6), breadth_cm: Math.ceil(shortSideCm + 6), height_cm: 3 };
  }
  return { length_cm: Math.ceil(longSideCm + 8), breadth_cm: Math.ceil(shortSideCm + 8), height_cm: 8 };
}

export function aggregatePackage(paintings) {
  if (!Array.isArray(paintings) || !paintings.length) throw new Error('Add at least one available artwork to your cart.');
  // Shiprocket accepts one L × B × H package for each grouped pickup. Sum the
  // measured/estimated gross weights, and build a conservative stacked-carton
  // envelope from each item's actual outer parcel dimensions. Taking the max
  // on all three axes would understate the thickness of multiple cartons. Keep
  // two decimal places because Shiprocket accepts floating-point cm dimensions.
  const weight = paintings.reduce((sum, item) => {
    const raw = item.weight_kg;
    const parsed = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
    return sum + (Number.isFinite(parsed) && parsed > 0 ? parsed : 0.5);
  }, 0);
  const cartonSides = paintings.map((item) => {
    const sides = [item.length_cm, item.breadth_cm, item.height_cm].map(Number);
    if (sides.some((value) => !Number.isFinite(value) || value <= 0)) {
      throw new Error('A valid packed parcel length, breadth and height is missing from one of the artworks.');
    }
    // A rectangular carton can be oriented with its longest two sides forming
    // the base and its shortest side as the stack thickness.
    return sides.sort((a, b) => b - a);
  });
  const box = {
    length_cm: Number(Math.max(...cartonSides.map((sides) => sides[0])).toFixed(2)),
    breadth_cm: Number(Math.max(...cartonSides.map((sides) => sides[1])).toFixed(2)),
    height_cm: Number(cartonSides.reduce((sum, sides) => sum + sides[2], 0).toFixed(2)),
  };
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

function compareCourierRates(a, b) {
  return a.rate - b.rate || (Number(b.rating) || 0) - (Number(a.rating) || 0)
    || a.courier_name.localeCompare(b.courier_name);
}

export async function getRatesForGroup(group, deliveryPincode) {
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
    if (!existing || compareCourierRates(entry, existing) < 0) byCourierId.set(courierId, entry);
  }
  return [...byCourierId.values()].sort(compareCourierRates);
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

    couriers.sort((a, b) => (a.delivery_mode === 'studio_pickup' ? 1 : 0) - (b.delivery_mode === 'studio_pickup' ? 1 : 0) || compareCourierRates(a, b));
    return {
      groupKey: group.groupKey,
      artistName: group.print_lab_managed ? 'Fine-Art Photography' : group.artist_name,
      dispatchType: group.print_lab_managed ? 'photography' : 'artist',
      dispatchHub: group.print_lab_managed
        ? [group.pickupLocation, group.pickupCity].filter(Boolean).join(', ')
        : 'Artist Studio',
      pickupPincode: group.pickupPincode,
      itemCount: group.items.length,
      package: group.package,
      shippingZone: 'shiprocket',
      couriers,
    };
  }));
}

/** Re-quote an existing courier shipment and return the genuine lowest-rate serviceable option. */
export async function getExportFreightRate(parcel, destination, works) {
  if (!/^\d{6}$/.test(String(parcel.pickupPincode)) || !Number.isInteger(parcel.courierId) || parcel.courierId <= 0) {
    throw new Error('A registered pickup PIN and the insured international courier ID are required.');
  }
  const query = new URLSearchParams({ from: 'external_calculator', currency: 'INR', cod: '0',
    pickup_postcode: parcel.pickupPincode, delivery_country: destination.country, delivery_postcode: destination.postalCode,
    weight: String(parcel.weightKg), length: String(parcel.lengthCm), breadth: String(parcel.breadthCm), height: String(parcel.heightCm),
    hsn_codes: works.map(work => work.customsClassification).join(','),
    order_values: works.map(work => work.exportValue).join(',') });
  const result = await shiprocketRequest('/international/courier/serviceability?' + query, { method: 'GET' });
  const service = result?.data?.available_courier_companies?.find(row =>
    Number(row.courier_company_id) === parcel.courierId && !Number(row.blocked));
  const rate = Number(service?.rate?.total ?? service?.rate?.rate ?? service?.rate);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('Shiprocket could not confirm this export service for the measured parcel.');
  return rate;
}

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
  const fallbackDate = getShiprocketPickupDate(notBeforeAt);
  const requestedDate = String(scheduledDate || '').trim();
  const pickupDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : fallbackDate;
  const parsedPickupDate = new Date(`${pickupDate}T00:00:00Z`);
  if (!Number.isFinite(parsedPickupDate.getTime()) || parsedPickupDate.toISOString().slice(0, 10) !== pickupDate) {
    throw new Error('The selected pickup date is not a valid calendar date.');
  }
  const todayInIndia = getShiprocketPickupDate(new Date().toISOString());
  if (pickupDate < todayInIndia) {
    throw new Error(`The selected pickup date (${pickupDate} IST) has elapsed. Choose today or a later available date.`);
  }
  if (paidAt) {
    const paid = new Date(paidAt);
    const now = new Date();
    // For a same-day selection, Shiprocket allocates its pickup slot after the
    // request is received; treating 10:00 IST as the pickup instant would
    // incorrectly reject the Today option for orders paid later in the morning.
    const pickupAt = pickupDate === todayInIndia
      ? new Date(now.getTime() + 60 * 60 * 1000)
      : new Date(`${pickupDate}T10:00:00+05:30`);
    if (!Number.isFinite(paid.getTime()) || pickupAt.getTime() <= paid.getTime() || pickupAt.getTime() - paid.getTime() > 72 * 60 * 60 * 1000) {
      throw new Error(`The selected pickup date ${pickupDate} does not fall within 72 hours of payment confirmation.`);
    }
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


function trackingFirstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function parseShiprocketTimestamp(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;

  // Shiprocket scan timestamps without a zone are already IST. Interpret them
  // as +05:30 before converting to UTC for storage.
  const isoWithoutZone = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)$/);
  if (isoWithoutZone) {
    const parsedIst = new Date(`${isoWithoutZone[1]}T${isoWithoutZone[2]}+05:30`);
    return Number.isFinite(parsedIst.getTime()) ? parsedIst.toISOString() : null;
  }

  // A date-only Shiprocket value is a calendar day in India, not a UTC date.
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const parsedDate = new Date(`${raw}T00:00:00+05:30`);
    return Number.isFinite(parsedDate.getTime()) ? parsedDate.toISOString() : null;
  }

  // Shiprocket may send DD MM YYYY or human-readable "18 Dec 2026, 01:56:23 am".
  const numericDate = raw.match(/^(\d{1,2})[\s/-](\d{1,2})[\s/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  const namedDate = raw.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})(?:[, ]+?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i);
  if (numericDate || namedDate) {
    let day, month, year, hour = '00', minute = '00', second = '00';
    if (numericDate) {
      [, day, month, year, hour = '00', minute = '00', second = '00'] = numericDate;
    } else {
      [, day, month, year, hour = '00', minute = '00', second = '00'] = namedDate;
      const monthIndex = new Date(`${month} 1, 2000`).getMonth();
      if (!Number.isInteger(monthIndex) || Number.isNaN(monthIndex)) return null;
      month = String(monthIndex + 1);
      const meridiem = namedDate[7];
      if (meridiem) {
        let numericHour = Number(hour) % 12;
        if (meridiem.toLowerCase() === 'pm') numericHour += 12;
        hour = String(numericHour);
      }
    }
    const parsed = new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${minute}:${second}+05:30`);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
  }

  const direct = Date.parse(raw);
  return Number.isFinite(direct) ? new Date(direct).toISOString() : null;
}

function parseShiprocketDateOnly(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
  const parsed = parseShiprocketTimestamp(raw);
  if (!parsed) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(parsed));
  const date = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return date.year && date.month && date.day ? `${date.year}-${date.month}-${date.day}` : null;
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

function shiprocketOrderFromShowResponse(response) {
  const candidates = [response?.data?.data, response?.data, response?.order, response]
    .filter((value) => value && typeof value === 'object' && !Array.isArray(value));
  return candidates.find((value) => Array.isArray(value.shipments)
    || (value.shipments && typeof value.shipments === 'object')
    || ['status', 'order_status', 'awb_code', 'awb'].some((key) => Object.prototype.hasOwnProperty.call(value, key)))
    || candidates[0]
    || null;
}

function normalizeShiprocketShipments(srOrder) {
  if (Array.isArray(srOrder?.shipments)) return srOrder.shipments.filter((row) => row && typeof row === 'object');
  return srOrder?.shipments && typeof srOrder.shipments === 'object' ? [srOrder.shipments] : [];
}

function isCancelledShiprocketShipment(shipment) {
  const status = String(shipment?.status || shipment?.shipment_status_text || shipment?.current_status || '').toUpperCase();
  const statusCode = Number(shipment?.status_code || shipment?.shipment_status);
  return status.includes('CANCEL') || [6, 7, 8].includes(statusCode);
}

function shiprocketShipmentAwb(shipment) {
  return trackingFirstString(shipment?.awb, shipment?.awb_code, shipment?.awb_number);
}

function selectShiprocketShipments(srOrder) {
  const allShipments = normalizeShiprocketShipments(srOrder);
  const reverse = [...allShipments].reverse();
  const activeShipment = reverse.find((row) => !isCancelledShiprocketShipment(row) && Boolean(shiprocketShipmentAwb(row))) || null;
  const latestNonCancelledShipment = reverse.find((row) => !isCancelledShiprocketShipment(row)) || null;
  const allShipmentsCancelled = allShipments.length > 0 && allShipments.every(isCancelledShiprocketShipment);
  return { allShipments, activeShipment, latestNonCancelledShipment, allShipmentsCancelled };
}

function parentTrackingEnvelope({ trackingPayload = null, orderResponse = null, srOrder = null, allShipments = [], activeShipment = null, latestNonCancelledShipment = null, allShipmentsCancelled = false, parentLookupSucceeded = false } = {}) {
  const activeAwb = shiprocketShipmentAwb(activeShipment);
  const rawTrackingStatus = trackingFirstString(
    trackingPayload?.current_status, trackingPayload?.status,
    trackingPayload?.tracking_data?.current_status, trackingPayload?.tracking_data?.status,
  );
  const parentStatus = trackingFirstString(
    activeShipment?.status, activeShipment?.shipment_status_text, activeShipment?.current_status,
    latestNonCancelledShipment?.status, srOrder?.status, srOrder?.order_status,
  );
  const parentShipmentIsNotCancelled = Boolean(activeShipment || latestNonCancelledShipment);
  const usableTrackingStatus = rawTrackingStatus && !/^\d+$/.test(rawTrackingStatus) && !/^tracking update received$/i.test(rawTrackingStatus)
    ? rawTrackingStatus
    : '';
  const status = parentShipmentIsNotCancelled && /cancel/i.test(rawTrackingStatus)
    ? parentStatus || 'Pickup Scheduled'
    : usableTrackingStatus || parentStatus;
  const trackingAwb = trackingFirstString(trackingPayload?.awb, trackingPayload?.awb_code, trackingPayload?.tracking_data?.awb_code);
  const useTrackingFromActive = !activeAwb || activeAwb === trackingAwb || !trackingAwb;
  const source = useTrackingFromActive ? (trackingPayload || {}) : {};
  return {
    ...source,
    srOrder: srOrder || null,
    srOrderResponse: orderResponse || null,
    srShipment: activeShipment || latestNonCancelledShipment || null,
    activeShipment: activeShipment || null,
    allShipments,
    latestNonCancelledShipment: latestNonCancelledShipment || null,
    allShipmentsCancelled: Boolean(allShipmentsCancelled),
    parentHasShipments: allShipments.length > 0,
    parentHasNonCancelledShipment: allShipments.length > 0 && allShipments.some((row) => !isCancelledShiprocketShipment(row)),
    parentLookupSucceeded: Boolean(parentLookupSucceeded),
    current_status: status || '',
    status: status || '',
    awb: activeAwb || (useTrackingFromActive ? trackingAwb : ''),
    awb_code: activeAwb || (useTrackingFromActive ? trackingAwb : ''),
    shipment_id: trackingFirstString(activeShipment?.id, activeShipment?.shipment_id, latestNonCancelledShipment?.id, trackingPayload?.shipment_id),
    sr_order_id: trackingFirstString(srOrder?.id, srOrder?.order_id, trackingPayload?.sr_order_id),
    courier_name: trackingFirstString(activeShipment?.courier, activeShipment?.courier_name, latestNonCancelledShipment?.courier, latestNonCancelledShipment?.courier_name, trackingPayload?.courier_name),
  };
}

/**
 * Read the AWB tracking endpoint and the parent order. The parent order is
 * authoritative for shipment selection because Shiprocket retains cancelled
 * shipment attempts in `shipments` and appends the current shipment later.
 */
export async function getShiprocketTrackingByAwb(awb, options = {}) {
  const normalizedAwb = String(awb ?? '').trim();
  let suppliedOrderId = String(options?.shiprocketOrderId || options?.shipment?.shiprocket_order_id || '').trim();
  if (!suppliedOrderId && normalizedAwb) suppliedOrderId = await findShiprocketOrderIdForAwb(normalizedAwb);
  if (!normalizedAwb && !suppliedOrderId) {
    throw new Error('A valid AWB code or Shiprocket order ID is required to fetch tracking.');
  }

  let trackingPayload = null;
  let trackingError = null;
  if (normalizedAwb) {
    try {
      trackingPayload = await shiprocketRequest(`/courier/track/awb/${encodeURIComponent(normalizedAwb)}`, { method: 'GET' });
    } catch (error) {
      trackingError = error;
    }
  }

  let orderResponse = null;
  let srOrder = null;
  let selection = { allShipments: [], activeShipment: null, latestNonCancelledShipment: null, allShipmentsCancelled: false };
  let parentLookupSucceeded = false;
  if (suppliedOrderId) {
    try {
      orderResponse = await shiprocketRequest(`/orders/show/${encodeURIComponent(suppliedOrderId)}`, { method: 'GET' });
      srOrder = shiprocketOrderFromShowResponse(orderResponse);
      selection = selectShiprocketShipments(srOrder);
      parentLookupSucceeded = Boolean(srOrder);
    } catch (error) {
      console.warn('[Shiprocket tracking] Parent orders/show lookup failed; retaining the AWB response if available:', error?.message || error);
    }
  }

  const activeAwb = shiprocketShipmentAwb(selection.activeShipment);
  if (activeAwb && (activeAwb !== normalizedAwb || !trackingPayload)) {
    try {
      trackingPayload = await shiprocketRequest(`/courier/track/awb/${encodeURIComponent(activeAwb)}`, { method: 'GET' });
      trackingError = null;
    } catch (error) {
      // The parent order still proves which shipment is active. A temporarily
      // unavailable tracking endpoint must never cause the old AWB to win.
      trackingPayload = activeAwb === normalizedAwb ? trackingPayload : null;
      trackingError = error;
      console.warn('[Shiprocket tracking] Active shipment AWB lookup failed; using parent shipment details:', error?.message || error);
    }
  }

  if (selection.allShipmentsCancelled) {
    return parentTrackingEnvelope({
      trackingPayload, orderResponse, srOrder,
      ...selection, parentLookupSucceeded,
      allShipmentsCancelled: true,
    });
  }

  if (trackingPayload || parentLookupSucceeded) {
    return parentTrackingEnvelope({
      trackingPayload, orderResponse, srOrder,
      ...selection, parentLookupSucceeded,
    });
  }

  if (trackingError) throw trackingError;
  throw new Error('Shiprocket did not return tracking data or a parent order record for this shipment.');
}

function normalizeShiprocketHistoryTimestamp(value, fallback = new Date().toISOString()) {
  const raw = trackingFirstString(value);
  if (!raw) return fallback;
  return parseShiprocketTimestamp(raw) || fallback;
}

function shiprocketArray(value) {
  if (Array.isArray(value)) return value.filter((row) => row && typeof row === 'object');
  return value && typeof value === 'object' ? [value] : [];
}

function shiprocketActivityRows(sources) {
  const rows = [];
  const keys = ['shipment_track_activities', 'tracking_history', 'trackingHistory', 'scans', 'activities', 'status_history', 'shipment_status_history', 'tracking_activities'];
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    for (const key of keys) rows.push(...shiprocketArray(source[key]));
    for (const nestedKey of ['tracking_data', 'tracking', 'data']) {
      const nested = source[nestedKey];
      if (nested && typeof nested === 'object') {
        for (const key of keys) rows.push(...shiprocketArray(nested[key]));
      }
    }
  }
  return rows;
}

function shiprocketTrackRows(sources) {
  const rows = [];
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    rows.push(...shiprocketArray(source.shipment_track), ...shiprocketArray(source.track));
    for (const key of ['tracking_data', 'tracking']) {
      const nested = source[key];
      if (nested && typeof nested === 'object') rows.push(...shiprocketArray(nested.shipment_track), ...shiprocketArray(nested.track));
    }
  }
  return rows;
}

function pushShiprocketMilestone(target, status, timestamp, location = '', remarks = '', shipmentAttempt = 'current') {
  const label = trackingFirstString(status);
  const rawDate = trackingFirstString(timestamp);
  if (!label || !rawDate) return;
  const normalized = normalizeShiprocketHistoryTimestamp(rawDate, '');
  if (!normalized) return;
  target.push({
    status: label,
    location: trackingFirstString(location),
    timestamp: normalized,
    remarks: trackingFirstString(remarks),
    ...(shipmentAttempt === 'previous' ? { shipment_attempt: 'previous' } : {}),
  });
}

function buildShiprocketMilestones(srOrder, allShipments, activeShipment) {
  const events = [];
  const orderCreatedAt = trackingFirstString(srOrder?.created_at, srOrder?.created_on, srOrder?.order_created_at, srOrder?.order_date);
  pushShiprocketMilestone(events, 'Order Created', orderCreatedAt, srOrder?.pickup_city || srOrder?.channel_name || 'Shiprocket');

  const activeAwb = shiprocketShipmentAwb(activeShipment);
  for (const shipment of allShipments) {
    const isPrevious = Boolean(activeAwb) && String(shiprocketShipmentAwb(shipment) || shipment?.id || shipment?.shipment_id) !== String(activeAwb || activeShipment?.id || activeShipment?.shipment_id);
    const attempt = isPrevious ? 'previous' : 'current';
    const status = trackingFirstString(shipment?.current_status, shipment?.status, shipment?.shipment_status_text);
    // Only event-specific dates belong in the courier timeline. `updated_at`,
    // `updated_on` and `last_update_date` describe the Shiprocket record/order
    // refresh and can change on every API read; using them fabricates a new
    // Out For Pickup event on every manual sync.
    const statusAt = trackingFirstString(
      shipment?.status_updated_at,
      shipment?.current_status_date,
      shipment?.cancelled_at,
      shipment?.canceled_at,
    );

    const fieldMilestones = [
      ['Label Generated', ['label_generated_at', 'label_generated_date', 'label_created_at', 'label_created_on', 'label_created_date', 'label_date']],
      ['Pickup Generated', ['pickup_generated_at', 'pickup_generated_date']],
      ['Pickup Scheduled', ['pickup_scheduled_at', 'pickup_scheduled_date', 'pickup_date']],
      ['Out For Pickup', ['out_for_pickup_at', 'out_for_pickup_date']],
      ['Picked Up', ['picked_up_at', 'picked_up_date', 'pickup_completed_at']],
      ['In Transit', ['in_transit_at', 'in_transit_date']],
      ['Out For Delivery', ['out_for_delivery_at', 'out_for_delivery_date', 'ofd_at']],
      ['Delivered', ['delivered_at', 'delivered_date', 'delivery_date']],
      ['Pickup Exception', ['pickup_exception_at', 'pickup_exception_date']],
      ['Pickup Rescheduled', ['pickup_rescheduled_at', 'pickup_rescheduled_date', 'next_pickup_date']],
    ];
    for (const [label, fields] of fieldMilestones) {
      const date = trackingFirstString(...fields.map((field) => shipment?.[field]));
      if (date) pushShiprocketMilestone(events, label, date, shipment?.current_location || shipment?.pickup_city, shipment?.remarks || shipment?.reason, attempt);
    }

    if (status && statusAt) pushShiprocketMilestone(events, status, statusAt, shipment?.current_location || shipment?.location, shipment?.remarks || shipment?.reason, attempt);

    const shipmentSources = [shipment, shipment?.tracking_data, shipment?.tracking];
    for (const activity of shiprocketActivityRows(shipmentSources)) {
      pushShiprocketMilestone(
        events,
        trackingFirstString(activity?.activity, activity?.status, activity?.status_text, activity?.current_status) || 'Tracking update',
        trackingFirstString(activity?.date, activity?.timestamp, activity?.activity_date, activity?.created_at),
        trackingFirstString(activity?.location, activity?.location_name, activity?.city, activity?.origin),
        trackingFirstString(activity?.remarks, activity?.remark, activity?.message, activity?.status_description),
        attempt,
      );
    }
    for (const historyRow of shiprocketTrackRows(shipmentSources)) {
      pushShiprocketMilestone(
        events,
        trackingFirstString(historyRow?.current_status, historyRow?.status, historyRow?.activity),
        trackingFirstString(historyRow?.current_status_date, historyRow?.date, historyRow?.timestamp, historyRow?.delivered_date),
        trackingFirstString(historyRow?.current_location, historyRow?.location, historyRow?.origin),
        trackingFirstString(historyRow?.remarks, historyRow?.remark),
        attempt,
      );
    }
  }

  const orderHistory = shiprocketActivityRows([srOrder]);
  for (const event of orderHistory) {
    pushShiprocketMilestone(
      events,
      trackingFirstString(event?.activity, event?.status, event?.status_text, event?.current_status),
      trackingFirstString(event?.date, event?.timestamp, event?.activity_date, event?.created_at),
      trackingFirstString(event?.location, event?.location_name, event?.city),
      trackingFirstString(event?.remarks, event?.remark, event?.message),
    );
  }
  return events;
}

export function extractShiprocketTrackingSnapshot(payload = {}) {
  const tracking = payload?.tracking_data || payload?.tracking || payload?.data?.tracking_data || payload?.data?.tracking || {};
  const nestedOrderPayload = payload?.data?.data || payload?.data || payload;
  const srOrder = payload?.srOrder || payload?.shiprocketOrder
    || (Array.isArray(nestedOrderPayload?.shipments) || (nestedOrderPayload?.shipments && typeof nestedOrderPayload.shipments === 'object') ? nestedOrderPayload : null)
    || shiprocketOrderFromShowResponse(payload?.srOrderResponse || payload?.orderResponse || null);
  const allShipments = normalizeShiprocketShipments(srOrder).length
    ? normalizeShiprocketShipments(srOrder)
    : normalizeShiprocketShipments(nestedOrderPayload);
  const selection = selectShiprocketShipments(srOrder || { shipments: allShipments });
  const activeShipment = allShipments.length
    ? selection.activeShipment
    : (selection.activeShipment
      || (payload?.activeShipment && !isCancelledShiprocketShipment(payload.activeShipment) && shiprocketShipmentAwb(payload.activeShipment) ? payload.activeShipment : null)
      || (payload?.srShipment && !isCancelledShiprocketShipment(payload.srShipment) && shiprocketShipmentAwb(payload.srShipment) ? payload.srShipment : null)
      || null);
  const shipment = activeShipment || payload?.srShipment || payload?.shipment || payload?.data?.shipment || {};
  const sources = [payload, payload?.data, tracking, srOrder, ...allShipments, shipment].filter(Boolean);
  const trackRows = shiprocketTrackRows(sources);
  const scans = shiprocketActivityRows(sources);
  const trackingHistory = [];

  // A courier activity is a timeline event only when Shiprocket supplied its
  // own event timestamp. Never replace a missing scan date with `new Date()`:
  // that made every REFRESH LIVE STATUS click look like a fresh scan.
  for (const scan of scans) {
    const status = trackingFirstString(scan?.activity, scan?.status, scan?.status_text, scan?.current_status);
    const timestamp = trackingFirstString(scan?.date, scan?.timestamp, scan?.activity_date, scan?.created_at, scan?.current_status_date, scan?.delivered_date);
    const normalizedTimestamp = normalizeShiprocketHistoryTimestamp(timestamp, '');
    if (!status || !normalizedTimestamp) continue;
    trackingHistory.push({
      status,
      location: trackingFirstString(scan?.location, scan?.location_name, scan?.city, scan?.origin, scan?.current_location),
      timestamp: normalizedTimestamp,
      remarks: trackingFirstString(scan?.remarks, scan?.remark, scan?.message, scan?.status_description),
      ...(scan?.shipment_attempt === 'previous' ? { shipment_attempt: 'previous' } : {}),
    });
  }
  // shipment_track is a current-state snapshot, not an activity list. Its
  // current_status alone must never be converted into a new event. Dated
  // milestones and shipment_track_activities below provide the real journey.
  trackingHistory.push(...buildShiprocketMilestones(srOrder, allShipments, activeShipment));

  // The live status from the selected active AWB wins. A stale cancellation
  // response for an older AWB must not override a newer active shipment.
  const trackingStatus = trackingFirstString(
    payload?.current_status, payload?.status, tracking?.current_status, tracking?.status,
    trackRows[0]?.current_status, trackRows[0]?.status,
  );
  const activeShipmentStatus = trackingFirstString(
    activeShipment?.current_status, activeShipment?.status, activeShipment?.shipment_status_text,
  );
  const trackingStatusIsNonInformative = !trackingStatus || /^tracking update received$/i.test(trackingStatus);
  const status = activeShipment
    ? (/cancel/i.test(trackingStatus) || trackingStatusIsNonInformative
      ? (activeShipmentStatus || trackingStatus || 'Pickup Scheduled')
      : trackingStatus)
    : (trackingStatus || trackingFirstString(shipment?.status, payload?.shipment_status, tracking?.shipment_status));
  const statusCode = Number(trackingFirstString(
    payload?.shipment_status_id, payload?.current_status_id, payload?.status_id,
    tracking?.shipment_status_id, tracking?.current_status_id,
    trackRows[0]?.shipment_status_id, trackRows[0]?.current_status_id,
    activeShipment?.status_code,
  )) || null;
  const rawShipmentStatusCode = trackingFirstString(
    activeShipment?.status_code, payload?.shipment_status, payload?.data?.shipment_status,
    tracking?.shipment_status,
  );
  const shipmentStatusCode = /^\d+$/.test(rawShipmentStatusCode) ? Number(rawShipmentStatusCode) : null;
  const sortedHistory = [...trackingHistory].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const latestEvent = sortedHistory[0] || {};
  // Keep the summary location paired with the latest dated history event.
  // The current shipment snapshot may expose a hub/location without a scan
  // time; mixing it with the previous scan timestamp makes the summary false.
  const scanLocation = trackingFirstString(latestEvent.location);
  // latest_scan_at must point to an actual dated activity/milestone, not a
  // request-time or mutable order-update timestamp from the current snapshot.
  const scanTimestamp = trackingFirstString(latestEvent.timestamp);
  const awb = activeShipment
    ? shiprocketShipmentAwb(activeShipment)
    : (allShipments.length ? '' : trackingFirstString(
      payload?.awb, payload?.awb_code, payload?.awb_number,
      tracking?.awb_code, tracking?.awb, shipment?.awb_code, shipment?.awb,
      trackRows[0]?.awb_code, payload?.data?.awb_code, payload?.data?.awb,
    ));
  const courierObject = activeShipment?.courier && typeof activeShipment.courier === 'object' ? activeShipment.courier : null;
  const courierName = trackingFirstString(
    courierObject?.name, courierObject?.courier_name,
    activeShipment?.courier, activeShipment?.courier_name,
    payload?.courier_name, tracking?.courier_name, trackRows[0]?.courier_name, shipment?.courier_name,
  );
  const shiprocketOrderId = trackingFirstString(
    srOrder?.id, srOrder?.order_id, payload?.sr_order_id, payload?.shiprocket_order_id,
    payload?.data?.sr_order_id, tracking?.sr_order_id, shipment?.order_id,
  );
  const shiprocketShipmentId = activeShipment
    ? trackingFirstString(activeShipment?.id, activeShipment?.shipment_id)
    : (allShipments.length ? '' : trackingFirstString(
      payload?.shipment_id, tracking?.shipment_id, shipment?.shipment_id, shipment?.id, payload?.data?.shipment_id,
    ));
  const pickupMilestone = sortedHistory.find((event) => event.shipment_attempt !== 'previous'
    && /pickup scheduled|pickup generated|out for pickup|pickup rescheduled|pickup exception/i.test(event.status));
  const isPickupRescheduled = /pickup exception|pickup rescheduled/i.test(status);
  const pickupScheduledDate = parseShiprocketDateOnly(trackingFirstString(
    ...(isPickupRescheduled ? [activeShipment?.next_pickup_date, activeShipment?.pickup_rescheduled_date, srOrder?.next_pickup_date, payload?.next_pickup_date, tracking?.next_pickup_date] : []),
    activeShipment?.pickup_scheduled_date, activeShipment?.pickup_date, activeShipment?.pickup_generated_date,
    srOrder?.pickup_scheduled_date, srOrder?.pickup_date,
    payload?.pickup_scheduled_date, payload?.pickup_date,
    tracking?.pickup_scheduled_date, tracking?.pickup_date,
    activeShipment?.next_pickup_date, activeShipment?.pickup_rescheduled_date,
    srOrder?.next_pickup_date, payload?.next_pickup_date, tracking?.next_pickup_date,
    pickupMilestone?.timestamp,
  ));
  const edd = parseShiprocketDateOnly(trackingFirstString(
    activeShipment?.edd, activeShipment?.etd, srOrder?.edd, srOrder?.etd,
    payload?.edd, payload?.etd, payload?.trackData?.etd, tracking?.edd, tracking?.etd,
  ));
  const deliveryExecutiveName = trackingFirstString(
    payload?.delivery_executive_name, payload?.delivery_person_name, payload?.delivery_boy_name, payload?.rider_name,
    tracking?.delivery_executive_name, tracking?.delivery_person_name, tracking?.delivery_boy_name,
    trackRows[0]?.delivery_executive_name, trackRows[0]?.delivery_person_name, trackRows[0]?.delivery_boy_name,
    payload?.delivery_boy?.name, tracking?.delivery_boy?.name, tracking?.delivery_executive?.name,
    activeShipment?.delivery_executive_name, activeShipment?.delivery_person_name,
  );
  const deliveryExecutivePhone = trackingFirstString(
    payload?.delivery_executive_phone, payload?.delivery_person_phone, payload?.delivery_boy_phone, payload?.rider_phone,
    tracking?.delivery_executive_phone, tracking?.delivery_person_phone, tracking?.delivery_boy_phone,
    trackRows[0]?.delivery_executive_phone, trackRows[0]?.delivery_person_phone, trackRows[0]?.delivery_boy_phone,
    payload?.delivery_boy?.phone, tracking?.delivery_boy?.phone, tracking?.delivery_executive?.phone,
    activeShipment?.delivery_executive_phone, activeShipment?.delivery_person_phone,
  );
  const reason = trackingFirstString(
    payload?.reason, payload?.remarks, payload?.message, payload?.status_description,
    tracking?.reason, tracking?.remarks, tracking?.message,
    latestEvent?.reason, latestEvent?.remarks, latestEvent?.message,
  );

  return {
    status, statusCode, shipmentStatusCode, scanLocation, scanTimestamp, awb, courierName,
    shiprocketOrderId, shiprocketShipmentId, pickupScheduledDate, edd,
    deliveryExecutiveName, deliveryExecutivePhone, reason,
    trackingHistory: sortedHistory,
    activeShipment, activeShipmentStatus, allShipments,
    allShipmentsCancelled: Boolean(payload?.allShipmentsCancelled || selection.allShipmentsCancelled),
    parentHasShipments: Boolean(payload?.parentHasShipments || allShipments.length > 0),
    parentLookupSucceeded: Boolean(payload?.parentLookupSucceeded || srOrder),
    raw: payload,
  };
}

function shiprocketEventKind(status, statusCode = null, shipmentStatusCode = null) {
  const value = String(status || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (/cancel/.test(value)) return 'cancelled';
  if (/pickup exception|pickup failed|pickup error|pickup rescheduled|shipment not ready|not ready for pickup|pickup failure/.test(value)) return 'pickup_failed';
  if (/delivered|delivery complete|successfully delivered/.test(value)) return 'delivered';
  if (/out for delivery|out for deliver|\bofd\b/.test(value)) return 'out_for_delivery';
  if (/in transit|reached.*hub|departed.*hub|arrived.*hub|shipment.*transit/.test(value)) return 'in_transit';
  if (/picked up|pickup done|picked-up|shipment picked|shipped/.test(value)) return 'picked_up';
  if (/out for pickup|pickup scheduled|pickup generated|pickup assigned|awb assigned|label generated/.test(value)) return 'pickup_scheduled';

  // Numeric status codes are used only when no descriptive status is present.
  const code = Number(statusCode);
  if ([13, 15, 20].includes(code)) return 'pickup_failed';
  if ([8, 45].includes(code) || [6, 7, 8].includes(Number(shipmentStatusCode))) return 'cancelled';
  if (code === 7) return 'delivered';
  if (code === 17) return 'out_for_delivery';
  if (code === 18) return 'in_transit';
  if ([6, 42].includes(code)) return 'picked_up';
  return 'other';
}

function appendShiprocketTrackingHistory(existingHistory, incomingHistory, _rawStatus, _location, _timestamp, _reason, options = {}) {
  // A successful parent orders/show lookup gives us Shiprocket's complete
  // shipment-attempt list. Rebuild from that authoritative response instead
  // of merging old locally synthesized snapshots back into the timeline.
  // Webhook-only fallback payloads may be partial, so those still append to
  // the stored history until the next successful live API refresh.
  const rows = [
    ...(options.authoritativeHistory ? [] : (Array.isArray(existingHistory) ? existingHistory : [])),
    ...(Array.isArray(incomingHistory) ? incomingHistory : []),
  ];

  const unique = new Map();
  for (const scan of rows) {
    if (!scan || typeof scan !== 'object') continue;
    const status = trackingFirstString(scan.status, scan.activity, scan.status_text, scan.current_status);
    const scanLocation = trackingFirstString(scan.location, scan.location_name, scan.city, scan.origin);
    const rawTimestamp = trackingFirstString(scan.timestamp, scan.date, scan.activity_date, scan.created_at);
    const normalizedTimestamp = normalizeShiprocketHistoryTimestamp(rawTimestamp, '');
    // No timestamp means no verifiable scan. Do not invent one from the
    // current time, because doing so creates a duplicate scan on every sync.
    if (!status || !normalizedTimestamp) continue;
    const remarks = trackingFirstString(scan.remarks, scan.remark, scan.reason, scan.message, scan.status_description);
    const key = `${status.toLowerCase()}|${scanLocation.toLowerCase()}|${normalizedTimestamp}`;
    const previous = unique.get(key);
    const row = {
      ...scan,
      status,
      location: scanLocation,
      timestamp: normalizedTimestamp,
      remarks,
      ...(options.activeShipmentFound && /cancel/i.test(status) ? { shipment_attempt: 'previous' } : {}),
    };
    if (!previous) unique.set(key, row);
    else unique.set(key, {
      ...previous,
      ...row,
      remarks: remarks || previous.remarks || '',
      ...(previous.shipment_attempt === 'previous' || row.shipment_attempt === 'previous' ? { shipment_attempt: 'previous' } : {}),
    });
  }
  return [...unique.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

export async function applyShiprocketTrackingUpdate(supabase, shipment, payload) {
  if (!shipment?.id || !shipment?.order_id) throw new Error('A matched Artiste shipment is required to apply Shiprocket tracking.');
  const snapshot = extractShiprocketTrackingSnapshot(payload);
  let kind = shiprocketEventKind(snapshot.status, snapshot.statusCode, snapshot.shipmentStatusCode);
  const now = new Date().toISOString();
  const parsedScanAt = snapshot.scanTimestamp
    ? normalizeShiprocketHistoryTimestamp(snapshot.scanTimestamp, '')
    : '';
  const scanAt = parsedScanAt || shipment.latest_scan_at || null;
  const latestScanLocation = snapshot.scanLocation || null;
  const statusLabels = { 6: 'Shipped', 7: 'Delivered', 8: 'Cancelled', 13: 'Pickup Error', 15: 'Pickup Rescheduled', 17: 'Out for Delivery', 18: 'In Transit', 20: 'Pickup Exception', 42: 'Picked Up', 45: 'Cancelled Before Dispatched' };
  const rawStatus = (snapshot.status && !/^\d+$/.test(String(snapshot.status)))
    ? snapshot.status
    : (statusLabels[Number(snapshot.statusCode)] || 'Tracking update received');
  const activeAwb = snapshot.awb || '';
  const activeShipmentFound = Boolean(snapshot.activeShipment && activeAwb);
  const parentHasShipmentArray = Boolean(snapshot.parentHasShipments);

  // Parent shipment selection is authoritative. A stale cancelled AWB scan
  // must never cancel an order when a newer active shipment exists in the
  // Shiprocket orders/show shipments array.
  if (snapshot.allShipmentsCancelled) kind = 'cancelled';
  else if (activeShipmentFound) {
    kind = shiprocketEventKind(snapshot.status || snapshot.activeShipmentStatus, snapshot.statusCode, null);
    if (kind === 'cancelled') kind = 'pickup_scheduled';
  } else if (parentHasShipmentArray) {
    // No active AWB was selected from Shiprocket's current shipments array.
    // Do not let a tracking response for an older attempt overwrite the parent.
    kind = 'other';
  }

  const history = appendShiprocketTrackingHistory(
    shipment.tracking_history,
    snapshot.trackingHistory,
    rawStatus,
    latestScanLocation,
    scanAt,
    snapshot.reason,
    {
      activeShipmentFound,
      authoritativeHistory: Boolean(payload?.parentLookupSucceeded && snapshot.parentHasShipments),
    },
  );
  const latestHistory = history[0] || null;
  const effectiveScanAt = latestHistory?.timestamp || scanAt || null;
  const shipmentPatch = {
    tracking_status: rawStatus,
    tracking_history: history,
    latest_scan_location: latestHistory?.location || latestScanLocation || shipment.latest_scan_location || null,
    latest_scan_at: effectiveScanAt,
    updated_at: now,
  };
  const orderPatch = {
    tracking_status: rawStatus,
    tracking_history: history,
    latest_scan_location: latestHistory?.location || latestScanLocation || shipment.latest_scan_location || null,
    latest_scan_at: effectiveScanAt,
    shipment_status: rawStatus,
  };

  const currentAwb = activeAwb || (parentHasShipmentArray ? '' : String(shipment.awb_code || '').trim());
  const activeShipmentId = parentHasShipmentArray && !snapshot.activeShipment ? '' : (snapshot.shiprocketShipmentId || '');
  const previousShipmentId = String(shipment.shiprocket_shipment_id || '').trim();
  if (currentAwb && kind !== 'cancelled') {
    const activeTrackingUrl = `https://shiprocket.co/tracking/${encodeURIComponent(currentAwb)}`;
    shipmentPatch.awb_code = currentAwb;
    shipmentPatch.tracking_url = activeTrackingUrl;
    orderPatch.awb_code = currentAwb;
    orderPatch.shiprocket_awb_code = currentAwb;
    orderPatch.tracking_url = activeTrackingUrl;
  }
  if (activeShipmentId && kind !== 'cancelled') {
    shipmentPatch.shiprocket_shipment_id = activeShipmentId;
    orderPatch.shiprocket_shipment_id = activeShipmentId;
    if (previousShipmentId && previousShipmentId !== activeShipmentId) shipmentPatch.shipping_label_url = null;
  }
  const courierName = snapshot.courierName || shipment.courier_name || 'Shiprocket Courier';
  shipmentPatch.courier_name = courierName;
  orderPatch.courier_name = courierName;
  if (snapshot.pickupScheduledDate && kind !== 'cancelled') {
    shipmentPatch.pickup_scheduled_date = snapshot.pickupScheduledDate;
    orderPatch.pickup_scheduled_date = snapshot.pickupScheduledDate;
  }
  if (snapshot.edd && kind !== 'cancelled') {
    shipmentPatch.edd = snapshot.edd;
    orderPatch.edd = snapshot.edd;
  }
  if (snapshot.deliveryExecutiveName) {
    shipmentPatch.delivery_executive_name = snapshot.deliveryExecutiveName;
    orderPatch.delivery_executive_name = snapshot.deliveryExecutiveName;
  }
  if (snapshot.deliveryExecutivePhone) {
    shipmentPatch.delivery_executive_phone = snapshot.deliveryExecutivePhone;
    orderPatch.delivery_executive_phone = snapshot.deliveryExecutivePhone;
  }

  const existingFulfillment = String(shipment.fulfillment_status || '').toLowerCase();
  const progressedStates = ['pickup_scheduled', 'shipped', 'in_transit', 'out_for_delivery', 'delivered'];
  const safeActiveFallback = progressedStates.includes(existingFulfillment) ? existingFulfillment : 'pickup_scheduled';
  let fulfillmentStatus = existingFulfillment || 'pickup_scheduled';
  let dispatchNote = null;

  if (kind === 'cancelled') {
    // Reset only after Shiprocket explicitly confirms every retained shipment
    // attempt is cancelled, or the AWB endpoint reports cancellation and the
    // parent order has no shipment array to contradict that result.
    if (snapshot.allShipmentsCancelled || !parentHasShipmentArray) {
      fulfillmentStatus = 'awaiting_packing';
      const cancellationTrackingStatus = 'Shipment cancelled — ready to reschedule';
      dispatchNote = 'Previous shipment cancelled in Shiprocket — select a new pickup date below to reschedule.';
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
        shiprocket_error: null,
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
        shiprocket_error: null,
        shipment_status: 'Shipment cancelled in Shiprocket',
      });
    } else {
      kind = 'other';
      fulfillmentStatus = safeActiveFallback;
    }
  }

  if (kind === 'pickup_failed') {
    fulfillmentStatus = currentAwb ? safeActiveFallback : (existingFulfillment || 'pickup_scheduled');
    const reason = snapshot.reason || rawStatus;
    const nextAttempt = snapshot.pickupScheduledDate ? ` · Next scheduled attempt: ${snapshot.pickupScheduledDate}` : '';
    dispatchNote = `Pickup update from Shiprocket: ${reason}${nextAttempt}`;
    Object.assign(shipmentPatch, {
      shipment_status: rawStatus,
      shipment_note: dispatchNote,
      dispatch_note: dispatchNote,
      fulfillment_status: fulfillmentStatus,
    });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, dispatch_note: dispatchNote, shipment_status: rawStatus });
    if (currentAwb) {
      shipmentPatch.awb_code = currentAwb;
      orderPatch.awb_code = currentAwb;
      orderPatch.shiprocket_awb_code = currentAwb;
    }
  } else if (kind === 'pickup_scheduled') {
    fulfillmentStatus = 'pickup_scheduled';
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, pickup_operation_status: 'pickup_scheduled', shipment_status: rawStatus, shipment_note: null, dispatch_note: null, shiprocket_error: null, last_fulfillment_error: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, dispatch_note: null, shiprocket_error: null, shipment_status: rawStatus });
  } else if (kind === 'picked_up') {
    fulfillmentStatus = 'shipped';
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, shipment_status: rawStatus, shipment_note: null, dispatch_note: null, shiprocket_error: null, last_fulfillment_error: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, dispatch_note: null, shiprocket_error: null, shipment_status: rawStatus });
  } else if (kind === 'in_transit') {
    fulfillmentStatus = 'in_transit';
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, shipment_status: rawStatus, shipment_note: null, dispatch_note: null, shiprocket_error: null, last_fulfillment_error: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, dispatch_note: null, shiprocket_error: null, shipment_status: rawStatus });
  } else if (kind === 'out_for_delivery') {
    fulfillmentStatus = 'out_for_delivery';
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, shipment_status: rawStatus, shipment_note: null, dispatch_note: null, shiprocket_error: null, last_fulfillment_error: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, dispatch_note: null, shiprocket_error: null, shipment_status: rawStatus });
  } else if (kind === 'delivered') {
    fulfillmentStatus = 'delivered';
    const deliveredAt = parsedScanAt || now;
    Object.assign(shipmentPatch, { fulfillment_status: fulfillmentStatus, shipment_status: 'Delivered', delivered_at: deliveredAt, shipment_note: null, dispatch_note: null, shiprocket_error: null, last_fulfillment_error: null });
    Object.assign(orderPatch, { fulfillment_status: fulfillmentStatus, delivered_at: deliveredAt, dispatch_note: null, shiprocket_error: null, shipment_status: 'Delivered' });
  } else {
    shipmentPatch.shipment_status = rawStatus;
    orderPatch.shipment_status = rawStatus;
    if (currentAwb && kind !== 'cancelled') {
      fulfillmentStatus = safeActiveFallback;
      shipmentPatch.fulfillment_status = fulfillmentStatus;
      shipmentPatch.dispatch_note = null;
      shipmentPatch.shipment_note = null;
      shipmentPatch.shiprocket_error = null;
      shipmentPatch.last_fulfillment_error = null;
      orderPatch.fulfillment_status = fulfillmentStatus;
      orderPatch.dispatch_note = null;
      orderPatch.shiprocket_error = null;
    } else {
      orderPatch.fulfillment_status = shipment.fulfillment_status || undefined;
    }
  }

  if (activeShipmentFound && kind !== 'cancelled') {
    // The mere presence of a live active AWB is sufficient to keep the card
    // out of awaiting_packing, even when Shiprocket's status text is unfamiliar.
    if (!progressedStates.includes(String(fulfillmentStatus).toLowerCase())) fulfillmentStatus = 'pickup_scheduled';
    shipmentPatch.fulfillment_status = fulfillmentStatus;
    orderPatch.fulfillment_status = fulfillmentStatus;
    shipmentPatch.dispatch_note = kind === 'pickup_failed' ? dispatchNote : null;
    shipmentPatch.shiprocket_error = null;
    shipmentPatch.last_fulfillment_error = null;
    orderPatch.dispatch_note = kind === 'pickup_failed' ? dispatchNote : null;
    orderPatch.shiprocket_error = null;
  }

  const { error: shipmentError } = await supabase.from('order_shipments').update(shipmentPatch).eq('id', shipment.id).eq('order_id', shipment.order_id);
  if (shipmentError) throw shipmentError;
  const cleanOrderPatch = Object.fromEntries(Object.entries(orderPatch).filter(([, value]) => value !== undefined));
  const { error: orderError } = await supabase.from('orders').update(cleanOrderPatch).eq('id', shipment.order_id);
  if (orderError) throw orderError;

  if (kind === 'delivered') {
    const { data: marked, error: payoutError } = await supabase.rpc('artiste_mark_shipment_delivered', {
      p_shipment_id: shipment.id,
      p_delivered_at: orderPatch.delivered_at,
    });
    if (payoutError) throw payoutError;
    if (marked !== true) throw new Error('The existing delivery/payout timer function did not confirm the delivered shipment.');
  }

  return {
    ok: true,
    shipment_id: shipment.id,
    shiprocket_shipment_id: activeShipmentId || shipment.shiprocket_shipment_id || null,
    order_id: shipment.order_id,
    event: kind,
    tracking_status: rawStatus,
    fulfillment_status: fulfillmentStatus,
    dispatch_note: dispatchNote,
    awb_code: kind === 'cancelled' ? null : (currentAwb || null),
    courier_name: courierName,
    pickup_scheduled_date: kind === 'cancelled' ? null : (snapshot.pickupScheduledDate || shipment.pickup_scheduled_date || null),
    edd: kind === 'cancelled' ? null : (snapshot.edd || shipment.edd || null),
    shipping_label_url: kind === 'cancelled' ? null : (shipmentPatch.shipping_label_url === null ? null : (shipment.shipping_label_url || null)),
    latest_scan_location: latestHistory?.location || latestScanLocation,
    latest_scan_at: effectiveScanAt,
    tracking_history: history,
    delivery_executive_name: snapshot.deliveryExecutiveName || shipment.delivery_executive_name || null,
    delivery_executive_phone: snapshot.deliveryExecutivePhone || shipment.delivery_executive_phone || null,
    delivered_at: kind === 'delivered' ? orderPatch.delivered_at : (shipment.delivered_at || null),
  };
}

