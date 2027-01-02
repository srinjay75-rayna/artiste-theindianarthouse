import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatePainterParcel } from '../lib/painter-packaging.js';
import { createPaintingFreightQuote } from '../lib/painting-freight.mjs';

const packed = calculatePainterParcel({ artworkWidthIn: 12, artworkHeightIn: 18,
  packagingMethod: 'flat_5ply_board', packagingDepthIn: 1 });
const parcel = { length_cm: packed.length_cm, breadth_cm: packed.breadth_cm,
  height_cm: packed.height_cm, weight: packed.weight_kg, declaredValue: 4500 };

test('fixed route sends the packed size and gross weight and selects the lowest paid road courier', async () => {
  const quote = createPaintingFreightQuote(async (group, pin) => {
    assert.deepEqual(group, { pickupPincode: '629702', package: parcel });
    assert.equal(pin, '190001');
    return [
      { courier_company_id: 10, rate: 400, is_surface: true },
      { courier_company_id: 20, rate: 183.25, is_surface: false },
      { courier_company_id: 30, rate: 361.08, courier_name: 'Test Surface' },
      { courier_company_id: -102, rate: 1 },
      { courier_company_id: 11, rate: 0 },
      { courier_company_id: 12, rate: NaN },
    ];
  });
  assert.equal(await quote({ ...parcel, pickup_pincode: '110001', delivery_pincode: '400001' }), 361.08);
});

test('concurrent requests share a rate, changes to packed inputs fetch fresh quotes', async () => {
  let calls = 0;
  const quote = createPaintingFreightQuote(async () => [{ courier_company_id: 1, is_surface: true, rate: ++calls }]);
  assert.deepEqual(await Promise.all([quote(parcel), quote(parcel)]), [1, 1]);
  assert.equal(await quote({ ...parcel, pickup_pincode: '560001' }), 1);
  for (const key of Object.keys(parcel)) await quote({ ...parcel, [key]: parcel[key] + 1 });
  assert.equal(calls, 6);
});

test('no estimated fallback or cached failure when Shiprocket has no price', async () => {
  let calls = 0;
  const quote = createPaintingFreightQuote(async () => ++calls === 1 ? [{ courier_company_id: 2, rate: 15, is_surface: false }] : [{ courier_company_id: 1, is_surface: true, rate: 99 }]);
  await assert.rejects(quote({ ...parcel, weight: 0 }));
  assert.equal(await quote(parcel), null);
  assert.equal(await quote(parcel), 99);
});
