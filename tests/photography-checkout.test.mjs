import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFile(path.join(root, relative), 'utf8').then(text => text.replace(/\r\n/g, '\n'));
const importSource = async (relative) => {
  const source = await read(relative);
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
};


test('Artist self-packing carton dimensions are entered and previewed in inches, with legacy centimetre values round-tripped safely', async () => {
  const artistPage = await read('app/artist/page.js');
  const packaging = await importSource('lib/painter-packaging.js');

  assert.match(artistPage, /Measured final outer carton \(inches\)/);
  assert.match(artistPage, /Length \(in\)/);
  assert.match(artistPage, /Breadth \(in\)/);
  assert.match(artistPage, /Height \(in\)/);
  assert.match(artistPage, /inchesAsCentimetres\(form\.manual_packed_length_in\)/);
  assert.match(artistPage, /centimetresAsInches\(painting\.presentation_options\?\.manual_packed_length_cm\)/);
  assert.match(artistPage, /centimetresAsInches\(parcel\.length_cm\)/);

  const parcel = packaging.calculatePainterParcel({
    artworkWidthIn: 18,
    artworkHeightIn: 24,
    framedStatus: 'Unframed',
    packagingMethod: 'flat_5ply_stretched_canvas',
    packagingDepthIn: 1.5,
    manualPackedDimensionsCm: {
      length_cm: 30 * 2.54,
      breadth_cm: 36 * 2.54,
      height_cm: 2.5 * 2.54,
    },
  });
  assert.deepEqual(
    [parcel.length_cm, parcel.breadth_cm, parcel.height_cm],
    [76.2, 91.44, 6.35],
  );
  assert.equal(parcel.dimensions_basis, 'measured_final_outer_package_dimensions');
  assert.match((await read('components/GalleryClient.js')), /cmToInchesLabel\(parcel\.length_cm\)/);
  assert.match((await read('components/OrderDocument.js')), /parcelInches\(packing\.package_length_cm\)/);
});

test('measured carton inches retain exact fractional dimensions through Shiprocket grouping and checkout displays inches', async () => {
  const packaging = await importSource('lib/painter-packaging.js');
  const shiprocketSource = await read('lib/shiprocket.js');
  const aggregateStart = shiprocketSource.indexOf('export function aggregatePackage(');
  const aggregateEnd = shiprocketSource.indexOf('\n}\n\nfunction originForPainting', aggregateStart) + 2;
  assert.ok(aggregateStart >= 0 && aggregateEnd > aggregateStart, 'Shiprocket parcel grouping helper exists');
  const aggregatePackage = vm.runInNewContext(`${shiprocketSource.slice(aggregateStart, aggregateEnd).replace('export function ', 'function ')}; aggregatePackage`, { Math, Number, Object, Array });
  const parcel = packaging.calculatePainterParcel({
    artworkWidthIn: 18,
    artworkHeightIn: 24,
    framedStatus: 'Unframed',
    packagingMethod: 'flat_5ply_stretched_canvas',
    packagingDepthIn: 1.5,
    manualPackedDimensionsCm: { length_cm: 30 * 2.54, breadth_cm: 36 * 2.54, height_cm: 2.5 * 2.54 },
  });
  assert.deepEqual([parcel.length_cm, parcel.breadth_cm, parcel.height_cm], [76.2, 91.44, 6.35]);
  const grouped = aggregatePackage([{ ...parcel, weight_kg: 1, price: 1000 }]);
  assert.deepEqual([grouped.length_cm, grouped.breadth_cm, grouped.height_cm], [91.44, 76.2, 6.35]);
  const gallery = await read('components/GalleryClient.js');
  const orderDocument = await read('components/OrderDocument.js');
  const adminDashboard = await read('components/AdminDashboard.js');
  assert.match(gallery, /cmToInchesLabel\(parcel\.length_cm\)/);
  assert.ok(gallery.includes('cmToInchesLabel(parcel.length_cm)} × ${cmToInchesLabel(parcel.breadth_cm)} × ${cmToInchesLabel(parcel.height_cm)} in.'));
  assert.match(orderDocument, /parcelInches\(packing\.package_length_cm\)/);
  assert.match(adminDashboard, /\['length_in', 'breadth_in', 'height_in'\]/);
});

