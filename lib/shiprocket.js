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


function hasShiprocketPickupRegistrationWarning(payload) {
  const visited = new Set();
  const warningKeys = new Set(['warning', 'warnings', 'error', 'errors']);
  const failurePattern = /warning|duplicate|already exists|already registered|unauthori[sz]ed|permission denied|forbidden|failed|failure|unsuccessful|error/i;
  const walk = (value, depth = 0) => {
    if (value === null || value === undefined || depth > 7) return false;
    if (typeof value === 'string') return failurePattern.test(value);
    if (typeof value !== 'object') return false;
    if (visited.has(value)) return false;
    visited.add(value);
    if (Array.isArray(value)) return value.some((entry) => walk(entry, depth + 1));

    for (const [rawKey, child] of Object.entries(value)) {
      const key = String(rawKey || '').toLowerCase();
      if (key === 'success' && child === false) return true;
      if (key === 'status' && (child === false || child === 0 || ['false', '0', 'warning', 'warn', 'error', 'failed', 'failure', 'unsuccessful'].includes(String(child).trim().toLowerCase()))) return true;
      if (warningKeys.has(key)) {
        if (typeof child === 'string' && child.trim()) return true;
        if (Array.isArray(child) && child.length) return true;
        if (child && typeof child === 'object' && Object.keys(child).length) return true;
      }
      if (key === 'message' && typeof child === 'string' && failurePattern.test(child)) return true;
      if (child && typeof child === 'object' && walk(child, depth + 1)) return true;
    }
    return false;
  };
  return walk(payload);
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
        const registrationMessages = [
          registrationResult?.message,
          registrationResult?.error,
          registrationResult?.warning,
          registrationResult?.response?.message,
          registrationResult?.response?.error,
          registrationResult?.response?.warning,
          registrationResult?.data?.message,
          registrationResult?.data?.error,
          registrationResult?.data?.warning,
          registrationResult?.response?.data?.message,
          registrationResult?.response?.data?.error,
          registrationResult?.response?.data?.warning,
        ].map((value) => typeof value === 'string' ? value.trim() : (value && typeof value === 'object' ? JSON.stringify(value) : '')).filter(Boolean);
        if (hasShiprocketPickupRegistrationWarning(registrationResult)) {
          throw new Error(registrationMessages.join(' · ') || 'Shiprocket did not confirm pickup-location registration.');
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
          const nowRegistered = refreshedLocations.find((location) =>
            shiprocketPickupNickname(location) === desiredPickupLocation
            && (!isPhotoStop || shiprocketPickupPincode(location) === (pincode || '560095'))
          );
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

export async function requestShiprocketPickup(shipmentId, notBeforeAt, scheduledDate = null, paidAt = null, shiprocketOrderId = null) {
  const shipment = Number(shipmentId);
  if (!Number.isSafeInteger(shipment) || shipment <= 0) throw new Error('A valid Shiprocket shipment ID is required before pickup can be scheduled.');
  const paid = paidAt ? new Date(paidAt) : null;
  if (paid && !Number.isFinite(paid.getTime())) throw new Error('A valid paid_at timestamp is required to schedule courier pickup.');
  if (paid) {
    const nextBusinessTarget = new Date(notBeforeAt || Date.now());
    if (!Number.isFinite(nextBusinessTarget.getTime())) throw new Error('The packing deadline timestamp is invalid.');
    if (Date.now() > paid.getTime() + 72 * 60 * 60 * 1000 || nextBusinessTarget.getTime() > paid.getTime() + 72 * 60 * 60 * 1000) {
      throw new Error('The 72-hour packing / dispatch window has elapsed. Host scheduling review is required.');
    }
  }

  // Shiprocket's live pickup-slot engine selects the date. Do not send a
  // locally calculated or browser-selected pickup_date to this endpoint.
  const pickupResponse = await shiprocketRequest('/courier/generate/pickup', {
    method: 'POST',
    body: JSON.stringify({ shipment_id: shipment }),
  });

  let srOrder = null;
  let srShipment = null;
  const normalizedOrderId = String(shiprocketOrderId || '').trim();
  if (isValidShiprocketId(normalizedOrderId)) {
    try {
      const orderResponse = await shiprocketRequest(`/orders/show/${encodeURIComponent(normalizedOrderId)}`, { method: 'GET' });
      const orderCandidates = [orderResponse?.data?.data, orderResponse?.data, orderResponse?.response?.data?.data, orderResponse?.response?.data, orderResponse?.order, orderResponse]
        .filter((value) => value && typeof value === 'object' && !Array.isArray(value));
      srOrder = orderCandidates.find((value) => ['status', 'pickup_scheduled_date', 'pickup_date', 'awb_code', 'shipments'].some((key) => Object.prototype.hasOwnProperty.call(value, key))) || orderCandidates[0] || null;
      const shipmentRows = [srOrder?.shipments, srOrder?.packages, srOrder?.shipment, srOrder?.data?.shipments]
        .flatMap((value) => Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : []);
      srShipment = shipmentRows.find((row) => String(row?.id || row?.shipment_id || '') === String(shipment) || String(row?.awb_code || '') === String(srOrder?.awb_code || ''))
        || shipmentRows[0] || null;
    } catch (orderLookupError) {
      console.warn('[Shiprocket pickup] Parent order refresh failed after pickup generation; retaining only confirmed pickup response fields:', orderLookupError?.message || orderLookupError);
    }
  }

  const snapshot = extractShiprocketTrackingSnapshot({
    ...(pickupResponse && typeof pickupResponse === 'object' ? pickupResponse : {}),
    srOrder,
    srShipment,
  });
  return {
    pickupScheduledDate: snapshot.pickupScheduledDate || null,
    edd: snapshot.edd || null,
    pickupRequestedAt: new Date().toISOString(),
    response: pickupResponse,
    srOrder,
    srShipment,
  };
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
  if (match) {
    const [, day, month, year, hour = '00', minute = '00', second = '00'] = match;
    const parsed = new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${minute}:${second}+05:30`);
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
  }
  const namedMonth = raw.match(/^(\d{1,2})[\s/-]([A-Za-z]{3,9})[\s/-](\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!namedMonth) return null;
  const monthIndex = new Date(`${namedMonth[2]} 1, 2000`).getMonth();
  if (!Number.isFinite(monthIndex)) return null;
  const [, day, , year, hour = '00', minute = '00', second = '00'] = namedMonth;
  const parsed = new Date(`${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${minute}:${second}+05:30`);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function parseShiprocketDateOnly(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parsed = parseShiprocketTimestamp(raw);
  return parsed ? parsed.slice(0, 10) : null;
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

async function buildCancelledAwbFallback(shiprocketOrderId, originalAwb = '') {
  const normalizedOrderId = String(shiprocketOrderId || '').trim();
  if (!normalizedOrderId) return null;
  const response = await shiprocketRequest(`/orders/show/${encodeURIComponent(normalizedOrderId)}`, { method: 'GET' });
  const candidates = [
    response?.data?.data,
    response?.data,
    response?.order,
    response,
  ].filter((value) => value && typeof value === 'object' && !Array.isArray(value));
  const parent = candidates.find((value) =>
    ['status', 'order_status', 'awb_code', 'awb', 'awb_number'].some((key) => Object.prototype.hasOwnProperty.call(value, key))
  );
  if (!parent) return null;
  const parentStatus = String(parent?.status || parent?.order_status || '').trim().toUpperCase();
  const parentAwb = String(parent?.awb_code || parent?.awb || parent?.awb_number || '').trim();
  const parentAwbFieldPresent = ['awb_code', 'awb', 'awb_number'].some((key) => Object.prototype.hasOwnProperty.call(parent, key));
  if (originalAwb && ((parentStatus === 'NEW' && !parentAwb) || (parentAwbFieldPresent && !parentAwb))) {
    return {
      current_status: 'CANCELLED',
      status: 'CANCELLED',
      shipment_status_text: 'CANCELLED',
      awb: originalAwb || '',
      awb_code: originalAwb || '',
      sr_order_id: normalizedOrderId,
      reason: 'Shiprocket parent order is NEW or has no active AWB; previous shipment is ready to reschedule.',
    };
  }
  return null;
}

/**
 * Fetch the authenticated, authoritative Shiprocket tracking response for an AWB.
 * When Shiprocket says an AWB has no/invalid tracking, verify the parent order:
 * a NEW parent or one with no AWB is treated as a cancelled shipment so Artiste
 * can clear the stale AWB and expose the pickup reschedule controls again.
 */
export async function getShiprocketTrackingByAwb(awb, options = {}) {
  const normalizedAwb = String(awb ?? '').trim();
  const suppliedOrderId = String(options?.shiprocketOrderId || options?.shipment?.shiprocket_order_id || '').trim();

  if (!normalizedAwb) {
    if (!suppliedOrderId) throw new Error('A valid AWB code or Shiprocket order ID is required to fetch tracking.');
    const fallback = await buildCancelledAwbFallback(suppliedOrderId, '');
    if (fallback) return fallback;
    throw new Error('Shiprocket parent order still has an active shipment; no AWB was supplied for tracking.');
  }

  let trackingResponse;
  try {
    trackingResponse = await shiprocketRequest(`/courier/track/awb/${encodeURIComponent(normalizedAwb)}`, { method: 'GET' });
  } catch (trackingError) {
    if (!isNoTrackingOrInvalidAwbError(trackingError)) throw trackingError;
    const shiprocketOrderId = suppliedOrderId || await findShiprocketOrderIdForAwb(normalizedAwb);
    if (!shiprocketOrderId) throw trackingError;
    try {
      const fallback = await buildCancelledAwbFallback(shiprocketOrderId, normalizedAwb);
      if (fallback) return fallback;
    } catch (fallbackError) {
      console.warn('[Shiprocket tracking] Parent-order cancellation check failed:', fallbackError?.message || fallbackError);
    }
    throw trackingError;
  }

  const shiprocketOrderId = suppliedOrderId || await findShiprocketOrderIdForAwb(normalizedAwb);
  if (!isValidShiprocketId(shiprocketOrderId)) return trackingResponse;
  try {
    const orderResponse = await shiprocketRequest(`/orders/show/${encodeURIComponent(shiprocketOrderId)}`, { method: 'GET' });
    const orderCandidates = [orderResponse?.data?.data, orderResponse?.data, orderResponse?.response?.data?.data, orderResponse?.response?.data, orderResponse?.order, orderResponse]
      .filter((value) => value && typeof value === 'object' && !Array.isArray(value));
    const srOrder = orderCandidates.find((value) => ['status', 'pickup_scheduled_date', 'pickup_date', 'awb_code', 'shipments'].some((key) => Object.prototype.hasOwnProperty.call(value, key))) || orderCandidates[0] || null;
    const shipmentRows = [srOrder?.shipments, srOrder?.packages, srOrder?.shipment, srOrder?.data?.shipments]
      .flatMap((value) => Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : []);
    const srShipment = shipmentRows.find((row) => String(row?.id || row?.shipment_id || '') === String(options?.shipment?.shiprocket_shipment_id || '') || String(row?.awb_code || '') === normalizedAwb)
      || shipmentRows[0] || null;
    const parentAwb = String(srOrder?.awb_code || srOrder?.awb || srOrder?.awb_number || srShipment?.awb_code || '').trim();
    const parentStatus = String(srOrder?.status || srOrder?.order_status || '').trim().toUpperCase();
    const parentAwbFieldPresent = ['awb_code', 'awb', 'awb_number'].some((key) => Object.prototype.hasOwnProperty.call(srOrder || {}, key))
      || ['awb_code', 'awb', 'awb_number'].some((key) => Object.prototype.hasOwnProperty.call(srShipment || {}, key));
    if (options?.shipment?.awb_code && ((parentStatus === 'NEW' && !parentAwb) || (parentAwbFieldPresent && !parentAwb))) {
      return {
        current_status: 'CANCELLED', status: 'CANCELLED', shipment_status_text: 'CANCELLED',
        awb: normalizedAwb, awb_code: normalizedAwb, sr_order_id: shiprocketOrderId,
        srOrder, srShipment,
        reason: 'Shiprocket parent order no longer has an active AWB; previous shipment is ready to reschedule.',
      };
    }
    return { ...trackingResponse, srOrder, srShipment, sr_order_id: shiprocketOrderId };
  } catch (orderLookupError) {
    console.warn('[Shiprocket tracking] Parent-order live refresh failed; returning the current AWB tracking response:', orderLookupError?.message || orderLookupError);
    return trackingResponse;
  }
}

export function extractShiprocketTrackingSnapshot(payload = {}) {
  const tracking = payload?.tracking_data || payload?.tracking || payload?.data?.tracking_data || payload?.data?.tracking || {};
  const shipment = payload?.srShipment || payload?.shipment || payload?.data?.shipment || {};
  const srShipment = shipment;
  const srOrder = payload?.srOrder || payload?.data?.srOrder || {};
  const trackRows = Array.isArray(tracking?.shipment_track) ? tracking.shipment_track
    : Array.isArray(payload?.shipment_track) ? payload.shipment_track
      : Array.isArray(tracking?.track) ? tracking.track
        : (tracking?.shipment_track && typeof tracking.shipment_track === 'object' ? [tracking.shipment_track] : []);
  const scans = Array.isArray(tracking?.shipment_track_activities) ? tracking.shipment_track_activities
    : Array.isArray(tracking?.tracking_history) ? tracking.tracking_history
      : Array.isArray(tracking?.scans) ? tracking.scans
        : Array.isArray(payload?.shipment_track_activities) ? payload.shipment_track_activities
          : Array.isArray(payload?.tracking_history) ? payload.tracking_history
            : Array.isArray(payload?.scans) ? payload.scans
          : Array.isArray(shipment?.shipment_track_activities) ? shipment.shipment_track_activities
            : Array.isArray(srOrder?.shipment_track_activities) ? srOrder.shipment_track_activities : [];
  const trackRow = trackRows[0] || {};
  const latestScan = scans.reduce((latest, scan) => {
    if (!latest) return scan;
    const currentAt = parseShiprocketTimestamp(trackingFirstString(scan?.date, scan?.timestamp, scan?.activity_date, scan?.created_at));
    const latestAt = parseShiprocketTimestamp(trackingFirstString(latest?.date, latest?.timestamp, latest?.activity_date, latest?.created_at));
    return currentAt && (!latestAt || Date.parse(currentAt) > Date.parse(latestAt)) ? scan : latest;
  }, null) || {};
  const lastScan = latestScan;
  const status = trackingFirstString(
    payload?.current_status, payload?.status, payload?.shipment_status_text, payload?.status_text, payload?.awb_status,
    tracking?.current_status, tracking?.status, tracking?.shipment_status_text, tracking?.track_status_text,
    trackRow?.current_status, trackRow?.status, trackRow?.activity, shipment?.status, srOrder?.status, srOrder?.order_status,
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
    srOrder?.current_timestamp, srOrder?.current_status_date, srShipment?.current_status_date,
    tracking?.current_timestamp, tracking?.current_status_date,
    trackRow?.current_status_date, trackRow?.delivered_date, trackRow?.pickup_date,
  );
  const awb = trackingFirstString(
    payload?.awb, payload?.awb_code, payload?.awb_number,
    tracking?.awb_code, tracking?.awb, shipment?.awb_code, shipment?.awb,
    trackRow?.awb_code, payload?.data?.awb_code, payload?.data?.awb,
  );
  const courierName = trackingFirstString(payload?.courier_name, tracking?.courier_name, trackRow?.courier_name, shipment?.courier_name);
  const shiprocketOrderId = trackingFirstString(
    payload?.sr_order_id, payload?.shiprocket_order_id, payload?.data?.sr_order_id,
    tracking?.sr_order_id, shipment?.order_id,
  );
  const shiprocketShipmentId = trackingFirstString(
    payload?.shipment_id, tracking?.shipment_id, shipment?.shipment_id,
    shipment?.id, payload?.data?.shipment_id,
  );
  const pickupScheduledDate = parseShiprocketDateOnly(trackingFirstString(
    payload?.pickup_scheduled_date, payload?.next_pickup_date, payload?.pickup_date,
    payload?.response?.pickup_scheduled_date, payload?.response?.data?.pickup_scheduled_date,
    srOrder?.pickup_scheduled_date, srOrder?.pickup_date,
    shipment?.pickup_scheduled_date, shipment?.pickup_date, shipment?.pickup_generated_date,
    tracking?.pickup_scheduled_date, tracking?.next_pickup_date, tracking?.pickup_date,
    trackRow?.pickup_scheduled_date, trackRow?.next_pickup_date, trackRow?.pickup_date,
    lastScan?.pickup_scheduled_date, lastScan?.next_pickup_date, lastScan?.pickup_date, lastScan?.scheduled_date,
    shipment?.pickup_scheduled_date, shipment?.pickup_date,
  )) || ((/pickup generated|pickup scheduled/i.test(trackingFirstString(payload?.current_status, payload?.status, tracking?.current_status, trackRow?.current_status, srShipment?.status, srOrder?.status))
    || scans.some((scan) => /pickup generated|pickup scheduled/i.test(trackingFirstString(scan?.activity, scan?.status, scan?.status_text))))
    ? parseShiprocketDateOnly(trackingFirstString(
      [...scans].reverse().find((scan) => /pickup generated|pickup scheduled/i.test(trackingFirstString(scan?.activity, scan?.status, scan?.status_text)))?.date,
      [...scans].reverse().find((scan) => /pickup generated|pickup scheduled/i.test(trackingFirstString(scan?.activity, scan?.status, scan?.status_text)))?.timestamp,
      [...scans].reverse().find((scan) => /pickup generated|pickup scheduled/i.test(trackingFirstString(scan?.activity, scan?.status, scan?.status_text)))?.activity_date,
    )) : null);
  const edd = parseShiprocketDateOnly(trackingFirstString(
    payload?.edd, payload?.etd, payload?.estimated_delivery_date,
    payload?.response?.edd, payload?.response?.etd, payload?.response?.data?.edd, payload?.response?.data?.etd,
    shipment?.edd, shipment?.etd, srOrder?.edd, srOrder?.etd,
    tracking?.edd, tracking?.etd, tracking?.estimated_delivery_date,
    trackRow?.edd, trackRow?.etd, trackRow?.estimated_delivery_date, shipment?.edd, shipment?.etd,
  ));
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
  const trackingHistory = scans.map((scan, index) => {
    const rawTimestamp = trackingFirstString(scan?.date, scan?.timestamp, scan?.activity_date, scan?.created_at);
    return {
      status: trackingFirstString(scan?.activity, scan?.status, scan?.status_text, scan?.current_status) || 'Tracking update',
      location: trackingFirstString(scan?.location, scan?.location_name, scan?.city, scan?.origin),
      timestamp: parseShiprocketTimestamp(rawTimestamp) || null,
      remarks: trackingFirstString(scan?.remarks, scan?.remark, scan?.message, scan?.status_description),
      sequence: index,
    };
  }).filter((scan) => scan.status || scan.location || scan.remarks);

  return {
    status, statusCode, shipmentStatusCode, scanLocation, scanTimestamp, awb, courierName,
    shiprocketOrderId, shiprocketShipmentId, pickupScheduledDate, edd,
    deliveryExecutiveName, deliveryExecutivePhone, reason, trackingHistory, raw: payload,
  };
}

function shiprocketEventKind(status, statusCode = null, shipmentStatusCode = null) {
  const value = String(status || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (/cancel/.test(value)) return 'cancelled';
  if ([6, 7, 8].includes(Number(shipmentStatusCode))) return 'cancelled';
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

function appendShiprocketTrackingHistory(existingHistory, incomingHistory, rawStatus, location, timestamp, reason) {
  const fallbackTimestamp = parseShiprocketTimestamp(timestamp) || new Date().toISOString();
  const rows = [
    ...(Array.isArray(existingHistory) ? existingHistory : []),
    ...(Array.isArray(incomingHistory) ? incomingHistory : []),
  ].map((scan) => {
    const rawTimestamp = trackingFirstString(scan?.timestamp, scan?.date, scan?.activity_date, scan?.created_at);
    return {
      ...scan,
      status: trackingFirstString(scan?.status, scan?.activity, scan?.status_text, scan?.current_status) || 'Tracking update',
      location: trackingFirstString(scan?.location, scan?.location_name, scan?.city, scan?.origin),
      timestamp: parseShiprocketTimestamp(rawTimestamp) || fallbackTimestamp,
      remarks: trackingFirstString(scan?.remarks, scan?.remark, scan?.reason, scan?.message, scan?.status_description),
    };
  });
  if (rawStatus || location || reason) {
    rows.push({
      status: String(rawStatus || 'Tracking update received').trim() || 'Tracking update received',
      location: String(location || '').trim(),
      timestamp: fallbackTimestamp,
      remarks: String(reason || '').trim(),
    });
  }
  const unique = new Map();
  for (const scan of rows) {
    const key = [String(scan.status || '').trim().toLowerCase(), String(scan.location || '').trim().toLowerCase(), scan.timestamp].join('|');
    if (!unique.has(key)) unique.set(key, scan);
  }
  return [...unique.values()].sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp));
}


export async function applyShiprocketTrackingUpdate(supabase, shipment, payload) {
  if (!shipment?.id || !shipment?.order_id) throw new Error('A matched Artiste shipment is required to apply Shiprocket tracking.');
  let normalizedPayload = payload && typeof payload === 'object' ? payload : {};
  if (!normalizedPayload.srOrder && isValidShiprocketId(shipment.shiprocket_order_id)) {
    try {
      const orderResponse = await shiprocketRequest(`/orders/show/${encodeURIComponent(String(shipment.shiprocket_order_id))}`, { method: 'GET' });
      const orderCandidates = [orderResponse?.data?.data, orderResponse?.data, orderResponse?.response?.data?.data, orderResponse?.response?.data, orderResponse?.order, orderResponse]
        .filter((value) => value && typeof value === 'object' && !Array.isArray(value));
      const srOrder = orderCandidates.find((value) => ['status', 'pickup_scheduled_date', 'pickup_date', 'awb_code', 'shipments'].some((key) => Object.prototype.hasOwnProperty.call(value, key))) || orderCandidates[0] || null;
      const shipmentRows = [srOrder?.shipments, srOrder?.packages, srOrder?.shipment, srOrder?.data?.shipments]
        .flatMap((value) => Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : []);
      const srShipment = shipmentRows.find((row) => String(row?.id || row?.shipment_id || '') === String(shipment.shiprocket_shipment_id || '') || String(row?.awb_code || '') === String(shipment.awb_code || ''))
        || shipmentRows[0] || null;
      normalizedPayload = { ...normalizedPayload, srOrder, srShipment };
    } catch (parentLookupError) {
      console.warn('[Shiprocket tracking] Webhook/manual normalization could not refresh the parent order:', parentLookupError?.message || parentLookupError);
    }
  }
  const snapshot = extractShiprocketTrackingSnapshot(normalizedPayload);
  const srOrder = snapshot.raw?.srOrder || {};
  const srShipment = snapshot.raw?.srShipment || {};
  const parentStatus = String(srOrder.status || srOrder.order_status || '').trim().toUpperCase();
  const parentAwb = String(srOrder.awb_code || srOrder.awb || srOrder.awb_number || srShipment.awb_code || srShipment.awb || srShipment.awb_number || '').trim();
  const parentAwbFieldPresent = ['awb_code', 'awb', 'awb_number'].some((key) => Object.prototype.hasOwnProperty.call(srOrder, key))
    || ['awb_code', 'awb', 'awb_number'].some((key) => Object.prototype.hasOwnProperty.call(srShipment, key));
  if (shipment.awb_code && ((parentStatus === 'NEW' && !parentAwb) || (parentAwbFieldPresent && !parentAwb))) {
    snapshot.status = 'CANCELLED';
    snapshot.reason = snapshot.reason || 'Shiprocket parent order no longer has an active AWB; previous shipment is ready to reschedule.';
  }
  const kind = shiprocketEventKind(snapshot.status, snapshot.statusCode, snapshot.shipmentStatusCode);
  const now = new Date().toISOString();
  const parsedScanAt = parseShiprocketTimestamp(snapshot.scanTimestamp);
  const scanAt = parsedScanAt || now;
  const latestScanLocation = snapshot.scanLocation || null;
  const statusLabels = { 6: 'Shipped', 7: 'Delivered', 8: 'Cancelled', 13: 'Pickup Error', 15: 'Pickup Rescheduled', 17: 'Out for Delivery', 18: 'In Transit', 20: 'Pickup Exception', 42: 'Picked Up', 45: 'Cancelled Before Dispatched' };
  const rawStatus = (snapshot.status && !/^\d+$/.test(String(snapshot.status)))
    ? snapshot.status
    : (statusLabels[Number(snapshot.statusCode)] || 'Tracking update received');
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
    updated_at: now,
  };
  const orderPatch = {
    tracking_status: rawStatus,
    tracking_history: history,
    latest_scan_location: latestScanLocation,
    latest_scan_at: scanAt,
    shipment_status: rawStatus,
  };
  if (snapshot.awb) {
    shipmentPatch.awb_code = snapshot.awb;
    orderPatch.awb_code = snapshot.awb;
    orderPatch.shiprocket_awb_code = snapshot.awb;
  }
  let existingOrderCourier = '';
  if (!snapshot.courierName && !shipment.courier_name) {
    try {
      const { data: currentOrder } = await supabase.from('orders').select('courier_name,selected_courier,shipping_courier').eq('id', shipment.order_id).maybeSingle();
      existingOrderCourier = trackingFirstString(currentOrder?.courier_name, currentOrder?.selected_courier, currentOrder?.shipping_courier);
    } catch (courierLookupError) {
      console.warn('[Shiprocket tracking] Existing order courier name could not be refreshed:', courierLookupError?.message || courierLookupError);
    }
  }
  const courierName = String(snapshot.courierName || shipment.courier_name || existingOrderCourier || 'Shiprocket Courier').trim() || 'Shiprocket Courier';
  shipmentPatch.courier_name = courierName;
  orderPatch.courier_name = courierName;
  if (snapshot.pickupScheduledDate) {
    shipmentPatch.pickup_scheduled_date = snapshot.pickupScheduledDate;
    orderPatch.pickup_scheduled_date = snapshot.pickupScheduledDate;
  }
  if (snapshot.edd) {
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

  let fulfillmentStatus = shipment.fulfillment_status || 'pickup_scheduled';
  let dispatchNote = null;
  const activeShipmentStatus = /pickup generated|pickup scheduled|picked up|shipped|in transit|out for delivery|delivered/i.test(rawStatus)
    || ['picked_up', 'in_transit', 'out_for_delivery', 'delivered'].includes(kind);
  if (activeShipmentStatus && kind !== 'cancelled' && kind !== 'pickup_failed') {
    Object.assign(shipmentPatch, { dispatch_note: null, shiprocket_error: null, shipment_note: null, last_fulfillment_error: null });
    Object.assign(orderPatch, { dispatch_note: null, shiprocket_error: null, shipment_note: null });
    if (/pickup generated|pickup scheduled/i.test(rawStatus)) {
      fulfillmentStatus = 'pickup_scheduled';
      shipmentPatch.fulfillment_status = fulfillmentStatus;
      orderPatch.fulfillment_status = fulfillmentStatus;
    }
  }

  if (kind === 'pickup_failed') {
    fulfillmentStatus = shipment.fulfillment_status || 'pickup_scheduled';
    const reason = snapshot.reason || rawStatus;
    const nextAttempt = snapshot.pickupScheduledDate ? ` · Next scheduled attempt: ${snapshot.pickupScheduledDate}` : '';
    dispatchNote = `Pickup update from Shiprocket: ${reason}${nextAttempt}`;
    shipmentPatch.shipment_status = rawStatus;
    shipmentPatch.shipment_note = dispatchNote;
    shipmentPatch.dispatch_note = dispatchNote;
    shipmentPatch.fulfillment_status = fulfillmentStatus;
    orderPatch.fulfillment_status = fulfillmentStatus;
    orderPatch.dispatch_note = dispatchNote;
    orderPatch.shipment_status = rawStatus;
  } else if (kind === 'cancelled') {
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
    order_id: shipment.order_id,
    event: kind,
    tracking_status: rawStatus,
    fulfillment_status: fulfillmentStatus,
    dispatch_note: dispatchNote,
    awb_code: kind === 'cancelled' ? null : (snapshot.awb || shipment.awb_code || null),
    courier_name: courierName,
    pickup_scheduled_date: kind === 'cancelled' ? null : (snapshot.pickupScheduledDate || shipment.pickup_scheduled_date || null),
    edd: kind === 'cancelled' ? null : (snapshot.edd || shipment.edd || null),
    shipping_label_url: kind === 'cancelled' ? null : (shipment.shipping_label_url || null),
    latest_scan_location: latestScanLocation,
    latest_scan_at: scanAt,
    tracking_history: history,
    delivery_executive_name: snapshot.deliveryExecutiveName || shipment.delivery_executive_name || null,
    delivery_executive_phone: snapshot.deliveryExecutivePhone || shipment.delivery_executive_phone || null,
    delivered_at: kind === 'delivered' ? orderPatch.delivered_at : (shipment.delivered_at || null),
  };
}
