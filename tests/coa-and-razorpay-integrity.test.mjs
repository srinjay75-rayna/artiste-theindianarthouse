import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFile(path.join(root, relative), 'utf8');
const importSource = async (relative) => {
  const source = await read(relative);
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
};

test('Grade II Canvas is canonically Grade II and always carries the real 400 gsm Daguerre material', async () => {
  const gradation = await importSource('lib/photography-master-gradation.js');
  const metadata = gradation.resolvePhotographyCoaMetadata({
    photography_substrate_key: 'grade_2_canvas',
    edition_grade: 2,
    edition_grade_name: 'Hahnemühle Daguerre Canvas 400 gsm',
    substrate_specs: 'Polycotton Archival Canvas · Gallery Wrap presentation',
  });
  assert.equal(metadata.edition_grade, 2);
  assert.equal(metadata.edition_grade_name, 'Grade II Canvas');
  assert.equal(metadata.photography_substrate_label, 'Grade II Canvas');
  assert.match(metadata.photography_material_label, /Daguerre Canvas 400 gsm/i);
  assert.match(metadata.substrate_specs, /Daguerre Canvas 400 gsm/i);
  assert.match(metadata.substrate_specs, /Polycotton Archival Canvas/i);
});

test('Grade II Photo Rag and Grade III Photo Rag remain separate from Grade II Canvas', async () => {
  const gradation = await importSource('lib/photography-master-gradation.js');
  const grade2 = gradation.resolvePhotographyCoaMetadata({ photography_substrate_key: 'grade_2', edition_grade: 2 });
  const canvas = gradation.resolvePhotographyCoaMetadata({ photography_substrate_key: 'grade_2_canvas', edition_grade: 2 });
  const grade3 = gradation.resolvePhotographyCoaMetadata({ photography_substrate_key: 'grade_3', edition_grade: 3 });
  assert.equal(grade2.edition_grade_name, 'Grade II');
  assert.match(grade2.substrate_specs, /305 gsm/i);
  assert.equal(canvas.edition_grade_name, 'Grade II Canvas');
  assert.match(canvas.substrate_specs, /400 gsm/i);
  assert.equal(grade3.edition_grade_name, 'Grade III');
  assert.match(grade3.substrate_specs, /308 gsm/i);
  assert.notEqual(grade2.substrate_specs, canvas.substrate_specs);
  assert.notEqual(grade3.substrate_specs, canvas.substrate_specs);
});

test('Grade II Canvas substrate key repairs stale Grade III legacy labels and paper details', async () => {
  const gradation = await importSource('lib/photography-master-gradation.js');
  const metadata = gradation.resolvePhotographyCoaMetadata({
    photography_substrate_key: 'grade_2_canvas',
    edition_grade: 3,
    edition_grade_name: 'Grade III — The Daguerre Canvas',
    photography_substrate_label: 'Grade III — The Daguerre Canvas',
    photography_material_label: '400 GSM German Hahnemühle Daguerre Canvas',
    substrate_specs: '308 GSM Hahnemühle Photo Rag · 100% cotton archival paper',
  });
  assert.equal(metadata.edition_grade, 2);
  assert.equal(metadata.edition_grade_name, 'Grade II Canvas');
  assert.equal(metadata.photography_substrate_label, 'Grade II Canvas');
  assert.equal(metadata.photography_material_label, 'Hahnemühle Daguerre Canvas 400 gsm');
  assert.match(metadata.substrate_specs, /400 gsm/i);
  assert.match(metadata.substrate_specs, /Polycotton Archival Canvas/i);
  assert.doesNotMatch(metadata.substrate_specs, /308 GSM|Photo Rag/i);
});

test('legacy 400 gsm Daguerre Canvas snapshots without a substrate key are inferred as Grade II Canvas', async () => {
  const gradation = await importSource('lib/photography-master-gradation.js');
  const metadata = gradation.resolvePhotographyCoaMetadata({
    edition_grade: 3,
    edition_grade_name: 'Grade III — The Daguerre Canvas',
    substrate_specs: '400 GSM German Hahnemühle Daguerre Canvas',
  });
  assert.equal(metadata.edition_grade, 2);
  assert.equal(metadata.photography_substrate_key, 'grade_2_canvas');
  assert.equal(metadata.edition_grade_name, 'Grade II Canvas');
});