test('Grade II 8 × 12 in Only Print uses the supplied ₹4,800 baseline', async () => {
  const pricing = await importSource('lib/photography-master-gradation.js');
  const matrix = pricing.defaultMasterGradationMatrix();
  const resolved = pricing.resolveMasterSizeVariant({ matrix, substrateKey: 'grade_2', sizeKey: '8x12', exactSizeLabel: '8 × 12 in', grade: 2 });
  assert.deepEqual({ width: resolved.width, height: resolved.height }, { width: 8, height: 12 });
  const amount = pricing.calculateMasterGradationPrice({ matrix, artistBaseFee: 1000, substrateKey: 'grade_2', sizeKey: '8x12', formatKey: 'only_print' });
  assert.equal(amount.collector_price, 4800);
});

test('A4 and A3 exact variants resolve to their own dimensions in the proper tiers', async () => {
  const pricing = await importSource('lib/photography-master-gradation.js');
  const matrix = pricing.defaultMasterGradationMatrix();
  const a4 = pricing.resolveMasterSizeVariant({ matrix, substrateKey: 'grade_2', sizeKey: '8x12', exactSizeLabel: 'A4 (8.27 × 11.69 in)', grade: 2 });
  const a3 = pricing.resolveMasterSizeVariant({ matrix, substrateKey: 'grade_2', sizeKey: '12x18_15x15', exactSizeLabel: 'A3 (11.69 × 16.54 in)', grade: 2 });
  assert.deepEqual({ width: a4.width, height: a4.height }, { width: 8.27, height: 11.69 });
  assert.deepEqual({ width: a3.width, height: a3.height }, { width: 11.69, height: 16.54 });
});

test('a smaller exact dimension cannot be priced through a larger tier or mismatched grade', async () => {
  const pricing = await importSource('lib/photography-master-gradation.js');
  const matrix = pricing.defaultMasterGradationMatrix();
  assert.throws(() => pricing.resolveMasterSizeVariant({ matrix, substrateKey: 'grade_2', sizeKey: '20x30_24x24', exactSizeLabel: '8 × 12 in', grade: 2 }), /does not belong/);
  assert.throws(() => pricing.resolveMasterSizeVariant({ matrix, substrateKey: 'grade_2', sizeKey: '8x12', exactSizeLabel: '8 × 12 in', grade: 4 }), /does not match/);
});

test('Grade II Canvas floating-frame baseline remains ₹6,990 for the first size group', async () => {
  const pricing = await importSource('lib/photography-master-gradation.js');
  const matrix = pricing.defaultMasterGradationMatrix();
  const amount = pricing.calculateMasterGradationPrice({ matrix, artistBaseFee: 1000, substrateKey: 'grade_2_canvas', sizeKey: '8x12', formatKey: 'gallery_wrap_floating_frame' });
  assert.equal(amount.collector_price, 6990);
});

test('a 4:3 photograph fits the 8 × 12 in envelope without cropping or stretching', async () => {
  const ratio = await importSource('lib/photography-ratio.js');
  const print = ratio.fitPhotographWithinSizeCap('4:3', 8, 12);
  assert.equal(print.label, '10.666 × 8 in');
  assert.ok(print.width <= 12 && print.height <= 8);
  assert.ok(Math.abs(print.width / print.height - 4 / 3) < 0.0002);
});

test('re-adding the same photograph replaces the previous size instead of preserving stale cart state', async () => {
  const gallery = await read('components/GalleryClient.js');
  const start = gallery.indexOf('function replaceCartSelection(');
  const end = gallery.indexOf('\nfunction photographySelectionFingerprint', start);
  assert.ok(start >= 0 && end > start, 'cart replacement helper exists');
  const replaceCartSelection = vm.runInNewContext(`${gallery.slice(start, end)}; replaceCartSelection`);
  const updated = replaceCartSelection([
    { id: 'photo-1', edition_size_option: '20x30_24x24', price: 9750 },
    { id: 'painting-2', price: 20000 },
  ], { id: 'photo-1', edition_size_option: '8x12', price: 4800 });
  assert.equal(updated.length, 2);
  assert.equal(updated[0].edition_size_option, '8x12');
  assert.equal(updated[0].price, 4800);
});

