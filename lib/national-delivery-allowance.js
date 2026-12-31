import { createHash } from 'node:crypto';
import { getRatesForGroup } from '@/lib/shiprocket';
import { chargeableWeightKg } from '@/lib/domestic-delivery-allowance';

// Reference lanes set the advertised national allowance. Checkout independently
// verifies the actual PIN against that fixed allowance before taking payment.
const referencePins = ['110001', '400001', '600001', '700001', '781001', '744101'];
const pending = new Map();
const surfaceReserves = new Map();

export const isSurfaceCourier = row => row?.is_surface === true ||
  (row?.is_surface !== false && /\b(surface|ground|road)\b/i.test(String(row?.courier_name || '')));

/** Highest of the cheapest surface quotes on representative India delivery lanes. */
export async function quoteNationalSurfaceReserve(pickupPincode, parcel) {
  const pickup = String(pickupPincode || '');
  if (!/^\d{6}$/.test(pickup)) throw new Error('A verified pickup PIN is required for inclusive pricing.');
  const key = JSON.stringify([pickup, parcel.length_cm, parcel.breadth_cm, parcel.height_cm,
    parcel.billable_weight_kg ?? parcel.weight_kg ?? parcel.weight, parcel.declaredValue]);
  const cached = surfaceReserves.get(key);
  if (cached && cached.expires > Date.now()) return cached.amount;
  const settled = await Promise.allSettled(referencePins.map(async pin => {
    const options = await getRatesForGroup({ pickupPincode: pickup, package: parcel }, pin);
    const cheapest = options.filter(row => isSurfaceCourier(row) && Number(row.rate) > 0)
      .sort((a, b) => Number(a.rate) - Number(b.rate))[0];
    if (!cheapest) throw new Error(`A surface courier quote is unavailable for reference PIN ${pin}.`);
    return Number(cheapest.rate);
  }));
  const rates = settled.filter(result => result.status === 'fulfilled').map(result => result.value);
  if (!rates.length) throw new Error('No surface courier reference lane is currently available.');
  const amount = Math.max(...rates);
  surfaceReserves.set(key, { amount, expires: Date.now() + 15 * 60 * 1000 });
  return amount;
}

export async function buildNationalAllowance(db, item, parcel, presentationKey) {
  const policy = JSON.parse(process.env.ARTISTE_ART_TRANSIT_POLICY || 'null');
  const declared = Number(parcel.declaredValue);
  if (!policy?.reference || !(Date.parse(policy.expiresAt) > Date.now()) ||
    !Array.isArray(policy.courierIds) || !policy.courierIds.length ||
    !(Number(policy.maximumValue) >= declared) || !Number.isFinite(policy.premiumPercent) ||
    policy.premiumPercent < 0 || !Number.isFinite(policy.minimumPremium) || policy.minimumPremium < 0) return null;
  const pickup = String(item.pickup_pincode);
  const packageTier = 'live-' + createHash('sha256').update(JSON.stringify([item.id, presentationKey, parcel, policy])).digest('hex');
  if (pending.has(packageTier)) return pending.get(packageTier);
  const operation = (async () => {
    const lanes = await Promise.all(referencePins.map(async pin => {
      const rates = await getRatesForGroup({ pickupPincode: pickup, package: parcel }, pin);
      const rate = rates.find(row => policy.courierIds.includes(row.courier_company_id) && row.rate > 0);
      if (!rate) throw new Error('An insured reference lane needs a custom delivery quote.');
      return { pin, rate };
    }));
    const highest = Math.max(...lanes.map(({rate}) => rate.rate));
    const insurance = Math.ceil(Math.max(policy.minimumPremium, declared * policy.premiumPercent / 100));
    // Commercial reserve for an upward slab adjustment and one return leg.
    const discrepancy = Math.ceil(highest * .25);
    const returnProvision = Math.ceil(Math.max(highest, ...lanes.map(({rate}) => Number(rate.rto_charges) || 0)));
    const allowance = Math.ceil(highest + discrepancy + returnProvision + insurance);
    const evidence = {
      source: 'live_reference_lanes', covered_services: policy.courierIds, policy_reference: policy.reference,
      maximum_value: policy.maximumValue, expires_at: policy.expiresAt, declared_value: declared,
      insurance_rupees: insurance, remote_fee_rupees: returnProvision, parcel_discrepancy_rupees: discrepancy,
      lanes: lanes.map(({pin, rate}) => ({ destination_pincode: pin, service_id: rate.courier_company_id, rate_rupees: rate.rate })),
    };
    const row = { pickup_pincode: pickup, presentation_key: presentationKey, package_tier: packageTier,
      maximum_chargeable_kg: Math.ceil(chargeableWeightKg(parcel) * 1000) / 1000, maximum_length_cm: parcel.length_cm,
      maximum_breadth_cm: parcel.breadth_cm, maximum_height_cm: parcel.height_cm,
      allowance_rupees: allowance, enabled: true, verified_at: new Date().toISOString(), evidence };
    const { error } = await db.from('domestic_delivery_allowances').upsert(row, {
      onConflict: 'pickup_pincode,presentation_key,package_tier', ignoreDuplicates: true,
    });
    if (error) throw error;
    const result = await db.from('domestic_delivery_allowances').select('id,allowance_rupees,evidence,enabled')
      .eq('pickup_pincode', pickup).eq('presentation_key', presentationKey).eq('package_tier', packageTier).single();
    if (result.error) throw result.error;
    return result.data.enabled ? { id: result.data.id, tier: packageTier, allowance: Number(result.data.allowance_rupees), evidence: result.data.evidence } : null;
  })();
  pending.set(packageTier, operation);
  try { return await operation; } finally { pending.delete(packageTier); }
}
