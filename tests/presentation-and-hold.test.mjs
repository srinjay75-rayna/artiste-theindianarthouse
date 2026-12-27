import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const moduleFrom = async path => import('data:text/javascript;base64,' + Buffer.from(await read(path)).toString('base64'));
const { paintingWindow } = await moduleFrom('lib/painting-window.js');
const { payoutEligibleAt } = await moduleFrom('lib/payout-hold.js');

test('legacy display windows preserve measured clean uploads and reject uncertain bounds', () => {
  const photo = {naturalWidth:2000,naturalHeight:1000};
  const box = {xmin:250,xmax:750,ymin:0,ymax:1000};
  const full = {x:0,y:0,w:1,h:1};
  assert.deepEqual(paintingWindow(photo,box,12,12), {x:.25,y:0,w:.5,h:1});
  assert.deepEqual(paintingWindow(photo,box,24,12), full);
  assert.deepEqual(paintingWindow(photo,box,6,12), full);
  for (const invalid of [null,{}, {...box,xmin:-1},{...box,xmax:240},{...box,ymin:NaN}]) {
    assert.deepEqual(paintingWindow(photo,invalid), full);
  }
});

test('mentor settlement waits for delivery plus 72 hours and respects later release dates', async () => {
  const delivered_at = '2026-12-01T00:00:00+05:30';
  const release = Date.parse('2026-12-04T00:00:00+05:30');
  assert.equal(payoutEligibleAt({delivered_at}),release);
  assert.equal(payoutEligibleAt({delivered_at,payout_available_at:delivered_at}),release);
  assert.equal(payoutEligibleAt({delivered_at,payout_available_at:new Date(release+1000).toISOString()}),release+1000);
  for (const row of [{},{delivered_at:'invalid'},{delivered_at,payout_available_at:'invalid'}]) assert.equal(payoutEligibleAt(row),Infinity);
  for (const path of ['owner/mentor-payout','art-o-adda/mentor']) {
    const route = await read('app/api/'+path+'/route.js');
    assert.match(route,/Date.now\(\) < payoutEligibleAt\(payout\)[\s\S]+organization_payout_status: 'Paid'/);
  }
});

test('Host and homepage navigation keep only the intended sections', async () => {
  const host = await read('components/AdminDashboard.js');
  assert.match(host,/sticky top-0 z-40/);
  assert.doesNotMatch(host,/Ganesh|Packing & Dispatch Partners|packer-dispatch/);
  assert.match(await read('components/OwnerCommerceSettings.js'),/hidden=\{view !== 'art-o-adda'\}>\s*\{collapsedSections.artOAddaPickup/);
  const gallery = await read('components/GalleryClient.js');
  assert.doesNotMatch(gallery,/WeeklyJournalSection/);
  assert.match(gallery,/Official Studio Collective Partner[\s\S]+Meet Our[\s\S]+<CulturalFeed/);
});

test('profile polling and listing changes cannot enroll a creator or relist their works', async () => {
  const profile = await read('app/api/artist/profile/route.js');
  const get = profile.split('export async function POST')[0];
  assert.doesNotMatch(get,/isArtOAddaSessionRequest\(request\)/);
  assert.doesNotMatch(profile,/from\('paintings'\)\.update\(\{[^}]*is_approved/);
  assert.match(profile,/joining && !isArtOAddaSessionRequest/);
  for (const route of ['paintings','paintings/[id]']) {
    const code = await read('app/api/artist/'+route+'/route.js');
    assert.doesNotMatch(code,/forcedArtist|isArtOAddaSessionRequest/);
  }
});

test('unconfigured portal credentials fail closed and sessions stay separate', async () => {
  const load = async file => {
    const code = (await read('lib/'+file+'.js')).replace("import 'server-only';",'');
    return import('data:text/javascript;base64,'+Buffer.from('const process = {env:{}};'+code).toString('base64'));
  };
  const collective = await load('art-o-adda-session');
  const mentor = await load('pranab-roy-session');
  assert.equal(collective.artOAddaPasscodeMatches(''),false);
  assert.equal(mentor.verifyPranabRoyPasscode(''),false);
  assert.equal(mentor.verifyPranabRoySession(''),false);
  assert.equal(collective.isArtOAddaSessionRequest({headers:new Headers({cookie:'artiste_art_o_adda_session=%'})}),false);
});
