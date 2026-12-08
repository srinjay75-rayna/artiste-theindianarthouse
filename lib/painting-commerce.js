import 'server-only';
import { isDiscountCurrentlyActive } from '@/lib/photography-commerce';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

export function effectivePaintingDiscountSettings(globalSettings = {}, artworkSettings = {}) {
  const artworkHasOverride = artworkSettings.discount_enabled !== null && artworkSettings.discount_enabled !== undefined;

  // An explicitly enabled painting override is independent of the category
  // default. A saved OFF/0% override remains OFF even if an old percentage is
  // still present in the database.
  if (artworkHasOverride) {
    if (!Boolean(artworkSettings.discount_enabled)) {
      return { enabled: false, percent: 0, starts_at: null, ends_at: null, source: 'artwork_off' };
    }
    const artworkPercent = Number(artworkSettings.discount_percent ?? 0);
    if (!Number.isFinite(artworkPercent) || artworkPercent <= 0) {
      return { enabled: false, percent: 0, starts_at: null, ends_at: null, source: 'artwork_zero' };
    }
    return {
      enabled: true,
      percent: artworkPercent,
      starts_at: artworkSettings.discount_starts_at ?? null,
      ends_at: artworkSettings.discount_ends_at ?? null,
      source: 'artwork',
    };
  }

  const globalPercent = Number(globalSettings.painting_discount_percent ?? 0);
  if (!Boolean(globalSettings.painting_discount_enabled) || !Number.isFinite(globalPercent) || globalPercent <= 0) {
    return { enabled: false, percent: 0, starts_at: null, ends_at: null, source: 'global_off' };
  }
  return {
    enabled: true,
    percent: globalPercent,
    starts_at: globalSettings.painting_discount_starts_at ?? null,
    ends_at: globalSettings.painting_discount_ends_at ?? null,
    source: 'global',
  };
}

/**
 * Painter share is locked against the original listed price. The discount is
 * capped at the pre-discount platform commission, so only Host margin absorbs
 * it and the Painter's contracted commission/payout is not reduced.
 */
export function calculatePaintingDiscountedPrice(originalPrice, commissionRate, discountSettings, now = new Date(), hostProfitMarkupPercent = null) {
  const original = money(originalPrice);
  const rate = Number(commissionRate);
  if (!Number.isFinite(original) || original <= 0 || !Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new Error('The painting price or commission configuration is invalid.');
  }
  const override = hostProfitMarkupPercent === null || hostProfitMarkupPercent === undefined || hostProfitMarkupPercent === '' ? null : Number(hostProfitMarkupPercent);
  if (override !== null && (!Number.isFinite(override) || override < 0 || override > 300)) throw new Error('The artwork Host Profit override is invalid.');
  const hostMarkupAmount = override === null ? 0 : money(original * override / 100);
  const retailBeforeDiscount = money(original + hostMarkupAmount);
  const platformMarginBeforeDiscount = money(original * rate);
  const availableHostMargin = money(platformMarginBeforeDiscount + hostMarkupAmount);
  const active = isDiscountCurrentlyActive(discountSettings, now);
  const requestedPercent = active ? Math.max(0, Math.min(100, Number(discountSettings.percent || 0))) : 0;
  const requestedAmount = money(retailBeforeDiscount * requestedPercent / 100);
  const discountAmount = Math.min(requestedAmount, availableHostMargin);
  const finalPrice = money(retailBeforeDiscount - discountAmount);
  const platformMargin = money(availableHostMargin - discountAmount);
  // The creator's contracted share remains calculated strictly from the original listing price.
  const artistPayout = money(original - platformMarginBeforeDiscount);
  return {
    original_price: retailBeforeDiscount,
    base_artist_price: original,
    host_profit_markup_pct: override,
    host_markup_amount: hostMarkupAmount,
    collector_price: finalPrice,
    discount_amount: discountAmount,
    discount_percent: retailBeforeDiscount > 0 ? money(discountAmount / retailBeforeDiscount * 100) : 0,
    discount_active: active && discountAmount > 0,
    platform_fee: platformMargin,
    platform_fee_before_discount: availableHostMargin,
    artist_payout: artistPayout,
  };
}