test('Shiprocket quote parsing keeps real priced services, removes duplicate IDs and rejects null/blank rates', async () => {
  const shiprocket = await read('lib/shiprocket.js');
  const start = shiprocket.indexOf('function compareCourierRates(');
  const end = shiprocket.indexOf('\n}\n\n/** Return only genuine Shiprocket', start) + 2;
  assert.ok(start >= 0 && end > start, 'Shiprocket quote mapper exists');
  const mockRequest = async () => ({ data: { available_courier_companies: [
    { courier_company_id: 10, courier_name: 'Courier A Surface', rate: 311, charge_weight: '0.5', freight_charge: 250, coverage_charges: 61 },
    { courier_company_id: 11, courier_name: 'Courier B Air', rate: 402, charge_weight: '1', other_charges: 62 },
    { courier_company_id: 10, courier_name: 'Courier A duplicate', rate: 325 },
    { courier_company_id: 12, courier_name: 'Missing rate', rate: null },
    { courier_company_id: 13, courier_name: 'Blank rate', rate: '' },
  ] } });
  const getRatesForGroup = vm.runInNewContext(`${shiprocket.slice(start, end).replace('export async function','async function')}; getRatesForGroup`, {
    shiprocketRequest: mockRequest, URLSearchParams, Map, Number, String, Math, Object,
  });
  const rows = await getRatesForGroup({ pickupPincode: '700001', package: { weight: 1, length_cm: 30, breadth_cm: 20, height_cm: 8, declaredValue: 4800 } }, '400001');
  assert.equal(rows.length, 2);
  assert.deepEqual(Array.from(rows, (row) => row.rate), [311, 402]);
  assert.equal(rows[0].charge_weight, 0.5);
  assert.equal(rows[0].freight_charge, 250);
  assert.equal(rows[0].coverage_charges, 61);
});

test('cart pricing, courier quoting and order creation all enforce the same exact-size rule', async () => {
  const files = await Promise.all([
    read('app/api/cart-bundle-pricing/route.js'),
    read('app/api/shipping-rates/route.js'),
    read('app/api/create-order/route.js'),
  ]);
  for (const source of files) assert.match(source, /resolveMasterSizeVariant/);
});

test('the screenshot total mismatch is detected before payment creation', async () => {
  const totals = await importSource('lib/checkout-totals.js');
  const cartDisplayed = { artworkSubtotal: 4800, shippingTotal: 311, packingTotal: 0, totalPayable: 5111 };
  const serverRecalculated = { artworkSubtotal: 9750, shippingTotal: 402, packingTotal: 0, totalPayable: 10152 };
  const mismatch = totals.findCheckoutTotalMismatch(cartDisplayed, serverRecalculated);
  assert.equal(mismatch.label, 'artwork subtotal');
  assert.equal(totals.findCheckoutTotalMismatch(cartDisplayed, cartDisplayed), null);
  assert.equal(totals.findCheckoutTotalMismatch({ ...cartDisplayed, shippingTotal: undefined }, cartDisplayed).label, 'live courier total');
});

test('Razorpay order creation requires expected totals and compares them before calling Razorpay', async () => {
  const gallery = await read('components/GalleryClient.js');
  const createOrder = await read('app/api/create-order/route.js');
  assert.match(gallery, /expectedTotals: \{ artworkSubtotal: fasterSelected \|\| locationExtra > 0 \? total : subtotal, shippingTotal, packingTotal, totalPayable: total \}/);
  const guard = createOrder.indexOf('const expectedTotals =');
  const createCall = createOrder.indexOf('await createRazorpayOrder(');
  assert.ok(guard > 0 && createCall > guard);
  assert.match(createOrder, /if \(!expectedTotals\)/);
  assert.match(createOrder, /findCheckoutTotalMismatch/);
  assert.match(createOrder, /The .* changed while checkout was being verified/);
});

