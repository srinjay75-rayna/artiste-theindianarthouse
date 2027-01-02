import 'server-only';
import { fasterDelivery, upgradeOption } from './faster-delivery.mjs';
import { getCourierRatesByPickup, groupPaintingsByPickup } from '@/lib/shiprocket';
import { calculateInclusiveUnit, inclusiveArtworkKind, loadInclusiveSlabs, persistInclusiveUnit, priceDomesticPainting } from '@/lib/inclusive-slab-pricing';
import { isSurfaceCourier, quoteNationalSurfaceReserve } from '@/lib/national-delivery-allowance';

const money = value => Math.round(Number(value) * 100) / 100;

export async function priceInclusiveUnit(supabase, single, parcel, feeRate, options = {}) {
  const market = options.market || 'domestic';
  const destinationGroup = market === 'domestic' ? 'IN' : options.destinationGroup || 'GLOBAL';
  const slabs = options.slabs || await loadInclusiveSlabs(supabase, market, destinationGroup);
  const painting = inclusiveArtworkKind(single) !== 'photography';
  let result = market === 'domestic' && painting
    ? await priceDomesticPainting(single, parcel, slabs)
    : calculateInclusiveUnit(single, parcel, slabs, market, destinationGroup, options.insuredCourierQuoteRupees);
  if (!result || result.quote_required) return null;
  if (market === 'domestic' && !painting) {
    const referenceReserve = await quoteNationalSurfaceReserve(single.pickup_pincode, parcel).catch(() => null);
    const reserve = Math.max(Number(result.courier_buffer_rupees), Number(referenceReserve || 0));
    result = calculateInclusiveUnit(single, parcel, slabs.map(slab => slab.id === result.slab_id
      ? { ...slab, courier_buffer_rupees: reserve } : slab), market, destinationGroup);
  }
  await persistInclusiveUnit(supabase, single, result, destinationGroup);
  const allowance = { id: result.slab_id, tier: slabs.find(row => row.id === result.slab_id)?.tier_code || '',
    allowance: Number(result.courier_buffer_rupees) };
  return { allowance, result, price: { customer_total: Number(result.final_mrp_rupees),
    artwork_amount: Number(result.artwork_base_rupees), packing_payable: Number(result.artist_packing_payable_rupees),
    delivery_allowance: allowance.allowance, gateway_provision: market === 'domestic' && painting
      ? Math.ceil(Number(result.final_mrp_rupees) * feeRate * 100) / 100
      : Number(result.gateway_buffer_rupees), shipping_included: true } };
}

