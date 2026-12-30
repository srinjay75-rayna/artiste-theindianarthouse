const zones = ['A', 'B', 'C', 'D', 'E', 'remote'];
export const isOwnerWaivedBaseline = (evidence) => evidence?.source === 'host_baseline_pending_quotes'
  && typeof evidence?.launch_waiver === 'string' && evidence.launch_waiver.length > 0;
const cents = (value) => {
  const number = Number(value);
  if (value === null || value === '' || !Number.isFinite(number) || number < 0) throw new Error('Allowance evidence needs non-negative verified costs.');
  return Math.round(number * 100);
};

export function validateDomesticAllowanceEvidence(evidence, allowanceRupees) {
  if (!evidence || typeof evidence !== 'object') throw new Error('Real Shiprocket Zone A–E and remote quote evidence is required.');
  const quoteCents = zones.map((zone) => {
    const quote = evidence.quotes?.[zone];
    if (!quote || !/^\d{6}$/.test(String(quote.destination_pincode || '')) || quote.insured !== true || !Number.isInteger(Number(quote.service_id)) || Number(quote.service_id) <= 0 || !quote.quoted_at || cents(quote.maximum_insured_value_rupees) <= 0) throw new Error(`A dated insured Shiprocket ${zone} quote, declared-value limit and destination PIN are required.`);
    const date = new Date(quote.quoted_at);
    if (!Number.isFinite(date.getTime())) throw new Error(`The ${zone} quote date is invalid.`);
    return cents(quote.rate_rupees);
  });
  const insurance = cents(evidence.insurance_rupees);
  const remoteFee = cents(evidence.remote_fee_rupees);
  const discrepancy = cents(evidence.parcel_discrepancy_rupees);
  const required = Math.max(...quoteCents) + insurance + remoteFee + discrepancy;
  if (cents(allowanceRupees) < required) throw new Error('The national allowance is below the largest verified insured quote plus risk provisions.');
  return { minimum_allowance_rupees: required / 100, highest_quoted_zone: zones[quoteCents.indexOf(Math.max(...quoteCents))] };
}

export function selectVerifiedInsuredCourier(couriers, evidence) {
  const waived = isOwnerWaivedBaseline(evidence);
  const approvedIds = new Set(evidence?.source === 'live_reference_lanes' ? evidence.covered_services.map(Number) : zones.map((zone) => Number(evidence?.quotes?.[zone]?.service_id)).filter((id) => Number.isInteger(id) && id > 0));
  const eligible = (couriers || []).filter((courier) => courier.delivery_mode === 'shiprocket'
    && (waived ? Number(courier.courier_company_id) > 0 : approvedIds.has(Number(courier.courier_company_id)))
    && Number.isFinite(Number(courier.rate)) && Number(courier.rate) >= 0);
  const rating = courier => Number.parseFloat(courier.rating) || 0;
  return eligible.sort((a, b) => Number(a.rate) - Number(b.rate)
    || rating(b) - rating(a)
    || Number(a.courier_company_id) - Number(b.courier_company_id))[0] || null;
}
