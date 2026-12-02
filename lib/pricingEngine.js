import 'server-only';
import { PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';

// Internal production costs are server-only. Do not expose this module to clients.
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
const BASELINE_RETAIL_PRICES = [4900, 12900, 22900, 45000];
export const PRODUCTION_FIXED_LAB_COST = { 1: 1490, 2: 5500, 3: 9440, 4: 20670 };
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

export function photographyArtistPayout(gradeOneArtistFee, gradeNumber) {
  const fee = Number(gradeOneArtistFee);
  const grade = Number(gradeNumber);
  const multiplier = ARTIST_PAYOUT_MULTIPLIERS[grade - 1];
  if (!Number.isFinite(fee) || fee < BASELINE_ARTIST_FEE || !multiplier) {
    throw new Error('A valid Grade I artist fee and photography grade are required.');
  }
  return roundMoney(fee * multiplier);
}

/**
 * Full internal Grade I–IV pricing. Discounts are deducted only from Host
 * profit; the photographer's guaranteed fixed payout is preserved.
 */
export function calculatePhotographyPricing(gradeOneArtistFee, options = {}) {
  const fee = Number(gradeOneArtistFee);
  if (!Number.isFinite(fee) || fee < BASELINE_ARTIST_FEE) {
    throw new Error('A valid Grade I artist fee of at least ₹1,000 is required.');
  }

  const hostProfitOverrides = options.hostProfitOverrides || {};
  const discountPercentRequested = Math.max(0, Math.min(100, Number(options.discountPercent || 0)));

  return PHOTOGRAPHY_GRADES.filter((grade) => grade.grade <= 4).map((grade, index) => {
    const artistPayout = photographyArtistPayout(fee, grade.grade);
    const labCost = PRODUCTION_FIXED_LAB_COST[grade.grade];
    const baselineArtistFee = roundMoney(BASELINE_ARTIST_FEE * ARTIST_PAYOUT_MULTIPLIERS[index]);
    const baselineCollectorPrice = Math.round(BASELINE_RETAIL_PRICES[index] + (2 * (artistPayout - baselineArtistFee)));
    const baselineHostProfit = roundMoney(baselineCollectorPrice - artistPayout - labCost);
    const overrideRaw = hostProfitOverrides[grade.grade] ?? hostProfitOverrides[String(grade.grade)] ?? hostProfitOverrides[grade.key];
    const hostProfitBeforeDiscount = overrideRaw === null || overrideRaw === undefined || overrideRaw === ''
      ? baselineHostProfit
      : Math.max(0, roundMoney(overrideRaw));
    const originalCollectorPrice = roundMoney(labCost + artistPayout + hostProfitBeforeDiscount);
    const requestedDiscountAmount = roundMoney(originalCollectorPrice * (discountPercentRequested / 100));
    const discountAmount = Math.min(requestedDiscountAmount, hostProfitBeforeDiscount);
    const collectorPrice = roundMoney(originalCollectorPrice - discountAmount);
    const appliedDiscountPercent = originalCollectorPrice > 0
      ? roundMoney((discountAmount / originalCollectorPrice) * 100)
      : 0;

    return {
      grade: grade.grade,
      collector_price: collectorPrice,
      original_collector_price: originalCollectorPrice,
      discount_amount: roundMoney(discountAmount),
      discount_percent: appliedDiscountPercent,
      artist_payout: artistPayout,
      lab_cost: labCost,
      host_profit: roundMoney(hostProfitBeforeDiscount - discountAmount),
      host_profit_before_discount: hostProfitBeforeDiscount,
      pricing_mode: 'production_fixed_rate_card_gst_included',
      lab_cost_is_estimate: false,
    };
  });
}

/**
 * Grade V is quotation-led. Both size choices use the same shared inventory
 * row; the selected size changes only the Host-configured price and package.
 */
export function calculateSovereignPhotographyPricing(gradeOneArtistFee, sizeKey, settings = {}, options = {}) {
  const size = sizeKey === 'large' ? 'large' : 'smaller';
  const retailKey = size === 'large' ? 'grade_5_large_retail_price' : 'grade_5_small_retail_price';
  const retail = Number(settings?.[retailKey]);
  const labCost = Number(settings?.grade_5_vendor_cost);
  const artistPayout = photographyArtistPayout(gradeOneArtistFee, 5);
  if (!Number.isFinite(retail) || retail <= 0 || !Number.isFinite(labCost) || labCost < 0) return null;
  const hostProfitBeforeDiscount = roundMoney(retail - labCost - artistPayout);
  if (hostProfitBeforeDiscount < 0) {
    throw new Error('The Grade V retail price must cover its private production cost and guaranteed photographer payout.');
  }
  const percent = Math.max(0, Math.min(100, Number(options.discountPercent || 0)));
  const discountAmount = Math.min(roundMoney(retail * percent / 100), hostProfitBeforeDiscount);
  const collectorPrice = roundMoney(retail - discountAmount);
  return {
    grade: 5,
    size_key: size,
    collector_price: collectorPrice,
    original_collector_price: roundMoney(retail),
    discount_amount: discountAmount,
    discount_percent: retail > 0 ? roundMoney(discountAmount / retail * 100) : 0,
    artist_payout: artistPayout,
    lab_cost: labCost,
    host_profit: roundMoney(hostProfitBeforeDiscount - discountAmount),
    host_profit_before_discount: hostProfitBeforeDiscount,
    pricing_mode: 'host_configured_sovereign_quote',
    lab_cost_is_estimate: true,
  };
}

export function calculatePhotographyGrade(gradeOneArtistFee, gradeNumber, options = {}) {
  const grade = Number(gradeNumber);
  if (grade === 5) return null;
  return calculatePhotographyPricing(gradeOneArtistFee, options).find((row) => row.grade === grade) || null;
}

/** Only the guaranteed fixed payout schedule a Photographer may see. */
export function buildPhotographerPayoutPreview(gradeOneArtistFee) {
  return PHOTOGRAPHY_GRADES.map((grade) => ({
    grade: grade.grade,
    artist_payout: photographyArtistPayout(gradeOneArtistFee, grade.grade),
  }));
}