test('stale Grade III substrate key is repaired when its actual saved material is 400 gsm Daguerre Canvas', async () => {
  const gradation = await importSource('lib/photography-master-gradation.js');
  const metadata = gradation.resolvePhotographyCoaMetadata({
    photography_substrate_key: 'grade_3',
    edition_grade: 3,
    edition_grade_name: 'Grade III — The Daguerre Canvas',
    photography_substrate_label: 'Grade III — The Daguerre Canvas',
    photography_material_label: '400 GSM German Hahnemühle Daguerre Canvas',
    substrate_specs: '400 GSM German Hahnemühle Daguerre Canvas · Gallery Wrap',
  });
  assert.equal(metadata.edition_grade, 2);
  assert.equal(metadata.photography_substrate_key, 'grade_2_canvas');
  assert.equal(metadata.edition_grade_name, 'Grade II Canvas');
  assert.match(metadata.substrate_specs, /400 gsm/i);
  assert.doesNotMatch(metadata.substrate_specs, /Photo Rag|308 GSM/i);
  const genuineGrade4 = gradation.resolvePhotographyCoaMetadata({
    photography_substrate_key: 'grade_4',
    edition_grade: 4,
    photography_material_label: 'Hahnemühle Photo Rag Baryta 315 gsm',
  });
  assert.equal(genuineGrade4.edition_grade, 4);
  assert.equal(genuineGrade4.photography_substrate_key, 'grade_4');
});

