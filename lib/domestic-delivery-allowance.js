import 'server-only';

const positive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

export function chargeableWeightKg(parcel, divisor = 5000) {
  const dead = Number(parcel?.weight_kg ?? parcel?.weight);
  const length = Number(parcel?.length_cm);
  const breadth = Number(parcel?.breadth_cm);
  const height = Number(parcel?.height_cm);
  if (![dead, length, breadth, height, divisor].every(positive)) throw new Error('Verified parcel dimensions and gross weight are required.');
  return Math.max(dead, length * breadth * height / divisor);
}

export function chooseDomesticAllowance(rows, { pickupPincode, presentationKey, parcel }) {
  const pin = String(pickupPincode || '');
  const presentation = String(presentationKey || '');
  if (!/^\d{6}$/.test(pin) || !presentation) throw new Error('A verified pickup origin and presentation are required.');
  const weight = chargeableWeightKg(parcel);
  const eligible = (Array.isArray(rows) ? rows : []).filter((row) =>
    row.enabled === true && Boolean(row.verified_at)
    && String(row.pickup_pincode) === pin
    && String(row.presentation_key) === presentation
    && Number(row.maximum_chargeable_kg) >= weight
    && Number(row.maximum_length_cm) >= Number(parcel.length_cm)
    && Number(row.maximum_breadth_cm) >= Number(parcel.breadth_cm)
    && Number(row.maximum_height_cm) >= Number(parcel.height_cm)
    && (row.evidence?.source !== 'live_reference_lanes' || (
      Date.parse(row.evidence.expires_at) > Date.now()
      && Number(row.evidence.declared_value) === Number(parcel.declaredValue)
    ))
    && positive(row.allowance_rupees)
  ).sort((a, b) => Number(a.maximum_chargeable_kg) - Number(b.maximum_chargeable_kg)
    || Number(a.allowance_rupees) - Number(b.allowance_rupees));
  const selected = eligible[0];
  return selected ? { id: selected.id, tier: selected.package_tier, allowance: Number(selected.allowance_rupees), chargeableWeightKg: weight, evidence: selected.evidence || {} } : null;
}
