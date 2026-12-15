const money = (value) => Math.round(Number(value || 0) * 100) / 100;

/**
 * Compare the total last displayed to the collector with the totals recalculated
 * by the order API immediately before creating a Razorpay order.
 * Returns the first changed component, or null when every component matches.
 */
export function findCheckoutTotalMismatch(expected, actual) {
  if (!expected || typeof expected !== 'object' || !actual || typeof actual !== 'object') {
    return { label: 'checkout total', expected: NaN, actual: NaN };
  }
  const comparisons = [
    ['artwork subtotal', expected.artworkSubtotal, actual.artworkSubtotal],
    ['live courier total', expected.shippingTotal, actual.shippingTotal],
    ['partner packing total', expected.packingTotal, actual.packingTotal],
    ['total payable', expected.totalPayable, actual.totalPayable],
  ];
  for (const [label, expectedValue, actualValue] of comparisons) {
    const expectedAmount = Number(expectedValue);
    const actualAmount = Number(actualValue);
    if (!Number.isFinite(expectedAmount) || !Number.isFinite(actualAmount) || Math.abs(money(expectedAmount) - money(actualAmount)) > 0.01) {
      return { label, expected: expectedValue, actual: actualValue };
    }
  }
  return null;
}
