import assert from 'node:assert/strict';
import test from 'node:test';
import { isOwnerWaivedBaseline, validateDomesticAllowanceEvidence, selectVerifiedInsuredCourier } from '../lib/inclusive-allowance-evidence.mjs';

const quotes = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'remote'].map((zone, index) => [zone, { destination_pincode: '110001', insured: true, service_id: 12, maximum_insured_value_rupees: 10000, quoted_at: '2026-12-29T00:00:00Z', rate_rupees: 100 + index * 10 }]));
test('allowance approval requires all insured zones, remote PIN and risk provisions', () => {
  const evidence = { quotes, insurance_rupees: 10, remote_fee_rupees: 20, parcel_discrepancy_rupees: 5 };
  assert.deepEqual(validateDomesticAllowanceEvidence(evidence, 185), { minimum_allowance_rupees: 185, highest_quoted_zone: 'remote' });
  assert.throws(() => validateDomesticAllowanceEvidence(evidence, 184.99), /below/);
  assert.throws(() => validateDomesticAllowanceEvidence({ ...evidence, quotes: { ...quotes, E: { ...quotes.E, insured: false } } }, 185), /insured/);
});

test('private checkout selection excludes unapproved and studio pickup services', () => {
  const approved = { quotes: { A: { service_id: 12 } } };
  assert.deepEqual(selectVerifiedInsuredCourier([
    { delivery_mode: 'studio_pickup', courier_company_id: -102, rate: 0 },
    { delivery_mode: 'shiprocket', courier_company_id: 99, rate: 10 },
    { delivery_mode: 'shiprocket', courier_company_id: 12, rate: 50 },
  ], approved), { delivery_mode: 'shiprocket', courier_company_id: 12, rate: 50 });
});

test('equal insured rates prefer the highest carrier rating', () => {
  const service = { delivery_mode: 'shiprocket', rate: 50 };
  const quotes = { A: { service_id: 1 }, B: { service_id: 2 }, C: { service_id: 3 } };
  const selected = selectVerifiedInsuredCourier([
    { ...service, courier_company_id: 1, rating: 3 },
    { ...service, courier_company_id: 2, rating: '4.8' },
    { ...service, courier_company_id: 3, rate: 51, rating: 5 },
  ], { quotes });
  assert.equal(selected.courier_company_id, 2);
});

test('the explicit owner baseline waiver can use the cheapest live Shiprocket quote', () => {
  const evidence = { source: 'host_baseline_pending_quotes', launch_waiver: 'owner approved' };
  assert.equal(isOwnerWaivedBaseline(evidence), true);
  assert.equal(isOwnerWaivedBaseline({ source: 'host_baseline_pending_quotes' }), false);
  const courier = selectVerifiedInsuredCourier([
    { delivery_mode: 'studio_pickup', courier_company_id: -102, rate: 0 },
    { delivery_mode: 'shiprocket', courier_company_id: 12, rate: 180 },
    { delivery_mode: 'shiprocket', courier_company_id: 13, rate: 160 },
  ], evidence);
  assert.equal(courier.courier_company_id, 13);
});
