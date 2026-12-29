import 'server-only';

// Turn this on only after every public price, payment, refund, and receipt path
// consumes the same inclusive snapshot. Environment configuration alone must
// never activate an incomplete checkout.
const INCLUSIVE_CHECKOUT_WIRING_COMPLETE = false;

// The new checkout is intentionally fail-closed until the Host has verified
// both the payment contract and the domestic parcel allowance card.
export function inclusiveCheckoutConfig() {
  const requested = process.env.ARTISTE_INCLUSIVE_CHECKOUT === 'true';
  const feePercent = Number(process.env.ARTISTE_DOMESTIC_GATEWAY_FEE_PERCENT ?? 2.36);
  const feeVerified = process.env.ARTISTE_DOMESTIC_GATEWAY_FEE_VERIFIED === 'true';
  const allowanceVerified = process.env.ARTISTE_DOMESTIC_ALLOWANCES_VERIFIED === 'true';
  const active = INCLUSIVE_CHECKOUT_WIRING_COMPLETE && requested && feeVerified && allowanceVerified
    && Buffer.byteLength(process.env.ARTISTE_CHECKOUT_SIGNING_SECRET || '') >= 32
    && Number.isFinite(feePercent) && feePercent > 0 && feePercent < 20;
  return {
    active,
    requested,
    feeRate: active ? feePercent / 100 : null,
    missing: [
      ...(!INCLUSIVE_CHECKOUT_WIRING_COMPLETE ? ['end-to-end checkout wiring'] : []),
      ...(!feeVerified ? ['verified gateway fee'] : []),
      ...(!allowanceVerified ? ['verified domestic allowances'] : []),
      ...(!Number.isFinite(feePercent) || feePercent <= 0 || feePercent >= 20 ? ['valid gateway fee percent'] : []),
    ],
  };
}
