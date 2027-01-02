/** Pure calculation for a single, insured, all-inclusive INR artwork price. */
const money = (value, name, allowZero = true) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || (!allowZero && number === 0) || Math.abs(Math.round(number * 100) - number * 100) > 1e-6) {
    throw new Error(`${name} must be a valid rupee amount`);
  }
  return Math.round(number * 100);
};
const positive = (value, name) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${name} must be positive`);
  return number;
};
const rupees = (paise) => (paise / 100).toFixed(2);

/** Returns the first whole-rupee price at or above the input ending in 499 or 999. */
export function roundUpToNine(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new Error('A non-negative paise amount is required');
  return Math.max(499, Math.ceil((paise + 100) / 50000) * 500 - 1) * 100;
}

// India paintings use the next listed ending (199 through 999), never 099.
export function domesticPaintingMrpPaise(subtotal) {
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) throw new Error('Invalid painting subtotal');
  const candidate = Math.ceil((subtotal + 100) / 10000) * 100 - 1;
  return (candidate % 1000 === 99 ? candidate + 100 : candidate) * 100;
}

/**
 * The parcel is the resolved packed parcel, not the unwrapped artwork.
 * Domestic overflow uses the largest enabled slab of its kind: the MRP stays
 * fixed and never becomes a checkout quote or an extra shipping charge.
 */
export function calculateAllInclusivePrice({
  artworkKind, market, destinationGroup, slabs, parcel, artworkBaseRupees,
  artistPayoutRupees = 0, artistPackingPayableRupees = 0,
  productionCostInBaseRupees = 0, insuredCourierQuoteRupees,
}) {
  if (!['painting_unframed', 'painting_framed', 'photography'].includes(artworkKind)) throw new Error('Invalid artwork kind');
  if (!['domestic', 'international'].includes(market)) throw new Error('Invalid market');
  const group = market === 'domestic' ? 'IN' : destinationGroup;
  if (market === 'international' && (!group || group === 'IN')) throw new Error('International destination group is required');
  const base = money(artworkBaseRupees, 'artwork base', false);
  const payout = money(artistPayoutRupees, 'artist payout');
  const artistPacking = money(artistPackingPayableRupees, 'artist packing payable');
  const production = money(productionCostInBaseRupees, 'production cost in base');
  if (payout + production > base) throw new Error('Artist payout and production cost exceed artwork base');
  const dimensions = ['length_cm', 'breadth_cm', 'height_cm'].map((key) => positive(parcel?.[key], key));
  const actualKg = positive(parcel?.billable_weight_kg ?? parcel?.dead_weight_kg ?? parcel?.weight_kg ?? parcel?.weight, 'parcel weight');
  const longestSideCm = Math.max(...dimensions);
  const volumetricKg = dimensions.reduce((result, side) => result * side, 1) / 5000;
  const candidates = (slabs || []).filter((slab) => slab.enabled && slab.market === market &&
    slab.destination_group === group && slab.artwork_kind === artworkKind)
    .sort((a, b) => Number(a.maximum_chargeable_kg) - Number(b.maximum_chargeable_kg) ||
      Number(a.maximum_longest_side_cm) - Number(b.maximum_longest_side_cm));
  if (!candidates.length) throw new Error('No enabled inclusive pricing slab for this market and artwork kind');
  const fits = (slab) => {
    const safety = positive(100 + Number(slab.volumetric_safety_percent), 'volumetric safety') / 100;
    return longestSideCm <= Number(slab.maximum_longest_side_cm) &&
      Math.max(actualKg, volumetricKg * safety) <= Number(slab.maximum_chargeable_kg);
  };
  const slab = candidates.find(fits) || (market === 'domestic' ? candidates.at(-1) : null);
  if (!slab) return { quote_required: true, reason: 'parcel_exceeds_international_slab' };
  const safetyPercent = Number(slab.volumetric_safety_percent);
  if (!Number.isFinite(safetyPercent) || safetyPercent < 0 || safetyPercent > 100) throw new Error('Invalid volumetric safety percent');
  const chargeableKg = Math.max(actualKg, volumetricKg * (1 + safetyPercent / 100));
  const domesticPainting = market === 'domestic' && artworkKind !== 'photography';
  const packing = domesticPainting || artworkKind === 'photography' ? 0 : money(slab.packing_buffer_rupees, 'packing buffer');
  const courier = money(slab.courier_buffer_rupees, 'courier buffer', false);
  const exportHandling = market === 'domestic' ? 0 : money(slab.export_handling_buffer_rupees, 'export handling buffer');
  if (market === 'international' && insuredCourierQuoteRupees != null &&
      money(insuredCourierQuoteRupees, 'insured courier quote') > courier) {
    return { quote_required: true, reason: 'insured_courier_exceeds_international_buffer' };
  }
  // For India paintings the platform pays the gateway from its share.
  const feePercent = domesticPainting ? 0 : Number(slab.gateway_fee_percent);
  if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent >= 20) throw new Error('Invalid gateway fee percent');
  const subtotal = base + artistPacking + packing + courier + exportHandling;
  let grossedUp = Math.ceil(subtotal / (1 - feePercent / 100));
  while (grossedUp - Math.ceil(grossedUp * feePercent / 100) < subtotal) grossedUp += 1;
  const gateway = grossedUp - subtotal;
  const final = domesticPainting ? domesticPaintingMrpPaise(subtotal) : roundUpToNine(grossedUp);
  return {
    quote_required: false,
    slab_id: slab.id,
    slab_version: slab.version,
    market,
    destination_group: group,
    artwork_kind: artworkKind,
    artwork_base_rupees: rupees(base),
    artist_payout_rupees: rupees(payout),
    artist_packing_payable_rupees: rupees(artistPacking),
    production_cost_in_base_rupees: rupees(production),
    packing_buffer_rupees: rupees(packing),
    courier_buffer_rupees: rupees(courier),
    export_handling_buffer_rupees: rupees(exportHandling),
    gateway_buffer_rupees: rupees(gateway),
    rounding_buffer_rupees: rupees(final - grossedUp),
    final_mrp_rupees: rupees(final),
    pricing_inputs: { longest_side_cm: longestSideCm, volumetric_weight_kg: volumetricKg,
      safety_percent: safetyPercent, chargeable_weight_kg: chargeableKg,
      domestic_tier_exceeded: market === 'domestic' && !fits(slab) },
  };
}
