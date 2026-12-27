export function payoutEligibleAt(row) {
  const delivered = Date.parse(row?.delivered_at || '');
  const recorded = row?.payout_available_at ? Date.parse(row.payout_available_at) : 0;
  if (!Number.isFinite(delivered) || !Number.isFinite(recorded)) return Infinity;
  return Math.max(delivered + 72 * 3600000, recorded);
}
