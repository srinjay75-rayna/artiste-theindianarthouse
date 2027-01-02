import { allocateProRata, gatewayGrossUp } from './inclusive-order-economics.mjs';

const money = amount => Math.round(amount * 100) / 100;

// Cover the whole basket before charging for a remote PIN. The gateway also
// charges a fee on the shortfall. Never add a margin to that amount.
export function locationDelivery(parcels, subtotal, protectedCosts, feeRate) {
  const overages = parcels.map(p => Math.max(0, money(p.courier_quote_rupees - p.reference_allowance_rupees)));
  const freight = parcels.reduce((sum, p) => sum + p.courier_quote_rupees, 0);
  const minimum = gatewayGrossUp(money(protectedCosts + freight), feeRate);
  const extra = overages.some(value => value > 0) ? Math.max(0, money(minimum.customer_total - subtotal)) : 0;
  const shares = extra ? allocateProRata(extra, overages) : parcels.map(() => 0);
  return { extra, shares, gateway: extra ? minimum.gateway_provision : Math.ceil(Math.round(subtotal * 100) * feeRate) / 100 };
}