test('post-payment route verifies customer/order ownership and routes captured payments to fulfilment automation', async () => {
  const verify = await read('app/api/verify-payment/route.js');
  const processing = await read('lib/order-processing.js');
  assert.match(verify, /validSignature\(orderId, paymentId, signature, secret\)/);
  assert.match(verify, /String\(order\.user_id\) !== String\(user\.id\)/);
  assert.match(verify, /processCapturedOrder\(\{ order, paymentId \}\)/);
  assert.match(processing, /confirm_artiste_payment/);
  assert.match(processing, /after\(async \(\) =>/);
  for (const name of ['saveArtistLedger', 'postPaidOrderAccounting', 'fulfilPaidOrder', 'sendCustomerOrderConfirmation', 'sendPainterSelfPackNotifications', 'sendPrintLabFulfilment']) {
    assert.match(processing, new RegExp(name));
  }
});

test('Grade I reference parcel formula is explicit and the 16 × 24 in 4:3 example reproduces 1.257 kg and 63 × 49 × 6 cm', async () => {
  const catalogue = await importSource('lib/photography-pricing.js');
  const ratio = await importSource('lib/photography-ratio.js');
  const route = await read('app/api/shipping-rates/route.js');
  const gradeOne = catalogue.PHOTOGRAPHY_GRADES.find((row) => row.grade === 1);
  assert.equal(gradeOne.substrate, 'Canson® Edition Etching Rag 310 gsm · 100% cotton archival paper');
  assert.equal(gradeOne.package.weight, 1);
  const fitted = ratio.fitPhotographWithinSizeCap('4:3', 16, 24);
  assert.equal(fitted.label, '21.333 × 16 in');
  const referenceArea = 12 * 18;
  const fittedArea = fitted.width * fitted.height;
  const estimatedDeadWeightKg = Math.max(1, Math.round(gradeOne.package.weight * Math.sqrt(fittedArea / referenceArea) * 1000) / 1000);
  assert.equal(estimatedDeadWeightKg, 1.257);
  const lengthCm = Math.ceil(Math.max(fitted.width, fitted.height) * 2.54 + 8);
  const breadthCm = Math.ceil(Math.min(fitted.width, fitted.height) * 2.54 + 8);
  assert.deepEqual({ lengthCm, breadthCm, heightCm: gradeOne.package.height_cm }, { lengthCm: 63, breadthCm: 49, heightCm: 6 });
  assert.equal(Number((lengthCm * breadthCm * gradeOne.package.height_cm / 5000).toFixed(4)), 3.7044);
  assert.match(route, /internal declared-weight estimate, NOT a PhotoStop[\s\S]*?weigh-in/i);
  assert.match(route, /Math\.sqrt\(\(width\*height\)\/baseArea\)/);
});

test('photography checkout does not display internal estimated weight or a zero packing charge', async () => {
  const gallery = await read('components/GalleryClient.js');
  const shipping = await read('app/api/shipping-rates/route.js');
  const createOrder = await read('app/api/create-order/route.js');
  assert.doesNotMatch(gallery, /system weight input/i);
  assert.match(gallery, /Shiprocket billable weight/);
  assert.match(gallery, /Fine-Art Photography MRP includes print preparation, selected presentation, protective packing and insured delivery/);
  assert.doesNotMatch(gallery, /hasSeparatePaintingPacking|Painting partner packing|Partner packing \(eligible paintings only\)/);
  assert.match(gallery, /Artist Protective Packaging/);
  assert.match(gallery, /Total MRP/);
  assert.doesNotMatch(gallery, /commission_rate|platform_fee|artist_payout|80\s*\/\s*20|75\s*\/\s*25/i);
  assert.match(shipping, /calculatePainterParcel/);
  assert.match(shipping, /packing_mode: 'self'/);
  assert.match(shipping, /painting\.print_lab_managed \|\| painting\.category === 'Photography'/);
  assert.match(createOrder, /self_packing_cost: money\(savedPackaging\.self_packing_cost/);
  assert.match(createOrder, /paintingPricing\.artist_payout \+ selfPackingCost/);
  assert.match(createOrder, /money\(\(price - selfPackingCost\) \* commissionRate\)/);
  assert.match(createOrder, /const insuredPackingAmount = money\(orderItems\.reduce/);
});

test('Grade I through Grade V material catalogue is complete and Grade I is not mislabeled Photo Rag 308 gsm', async () => {
  const catalogue = await importSource('lib/photography-pricing.js');
  const matrix = await importSource('lib/photography-master-gradation.js');
  const ownerSettings = await read('components/OwnerCommerceSettings.js');
  const grades = catalogue.PHOTOGRAPHY_GRADES;
  const gradeOnePrice = matrix.calculateMasterGradationPrice({ matrix: matrix.defaultMasterGradationMatrix(), artistBaseFee: 1000, substrateKey: 'grade_1', sizeKey: '8x12', formatKey: 'only_print' });
  assert.equal(gradeOnePrice.collector_price, 3200);
  assert.match(ownerSettings, /Grade I · The Cotton Sheet · Canson Edition Etching Rag 310 gsm/);
  assert.equal(grades.find((row) => row.grade === 1).substrate, 'Canson® Edition Etching Rag 310 gsm · 100% cotton archival paper');
  assert.match(grades.find((row) => row.grade === 2).substrate, /Photo Rag® Ultra Smooth 305 gsm/);
  assert.match(grades.find((row) => row.grade === 3).substrate, /Photo Rag® 308 gsm/);
  assert.match(grades.find((row) => row.grade === 4).substrate, /315 GSM.*Photo Rag Baryta/i);
  assert.match(grades.find((row) => row.grade === 5).substrate, /325 GSM.*Aluminum Dibond/i);
  assert.doesNotMatch(grades.find((row) => row.grade === 1).substrate, /308 gsm|Photo Rag/i);
});
