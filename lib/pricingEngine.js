import 'server-only';
import { PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';

// Nature Works India quotation placeholders. Keep every internal rate here;
// never import this module from a Client Component or public display module.
export const MEDIA_RATES_PER_SQ_IN = {
  photo_rag: 9.50,
  daguerre_canvas: 9.50,
  german_etching: 9.50,
  photo_rag_baryta: 10.50,
};

export const FRAMING_RATES_PLACEHOLDER = {
  grade_1: 0,
  grade_2: null,
  grade_3: null,
  grade_4: null,
  grade_5: null,
};

export const COA_AND_GLOVES_COST = 80;
export const GST_RATE = 0.18;
export const OVER_44_SURCHARGE = 0.20;

const BASELINE_ARTIST_FEE = 1000;
const BASELINE_RETAIL_PRICES = [4900, 12900, 17900, 24900, 45000];

// Honeycomb rate card (18% GST included); never serialize these costs publicly.
export const HONEYCOMB_FIXED_LAB_COST = { 1: 1490, 2: 5500, 3: 7825, 4: 10570, 5: 20670 };
// Internal payout multipliers. These are server-only values and are never
// returned to a customer, public API, or photographer studio.
const ARTIST_PAYOUT_MULTIPLIERS = [1, 2, 3.5, 6, 9.5];
const roundMoney = (value) => Math.round(Number(value || 0) * 100) / 100;

export function maximumGradeOneArtistFee(experienceYears15Plus) {
  return experienceYears15Plus ? 2000 : 1500;
}

export function validateGradeOneArtistFee(value, experienceYears15Plus) {
  const fee = Number(value);
  const maximum = maximumGradeOneArtistFee(Boolean(experienceYears15Plus));
  if (!Number.isFinite(fee) || fee < BASELINE_ARTIST_FEE || fee > maximum) {
    throw new Error(`Grade I Artist Fee must be between ₹1,000 and ₹${maximum.toLocaleString('en-IN')} for your selected experience band.`);
  }
  return roundMoney(fee);
}

/**
 * Full internal pricing result. This function is server-only. Public routes
 * must explicitly project only collector-facing price fields from its result.
 *
 * Discount is taken only from host profit. The guaranteed artist payout and
 * fixed lab cost are never reduced by a collector discount.
 */
export function calculatePhotographyPricing(gradeOneArtistFee, options = {}) {
  const fee = Number(gradeOneArtistFee);
  if (!Number.isFinite(fee) || fee < BASELINE_ARTIST_FEE) {
    throw new Error('A valid Grade I artist fee of at least ₹1,000 is required.');
  }

  const hostProfitOverrides = options.hostProfitOverrides || {};
  const discountPercentRequested = Math.max(0, Math.min(100, Number(options.discountPercent || 0)));
  const ratesConfigured = true;

  return PHOTOGRAPHY_GRADES.map((grade, index) => {
    const artistPayout = roundMoney(fee * ARTIST_PAYOUT_MULTIPLIERS[index]);
    const totalLabCost = HONEYCOMB_FIXED_LAB_COST[grade.grade];
    const baselineArtistFee = roundMoney(BASELINE_ARTIST_FEE * ARTIST_PAYOUT_MULTIPLIERS[index]);
    const baselineCollectorPrice = Math.round(BASELINE_RETAIL_PRICES[index] + (2 * (artistPayout - baselineArtistFee)));
    const baselineHostProfit = roundMoney(baselineCollectorPrice - artistPayout - totalLabCost);
    const overrideRaw = hostProfitOverrides[grade.grade] ?? hostProfitOverrides[String(grade.grade)] ?? hostProfitOverrides[grade.key];
    const hostProfitBeforeDiscount = overrideRaw === null || overrideRaw === undefined || overrideRaw === ''
      ? baselineHostProfit
      : Math.max(0, roundMoney(overrideRaw));
    const originalCollectorPrice = roundMoney(totalLabCost + artistPayout + hostProfitBeforeDiscount);
    const requestedDiscountAmount = roundMoney(originalCollectorPrice * (discountPercentRequested / 100));
    const discountAmount = Math.min(requestedDiscountAmount, hostProfitBeforeDiscount);
    const collectorPrice = roundMoney(originalCollectorPrice - discountAmount);
    const appliedDiscountPercent = originalCollectorPrice > 0
      ? roundMoney((discountAmount / originalCollectorPrice) * 100)
      : 0;
    const hostProfit = roundMoney(hostProfitBeforeDiscount - discountAmount);

    return {
      grade: grade.grade,
      collector_price: collectorPrice,
      original_collector_price: originalCollectorPrice,
      discount_amount: roundMoney(discountAmount),
      discount_percent: appliedDiscountPercent,
      artist_payout: artistPayout,
      lab_cost: totalLabCost,
      host_profit: hostProfit,
      host_profit_before_discount: hostProfitBeforeDiscount,
      pricing_mode: 'honeycomb_fixed_rate_card_gst_included',
      lab_cost_is_estimate: false,
    };
  });
}

export function calculatePhotographyGrade(gradeOneArtistFee, gradeNumber, options = {}) {
  return calculatePhotographyPricing(gradeOneArtistFee, options)
    .find((row) => row.grade === Number(gradeNumber)) || null;
}

/** Only the values an authenticated photographer is permitted to see. */
export function buildPhotographerPayoutPreview(gradeOneArtistFee) {
  return calculatePhotographyPricing(gradeOneArtistFee).map(({ grade, artist_payout }) => ({
    grade,
    artist_payout,
  }));
}
