import 'server-only';
import { buildNationalAllowance } from '@/lib/national-delivery-allowance';
import { chooseDomesticAllowance } from '@/lib/domestic-delivery-allowance';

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
  const verified = (data || []).filter(row => row.evidence?.source !== 'host_baseline_pending_quotes');
  const selected = chooseDomesticAllowance(verified, { pickupPincode, presentationKey, parcel });
  if (selected) return selected;
  return buildNationalAllowance(supabase, item, parcel, presentationKey);
}
