// Monetary calculations for the inclusive-delivery order contract.
// Inputs are rupees; all allocations and outputs use integer paise.
const paise = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error('A non-negative monetary amount is required.');
  return Math.round(number * 100);
};
const rupees = (value) => value / 100;

export function gatewayGrossUp(baseRupees, feeRate) {
  const base = paise(baseRupees);
  const rate = Number(feeRate);
  if (!Number.isFinite(rate) || rate < 0 || rate >= 1) throw new Error('The payment fee rate is invalid.');
  // Round the customer charge upward so the fee cannot consume the protected base.
  let gross = Math.ceil(base / (1 - rate));
  // The processor can round its percentage charge up to a whole paisa.
  // A plain division can leave the protected base one paisa short.
  while (gross - Math.ceil(gross * rate) < base) gross += 1;
  const maximumFee = Math.ceil(gross * rate);
  return {
    customer_total: rupees(gross),
    protected_base: rupees(base),
    gateway_provision: rupees(gross - base),
    maximum_gateway_fee: rupees(maximumFee),
  };
}

export function inclusiveDomesticPrice({ artworkPrice, packingPayable = 0, deliveryAllowance, feeRate }) {
  const artwork = paise(artworkPrice);
  const packing = paise(packingPayable);
  const delivery = paise(deliveryAllowance);
  if (!artwork) throw new Error('An artwork price is required.');
  const gross = gatewayGrossUp(rupees(artwork + packing + delivery), feeRate);
  return {
    ...gross,
    artwork_amount: rupees(artwork),
    packing_payable: rupees(packing),
    delivery_allowance: rupees(delivery),
    shipping_included: true,
  };
}

export function allocateProRata(totalRupees, weights) {
  const total = paise(totalRupees);
  const values = weights.map((weight) => {
    const value = Number(weight);
    if (!Number.isFinite(value) || value < 0) throw new Error('Allocation weights must be non-negative.');
    return value;
  });
  const sum = values.reduce((current, value) => current + value, 0);
  if (!values.length || sum <= 0) throw new Error('Positive allocation weights are required.');
  const exact = values.map((value) => total * value / sum);
  const allocated = exact.map(Math.floor);
  const remainderOrder = exact.map((value, index) => ({ index, fraction: value - allocated[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let remaining = total - allocated.reduce((current, value) => current + value, 0), index = 0; remaining > 0; remaining -= 1, index += 1) {
    allocated[remainderOrder[index].index] += 1;
  }
  return allocated.map(rupees);
}

export function collaborativeOfferPools({ capturedSale, works, gatewayFee, minimumArtistPool = 0, minimumHostPool = 0 }) {
  if (!Array.isArray(works) || !works.length) throw new Error('Offer works are required.');
  const proceeds = allocateProRata(capturedSale, works.map((work) => work.preOfferArtworkPrice));
  const fees = allocateProRata(gatewayFee, proceeds);
  const minimumArtist = paise(minimumArtistPool);
  const minimumHost = paise(minimumHostPool);
  let hostTotal = 0;
  const allocations = works.map((work, index) => {
    const rate = Number(work.platformCommissionRate);
    const mentorRate = Number(work.mentorCommissionRate || 0);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1 || !Number.isFinite(mentorRate) || mentorRate < 0 || mentorRate > rate) {
      throw new Error('The promotional commission agreement is invalid.');
    }
    const packingPayable = paise(work.artistPackingPayable || 0);
    const packingCost = paise(work.packingCost || 0);
    if (packingPayable > packingCost) throw new Error('Artist packing payout cannot exceed the packing cost provision.');
    const direct = packingCost + paise(work.shippingCost || 0) + paise(work.otherDirectCost || 0) + paise(fees[index]);
    const pool = paise(proceeds[index]) - direct;
    if (pool <= 0) throw new Error('This offer would leave a participating artist with no positive net pool.');
    const combinedCommission = Math.round(pool * rate);
    const mentor = Math.round(pool * mentorRate);
    const artist = work.fixedArtistPayout == null ? pool - combinedCommission : paise(work.fixedArtistPayout);
    if (artist <= 0 || artist + mentor > pool) throw new Error('The offer cannot protect the artist fee and positive net pool.');
    const host = pool - artist - mentor;
    if (artist < minimumArtist) throw new Error('This offer is below a participating artist minimum.');
    hostTotal += host;
    return {
      work_id: String(work.id || ''),
      gross_allocation: proceeds[index],
      gateway_allocation: fees[index],
      direct_costs: rupees(direct),
      net_pool: rupees(pool),
      artist_artwork_payout: rupees(artist),
      artist_packing_payout: rupees(packingPayable),
      artist_payout: rupees(artist + packingPayable),
      mentor_payout: rupees(mentor),
      host_share: rupees(host),
    };
  });
  if (hostTotal < minimumHost) throw new Error('This offer is below the Host minimum.');
  return { allocations, host_total: rupees(hostTotal), captured_sale: rupees(paise(capturedSale)) };
}

export function reconcileInclusiveOrder({ captured, gatewayFee, courierCost, deliveryAllowance, artistPackingPayout = 0, otherDirectCosts = 0, artistArtworkPayout, mentorPayout = 0 }) {
  const capturedPaise = paise(captured);
  const gatewayPaise = paise(gatewayFee);
  const courierPaise = paise(courierCost);
  const allowancePaise = paise(deliveryAllowance);
  const packingPaise = paise(artistPackingPayout);
  const directPaise = paise(otherDirectCosts);
  const artistPaise = paise(artistArtworkPayout);
  const mentorPaise = paise(mentorPayout);
  const hostPaise = capturedPaise - gatewayPaise - courierPaise - packingPaise - directPaise - artistPaise - mentorPaise;
  if (hostPaise < 0) throw new Error('This order would leave the Host with a negative profit.');
  const reservePaise = allowancePaise - courierPaise;
  return {
    captured: rupees(capturedPaise),
    gateway_fee: rupees(gatewayPaise),
    courier_expense: rupees(courierPaise),
    artist_packing_payout: rupees(packingPaise),
    other_direct_costs: rupees(directPaise),
    artist_artwork_payout: rupees(artistPaise),
    mentor_payout: rupees(mentorPaise),
    host_profit: rupees(hostPaise),
    host_logistics_reserve: rupees(reservePaise),
    host_ordinary_margin: rupees(hostPaise - reservePaise),
  };
}

export function allocateCapturedByWork(captured, works) {
  if (!Array.isArray(works) || !works.length || works.some((work) => !work.id || paise(work.preOfferArtworkPrice) <= 0)) throw new Error('Every paid work needs an exact pre-offer price.');
  const shares = allocateProRata(captured, works.map((work) => paise(work.preOfferArtworkPrice)));
  return works.map((work, index) => ({ work_id: String(work.id), captured_amount: shares[index] }));
}
