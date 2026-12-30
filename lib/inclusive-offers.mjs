import { allocateProRata, collaborativeOfferPools, gatewayGrossUp } from './inclusive-order-economics.mjs';

const cents = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error('Offer amounts must be non-negative.');
  return Math.round(number * 100);
};
const money = (value) => value / 100;

export function validateOfferSelection(offer, works, now = new Date()) {
  if (!offer?.enabled) throw new Error('This offer is not active.');
  if (offer.starts_at && now < new Date(offer.starts_at)) throw new Error('This offer has not started.');
  if (offer.ends_at && now > new Date(offer.ends_at)) throw new Error('This offer has ended.');
  if (offer.maximum_redemptions != null && Number(offer.redeemed_count) >= Number(offer.maximum_redemptions)) throw new Error('This offer is sold out.');
  if (!Array.isArray(works) || !works.length || works.some((work) => !work.available || !Number.isInteger(work.quantity) || work.quantity < 1)) throw new Error('Every offer work must be available in the requested quantity.');
  const qualifying = new Set(offer.qualifying_artwork_ids || []);
  const reward = new Set(offer.reward_artwork_ids || []);
  if (works.some((work) => !qualifying.has(work.id) && !reward.has(work.id))) throw new Error('Price unrelated cart works separately from this offer.');
  if (offer.offer_type === 'discount') {
    if (!works.some((work) => qualifying.has(work.id))) throw new Error('The offer has no qualifying work in this cart.');
  } else if (offer.offer_type === 'buy_x_get_y') {
    const buyCount = works.reduce((sum, work) => sum + (qualifying.has(work.id) ? work.quantity : 0), 0);
    const rewardCount = works.reduce((sum, work) => sum + (reward.has(work.id) ? work.quantity : 0), 0);
    const unitCount = works.reduce((sum, work) => sum + work.quantity, 0);
    if (unitCount < Number(offer.buy_quantity) + Number(offer.reward_quantity) || buyCount < offer.buy_quantity || rewardCount < offer.reward_quantity || offer.reward_quantity < 1) throw new Error('The Buy X Get Y quantities are incomplete.');
    if (offer.same_artist_and_pickup_only) {
      const participants = works.filter((work) => qualifying.has(work.id) || reward.has(work.id));
      if (new Set(participants.map((work) => `${work.artistId}:${work.pickupPincode}:${work.pickupLocation}`)).size !== 1) throw new Error('This offer requires the same artist and pickup.');
    }
  } else throw new Error('Unsupported offer type.');
  if (works.some((work) => !work.artistId || work.optInVersion !== offer.version)) throw new Error('A participating artist must accept the current offer and lowest payout.');
  return true;
}

export function calculateOfferQuote({ offer, works, parcels, feeRate, existingDiscount = false, now = new Date() }) {
  validateOfferSelection(offer, works, now);
  if (existingDiscount && offer.offer_type !== 'buy_x_get_y' && !offer.allow_stacking) throw new Error('This offer cannot stack with another discount.');
  if (!Array.isArray(parcels) || !parcels.length || parcels.some((parcel) => !parcel.verified || !parcel.insured || cents(parcel.allowance) <= 0)) throw new Error('Every physical parcel needs an insured verified allowance.');
  const itemIds = new Set(works.map((work) => work.id));
  if (parcels.some((parcel) => !Array.isArray(parcel.workIds) || !parcel.workIds.length || parcel.workIds.some((id) => !itemIds.has(id)))) throw new Error('Parcel allocation must identify its works.');
  const preOfferPaise = works.reduce((sum, work) => sum + cents(work.artworkPrice) * work.quantity, 0);
  let discountPaise = 0;
  if (offer.offer_type === 'discount') {
    const eligible = works.filter((work) => offer.qualifying_artwork_ids.includes(work.id));
    const eligiblePaise = eligible.reduce((sum, work) => sum + cents(work.artworkPrice) * work.quantity, 0);
    discountPaise = offer.discount_rupees > 0 ? Math.min(eligiblePaise, cents(offer.discount_rupees)) : Math.round(eligiblePaise * Number(offer.discount_percent) / 100);
  } else {
    const units = works.flatMap((work) => Array(work.quantity).fill(work));
    const qualifying = units.filter((work) => offer.qualifying_artwork_ids.includes(work.id));
    const rewards = units.filter((work) => offer.reward_artwork_ids.includes(work.id))
      .sort((a, b) => cents(a.artworkPrice) - cents(b.artworkPrice));
    const cycles = Math.min(Math.floor(qualifying.length / offer.buy_quantity),
      Math.floor(rewards.length / offer.reward_quantity),
      Math.floor(units.length / (offer.buy_quantity + offer.reward_quantity)));
    let overlapBudget = qualifying.length - cycles * offer.buy_quantity;
    let remaining = cycles * offer.reward_quantity;
    for (const work of rewards) {
      if (!remaining) break;
      if (offer.qualifying_artwork_ids.includes(work.id)) {
        if (!overlapBudget) continue;
        overlapBudget -= 1;
      }
      discountPaise += cents(work.artworkPrice);
      remaining -= 1;
    }
  }
  const captured = gatewayGrossUp(money(preOfferPaise - discountPaise), feeRate);
  const shippingByWork = new Map(works.map((work) => [work.id, 0]));
  for (const parcel of parcels) {
    const members = parcel.workIds.map((id) => works.find((work) => work.id === id));
    const shares = allocateProRata(parcel.allowance, members.map((work) => cents(work.artworkPrice) * work.quantity));
    members.forEach((work, index) => shippingByWork.set(work.id, shippingByWork.get(work.id) + cents(shares[index])));
  }
  const economicsWorks = works.map((work) => ({
    id: work.id,
    preOfferArtworkPrice: money(cents(work.artworkPrice) * work.quantity),
    packingCost: money(cents(work.packingCost || 0) * work.quantity),
    artistPackingPayable: money(cents(work.artistPackingPayable || 0) * work.quantity),
    shippingCost: money(shippingByWork.get(work.id)),
    otherDirectCost: money(cents(work.otherDirectCost || 0) * work.quantity),
    fixedArtistPayout: work.fixedArtistPayout == null ? null : money(cents(work.fixedArtistPayout) * work.quantity),
    platformCommissionRate: work.platformCommissionRate,
    mentorCommissionRate: work.mentorCommissionRate || 0,
  }));
  const pools = collaborativeOfferPools({ capturedSale: captured.customer_total, works: economicsWorks, gatewayFee: captured.maximum_gateway_fee, minimumArtistPool: offer.minimum_artist_pool_rupees || 0, minimumHostPool: offer.minimum_host_pool_rupees || 0 });
  return { ...pools, pre_offer_artwork: money(preOfferPaise), discount: money(discountPaise), gateway_provision: captured.gateway_provision, parcel_count: parcels.length };
}
