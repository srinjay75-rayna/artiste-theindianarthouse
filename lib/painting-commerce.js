import 'server-only';
import { isDiscountCurrentlyActive } from '@/lib/photography-commerce';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

export function effectivePaintingDiscountSettings(globalSettings = {}, artworkSettings = {}) {
  const artworkHasOverride = artworkSettings.discount_enabled !== null && artworkSettings.discount_enabled !== undefined;
  return {
    enabled: artworkHasOverride ? Boolean(artworkSettings.discount_enabled) : Boolean(globalSettings.painting_discount_enabled),
    percent: Number(artworkSettings.discount_percent ?? globalSettings.painting_discount_percent ?? 0),
    starts_at: artworkSettings.discount_starts_at ?? globalSettings.painting_discount_starts_at ?? null,
    ends_at: artworkSettings.discount_ends_at ?? globalSettings.painting_discount_ends_at ?? null,
  };
}

/**
 * Painter share is locked against the original listed price. The discount is
 * capped at the pre-discount platform commission, so only Host margin absorbs
 * it and the Painter's contracted commission/payout is not reduced.
 */
export function calculatePaintingDiscountedPrice(originalPrice, commissionRate, discountSettings, now = new Date()) {
  const original = money(originalPrice);
  const rate = Number(commissionRate);
  if (!Number.isFinite(original) || original <= 0 || !Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new Error('The painting price or commission configuration is invalid.');
  }
  const platformMarginBeforeDiscount = money(original * rate);
  const active = isDiscountCurrentlyActive(discountSettings, now);
  const requestedPercent = active ? Math.max(0, Math.min(100, Number(discountSettings.percent || 0))) : 0;
  const requestedAmount = money(original * requestedPercent / 100);
  const discountAmount = Math.min(requestedAmount, platformMarginBeforeDiscount);
  const finalPrice = money(original - discountAmount);
  const platformMargin = money(platformMarginBeforeDiscount - discountAmount);
  const painterPayout = money(original - platformMarginBeforeDiscount);
  return {
    original_price: original,
    collector_price: finalPrice,
    discount_amount: discountAmount,
    discount_percent: original > 0 ? money(discountAmount / original * 100) : 0,
    discount_active: active && discountAmount > 0,
    platform_fee: platformMargin,
    platform_fee_before_discount: platformMarginBeforeDiscount,
    artist_payout: painterPayout,
  };
}
