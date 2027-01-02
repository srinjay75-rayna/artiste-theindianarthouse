import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateAllInclusivePrice, domesticPaintingMrpPaise, roundUpToNine } from '../lib/all-inclusive-pricing.mjs';

const slab = (kind, market = 'domestic', overrides = {}) => ({
  id: `${kind}-${market}`, version: 1, enabled: true, market,
  destination_group: market === 'domestic' ? 'IN' : 'GLOBAL', artwork_kind: kind,
  maximum_longest_side_cm: 80, maximum_chargeable_kg: 3,
  volumetric_safety_percent: 20, packing_buffer_rupees: 200,
  courier_buffer_rupees: 450, export_handling_buffer_rupees: market === 'domestic' ? 0 : 1500,
  gateway_fee_percent: 2.36, ...overrides,
});
const parcel = { length_cm: 40, breadth_cm: 30, height_cm: 5, weight_kg: 1 };
const price = (kind, extra = {}) => calculateAllInclusivePrice({
  artworkKind: kind, market: 'domestic', slabs: [slab(kind)], parcel,
  artworkBaseRupees: 1000, artistPayoutRupees: 300, ...extra,
});

test('rounds upward to a rupee price ending in 499 or 999', () => {
  assert.equal(roundUpToNine(899), 49900);
  assert.equal(roundUpToNine(49900), 49900);
  assert.equal(roundUpToNine(49901), 99900);
  assert.equal(roundUpToNine(99900), 99900);
  assert.equal(roundUpToNine(99901), 149900);
});

test('India painting MRP covers freight without increasing commission or adding a packing slab', () => {
  const result = price('painting_unframed', { artworkBaseRupees: 2500, artistPayoutRupees: 2000,
    slabs: [slab('painting_unframed', 'domestic', { courier_buffer_rupees: 361.08 })] });
  assert.equal(result.final_mrp_rupees, '2899.00');
  assert.equal(result.rounding_buffer_rupees, '37.92');
  assert.equal(result.artist_payout_rupees, '2000.00');
  assert.equal(result.gateway_buffer_rupees, '0.00');
  assert.equal(domesticPaintingMrpPaise(289900), 289900);
  assert.equal(domesticPaintingMrpPaise(289901), 299900);
  assert.equal(domesticPaintingMrpPaise(299901), 319900);
});

test('India paintings include only the artist packing cost and quoted freight', () => {
  const unframed = price('painting_unframed');
  const framed = price('painting_framed', { slabs: [slab('painting_framed', 'domestic', {
    packing_buffer_rupees: 350, courier_buffer_rupees: 700,
  })], artistPackingPayableRupees: 125 });
  assert.equal(unframed.quote_required, false);
  assert.equal(unframed.packing_buffer_rupees, '0.00');
  assert.equal(framed.packing_buffer_rupees, '0.00');
  assert.equal(framed.artist_packing_payable_rupees, '125.00');
  assert.ok(Number(framed.final_mrp_rupees) > Number(unframed.final_mrp_rupees));
  for (const result of [unframed, framed]) {
    const components = ['artwork_base', 'artist_packing_payable', 'packing_buffer', 'courier_buffer',
      'export_handling_buffer', 'gateway_buffer', 'rounding_buffer'];
    assert.equal(components.reduce((sum, key) => sum + Number(result[`${key}_rupees`]), 0).toFixed(2), result.final_mrp_rupees);
    assert.equal(Number(result.final_mrp_rupees) % 100, 99);
  }
});

test('photography production includes packing, so no separate packing buffer is added', () => {
  const result = price('photography', { productionCostInBaseRupees: 500 });
  assert.equal(result.packing_buffer_rupees, '0.00');
  assert.equal(result.production_cost_in_base_rupees, '500.00');
});

test('domestic oversized parcels use the largest tier before live surface pricing', () => {
  const result = price('painting_unframed', { parcel: { ...parcel, length_cm: 250, weight_kg: 30 },
    insuredCourierQuoteRupees: 100000 });
  assert.equal(result.quote_required, false);
  assert.equal(result.pricing_inputs.domestic_tier_exceeded, true);
});

test('international oversized parcels and courier overruns require a quote', () => {
  const common = { artworkKind: 'painting_unframed', market: 'international', destinationGroup: 'GLOBAL',
    slabs: [slab('painting_unframed', 'international')], parcel, artworkBaseRupees: 1000 };
  assert.equal(calculateAllInclusivePrice({ ...common, parcel: { ...parcel, length_cm: 200 } }).quote_required, true);
  assert.equal(calculateAllInclusivePrice({ ...common, insuredCourierQuoteRupees: 451 }).quote_required, true);
  const result = calculateAllInclusivePrice(common);
  assert.equal(result.quote_required, false);
  assert.equal(result.export_handling_buffer_rupees, '1500.00');
});
