import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateInternationalDeliveredQuote } from '../lib/international-delivered-quote.mjs';

const input = {
  works: [{ id: 'a', category: 'Painting', presentation: 'rolled', safeToRoll: true, buyerAcceptedUnframed: true, framed: false, customsClassification: '9701', artworkPrice: 1000, artistPackingPayout: 50 }],
  parcels: [{ workIds: ['a'], insured: true, carrierQuoteId: 'carrier-1', measuredAt: '2026-12-29T00:00:00Z', weightKg: 2, lengthCm: 80, breadthCm: 15, heightCm: 15, insuredCarrierCost: 200 }],
  destination: { country: 'GB', postalCode: 'SW1A 1AA', address: 'London' },
  gatewayFeeRate: .0354, exportHandling: 30, fxCost: 20,
  validityEndsAt: '2027-01-01T00:00:00Z', dapAccepted: true, now: new Date('2026-12-29T00:00:00Z'),
};

test('international price uses measured insured parcels and a valid DAP quote', () => {
  const quote = calculateInternationalDeliveredQuote(input);
  assert.equal(quote.incoterm, 'DAP');
  assert.ok(quote.customer_total - Math.ceil(quote.customer_total * 100 * .0354) / 100 >= 1300);
});

test('international quote rejects unsafe rolling, silent frame removal, and unreviewed photographic customs codes', () => {
  assert.throws(() => calculateInternationalDeliveredQuote({ ...input, works: [{ ...input.works[0], framed: true }] }), /Rolling/);
  assert.throws(() => calculateInternationalDeliveredQuote({ ...input, works: [{ ...input.works[0], category: 'Photography', customsClassification: '9701' }] }), /review/);
  assert.throws(() => calculateInternationalDeliveredQuote({ ...input, dapAccepted: false }), /DAP/);
});

test('a DDP quote recovers duty, tax, brokerage and export margin before gateway fees', () => {
  const landedCosts = { country: 'GB', postalCode: 'SW1A 1AA', currency: 'INR',
    expiresAt: input.validityEndsAt, quoteReference: 'broker-1', duty: 80, importTax: 200, brokerage: 40 };
  const quote = calculateInternationalDeliveredQuote({ ...input, landedCosts, exportProfit: 100 });
  assert.equal(quote.import_charges, 320);
  assert.equal(quote.incoterm, 'DDP');
  assert.ok(quote.customer_total - quote.gateway_provision >= 1720);
  assert.throws(() => calculateInternationalDeliveredQuote({ ...input, landedCosts: { ...landedCosts, duty: null } }), /confirmed/);
});
