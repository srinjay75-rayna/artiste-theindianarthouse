import 'server-only';
import { PHOTOGRAPHY_GRADES, PHOTOGRAPHY_SIZE_OPTIONS } from '@/lib/photography-pricing';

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
export const OVER_44_SURCHARGE = 0.20;

const BASELINE_ARTIST_FEE = 1000;
const ARTIST_PAYOUT_MULTIPLIERS = [1, 2, 3, 5, 9.5];
const SIZE_PAYOUT_MULTIPLIERS = [1, 1.05, 1.11, 1.16, 1.22, 1.28, 1.35];
const roundToTen = (value) => Math.round(Number(value || 0) / 10) * 10;
const roundMoney = (value) => Math.round(Number(value || 0) * 100) / 100;

export function photographyPackingCost(packingCostsByGradeSize = {}, gradeNumber, sizeKey) {
  const grade = Number(gradeNumber);
  const key = `${grade}_${String(sizeKey || '')}`;
  const legacyKey = `grade_${grade}_${String(sizeKey || '')}`;
  const raw = packingCostsByGradeSize?.[key] ?? packingCostsByGradeSize?.[legacyKey] ?? packingCostsByGradeSize?.[grade]?.[sizeKey] ?? 0;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? roundMoney(value) : 0;
}

/**
 * Artiste V26 supplied fine-art photography rate card.
 * Vendor costs are used as saved in the existing production rate card. Photographer payouts and Host profits are the defaults at a Grade I
 * artist fee of ₹1,000. The Artist may change their own Grade I fee; the
 * established grade multipliers then adjust payouts while the Host's margin
 * remains fixed unless the Host explicitly overrides it.
 */
export const PHOTOGRAPHY_RATE_CARD = {
  1: {
    '8x12': { labCost: 830, hostProfit: 2070 },
    '12x18': { labCost: 1490, hostProfit: 3410 },
    '16x24': { labCost: 2480, hostProfit: 4420 },
    '20x30': { labCost: 3720, hostProfit: 6180 },
    '24x36': { labCost: 4960, hostProfit: 7940 },
    '30x40': { labCost: 7025, hostProfit: 10875 },
    '36x48': { labCost: 9915, hostProfit: 14985 },
  },
  2: {
    '8x12': { labCost: 1580, hostProfit: 3320 },
    '12x18': { labCost: 2490, hostProfit: 4410 },
    '16x24': { labCost: 5500, hostProfit: 7400 },
    '20x30': { labCost: 7560, hostProfit: 10340 },
    '24x36': { labCost: 10570, hostProfit: 14330 },
    '30x40': { labCost: 14055, hostProfit: 18845 },
    '36x48': { labCost: 19965, hostProfit: 24935 },
  },
  3: {
    '8x12': { labCost: 1805, hostProfit: 3595 },
    '12x18': { labCost: 3190, hostProfit: 5210 },
    '16x24': { labCost: 4910, hostProfit: 7490 },
    '20x30': { labCost: 7190, hostProfit: 10210 },
    '24x36': { labCost: 9440, hostProfit: 13460 },
    '30x40': { labCost: 12075, hostProfit: 17325 },
    '36x48': { labCost: 15945, hostProfit: 22455 },
  },
  4: {
    '8x12': { labCost: 1640, hostProfit: 4260 },
    '12x18': { labCost: 2595, hostProfit: 6305 },
    '16x24': { labCost: 5675, hostProfit: 9225 },
    '20x30': { labCost: 7825, hostProfit: 12075 },
    '24x36': { labCost: 10920, hostProfit: 16980 },
    '30x40': { labCost: 14555, hostProfit: 21345 },
    '36x48': { labCost: 20670, hostProfit: 24330 },
  },
};

const SIGNATURE_SIZE_KEYS = { 1: '12x18', 2: '16x24', 3: '24x36', 4: '36x48' };
export const PRODUCTION_FIXED_LAB_COST = Object.freeze({
  1: PHOTOGRAPHY_RATE_CARD[1]['12x18'].labCost,
  2: PHOTOGRAPHY_RATE_CARD[2]['16x24'].labCost,
  3: PHOTOGRAPHY_RATE_CARD[3]['24x36'].labCost,
  4: PHOTOGRAPHY_RATE_CARD[4]['36x48'].labCost,
});

export const GRADE_V_DEFAULT_RATES = Object.freeze({
  smaller: { retailPrice: 62000, labCost: 23500 },
  large: { retailPrice: 105000, labCost: 56000 },
});

export function maximumGradeOneArtistFee(experienceYears15Plus) {
  return 1500;
}

export function validateGradeOneArtistFee(value, experienceYears15Plus) {
  const fee = Number(value);
  const maximum = maximumGradeOneArtistFee(Boolean(experienceYears15Plus));
  if (!Number.isFinite(fee) || fee < BASELINE_ARTIST_FEE || fee > maximum) {
    throw new Error(`Grade I Artist Fee must be between ₹1,000 and ₹${maximum.toLocaleString('en-IN')} for your selected experience band.`);
  }
  return roundMoney(fee);
}

