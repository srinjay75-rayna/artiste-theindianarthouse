import assert from 'node:assert/strict';
import test from 'node:test';
import { gatewayGrossUp, inclusiveDomesticPrice, allocateProRata, collaborativeOfferPools, reconcileInclusiveOrder, allocateCapturedByWork } from '../lib/inclusive-order-economics.mjs';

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

test('gateway gross-up covers rounded fees across domestic fee rates and paise amounts', () => {
  for (const rate of [0.0236, 0.0354]) {
    for (let basePaise = 1; basePaise <= 10000; basePaise += 1) {
      const quote = gatewayGrossUp(basePaise / 100, rate);
      const chargedPaise = Math.round(quote.customer_total * 100);
      assert.ok(chargedPaise - Math.ceil(chargedPaise * rate) >= basePaise);
      assert.equal(chargedPaise - basePaise, Math.round(quote.gateway_provision * 100));
    }
  }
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

test('artist packing payout stays separate from the discounted artwork split', () => {
  const quote = collaborativeOfferPools({ capturedSale: 100, gatewayFee: 3, works: [{ id: 'a', preOfferArtworkPrice: 100, packingCost: 10, artistPackingPayable: 10, shippingCost: 20, platformCommissionRate: .3 }] });
  assert.equal(quote.allocations[0].net_pool, 67);
  assert.equal(quote.allocations[0].artist_packing_payout, 10);
  assert.equal(quote.allocations[0].artist_payout, quote.allocations[0].artist_artwork_payout + 10);
});

test('private logistics reserve and ordinary margin reconcile to the captured paise', () => {
  const row = reconcileInclusiveOrder({ captured: 1200, gatewayFee: 42.48, courierCost: 80, deliveryAllowance: 100, artistPackingPayout: 25, otherDirectCosts: 10, artistArtworkPayout: 700, mentorPayout: 50 });
  assert.equal(row.host_logistics_reserve, 20);
  assert.equal(row.host_profit, 292.52);
  assert.equal(row.host_ordinary_margin, 272.52);
  assert.equal(row.gateway_fee + row.courier_expense + row.artist_packing_payout + row.other_direct_costs + row.artist_artwork_payout + row.mentor_payout + row.host_profit, row.captured);
  assert.throws(() => reconcileInclusiveOrder({ captured: 100, gatewayFee: 5, courierCost: 90, deliveryAllowance: 50, artistArtworkPayout: 50 }), /negative/);
});

test('captured shipment allocations reconcile exactly for partial refunds', () => {
  const allocation = allocateCapturedByWork(100.01, [{ id: 'a', preOfferArtworkPrice: 50 }, { id: 'b', preOfferArtworkPrice: 50 }]);
  assert.deepEqual(allocation, [{ work_id: 'a', captured_amount: 50.01 }, { work_id: 'b', captured_amount: 50 }]);
});