export async function quoteInclusiveDomestic(supabase, items, deliveryPincode, feeRate, options = {}) {
  const market = options.market || 'domestic';
  const destinationGroup = market === 'domestic' ? 'IN' : options.destinationGroup || 'GLOBAL';
  if (market === 'domestic' && !/^\d{6}$/.test(String(deliveryPincode || ''))) throw new Error('Enter a valid India delivery PIN.');
  if (!Array.isArray(items) || !items.length || items.reduce((sum, item) => sum + Number(item.quantity || 1), 0) > 20) throw new Error('This cart exceeds the supported item limit.');
  const slabs = await loadInclusiveSlabs(supabase, market, destinationGroup);
  const parcels = [];
  const selected = fasterDelivery.getStore();
  let upgradeAvailable = market === 'domestic';
  let upgradeTotal = 0;
  let artwork = 0, packing = 0, allowanceTotal = 0, courierTotal = 0, customerTotal = 0, gatewayProvision = 0;
  let packingBufferTotal = 0, exportHandlingTotal = 0;
  for (const item of items) {
    const quantity = Number(item.quantity || 1);
    if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Artwork quantity must be a positive whole number.');
    for (let unit = 0; unit < quantity; unit += 1) {
      const single = { ...item, quantity: 1 };
      const group = groupPaintingsByPickup([single])[0];
      if (!group) throw new Error('The exact physical parcel could not be calculated.');
      const parcel = group.package;
      const quote = await priceInclusiveUnit(supabase, single, parcel, feeRate, { market, destinationGroup, slabs });
      if (!quote) return { status: 'price_on_request', reason: 'A confirmed delivery price is unavailable for this parcel.' };
      let courier;
      if (market === 'domestic') {
        const [rates] = await getCourierRatesByPickup([single], deliveryPincode);
        courier = (rates?.couriers || []).filter(rate => rate.delivery_mode === 'shiprocket' && isSurfaceCourier(rate) && Number(rate.courier_company_id) > 0 && Number.isFinite(Number(rate.rate)) && Number(rate.rate) > 0)
          .sort((a, b) => Number(a.rate) - Number(b.rate)
            || (Number(b.rating) || 0) - (Number(a.rating) || 0)
            || Number(a.courier_company_id) - Number(b.courier_company_id))[0];
        if (!courier) return { status: 'unserviceable', reason: 'Courier delivery is unavailable for this PIN.' };
        if (Number(courier.rate) > quote.allowance.allowance) return { status: 'price_on_request', reason: 'The courier quote exceeds the fixed national delivery reserve.' };
        const option = upgradeOption(rates.couriers, courier, quote.allowance.allowance, quote.result.rounding_buffer_rupees);
        if (!option) {
          upgradeAvailable = false;
          if (selected) return { status: 'unserviceable', reason: 'Faster delivery is no longer available. Please check standard delivery.' };
        } else {
          upgradeTotal = money(upgradeTotal + option.extra);
          if (selected) {
            courier = option.courier;
            selected.push([courier.courier_company_id, courier.rate, option.days, option.extra]);
            quote.price.customer_total = money(quote.price.customer_total + option.extra);
            quote.price.gateway_provision = Math.ceil(quote.price.customer_total * feeRate * 100) / 100;
            quote.allowance.allowance = Math.max(quote.allowance.allowance, courier.rate);
          }
        }
      } else {
        courier = { courier_company_id: -200, courier_name: 'International insured courier', rate: quote.allowance.allowance };
      }
      const { allowance, price } = quote;
      customerTotal = money(customerTotal + price.customer_total);
      gatewayProvision = money(gatewayProvision + price.gateway_provision);
      packingBufferTotal = money(packingBufferTotal + Number(quote.result.packing_buffer_rupees));
      exportHandlingTotal = money(exportHandlingTotal + Number(quote.result.export_handling_buffer_rupees));
      artwork = money(artwork + price.artwork_amount);
      packing = money(packing + price.packing_payable);
      allowanceTotal = money(allowanceTotal + allowance.allowance);
      courierTotal = money(courierTotal + Number(courier.rate));
      parcels.push({ customer_allocation_rupees: price.customer_total, work_id: String(single.id), unit: unit + 1,
        allowance_id: allowance.id, package_tier: allowance.tier, pickup_pincode: String(single.pickup_pincode || ''),
        delivery_pincode: String(deliveryPincode || ''), package: parcel, courier_id: courier.courier_company_id,
        courier_name: courier.courier_name, courier_quote_rupees: money(courier.rate), allowance_rupees: allowance.allowance });
    }
  }
  return { status: 'priced', public: { customer_total: customerTotal, shipping_included: true,
    ...(upgradeAvailable ? { faster_extra: upgradeTotal, faster_selected: Boolean(selected) } : {}),
    label: market === 'domestic' ? 'Free Insured Shipping Across India' : 'Insured international shipping included' },
    private: { artwork_amount: artwork, artist_packing_payout: packing, delivery_allowance: allowanceTotal,
      courier_quote: courierTotal, gateway_provision: gatewayProvision, fee_rate: feeRate,
      host_logistics_reserve: money(allowanceTotal - courierTotal), packing_buffer: packingBufferTotal,
      export_handling_buffer: exportHandlingTotal, parcels } };
}
