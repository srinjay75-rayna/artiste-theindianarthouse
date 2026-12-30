import 'server-only';
import { createHash } from 'node:crypto';
import { buildNationalAllowance } from '@/lib/national-delivery-allowance';
import { chargeableWeightKg, chooseDomesticAllowance } from '@/lib/domestic-delivery-allowance';
import { isOwnerWaivedBaseline } from '@/lib/inclusive-allowance-evidence.mjs';

export function allowancePresentationKey(item = {}) {
  if (item.category === 'Photography' || item.creator_role === 'Photographer' || item.print_lab_managed === true) {
    const grade = Number(item.edition_grade || item.selectedPhotographyGrade?.grade || 1);
    const format = String(item.photography_presentation_format || item.photographyPresentationFormat || 'only_print');
    const size = String(item.edition_size_option || item.photographySizeOption || '');
    if (!Number.isInteger(grade) || grade < 1 || grade > 5 || !size) throw new Error('An exact photography grade and size are required for delivery pricing.');
    return `photo:${grade}:${size}:${format}`;
  }
  const selection = String(item.art_o_adda_presentation_key || item.presentation_key || item.presentation_options?.default_key || 'unframed');
  return `painting:${selection}`;
}

export async function loadDomesticAllowance(supabase, item, parcel) {
  const pickupPincode = String(item?.pickup_pincode || '').trim();
  const presentationKey = allowancePresentationKey(item);
  if (!/^\d{6}$/.test(pickupPincode)) throw new Error('The artwork pickup PIN must be verified before delivery pricing.');
  const { data, error } = await supabase.from('domestic_delivery_allowances')
    .select('id,pickup_pincode,presentation_key,package_tier,maximum_chargeable_kg,allowance_rupees,maximum_length_cm,maximum_breadth_cm,maximum_height_cm,evidence,enabled,verified_at')
    .eq('pickup_pincode', pickupPincode)
    .eq('presentation_key', presentationKey)
    .eq('enabled', true);
  if (error) throw error;
  const selected = chooseDomesticAllowance(data || [], { pickupPincode, presentationKey, parcel });
  if (selected) return selected;
  // The Host explicitly approved a provisional ₹250 national baseline. Materialize
  // the exact pickup, presentation and measured parcel key for new works on demand.
  if (process.env.ARTISTE_DOMESTIC_ALLOWANCES_VERIFIED === 'true') {
    const { data: baselines, error: baselineError } = await supabase.from('domestic_delivery_allowances')
      .select('allowance_rupees,evidence').eq('package_tier', 'baseline-host-edit-250').eq('enabled', true).limit(1);
    if (baselineError) throw baselineError;
    const baseline = baselines?.[0];
    if (baseline && isOwnerWaivedBaseline(baseline.evidence)) {
      const packageTier = `owner-baseline-${createHash('sha256').update(JSON.stringify([pickupPincode, presentationKey, parcel])).digest('hex')}`;
      const row = { pickup_pincode: pickupPincode, presentation_key: presentationKey, package_tier: packageTier,
        maximum_chargeable_kg: Math.ceil(chargeableWeightKg(parcel) * 1000) / 1000,
        maximum_length_cm: Number(parcel.length_cm), maximum_breadth_cm: Number(parcel.breadth_cm),
        maximum_height_cm: Number(parcel.height_cm), allowance_rupees: Number(baseline.allowance_rupees),
        evidence: baseline.evidence, enabled: true, verified_at: new Date().toISOString() };
      const { error: insertError } = await supabase.from('domestic_delivery_allowances')
        .upsert(row, { onConflict: 'pickup_pincode,presentation_key,package_tier', ignoreDuplicates: true });
      if (insertError) throw insertError;
      const { data: exact, error: readError } = await supabase.from('domestic_delivery_allowances')
        .select('id,package_tier,allowance_rupees,evidence').eq('pickup_pincode', pickupPincode)
        .eq('presentation_key', presentationKey).eq('package_tier', packageTier).single();
      if (readError) throw readError;
      return { id: exact.id, tier: exact.package_tier, allowance: Number(exact.allowance_rupees), evidence: exact.evidence };
    }
  }
  return buildNationalAllowance(supabase, item, parcel, presentationKey);
}
