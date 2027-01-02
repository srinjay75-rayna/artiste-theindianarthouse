import test from 'node:test';
import assert from 'node:assert/strict';
import { affordableExpress, days, expressOnly, fasterDelivery, upgradeOption } from '../lib/faster-delivery.mjs';
import { locationDelivery } from '../lib/location-delivery.mjs';
import { signCheckoutPrice, verifyCheckoutPrice } from '../lib/checkout-pricing-signature.mjs';

const road = { delivery_mode: 'shiprocket', courier_company_id: 1, rate: 180, estimated_delivery_days: 6 };
const air = { ...road, courier_company_id: 2, rate: 500, estimated_delivery_days: '3 days' };

test('only explicit Express services qualify, regardless of price, brand or air flag', () => {
  const express = { ...air, courier_name: 'Studio Air Express', is_surface: false };
  assert.ok(expressOnly([express, { ...air, courier_name: 'Priority-Express' }]));
  assert.equal(expressOnly([]), false);
  for (const other of [road, { ...express, is_surface: true }, { ...express, courier_name: 'Standard Express Air' },
    { ...air, courier_name: 'Ecom Express' }, { ...air, courier_name: 'Air', rate: 5000 }, air]) {
    assert.equal(expressOnly([express, other]), false);
  }
});

test('transit estimates use reported days without guessing from a date or a range', () => {
  assert.equal(days(road), 6);
  assert.equal(days(air), 3);
  assert.equal(days({ etd: '2-4 days' }), null);
  assert.equal(days({ etd: '2027-03-12' }), null);
});

test('Express is capped at 10% per artwork and ₹500 across a basket', () => {
  for (const [base, cap] of [[1000, 100], [2000, 200], [2500, 250], [10000, 500]]) {
    assert.equal(affordableExpress(cap, base), true);
    assert.equal(affordableExpress(cap + 0.01, base), false);
  }
});

const parcel = rate => ({ courier_quote_rupees: rate, reference_allowance_rupees: 361.08, rounding_credit: 37.92 });
test('only the uncovered shipping difference is due, without using the artwork commission', () => {
  for (const [rate, expected] of [[250, 0], [361.09, 0], [399, 0], [399.01, .01], [499, 100], [599, 200]]) {
    const result = locationDelivery([parcel(rate)], 2899, 2000, .0236);
    assert.equal(result.extra, expected);
    assert.equal(result.gateway, Math.ceil((2899 + expected) * 100 * .0236) / 100);
  }
  assert.equal(locationDelivery([{ ...parcel(500), upgrade_paid: 101 }], 3000, 2000, .0236).extra, 0);
  assert.equal(locationDelivery([parcel(500)], 2600, 1800, .0236, { offer: true }).extra, 138.92);
});

test('unused shipping credit offsets costlier parcels and the remainder is allocated exactly', () => {
  assert.equal(locationDelivery([parcel(490), parcel(300)], 5798, 4000, .0236).extra, 0);
  const result = locationDelivery([parcel(499), parcel(299), parcel(599)], 8697, 6000, .0236);
  assert.equal(result.extra, 200);
  assert.deepEqual(result.shares, [66.67, 0, 133.33]);
});

test('cheapest strictly faster courier gets the shipping and rounding credit exactly once', () => {
  const choices = [road, { ...air, courier_company_id: 3, rate: 2000, estimated_delivery_days: 1 },
    { ...road, courier_company_id: 4, rate: 250 }, air];
  assert.deepEqual(upgradeOption(choices, road, 361.08, 37.92), { courier: air, extra: 101, days: 3 });
  assert.equal(upgradeOption(choices, road, 361.08, 0).extra, 138.92);
  assert.equal(upgradeOption(choices, road, 510, 0).extra, 0);
});

test('unknown, equal or slower estimates and invalid rates never trigger an upgrade', () => {
  for (const estimated_delivery_days of [0, null, 'unknown', '3-9', 6, 7]) {
    assert.equal(upgradeOption([{ ...air, estimated_delivery_days }], road, 180, 0), null);
  }
  assert.equal(upgradeOption([air], { ...road, estimated_delivery_days: null }, 180, 0), null);
  for (const rate of [0, -1, NaN, Infinity]) {
    assert.equal(upgradeOption([{ ...air, rate }], road, 180, 0), null);
  }
});

test('concurrent orders isolate speed choices and changing courier, rate or ETA invalidates the token', async () => {
  const secret = 'x'.repeat(32);
  const sign = () => signCheckoutPrice(['cart'], secret);
  const upgrade = [[2, 500, 3, 101]];
  const [fast, free] = await Promise.all([fasterDelivery.run(upgrade, async () => {
    await Promise.resolve();
    return sign();
  }), sign()]);
  const verify = token => verifyCheckoutPrice(token, ['cart'], secret);
  assert.ok(verify(free));
  assert.ok(!verify(fast));
  assert.ok(fasterDelivery.run(upgrade, () => verify(fast) && !verify(free)));
  for (const row of [[3, 500, 3, 101], [2, 501, 3, 102], [2, 500, 4, 101]]) {
    assert.ok(!fasterDelivery.run([row], () => verify(fast)));
  }
});
