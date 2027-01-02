import 'server-only';
import { locationDelivery } from './location-delivery.mjs';
import { affordableExpress, days, expressOnly, fasterDelivery, upgradeOption } from './faster-delivery.mjs';
import { getCourierRatesByPickup, groupPaintingsByPickup } from '@/lib/shiprocket';
import { calculateInclusiveUnit, inclusiveArtworkKind, loadInclusiveSlabs, persistInclusiveUnit, priceDomesticPainting } from '@/lib/inclusive-slab-pricing';
import { quoteNationalSurfaceReserve } from '@/lib/national-delivery-allowance';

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
  let protectedCosts = 0;
  let onlyExpress = market === 'domestic';
  let standardDays = 0, expressDays = 0;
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
      let courier, upgradePaid = 0;
      if (market === 'domestic') {
        const [rates] = await getCourierRatesByPickup([single], deliveryPincode);
        const eligible = (rates?.couriers || []).filter(rate => rate.delivery_mode === 'shiprocket' && Number.isInteger(rate.courier_company_id) && rate.courier_company_id > 0 && Number.isFinite(rate.rate) && rate.rate > 0)
          .sort((a, b) => Number(a.rate) - Number(b.rate)
            || (Number(b.rating) || 0) - (Number(a.rating) || 0)
            || Number(a.courier_company_id) - Number(b.courier_company_id));
        courier = eligible[0];
        if (!courier) return { status: 'unserviceable', reason: 'Courier delivery is unavailable for this PIN.' };
        onlyExpress = onlyExpress && expressOnly(eligible);
        const transit = days(courier);
        standardDays = transit && standardDays !== null ? Math.max(standardDays, transit) : null;
        const mentor = money(quote.price.artwork_amount * Number(single.organization_commission_rate || 0));
        protectedCosts = money(protectedCosts + Number(quote.result.artist_payout_rupees) + mentor +
          quote.price.packing_payable + Number(single.photographyPricing?.lab_cost || 0));
        const option = upgradeOption(eligible, courier, quote.allowance.allowance, quote.result.rounding_buffer_rupees);
        if (!option || !affordableExpress(option.extra, quote.price.artwork_amount) ||
            !affordableExpress(money(upgradeTotal + option.extra), money(artwork + quote.price.artwork_amount))) {
          upgradeAvailable = false;
          if (selected) return { status: 'unserviceable', reason: 'Express delivery is no longer available. Please select Standard.' };
        } else {
          expressDays = Math.max(expressDays, option.days);
          upgradeTotal = money(upgradeTotal + option.extra);
          if (selected) {
            courier = option.courier;
            upgradePaid = option.extra;
            selected.push([courier.courier_company_id, courier.rate, option.days, option.extra]);
            quote.price.customer_total = money(quote.price.customer_total + option.extra);
          }
        }
        // Keep the actual expense separate from the original included credit.
        quote.allowance.allowance = Math.max(quote.allowance.allowance, Number(courier.rate));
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
        rounding_credit: Number(quote.result.rounding_buffer_rupees), upgrade_paid: upgradePaid, express_selected: Boolean(selected),
        reference_allowance_rupees: Number(quote.result.courier_buffer_rupees),
        allowance_id: allowance.id, package_tier: allowance.tier, pickup_pincode: String(single.pickup_pincode || ''),
        delivery_pincode: String(deliveryPincode || ''), package: parcel, courier_id: courier.courier_company_id,
        courier_name: courier.courier_name, courier_quote_rupees: money(courier.rate), allowance_rupees: allowance.allowance });
    }
  }
  if (onlyExpress) {
    if (selected) return { status: 'unserviceable', reason: 'Delivery options changed. Please refresh your basket.' };
    upgradeAvailable = false;
  }
  if (market === 'domestic') {
    const location = locationDelivery(parcels, customerTotal, protectedCosts + packingBufferTotal, feeRate);
    gatewayProvision = location.gateway;
    if (location.extra) {
      if (selected) return { status: 'unserviceable', reason: 'Delivery prices changed. Please review Standard delivery.' };
      upgradeAvailable = false;
      customerTotal = money(customerTotal + location.extra);
      parcels.forEach((parcel, index) => {
        parcel.location_extra = location.shares[index];
        parcel.customer_allocation_rupees = money(parcel.customer_allocation_rupees + location.shares[index]);
      });
    }
  }
  return { status: 'priced', public: { customer_total: customerTotal, shipping_included: true,
    // Host offers finalize parcel allocations after the initial courier quote.
    get location_extra() { return money(parcels.reduce((sum, p) => sum + (p.location_extra || 0), 0)); },
    ...(market === 'domestic' ? { express_only: onlyExpress, delivery_days: standardDays } : {}),
    ...(upgradeAvailable ? { faster_extra: upgradeTotal, faster_days: expressDays, faster_selected: Boolean(selected) } : {}),
    get label() {
      if (onlyExpress) return 'Only Express delivery is available for this PIN';
      if (this.location_extra) return 'Location delivery surcharge';
      if (selected) return 'Express delivery';
      return market === 'domestic' ? 'Free Insured Shipping Across India' : 'Insured international shipping included';
    } },
    private: { artwork_amount: artwork, artist_packing_payout: packing, delivery_allowance: allowanceTotal,
      courier_quote: courierTotal, gateway_provision: gatewayProvision, fee_rate: feeRate,
      host_logistics_reserve: money(allowanceTotal - courierTotal), packing_buffer: packingBufferTotal,
      export_handling_buffer: exportHandlingTotal, parcels } };
}
