import { ensureShiprocketPickupLocation } from '@/lib/shiprocket';
import { normaliseIndianPhone } from '@/lib/india-address';

export function validateArtOAddaStudioPickup(input = {}) {
  const row = {
    contact_name: String(input.contact_name || input.full_name || '').trim(),
    name: String(input.contact_name || input.full_name || '').trim(),
    phone: normaliseIndianPhone(input.phone || ''),
    address: String(input.address || '').trim(),
    landmark: String(input.landmark || '').trim(),
    locality: String(input.locality || '').trim(),
    city: String(input.city || '').trim(),
    state: String(input.state || '').trim(),
    pincode: String(input.pincode || '').replace(/\D/g, '').slice(0, 6),
    shiprocketPickupLocation: 'Art O Adda Studio',
    pickup_location: String(input.pickup_location || 'Art O Adda Studio').trim(),
    email: String(input.email || process.env.SHIPROCKET_EMAIL || '').trim().toLowerCase(),
  };
  if (!row.contact_name || row.contact_name.length > 120) throw new Error('Enter the studio pickup contact name.');
  if (!/^\d{10}$/.test(row.phone)) throw new Error('Enter a valid 10-digit Indian studio contact number.');
  if (!row.address || row.address.length > 1000) throw new Error('Enter the complete Art O Adda studio street address.');
  if (row.landmark.length > 160 || !row.locality || row.locality.length > 120) throw new Error('Enter the studio locality and a valid landmark.');
  if (!row.city || row.city.length > 100 || !row.state || row.state.length > 100) throw new Error('Enter the studio city and State / UT.');
  if (!/^\d{6}$/.test(row.pincode)) throw new Error('Enter a valid 6-digit studio pickup PIN code.');
  row.phone = `+91${row.phone}`;
  row.contact_name = row.name;
  row.full_name = row.name;
  return row;
}

export async function registerArtOAddaStudioPickup(input = {}) {
  const pickup = validateArtOAddaStudioPickup(input);
  const registration = await ensureShiprocketPickupLocation({
    type: 'painter',
    name: pickup.contact_name,
    phone: pickup.phone,
    email: pickup.email,
    address: pickup.address,
    landmark: pickup.landmark,
    locality: pickup.locality,
    city: pickup.city,
    state: pickup.state,
    pincode: pickup.pincode,
    shiprocketPickupLocation: 'Art O Adda Studio',
    pickup_notes: 'Art O Adda Collective studio pickup · Kolkata',
  });
  pickup.pickup_location = registration?.pickupLocation || pickup.pickup_location || 'Art O Adda Studio';
  pickup.shiprocketPickupLocation = pickup.pickup_location;
  pickup.shiprocket_registered = Boolean(registration?.registered);
  pickup.shiprocket_fallback_used = Boolean(registration?.fallbackUsed);
  return pickup;
}
