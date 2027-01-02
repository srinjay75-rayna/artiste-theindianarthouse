import test from 'node:test';
import assert from 'node:assert/strict';
import { fasterDelivery, upgradeOption } from '../lib/faster-delivery.mjs';
import { signCheckoutPrice, verifyCheckoutPrice } from '../lib/checkout-pricing-signature.mjs';

const road = { delivery_mode: 'shiprocket', courier_company_id: 1, rate: 180, estimated_delivery_days: 6 };
const air = { ...road, courier_company_id: 2, rate: 500, estimated_delivery_days: '3 days' };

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
