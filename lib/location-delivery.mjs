import { allocateProRata, gatewayGrossUp } from './inclusive-order-economics.mjs';

const money = amount => Math.round(amount * 100) / 100;

// Offset high-cost PINs with all unused shipping credits in this basket.
// Optional upgrades already include their own freight difference.
export function locationDelivery(parcels, subtotal, protectedCosts, feeRate, { offer = false } = {}) {
  const differences = parcels.map(p => money(p.courier_quote_rupees - p.reference_allowance_rupees -
    (offer ? 0 : Number(p.rounding_credit || 0) + Number(p.upgrade_paid || 0))));
  const shortfall = money(differences.reduce((sum, amount) => sum + amount, 0));
  const freight = parcels.reduce((sum, p) => sum + p.courier_quote_rupees, 0);
  const minimum = gatewayGrossUp(money(protectedCosts + freight), feeRate);
  const extra = shortfall > 0 ? Math.max(shortfall, money(minimum.customer_total - subtotal)) : 0;
  const shares = extra ? allocateProRata(extra, differences.map(value => Math.max(0, value))) : parcels.map(() => 0);
  return { extra, shares, gateway: Math.ceil(Math.round((subtotal + extra) * 100) * feeRate) / 100 };
}
