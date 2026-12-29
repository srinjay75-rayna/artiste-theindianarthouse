import assert from 'node:assert/strict';
import test from 'node:test';
import { gatewayGrossUp, inclusiveDomesticPrice, allocateProRata, collaborativeOfferPools } from '../lib/inclusive-order-economics.mjs';

test('inclusive price covers each protected component and the maximum modeled fee', () => {
  const result = inclusiveDomesticPrice({ artworkPrice: 10000, packingPayable: 350, deliveryAllowance: 300, feeRate: 0.0236 });
  assert.equal(result.shipping_included, true);
  assert.equal(result.protected_base, 10650);
  assert.ok(result.customer_total - result.maximum_gateway_fee >= 10650);
  assert.ok(result.customer_total - 0.01 - Math.ceil((result.customer_total - 0.01) * 100 * 0.0236) / 100 < 10650);
  assert.throws(() => gatewayGrossUp(100, 1));
});

test('pro-rata promotional allocations reconcile to the paise', () => {
  assert.deepEqual(allocateProRata(10.01, [1, 1, 1]), [3.34, 3.34, 3.33]);
});

test('collaborative offer rejects a loss on one work even when the cart is positive', () => {
  const works = [
    { id: 'a', preOfferArtworkPrice: 1000, packingCost: 100, shippingCost: 100, platformCommissionRate: .2 },
    { id: 'b', preOfferArtworkPrice: 1000, packingCost: 400, shippingCost: 400, platformCommissionRate: .2 },
  ];
  assert.throws(() => collaborativeOfferPools({ capturedSale: 1500, gatewayFee: 35, works }), /no positive net pool/);
  const safe = collaborativeOfferPools({ capturedSale: 2000, gatewayFee: 40, works });
  assert.equal(safe.allocations.reduce((sum, row) => sum + row.gross_allocation, 0), 2000);
  assert.equal(safe.allocations.reduce((sum, row) => sum + row.gateway_allocation, 0), 40);
});