test('new purchase snapshots persist the substrate key, distinct grade label and full material description', async () => {
  const source = await read('app/api/create-order/route.js');
  assert.match(source, /photography_substrate_label: isPhotographerPrint \? \(painting\.selectedPhotographyGrade\.label/);
  assert.match(source, /photography_material_label: isPhotographerPrint \? \(painting\.selectedPhotographyGrade\.name/);
  assert.match(source, /substrate_specs: isPhotographerPrint \? \[painting\.selectedPhotographyGrade\.name, painting\.selectedPhotographyGrade\.substrate\]/);
  assert.match(source, /photography_substrate_key: isPhotographerPrint \? \(painting\.photographySubstrateKey/);
});

test('paid print-lab dispatch and COA both consume canonical saved substrate metadata', async () => {
  const dispatch = await read('lib/print-lab-dispatch.js');
  const coa = await read('lib/coaGenerator.js');
  assert.match(dispatch, /resolvePhotographyCoaMetadata\(item, matrix\)/);
  assert.match(dispatch, /buildPayload\(order, canonicalItem, masterMatrix\)/);
  assert.match(dispatch, /generateAndStoreOrderCoa\(supabase, order, canonicalItem, masterMatrix\)/);
  assert.match(dispatch, /linkedArtist\.artist_name/);
  assert.match(coa, /resolvePhotographyCoaMetadata\(item, masterGradationMatrix\)/);
  assert.match(coa, /serialGradeMatch/);
  assert.match(coa, /edition_grade_name: Number\(photographyMetadata\.edition_grade\) === 5[\s\S]*?photographyMetadata\.edition_grade_name/);
});

test('paid photography COA requires the exact saved Artist record and its signature path', async () => {
  const coa = await read('lib/coaGenerator.js');
  assert.match(coa, /if \(item\.print_lab_managed && !item\.artist_id\)/);
  assert.match(coa, /\.eq\('id', item\.artist_id\)/);
  assert.match(coa, /if \(item\.print_lab_managed && !artist\)/);
  assert.match(coa, /artist\?\.signature_storage_path/);
});

test('Photo Stop test dispatch requires an explicit photograph and never substitutes another Artist or a preview', async () => {
  const route = await read('app/api/owner/honeycomb-dispatch-test/route.js');
  assert.match(route, /const artworkId = clean\(body\.artworkId\)/);
  assert.match(route, /\.eq\('id', artworkId\)\.eq\('category', 'Photography'\)/);
  assert.match(route, /\.eq\('id', sampleArtwork\.artist_id\)/);
  assert.match(route, /findSignedArtworkMaster\(supabase, sampleArtwork\)/);
  assert.match(route, /storage\.from\('coa-assets'\)\.download\(signaturePath\)/);
  assert.match(route, /artist_signature_verified: true/);
  assert.match(route, /substrate = canonicalCoaMetadata\.substrate_specs \|\| substrate/);
  assert.match(route, /label: canonicalCoaMetadata\.edition_grade_name/);
  assert.match(route, /gallery preview will not be substituted/i);
  assert.doesNotMatch(route, /sampleCoaArtist|ART-SAMPLE-COA-G1-01|findSampleMasterLink\(supabase\)/);
});

test('Host test-dispatch UI sends exact artwork, substrate, size, variant and presentation', async () => {
  const ui = await read('components/OwnerCommerceSettings.js');
  assert.match(ui, /const \[testArtworkId, setTestArtworkId\] = useState\(''\)/);
  assert.match(ui, /payload\.artworkId =|const payload = \{ grade, artworkId: testArtworkId \}/);
  assert.match(ui, /payload\.substrateKey = testSubstrateKey/);
  assert.match(ui, /payload\.exactSizeLabel = testExactSizeLabel/);
  assert.match(ui, /payload\.presentationFormat = testPresentationFormat/);
  assert.match(ui, /TEST SELECTED PHOTO & COA/);
});

test('test COA carries an explicit non-collector warning', async () => {
  const route = await read('app/api/owner/honeycomb-dispatch-test/route.js');
  const coa = await read('lib/coaGenerator.js');
  assert.match(route, /test_only: true/);
  assert.match(route, /COA-\$\{coaSerial\}-TEST-ONLY\.pdf/);
  assert.match(coa, /details\.test_only === true/);
  assert.match(coa, /TEST PREVIEW · NOT A COLLECTOR CERTIFICATE/);
});

test('generic COA layout preview cannot borrow a real Artist name or signature', async () => {
  const preview = await read('app/api/owner/coa-preview/route.js');
  assert.match(preview, /ART-SAMPLE-LAYOUT-ONLY/);
  assert.match(preview, /Sample Artist — Not a Real Artist/);
  assert.match(preview, /signature_storage_path: ''/);
  assert.match(preview, /test_only: true/);
  assert.doesNotMatch(preview, /\.from\('artists'\)/);
  assert.doesNotMatch(preview, /order\('created_at'/);
});

test('legacy test-dispatch helper cannot send the old Grade III Canvas or static COA', async () => {
  const dispatch = await read('lib/print-lab-dispatch.js');
  assert.match(dispatch, /Deprecated legacy test dispatch disabled intentionally/);
  assert.match(dispatch, /sendHoneycombTestDispatchEmail\(\)[\s\S]*?throw new Error/);
  assert.doesNotMatch(dispatch, /createTestCertificatePdf/);
  assert.doesNotMatch(dispatch, /ART-TEST-0001/);
});

test('payment confirmation allocates editions using the canonical substrate grade and rewrites Grade II Canvas metadata', async () => {
  const schema = await read('database/schema.sql');
  const migration = await read('schema-v49-canonical-photography-coa-grade-mapping.sql');
  assert.match(schema, /lower\(coalesce\(p_item->>'photography_substrate_key', ''\)\) in \('', 'grade_2', 'grade_3'\)[\s\S]*?daguerre.{0,40}canvas[\s\S]*?= 'grade_3' then 3/);
  assert.match(schema, /artiste_canonical_photography_grade\(current_item\)/);
  assert.match(schema, /when substrate_key = 'grade_2_canvas' then 'Grade II Canvas'/);
  assert.match(schema, /Hahnemühle Daguerre Canvas 400 gsm/);
  assert.match(schema, /'-G' \|\| grade_no/);
  assert.match(migration, /create or replace function public\.confirm_artiste_payment/);
  assert.match(migration, /grade_2_canvas/);
  assert.match(migration, /create or replace function public\.confirm_artiste_payment_v23/);
  assert.match(migration, /public\.artiste_canonical_photography_grade\(requested\.value\)/);
  assert.match(migration, /grade_label := case[\s\S]*?when substrate_key = 'grade_2_canvas' then 'Grade II Canvas'/);
  const v23Function = migration.slice(migration.indexOf('create or replace function public.confirm_artiste_payment_v23'));
  assert.match(v23Function, /grade_no := public\.artiste_canonical_photography_grade\(current_item\)/);
  assert.match(v23Function, /public\.artiste_canonical_photography_grade\(requested\.value\) = grade_no/);
  const processing = await read('lib/order-processing.js');
  assert.match(processing, /photography_substrate_key \|\| ''\)\.toLowerCase\(\) === 'grade_5'/);
});

test('Razorpay verify route checks signature, order ownership, amount/currency and captured status', async () => {
  const verify = await read('app/api/verify-payment/route.js');
  assert.match(verify, /validSignature\(orderId, paymentId, signature, secret\)/);
  assert.match(verify, /String\(order\.user_id\) !== String\(user\.id\)/);
  assert.match(verify, /Number\(payment\.amount\) !== Number\(order\.amount_paise\)/);
  assert.match(verify, /payment\.status === 'authorized'/);
  assert.match(verify, /payment\.status !== 'captured'/);
  assert.match(verify, /processCapturedOrder\(\{ order, paymentId \}\)/);
});

test('Razorpay webhook verifies the raw-body HMAC and captured amount before shared idempotent processing', async () => {
  const webhook = await read('app/api/razorpay/webhook/route.js');
  const processing = await read('lib/order-processing.js');
  assert.match(webhook, /createHmac\('sha256', secret\)\.update\(rawBody\)/);
  assert.match(webhook, /safeEqualHex\(suppliedSignature, expectedSignature\)/);
  assert.match(webhook, /event\.event !== 'payment\.captured'/);
  assert.match(webhook, /Number\(payment\.amount\) !== Number\(order\.amount_paise\)/);
  assert.match(webhook, /processCapturedOrder\(\{ order, paymentId: payment\.id \}\)/);
  assert.match(processing, /confirm_artiste_payment/);
  assert.match(processing, /'already_paid'/);
  assert.match(processing, /after\(async \(\) =>/);
});

test('post-capture automation keeps accounting, shipments and partner/collector notifications in the shared pipeline', async () => {
  const processing = await read('lib/order-processing.js');
  for (const symbol of [
    'saveArtistLedger',
    'postPaidOrderAccounting',
    'fulfilPaidOrder',
    'sendCustomerOrderConfirmation',
    'sendPartnerPackingNotifications',
    'sendPainterSelfPackNotifications',
    'sendPrintLabFulfilment',
    'refreshOrderNotificationFlag',
  ]) assert.match(processing, new RegExp(symbol));
});

test('owner automation retry is restricted to admins and retries only already-paid orders', async () => {
  const route = await read('app/api/owner/orders/[orderId]/retry/route.js');
  const processing = await read('lib/order-processing.js');
  assert.match(route, /isAdminRequest\(request\)/);
  assert.match(route, /retryPaidOrderAutomation\(orderId\)/);
  assert.match(processing, /\.eq\('status', 'Paid'\)\.maybeSingle\(\)/);
  assert.match(processing, /Could not reset every notification status for retry/);
  for (const table of ['order_customer_notifications', 'packer_dispatches', 'print_lab_dispatches', 'painter_self_pack_dispatches', 'certificates']) {
    assert.match(processing, new RegExp(`from\\('${table}'\\)`));
  }
  assert.match(processing, /fulfilPaidOrder\(order\)/);
  assert.match(processing, /sendPrintLabFulfilment\(supabase, notificationOrder, items\)/);
  assert.match(processing, /refreshOrderNotificationFlag\(supabase, notificationOrder, items\)/);
});

test('legacy Grade I COA metadata resolves to the canonical Canson Edition Etching Rag 310 gsm material', async () => {
  const gradation = await importSource('lib/photography-master-gradation.js');
  const metadata = gradation.resolvePhotographyCoaMetadata({
    edition_grade: 1,
    edition_grade_name: 'Grade I',
    photography_material_label: '308 GSM Hahnemühle Photo Rag',
    substrate_specs: '308 GSM Hahnemühle Photo Rag · 100% cotton archival paper',
  });
  assert.equal(metadata.edition_grade, 1);
  assert.equal(metadata.edition_grade_name, 'Grade I');
  assert.equal(metadata.photography_substrate_key, 'grade_1');
  assert.equal(metadata.photography_material_label, 'Canson® Edition Etching Rag 310 gsm');
  assert.match(metadata.substrate_specs, /Canson® Edition Etching Rag 310 gsm/);
  assert.doesNotMatch(metadata.substrate_specs, /308 GSM|Hahnemühle Photo Rag/i);
});
