import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('storefront, cart, and checkout use the shared slab price path', () => {
  const service = source('lib/inclusive-domestic-quote.js');
  const unit = source('lib/inclusive-slab-pricing.js');
  const cart = source('app/api/cart-bundle-pricing/route.js');
  const checkout = source('app/api/create-order/route.js');
  const shipping = source('app/api/shipping-rates/route.js');
  const storefront = source('components/GalleryClient.js');
  assert.match(unit, /calculateAllInclusivePrice/);
  assert.match(service, /loadInclusiveSlabs/);
  assert.match(service, /Number\(a\.rate\) - Number\(b\.rate\)[\s\S]*Number\(b\.rating\)/);
  assert.match(service, /priceInclusiveUnit/);
  assert.match(cart, /priceInclusiveUnit\(supabase/);
  assert.match(checkout, /quoteInclusiveDomestic\(supabase/);
  assert.match(shipping, /action: 'inclusive_quote'/);
  assert.doesNotMatch(checkout, /config\.active && isInternational\) return NextResponse\.json\(\{ error: 'Request a delivered quote/);
  assert.doesNotMatch(shipping, /International delivery requires a confirmed delivered quote before payment/);
  assert.match(checkout, /if \(!inclusive\) shippingAmount =/);
  assert.match(checkout, /expectedTotals\.shippingTotal !== 0 \|\| expectedTotals\.packingTotal !== 0/);
  assert.match(checkout, /frozenSnapshot\.host_profit_rupees < 0/);
  assert.match(storefront, /Free Insured Shipping Across India/);
  assert.doesNotMatch(storefront, /Free delivery across India \?/);
});

test('upload and both Art O Adda approval paths warm the same pricing engine', () => {
  assert.match(source('lib/publish-artwork.js'), /warmInclusivePaintingPrice/);
  assert.match(source('app/api/admin/paintings/[id]/route.js'), /warmApprovedPaintingById/);
  assert.match(source('app/api/art-o-adda/mentor/route.js'), /warmApprovedPaintingById/);
  assert.match(source('app/api/photography/prices/route.js'), /calculateInclusiveUnit/);
});
