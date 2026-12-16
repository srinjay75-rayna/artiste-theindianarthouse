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
  assert.match(route, /storage\.from\('coa-assets'\)\.download\(expectedSignaturePath\)/);
  assert.match(route, /artist_signature_verified: signatureVerified/);
  assert.match(route, /artist_signature_fallback: !signatureVerified/);
  assert.match(route, /supabase\.storage\.from\('artist-masters'\)\.download\(path\)/);
  assert.match(route, /gallery-image-fallback/);
  assert.match(route, /public\/sample-master-test\.tif/);
  assert.match(route, /exact_artwork_test: true/);
  assert.match(route, /photography_master_gradation_matrix: settings\?\.photography_master_gradation_matrix/);
  assert.match(route, /selected_artwork_id: sampleArtwork\.id/);
  assert.match(route, /selected_artist_id: artist\.id/);
  assert.match(route, /substrate = canonicalCoaMetadata\.substrate_specs \|\| substrate/);
  assert.match(route, /label: canonicalCoaMetadata\.edition_grade_name/);
  assert.match(route, /TEST-ONLY FALLBACK MASTER/);
  assert.match(route, /master_fallback_notice: masterDelivery\.fallbackNotice/);
  assert.doesNotMatch(route, /sampleCoaArtist|ART-SAMPLE-COA-G1-01|findSampleMasterLink\(supabase\)/);
});

test('Host test-dispatch UI sends exact artwork, substrate, size, variant and presentation', async () => {
  const ui = await read('components/OwnerCommerceSettings.js');
  assert.match(ui, /const \[testArtworkId, setTestArtworkId\] = useState\(''\)/);
  assert.match(ui, /const payload = \{ grade, artworkId: testArtworkId, test_contract_version: 2 \}/);
  assert.match(ui, /payload\.substrateKey = testSubstrateKey/);
  assert.match(ui, /payload\.exactSizeLabel = testExactSizeLabel/);
  assert.match(ui, /payload\.presentationFormat = testPresentationFormat/);
  assert.match(ui, /TEST SELECTED PHOTO & COA/);
});

test('test COA carries an explicit non-collector warning', async () => {
  const route = await read('app/api/owner/honeycomb-dispatch-test/route.js');
  const coa = await read('lib/coaGenerator.js');
  assert.match(route, /test_only: true/);
  assert.match(route, /ARTISTE-EXACT-PHOTO-COA-TEST-/);
  assert.match(route, /test_coa_contract: 'exact-photo-coa-v2'/);
  assert.match(coa, /details\.test_only === true/);
  assert.match(route, /ARTISTE™ INTERNAL TEST — NOT A CUSTOMER/);
  assert.doesNotMatch(coa, /TEST PREVIEW · NOT A COLLECTOR CERTIFICATE/);
});

