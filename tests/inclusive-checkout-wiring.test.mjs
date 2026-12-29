import assert from 'node:assert/strict';
import test from 'node:test';
import { signCheckoutPrice, verifyCheckoutPrice } from '../lib/checkout-pricing-signature.mjs';
import { validateOfferSelection, calculateOfferQuote } from '../lib/inclusive-offers.mjs';

test('a signed price expires and changes to selection, packing, origin, dimensions or allowance require a new quote', () => {
  const secret = 'a'.repeat(32);
  const binding = ['customer', '560001', 'framed', 40, '700001', [50,40,4], 150];
  const now = 1800000000000;
  const token = signCheckoutPrice(binding, secret, now);
  assert.ok(verifyCheckoutPrice(token, binding, secret, now));
  assert.equal(verifyCheckoutPrice(token, binding, secret, now + 600000), false);
  for (let i = 0; i < binding.length; i++) {
    assert.equal(verifyCheckoutPrice(token, binding.with(i, 'changed'), secret, now), false);
  }
});

test('overlapping BOGO sets consume separate purchased and rewarded units', () => {
  const offer = { enabled: true, version: 2, offer_type: 'buy_x_get_y', buy_quantity: 1, reward_quantity: 1,
    qualifying_artwork_ids: ['a'], reward_artwork_ids: ['a'], same_artist_and_pickup_only: true };
  const work = { id: 'a', artistId: 'artist', optInVersion: 2, available: true, quantity: 1,
    pickupPincode: '560001', pickupLocation: 'Studio', artworkPrice: 1000, platformCommissionRate: .25 };
  assert.throws(() => validateOfferSelection(offer, [work]), /incomplete/);
  const parcel = { verified: true, insured: true, workIds: ['a'], allowance: 50 };
  const quote = calculateOfferQuote({ offer, works: [{ ...work, quantity: 3 }], parcels: [parcel, parcel, parcel], feeRate: .0236 });
  assert.equal(quote.discount, 1000);
  assert.equal(quote.parcel_count, 3);
});
