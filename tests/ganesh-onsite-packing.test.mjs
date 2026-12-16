import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = async (relative) => readFile(path.join(root, relative), 'utf8');

test('Host Ganesh settings contain contact and on-site coordination only, not an office address form', async () => {
  const ui = await source('components/GaneshPartnerSettings.js');
  assert.match(ui, /On-site packing at the Painter/);
  assert.doesNotMatch(ui, /Partner Office \/ Dispatch Address|Full packing partner office address|lookupIndianPincode|values\.pincode|values\.address/);
  assert.match(ui, /PRIVATE GANESH PACKING BUFFER/);
  assert.match(ui, /Packing & Courier Coordination Instructions/);
});

test('Ganesh settings API does not require or persist a partner office address', async () => {
  const api = await source('app/api/owner/packer-dispatch/route.js');
  assert.doesNotMatch(api, /body\.address|body\.pincode|partner_address|partner_landmark|partner_locality|partner_city|partner_state|partner_pincode/);
  assert.match(api, /Painter’s registered studio \/ home as the courier pickup address/);
});

test('Ganesh partner contact lookup reads no office-address fields', async () => {
  const helper = await source('lib/packer-dispatch.js');
  const lookup = helper.slice(helper.indexOf('export async function getGaneshPartnerContact'), helper.indexOf('function partnerContactBlock'));
  assert.doesNotMatch(lookup, /partner_address|partner_landmark|partner_locality|partner_city|partner_state|partner_pincode/);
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

test('post-payment pickup registration always uses Painter address and partner as coordinator', async () => {
  const processor = await source('lib/order-processing.js');
  const resolver = processor.slice(processor.indexOf('async function resolveCourierPickupPartner'), processor.indexOf('export async function saveArtistLedger'));
  assert.doesNotMatch(resolver, /GANESH_STUDIO_HUB|partner_address|partner_pincode|partner_city|partner_state|partnerOfficeAddress|useGaneshHub/);
  assert.match(resolver, /On-site packing by/);
  assert.match(resolver, /shiprocketPickupLocation: ''/);
  assert.match(resolver, /const shipAddress = fullPainterPickupAddress/);
});

test('courier pickup groups remain associated with the Painter, never a Ganesh hub', async () => {
  const shiprocket = await source('lib/shiprocket.js');
  const grouping = shiprocket.slice(shiprocket.indexOf('export function groupPaintingsByPickup'), shiprocket.indexOf('async function getRatesForGroup'));
  assert.doesNotMatch(grouping, /GANESH_STUDIO_HUB|isGaneshHubPacking|Ganesh Studio Hub/);
  assert.match(grouping, /String\(painting\.artist_id \|\| 'artiste-owner'\)/);
  assert.match(grouping, /painting\.artist_name \|\| 'Artiste™ Studio'/);
});

test('Ganesh dispatch email uses the actual Painter shipment pickup address and does not print an office address', async () => {
  const helper = await source('lib/packer-dispatch.js');
  assert.doesNotMatch(helper, /partner_address|partner_landmark|partner_locality|partner_city|partner_state|partner_pincode|Office:/);
  assert.match(helper, /row\.pickup_address/);
  assert.match(helper, /Painter studio \/ home courier pickup address & PIN/);
  assert.match(helper, /attends the Painter’s registered studio \/ home/);
});


test('Host can edit and persist the private Ganesh ₹1,500 buffer for eligible paintings', async () => {
  const ui = await source('components/GaneshPartnerSettings.js');
  const api = await source('app/api/owner/packer-dispatch/route.js');
  assert.match(ui, /partnerPackingBuffer: 1500/);
  assert.match(ui, /type="number" min="0" max="50000" step="1" value={values\.partnerPackingBuffer}/);
  assert.match(ui, /body: JSON\.stringify\(values\)/);
  assert.match(api, /body\.partnerPackingBuffer/);
  assert.match(api, /partner_packing_buffer_rupees: Math\.round\(partnerPackingBuffer\)/);
  assert.match(api, /between ₹0 and ₹50,000/);
});
