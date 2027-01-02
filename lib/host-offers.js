import 'server-only';
import { calculateOfferQuote } from '@/lib/inclusive-offers.mjs';
import { locationDelivery } from './location-delivery.mjs';
import { allocateProRata } from './inclusive-order-economics.mjs';

export async function loadHostOffer(db, id) {
  if (!id) return null;
  const { data, error } = await db.from('host_collaborative_offers').select('*').eq('id', id).eq('enabled', true).single();
  if (error) throw new Error('This offer is unavailable.');
  const accepts = await db.from('host_offer_artist_opt_ins').select('artist_id,offer_version,lowest_payout_rupees')
    .eq('offer_id', id).eq('offer_version', data.version);
  if (accepts.error) throw accepts.error;
  return { ...data, acceptances: accepts.data };
}

export function priceHostOffer(offer, items, parcels, feeRate) {
  const works = items.map(item => {
    const acceptance = offer.acceptances.find(row => row.artist_id === item.artist_id);
    const packing = Number(item.self_packing_cost || 0);
    return { id: item.id, artistId: item.artist_id, pickupPincode: item.pickup_pincode, pickupLocation: item.pickup_location,
      optInVersion: acceptance?.offer_version, available: true, quantity: Number(item.quantity || 1),
      artworkPrice: item.artwork_price_excluding_packing, packingCost: packing, artistPackingPayable: packing,
      otherDirectCost: Number(item.photographyPricing?.lab_cost || 0),
      platformCommissionRate: Number(item.commission_rate ?? (item.is_founding_artist ? .20 : .25)),
      ...(item.print_lab_managed && item.photographyPricing ? {
        platformCommissionRate: 1 - Number(item.photographyPricing.artist_payout) /
          Math.max(0.01, Number(item.artwork_price_excluding_packing) - Number(item.photographyPricing.lab_cost || 0)),
      } : {}),
      mentorCommissionRate: Number(item.organization_commission_rate || 0) };
  });
  const quote = calculateOfferQuote({ offer, works, parcels: parcels.map(parcel => ({ verified: true, insured: true,
    workIds: [parcel.work_id], allowance: parcel.reference_allowance_rupees ?? parcel.allowance_rupees })), feeRate,
    existingDiscount: items.some(item => item.bundleDiscountAmount || item.couponDiscountAmount || item.paintingPricing?.discount_amount || item.photographyPricing?.discount_amount) });
  for (const allocation of quote.allocations) {
    const item = items.find(work => work.id === allocation.work_id);
    const accepted = offer.acceptances.find(row => row.artist_id === item.artist_id);
    if (allocation.artist_artwork_payout < Number(accepted.lowest_payout_rupees) * Number(item.quantity || 1))
      throw new Error('The promotional payout falls below an accepted artist minimum.');
  }
  // Preserve the agreed offer payouts when actual delivery exceeds the estimate.
  if (parcels.every(p => p.delivery_pincode && p.courier_id > 0)) {
    const protectedCosts = quote.allocations.reduce((sum, row, index) =>
      sum + row.artist_payout + row.mentor_payout + works[index].otherDirectCost * works[index].quantity, 0);
    const location = locationDelivery(parcels, quote.captured_sale, protectedCosts, feeRate, { offer: true });
    parcels.forEach((parcel, i) => { parcel.location_extra = location.shares[i]; });
    if (location.extra) {
      const money = amount => Math.round(amount * 100) / 100;
      quote.captured_sale = money(quote.captured_sale + location.extra);
      quote.gateway_provision = location.gateway;
      quote.host_total = money(quote.captured_sale - protectedCosts - location.gateway -
        parcels.reduce((sum, p) => sum + p.courier_quote_rupees, 0));
      for (const row of quote.allocations) {
        const extra = parcels.filter(p => p.work_id === row.work_id).reduce((sum, p) => sum + p.location_extra, 0);
        row.gross_allocation = money(row.gross_allocation + extra);
      }
      const fees = allocateProRata(location.gateway, quote.allocations.map(row => row.gross_allocation));
      const margins = allocateProRata(quote.host_total, quote.allocations.map(row => row.gross_allocation));
      quote.allocations.forEach((row, i) => {
        row.gateway_allocation = fees[i];
        row.host_share = margins[i];
        row.net_pool = money(row.artist_artwork_payout + row.mentor_payout + margins[i]);
        row.direct_costs = money(row.gross_allocation - row.net_pool);
      });
    }
  }
  const terms = offer.offer_type === 'buy_x_get_y' ? 'Buy ' + offer.buy_quantity + ', get ' + offer.reward_quantity + ' free'
    : offer.discount_rupees > 0 ? '₹' + offer.discount_rupees + ' off' : offer.discount_percent + '% off';
  return { ...quote, offer_id: offer.id, version: offer.version, offer_summary: [offer.name, terms].filter(Boolean).join(' · ') };
}
