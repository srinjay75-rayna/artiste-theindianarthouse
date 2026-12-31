import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateOfferQuote, validateOfferSelection } from '../lib/inclusive-offers.mjs';
import { offerProgress } from '../lib/offer-progress.mjs';

const offer = { enabled: true, version: 2, offer_type: 'buy_x_get_y', buy_quantity: 1, reward_quantity: 2, qualifying_artwork_ids: ['a'], reward_artwork_ids: ['b', 'c'], same_artist_and_pickup_only: false, allow_stacking: false, minimum_host_pool_rupees: 10 };
const works = [
  { id: 'a', artistId: 'one', pickupPincode: '110001', pickupLocation: 'A', optInVersion: 2, available: true, quantity: 1, artworkPrice: 1000, packingCost: 20, platformCommissionRate: .3 },
  { id: 'b', artistId: 'two', pickupPincode: '400001', pickupLocation: 'B', optInVersion: 2, available: true, quantity: 1, artworkPrice: 100, packingCost: 95, platformCommissionRate: .3 },
  { id: 'c', artistId: 'two', pickupPincode: '400001', pickupLocation: 'B', optInVersion: 2, available: true, quantity: 1, artworkPrice: 100, packingCost: 95, platformCommissionRate: .3 },
];
const parcels = works.map((work) => ({ verified: true, insured: true, workIds: [work.id], allowance: 30 }));

function simulate(terms, quantities) {
  const selected = quantities.map((quantity, i) => ({ ...works[i], quantity, artworkPrice: 10000, packingCost: 0 }));
  return calculateOfferQuote({ offer: { ...offer, ...terms }, works: selected, feeRate: .0236,
    parcels: selected.flatMap((work, i) => Array(work.quantity).fill(parcels[i])) });
}

test('every Buy X Get Y combination fitting a 20-unit cart discounts exactly Y items', () => {
  for (let x = 1; x < 20; x++) for (let y = 1; y <= 20 - x; y++) {
    const result = simulate({ buy_quantity: x, reward_quantity: y }, [x, y]);
    assert.equal(result.discount, 10000 * y);
    assert.equal(result.parcel_count, x + y);
    assert.equal(Math.round(result.allocations.reduce((s, r) => s + r.gross_allocation, 0) * 100), Math.round(result.captured_sale * 100));
  }
});

test('overlapping works must use different copies, repeated sets and excess units price correctly', () => {
  const both = { ...offer, reward_quantity: 1, reward_artwork_ids: ['a', 'b'] };
  assert.deepEqual(offerProgress(both, [works[0]]), { cycles: 0, bought: 1, earned: 0, unrelated: 0 });
  assert.throws(() => simulate(both, [1]), /incomplete/);
  assert.equal(simulate(both, [2]).discount, 10000);
  assert.equal(simulate(both, [3, 2]).discount, 20000);
  assert.throws(() => simulate(both, [1, 1, 1]), /unrelated/);
  assert.throws(() => simulate({ ...both, same_artist_and_pickup_only: true }, [1, 1]), /same artist/);
});

test('selected work percentage and fixed offers, expired and exhausted offers', () => {
  const terms = { offer_type: 'discount', qualifying_artwork_ids: ['a','b'], reward_artwork_ids: [] };
  assert.equal(simulate({ ...terms, discount_percent: 10 }, [2,1]).discount, 3000);
  assert.equal(simulate({ ...terms, discount_rupees: 500 }, [2,1]).discount, 500);
  assert.throws(() => simulate({ ...terms, ends_at: '2020-01-01' }, [1]), /ended/);
  assert.throws(() => simulate({ ...terms, maximum_redemptions: 1, redeemed_count: 1 }, [1]), /sold out/);
});

test('Buy 1 Get 2 accounts for separate parcels and rejects insolvent free works', () => {
  assert.throws(() => calculateOfferQuote({ offer, works, parcels, feeRate: .0354 }), /positive net pool/);
});

test('offers require current artist opt-in and stock; Buy X Get Y stacks with an existing discount', () => {
  assert.throws(() => validateOfferSelection(offer, [{ ...works[0], optInVersion: 1 }, ...works.slice(1)]), /accept/);
  assert.throws(() => validateOfferSelection(offer, [{ ...works[0], available: false }, ...works.slice(1)]), /available/);
  assert.throws(() => calculateOfferQuote({ offer, works, parcels, feeRate: .0354, existingDiscount: true }), /positive net pool/);
  const ordinary = { ...offer, offer_type: 'discount', discount_percent: 10, reward_quantity: 0 };
  assert.throws(() => calculateOfferQuote({ offer: ordinary, works, parcels, feeRate: .0354, existingDiscount: true }), /stack/);
});
