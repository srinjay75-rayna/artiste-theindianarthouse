import 'server-only';

export function inclusiveCheckoutConfig() {
  const requested = process.env.ARTISTE_INCLUSIVE_CHECKOUT === 'true';
  const feePercent = Number(process.env.ARTISTE_DOMESTIC_GATEWAY_FEE_PERCENT ?? 2.36);
  const feeVerified = process.env.ARTISTE_DOMESTIC_GATEWAY_FEE_VERIFIED === 'true';
  const allowanceVerified = process.env.ARTISTE_DOMESTIC_ALLOWANCES_VERIFIED === 'true';
  const active = requested && feeVerified && allowanceVerified
    && Buffer.byteLength(process.env.ARTISTE_CHECKOUT_SIGNING_SECRET || '') >= 32
    && Number.isFinite(feePercent) && feePercent > 0 && feePercent < 20;
  return {
    active,
    requested,
    feeRate: active ? feePercent / 100 : null,
    missing: [
      ...(Buffer.byteLength(process.env.ARTISTE_CHECKOUT_SIGNING_SECRET || '') < 32 ? ['checkout signing secret'] : []),
      ...(!feeVerified ? ['verified gateway fee'] : []),
      ...(!allowanceVerified ? ['verified domestic allowances'] : []),
      ...(!Number.isFinite(feePercent) || feePercent <= 0 || feePercent >= 20 ? ['valid gateway fee percent'] : []),
    ],
  };
}