export function photographyArtistPayout(gradeOneArtistFee, gradeNumber, sizeKey = '8x12') {
  const fee = Number(gradeOneArtistFee);
  const grade = Number(gradeNumber);
  const multiplier = ARTIST_PAYOUT_MULTIPLIERS[grade - 1];
  if (!Number.isFinite(fee) || fee < BASELINE_ARTIST_FEE || fee > 1500 || !multiplier) {
    throw new Error('A valid Grade I artist fee (₹1,000–₹1,500) and photography grade are required.');
  }
  if (grade === 5) return roundMoney(fee * multiplier);
  const sizeIndex = Math.max(0, PHOTOGRAPHY_SIZE_OPTIONS.findIndex((entry) => entry.key === sizeKey));
  const gradeOneSizeFee = roundToTen(fee * SIZE_PAYOUT_MULTIPLIERS[sizeIndex]);
  return roundToTen(gradeOneSizeFee * multiplier);
}

/**
 * Grade I–IV reference summary uses each grade's designated signature size.
 * The detailed size matrix is calculated independently below.
 */
export function calculatePhotographyPricing(gradeOneArtistFee, options = {}) {
  return PHOTOGRAPHY_GRADES.filter((grade) => grade.grade <= 4).map((grade) => {
    const row = calculatePhotographySizePricing(
      grade.grade,
      SIGNATURE_SIZE_KEYS[grade.grade],
      gradeOneArtistFee,
      options,
    );
    return {
      ...row,
      grade: grade.grade,
      pricing_mode: 'artiste_v26_size_rate_card',
    };
  });
}

/**
 * Grade V is quotation-led. Both size choices use the same shared inventory
 * row; the selected size changes only the Host-configured price and package.
 */
export function calculateSovereignPhotographyPricing(gradeOneArtistFee, sizeKey, settings = {}, options = {}) {
  const size = sizeKey === 'large' ? 'large' : 'smaller';
  const defaults = GRADE_V_DEFAULT_RATES[size];
  const retailSetting = settings?.[size === 'large' ? 'grade_5_large_retail_price' : 'grade_5_small_retail_price'];
  const retail = retailSetting === null || retailSetting === undefined || retailSetting === ''
    ? defaults.retailPrice
    : Number(retailSetting);
  const sharedVendorCost = settings?.grade_5_vendor_cost;
  const labCost = sharedVendorCost === null || sharedVendorCost === undefined || sharedVendorCost === ''
    ? defaults.labCost
    : Number(sharedVendorCost);
  const artistPayout = photographyArtistPayout(gradeOneArtistFee, 5);
  if (!Number.isFinite(retail) || retail <= 0 || !Number.isFinite(labCost) || labCost < 0) return null;
  const hostProfitBeforeDiscount = roundMoney(retail - labCost - artistPayout);
  if (hostProfitBeforeDiscount < 0) {
    throw new Error('The Grade V retail price must cover the private production cost and guaranteed photographer payout.');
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

/**
 * Grade I–IV size-specific rate-card calculation. Supplied lab costs already
 * are used as saved. A Host grade override, when explicitly saved, replaces that
 * grade's default margin for each of its sizes. Discounts may consume Host
 * profit only and can never reduce the Artist's guaranteed payout.
 */
export function calculatePhotographySizePricing(gradeNumber, sizeKey, gradeOneArtistFee, options = {}) {
  const grade = Number(gradeNumber);
  if (!Number.isInteger(grade) || grade < 1 || grade > 4) {
    throw new Error('Size-based pricing is available only for Grades I–IV.');
  }
  const size = PHOTOGRAPHY_SIZE_OPTIONS.find((item) => item.key === sizeKey);
  if (!size) throw new Error('Choose a print size from the approved Artiste™ V26 rate card.');
  const rate = PHOTOGRAPHY_RATE_CARD[grade]?.[sizeKey];
  if (!rate) throw new Error('The production rate for this grade and size is unavailable.');

  const artistPayout = photographyArtistPayout(gradeOneArtistFee, grade, sizeKey);
  const overrides = options.hostProfitOverrides || {};
  const overrideRaw = overrides[grade] ?? overrides[String(grade)] ?? overrides[`grade_${grade}`];
  const hostProfitBeforeDiscount = overrideRaw === null || overrideRaw === undefined || overrideRaw === ''
    ? Number(rate.hostProfit)
    : roundMoney(overrideRaw);
  if (!Number.isFinite(hostProfitBeforeDiscount) || hostProfitBeforeDiscount < 0) {
    throw new Error(`Grade ${grade} Host profit must be a non-negative amount.`);
  }

  const labCost = Number(rate.labCost);
  const packingCost = photographyPackingCost(options.packingCostsByGradeSize, grade, sizeKey);
  const productionCost = roundMoney(labCost + packingCost);
  const originalRetail = roundMoney(productionCost + artistPayout + hostProfitBeforeDiscount);
  const discountPercentRequested = Math.max(0, Math.min(100, Number(options.discountPercent || 0)));
  const requestedDiscountAmount = roundMoney(originalRetail * (discountPercentRequested / 100));
  const discountAmount = Math.min(requestedDiscountAmount, hostProfitBeforeDiscount);
  const collectorPrice = roundMoney(originalRetail - discountAmount);

  return {
    grade,
    size_key: sizeKey,
    width_inches: size.width_inches,
    height_inches: size.height_inches,
    collector_price: collectorPrice,
    original_collector_price: originalRetail,
    discount_amount: discountAmount,
    discount_percent: originalRetail > 0 ? roundMoney((discountAmount / originalRetail) * 100) : 0,
    artist_payout: artistPayout,
    lab_cost: labCost,
    packing_cost: packingCost,
    production_cost: productionCost,
    host_profit_before_discount: hostProfitBeforeDiscount,
    host_profit: roundMoney(hostProfitBeforeDiscount - discountAmount),
    pricing_mode: 'artiste_v26_size_rate_card',
    lab_cost_is_estimate: false,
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