test('generic COA layout preview cannot borrow a real Artist name or signature', async () => {
  const preview = await read('app/api/owner/coa-preview/route.js');
  assert.match(preview, /ARTISTE-COA-DESIGN-SPECIMEN/);
  assert.match(preview, /Artiste™ Studio/);
  assert.match(preview, /signature_storage_path: ''/);
  assert.match(preview, /collector_name: 'Artiste™ Design Archive'/);
  assert.match(preview, /layout_only: true/);
  assert.doesNotMatch(preview, /\.from\('artists'\)/);
  assert.doesNotMatch(preview, /order\('created_at'/);
});

test('exact selected-photo COA endpoint requires its versioned request contract and exposes the exact attached PDF bytes', async () => {
  const route = await read('app/api/owner/honeycomb-dispatch-test/route.js');
  const alias = await read('app/api/owner/exact-photo-coa-test/route.js');
  assert.match(route, /test_contract_version\) !== 2/);
  assert.match(route, /test_coa_contract: 'exact-photo-coa-v2'/);
  assert.match(route, /const attachments = \[\{[\s\S]*?content: testPdf/);
  assert.match(route, /coa_pdf_base64: testPdf\.toString\('base64'\)/);
  assert.match(route, /createHash\('sha256'\)\.update\(testPdf\)/);
  assert.match(route, /coa_attachment_filename: coaFilename/);
  assert.match(alias, /honeycomb-dispatch-test\/route/);
});

test('selected-photo COA test requires the exact Artist-owned signature and actual capture year', async () => {
  const route = await read('app/api/owner/honeycomb-dispatch-test/route.js');
  const coa = await read('lib/coaGenerator.js');
  assert.match(route, /signatures\/artist_\$\{artist\.id\}_sign\.png/);
  assert.match(route, /artist_signature_bytes: signatureBytes \|\| undefined/);
  assert.match(route, /require_artist_signature: signatureVerified/);
  assert.match(route, /allow_signature_fallback: !signatureVerified/);
  assert.match(route, /const captureYear = Number\(sampleArtwork\.capture_year\)/);
  assert.match(route, /no other signature will be substituted/);
  assert.match(coa, /const explicit = cleanVariable\([\s\S]*?item\.capture_year/);
  assert.match(coa, /YEAR NOT RECORDED/);
  assert.match(coa, /selected Artist signature was not embedded/);
  assert.match(coa, /details\.exact_artwork_test === true/);
  assert.match(coa, /selected Artist has no saved signature image/);
  assert.match(coa, /exact linked Artist name, artwork title and signature owner/);
});

test('Host preview shows the byte-identical attached PDF and verifies signature owner plus SHA-256', async () => {
  const ui = await read('components/OwnerCommerceSettings.js');
  assert.match(ui, /api\/owner\/exact-photo-coa-test/);
  assert.match(ui, /window\.crypto\.subtle\.digest\('SHA-256', bytes\)/);
  assert.match(ui, /artist_signature_verified === true \|\| data\.artist_signature_fallback === true/);
  assert.match(ui, /Selected Artist calligraphic fallback/);
  assert.match(ui, /OPEN EXACT ATTACHED PDF/);
  assert.match(ui, /DOWNLOAD EXACT ATTACHMENT/);
  assert.match(ui, /iframe title="Exact selected-artwork test COA PDF"/);
});

test('generic COA button and PDF filename cannot be mistaken for the selected-artwork COA', async () => {
  const dashboard = await read('components/AdminDashboard.js');
  const preview = await read('app/api/owner/coa-preview/route.js');
  assert.match(dashboard, /GENERIC LAYOUT ONLY · NOT AN ARTWORK COA/);
  assert.match(preview, /This is a design specimen only/);
  assert.match(preview, /ARTISTE-COA-DESIGN-SPECIMEN\.pdf/);
  assert.doesNotMatch(preview, /artwork_year: String\(now\.getFullYear\(\)\)/);
});

test('capture year is loaded for Host selection, persisted through order and print-lab snapshot, and required before COA issue', async () => {
  const commerce = await read('app/api/owner/commerce-settings/route.js');
  const order = await read('app/api/create-order/route.js');
  const dispatch = await read('lib/print-lab-dispatch.js');
  const coa = await read('lib/coaGenerator.js');
  const migration = await read('schema-v50-photography-capture-year.sql');
  assert.match(commerce, /host_profit_markup_pct,capture_year/);
  assert.match(commerce, /capture_year: painting\.capture_year/);
  assert.match(order, /photo_aspect_ratio,capture_year,gallery_images/);
  assert.match(order, /captureYear < 1800 \|\| captureYear > 3000/);
  assert.match(order, /capture_year: isPhotographerPrint \? Number\(painting\.capture_year\)/);
  assert.match(dispatch, /capture_year: item\.capture_year/);
  assert.match(dispatch, /Artwork Capture Year/);
  assert.match(coa, /COA cannot be issued[\s\S]*?saved capture year/);
  assert.match(migration, /add column if not exists capture_year integer/);
});

test('Grade II Canvas COA material text does not hardcode Gallery Wrap presentation', async () => {
  const gradation = await importSource('lib/photography-master-gradation.js');
  const canvas = gradation.resolvePhotographyCoaMetadata({ photography_substrate_key: 'grade_2_canvas', edition_grade: 2 });
  assert.match(canvas.substrate_specs, /Daguerre Canvas 400 gsm/);
  assert.match(canvas.substrate_specs, /Polycotton Archival Canvas/);
  assert.doesNotMatch(canvas.substrate_specs, /Gallery Wrap/);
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


test('generic layout preview uses placeholders only and never draws an Artist signature', async () => {
  const preview = await read('app/api/owner/coa-preview/route.js');
  const coa = await read('lib/coaGenerator.js');
  const alias = await read('app/api/owner/exact-photo-coa-test/route.js');
  assert.match(preview, /layout_only: true/);
  assert.doesNotMatch(coa, /ARTWORK TITLE PLACEHOLDER/);
  assert.doesNotMatch(coa, /ARTIST NAME PLACEHOLDER/);
  assert.doesNotMatch(coa, /SIGNATURE OMITTED · LAYOUT ONLY/);
  assert.doesNotMatch(coa, /MATERIAL PLACEHOLDER — NOT A PRODUCTION SPECIFICATION/);
  assert.match(coa, /if \(!signatureEmbedded && details\.layout_only !== true\)/);
  assert.match(coa, /ARCHIVE NO\. ART:/);
  assert.match(coa, /12-Color Archival Pigment Inks/);
  assert.match(alias, /export const runtime = 'nodejs'/);
  assert.match(alias, /export async function POST\(request\)/);
});

test('exact-artwork COA uses the exact Host matrix and validates returned artwork ID in Host UI', async () => {
  const coa = await read('lib/coaGenerator.js');
  const route = await read('app/api/owner/honeycomb-dispatch-test/route.js');
  const ui = await read('components/OwnerCommerceSettings.js');
  assert.match(coa, /details\.photography_master_gradation_matrix \|\| details\.item\?\.photography_master_gradation_matrix/);
  assert.match(coa, /photography_master_gradation_matrix: masterGradationMatrix/);
  assert.match(route, /photography_master_gradation_matrix: settings\?\.photography_master_gradation_matrix/);
  assert.match(ui, /data\.selected_artwork_id\) !== String\(testArtworkId\)/);
  assert.match(ui, /data\.selected_artist_id\) !== String\(data\.artist_id\)/);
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
