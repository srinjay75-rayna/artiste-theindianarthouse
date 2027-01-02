import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = async (relative) => readFile(path.join(root, relative), 'utf8');

test('retired partner is absent from dispatch, retry and label routing', async () => {
  for (const name of ['lib/order-processing.js','lib/packer-dispatch.js','app/api/shipping/schedule-pickup/route.js']) {
    assert.doesNotMatch(await source(name), /getGaneshPartnerContact|sendPartnerPackingNotifications|sendPartnerTestDispatch/);
  }
});

test('live courier rate quote always originates from the Painter studio pickup', async () => {
  const api = await source('app/api/shipping-rates/route.js');
  assert.doesNotMatch(api, /GANESH_STUDIO_HUB|partner_address|partner_pincode|useGaneshHub/);
  assert.match(api, /pickup_pincode: artist\.pickup_pincode/);
  assert.match(api, /pickup_location: artist\.pickup_location/);
  assert.match(api, /pickup_city: artist\.city/);
});

test('order creation snapshots the Painter address as the sole courier origin', async () => {
  const api = await source('app/api/create-order/route.js');
  assert.doesNotMatch(api, /GANESH_STUDIO_HUB|partner_address|partner_pincode|useGaneshHub|ganeshHubContact|shiprocket_pickup_address\s*:\s*useGaneshHub/);
  assert.match(api, /pickup_pincode: artist\.pickup_pincode/);
  assert.match(api, /pickup_address: artist\.pickup_address/);
  assert.match(api, /pickup_landmark: artist\.pickup_landmark/);
});

test('courier pickup groups remain associated with the Painter, never a Ganesh hub', async () => {
  const shiprocket = await source('lib/shiprocket.js');
  const grouping = shiprocket.slice(shiprocket.indexOf('export function groupPaintingsByPickup'), shiprocket.indexOf('async function getRatesForGroup'));
  assert.doesNotMatch(grouping, /GANESH_STUDIO_HUB|isGaneshHubPacking|Ganesh Studio Hub/);
  assert.match(grouping, /String\(painting\.artist_id \|\| 'artiste-owner'\)/);
  assert.match(grouping, /painting\.artist_name \|\| 'Artiste™ Studio'/);
});
