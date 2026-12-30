import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateOfferQuote, validateOfferSelection } from '../lib/inclusive-offers.mjs';

const offer = { enabled: true, version: 2, offer_type: 'buy_x_get_y', buy_quantity: 1, reward_quantity: 2, qualifying_artwork_ids: ['a'], reward_artwork_ids: ['b', 'c'], same_artist_and_pickup_only: false, allow_stacking: false, minimum_host_pool_rupees: 10 };
const works = [
  { id: 'a', artistId: 'one', pickupPincode: '110001', pickupLocation: 'A', optInVersion: 2, available: true, quantity: 1, artworkPrice: 1000, packingCost: 20, platformCommissionRate: .3 },
  { id: 'b', artistId: 'two', pickupPincode: '400001', pickupLocation: 'B', optInVersion: 2, available: true, quantity: 1, artworkPrice: 100, packingCost: 95, platformCommissionRate: .3 },
  { id: 'c', artistId: 'two', pickupPincode: '400001', pickupLocation: 'B', optInVersion: 2, available: true, quantity: 1, artworkPrice: 100, packingCost: 95, platformCommissionRate: .3 },
];
const parcels = works.map((work) => ({ verified: true, insured: true, workIds: [work.id], allowance: 30 }));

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
