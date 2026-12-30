import { gatewayGrossUp } from './inclusive-order-economics.mjs';

const amount = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error('A verified non-negative quote amount is required.');
  return number;
};

export function validateInternationalPresentation(work) {
  if (!work?.id || !work.presentation || !work.customsClassification) throw new Error('The exact work, presentation and reviewed customs classification are required.');
  if (work.presentation === 'rolled' && (!work.safeToRoll || !work.buyerAcceptedUnframed || work.framed)) throw new Error('Rolling requires a safe work and the buyer’s explicit unframed acceptance.');
  if (work.framed && !work.customHandlingApproved) throw new Error('Framed international work requires approved custom handling.');
  if (work.framed && work.glazing !== 'acrylic' && work.glazing !== 'plexiglass') throw new Error('Couriered frames require acrylic or plexiglass glazing.');
  if (work.category === 'Photography' && (work.customsClassification === '9701' || work.customsClassification === '4911') && !work.classificationReviewed) throw new Error('Photographic print classification needs product-specific review.');
  return true;
}

export function calculateInternationalDeliveredQuote(input) {
  if (!input.dapAccepted) throw new Error('The buyer must accept DAP duties and import taxes before payment.');
  return prepareInternationalDeliveredQuote(input);
}

export function prepareInternationalDeliveredQuote({ works, parcels, destination, gatewayFeeRate, exportHandling, fxCost, landedCosts, exportProfit = 0, validityEndsAt, now = new Date() }) {
  if (!destination?.country || !destination?.postalCode || !destination?.address) throw new Error('The exact destination is required.');
  if (!Number.isFinite(Date.parse(validityEndsAt)) || new Date(validityEndsAt) <= now) throw new Error('The international carrier quote has expired.');
  if (!Array.isArray(works) || !works.length || !Array.isArray(parcels) || !parcels.length) throw new Error('The selected works and measured parcels are required.');
  works.forEach(validateInternationalPresentation);
  const itemIds = new Set(works.map((work) => work.id));
  const assigned = new Set();
  for (const parcel of parcels) {
    if (parcel.insured !== true || !parcel.carrierQuoteId || !Number.isFinite(Date.parse(parcel.measuredAt)) || new Date(parcel.measuredAt) > now || ![parcel.weightKg, parcel.lengthCm, parcel.breadthCm, parcel.heightCm, parcel.insuredCarrierCost].every(value => Number.isFinite(Number(value)) && Number(value) > 0) || !Array.isArray(parcel.workIds) || !parcel.workIds.length || parcel.workIds.some((id) => !itemIds.has(id))) throw new Error('Each parcel needs a measured, insured carrier quote for its exact works.');
    for (const id of parcel.workIds) {
      if (assigned.has(id)) throw new Error('Each selected work must be assigned to one measured parcel.');
      assigned.add(id);
    }
  }
  if (assigned.size !== works.length) throw new Error('Every selected work needs a measured parcel.');
  const artwork = works.reduce((sum, work) => sum + amount(work.artworkPrice), 0);
  const packing = works.reduce((sum, work) => sum + amount(work.artistPackingPayout || 0), 0);
  const carrier = parcels.reduce((sum, parcel) => sum + amount(parcel.insuredCarrierCost), 0);
  const handling = amount(exportHandling);
  const fx = amount(fxCost);
  let importCharges = 0;
  if (landedCosts) {
    if (!landedCosts.quoteReference || landedCosts.country !== destination.country ||
      landedCosts.postalCode !== destination.postalCode || landedCosts.currency !== 'INR' ||
      !(Date.parse(landedCosts.expiresAt) >= Date.parse(validityEndsAt))) {
      throw new Error('A current duty-paid quote for this destination in INR is required.');
    }
    for (const key of ['duty', 'importTax', 'brokerage']) {
      if (typeof landedCosts[key] !== 'number') throw new Error('Enter confirmed duty, tax and brokerage, including confirmed zeros.');
      importCharges += amount(landedCosts[key]);
    }
  }
  const gross = gatewayGrossUp(artwork + packing + carrier + handling + fx + importCharges + amount(exportProfit), gatewayFeeRate);
  return {
    customer_total: gross.customer_total,
    gateway_provision: gross.gateway_provision,
    artwork_amount: artwork,
    artist_packing_payout: packing,
    insured_carrier_cost: carrier,
    export_handling: handling,
    fx_cost: fx,
    expires_at: new Date(validityEndsAt).toISOString(),
    import_charges: importCharges,
    export_profit: amount(exportProfit),
    incoterm: landedCosts ? 'DDP' : 'DAP',
    destination_duties_payable_by: landedCosts ? 'seller' : 'recipient',
  };
}
