import 'server-only';
import { getCourierRatesByPickup, groupPaintingsByPickup } from '@/lib/shiprocket';
import { createHash } from 'node:crypto';
import { allowancePresentationKey, loadDomesticAllowance } from '@/lib/inclusive-allowance-store';
import { isOwnerWaivedBaseline, selectVerifiedInsuredCourier } from '@/lib/inclusive-allowance-evidence.mjs';
import { inclusiveDomesticPrice } from '@/lib/inclusive-order-economics.mjs';

const money = (value) => Math.round(Number(value) * 100) / 100;

export async function priceInclusiveUnit(supabase, single, parcel, feeRate) {
  const allowance = await loadDomesticAllowance(supabase, single, parcel);
  const unit = inclusiveUnitFromAllowance(single, parcel, feeRate, allowance);
  if (!unit) return null;
  const row = { painting_id: single.id, presentation_key: allowancePresentationKey(single),
    allowance_id: allowance.id, artwork_rupees: unit.price.artwork_amount, packing_rupees: unit.price.packing_payable,
    gateway_rate: feeRate, delivered_mrp: unit.price.customer_total };
  row.price_key = createHash('sha256').update(JSON.stringify(row)).digest('hex');
  const { error } = await supabase.from('domestic_artwork_prices').upsert(row, { onConflict: 'price_key', ignoreDuplicates: true });
  if (error) throw error;
  return unit;
}

export function inclusiveUnitFromAllowance(single, parcel, feeRate, allowance) {
  const grade = Number(single.selectedPhotographyGrade?.grade || single.edition_grade || 0);
  if (grade === 5 || single.presentation_options?.delivered_price_on_request === true) return null;
  const declaredValue = Number(parcel.declaredValue ?? single.price);
  const zones = ['A', 'B', 'C', 'D', 'E', 'remote'];
  if (!allowance || !Number.isFinite(declaredValue) || declaredValue <= 0 || (!isOwnerWaivedBaseline(allowance.evidence) && (allowance.evidence?.source === 'live_reference_lanes'
    ? Date.parse(allowance.evidence.expires_at) <= Date.now() || declaredValue > Number(allowance.evidence.maximum_value)
    : zones.some(zone => {
    const quote = allowance.evidence?.quotes?.[zone];
    return quote?.insured !== true || !(Number(quote.maximum_insured_value_rupees) >= declaredValue);
  })))) return null;
  const price = inclusiveDomesticPrice({
    artworkPrice: single.artwork_price_excluding_packing,
    packingPayable: single.print_lab_managed ? 0 : single.self_packing_cost || 0,
    deliveryAllowance: allowance.allowance,
    feeRate,
  });
  return { allowance, price };
}

export async function quoteInclusiveDomestic(supabase, items, deliveryPincode, feeRate) {
  if (!/^\d{6}$/.test(String(deliveryPincode || ''))) throw new Error('Enter a valid India delivery PIN.');
  if (!Array.isArray(items) || !items.length || items.reduce((sum, item) => sum + Number(item.quantity || 1), 0) > 20) throw new Error('This cart needs a private delivery quote.');
  const parcels = [];
  let artwork = 0;
  let packing = 0;
  let allowanceTotal = 0;
  let courierTotal = 0;
  let customerTotal = 0;
  let gatewayProvision = 0;
  for (const item of items) {
    const quantity = Number(item.quantity || 1);
    if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Artwork quantity must be a positive whole number.');
    for (let unit = 0; unit < quantity; unit += 1) {
      const single = { ...item, quantity: 1 };
      const group = groupPaintingsByPickup([single])[0];
      if (!group) throw new Error('The exact physical parcel could not be calculated.');
      const parcel = group.package;
      const unitQuote = await priceInclusiveUnit(supabase, single, parcel, feeRate);
      if (!unitQuote) return { status: 'price_on_request', reason: 'Delivered price on request' };
      const { allowance, price } = unitQuote;
      customerTotal = money(customerTotal + price.customer_total);
      gatewayProvision = money(gatewayProvision + price.gateway_provision);
      const [rates] = await getCourierRatesByPickup([single], deliveryPincode);
      const courier = selectVerifiedInsuredCourier(rates?.couriers, allowance.evidence);
      if (!courier) return { status: 'unserviceable', reason: 'Insured delivery is unavailable for this PIN and presentation.' };
      const evidence = allowance.evidence;
      const waived = isOwnerWaivedBaseline(evidence);
      const returnReserve = waived ? 0 : evidence.source === 'live_reference_lanes'
        ? Math.max(evidence.remote_fee_rupees, Number(courier.rto_charges) || courier.rate) : evidence.remote_fee_rupees;
      const riskCosts = [waived ? 0 : evidence.insurance_rupees, returnReserve, waived ? 0 : evidence.parcel_discrepancy_rupees].map(Number);
      if (riskCosts.some(cost => !Number.isFinite(cost) || cost < 0)
        || money(Number(courier.rate) + riskCosts.reduce((sum, cost) => sum + cost, 0)) > allowance.allowance) {
        return { status: 'price_on_request', reason: 'The current courier rate needs a refreshed delivery quote.' };
      }
      const artistPacking = price.packing_payable;
      const artworkPrice = money(single.artwork_price_excluding_packing);
      if (!Number.isFinite(artworkPrice) || artworkPrice <= 0 || artistPacking < 0) throw new Error('The current artwork and packing price are invalid.');
      artwork = money(artwork + artworkPrice);
      packing = money(packing + artistPacking);
      allowanceTotal = money(allowanceTotal + allowance.allowance);
      courierTotal = money(courierTotal + courier.rate);
      parcels.push({ customer_allocation_rupees: price.customer_total, work_id: String(single.id), unit: unit + 1, allowance_id: allowance.id, package_tier: allowance.tier, pickup_pincode: String(single.pickup_pincode), delivery_pincode: String(deliveryPincode), package: parcel, courier_id: courier.courier_company_id, courier_name: courier.courier_name, courier_quote_rupees: money(courier.rate), allowance_rupees: money(allowance.allowance) });
    }
  }
  return {
    status: 'priced',
    public: { customer_total: customerTotal, shipping_included: true, label: 'Free Insured Shipping Included' },
    private: { artwork_amount: artwork, artist_packing_payout: packing, delivery_allowance: allowanceTotal, courier_quote: courierTotal, gateway_provision: gatewayProvision, fee_rate: feeRate, host_logistics_reserve: money(allowanceTotal - courierTotal), parcels },
  };
}
