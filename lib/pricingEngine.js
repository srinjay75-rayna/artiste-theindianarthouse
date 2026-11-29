import 'server-only';
import { PHOTOGRAPHY_GRADES } from '@/lib/photography-pricing';

// Nature Works India quotation placeholders. Keep every internal rate here;
// this module is server-only and must never be imported by a client component.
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
const BASELINE_RETAIL_PRICES = [5900, 14500, 28500, 48000, 85000];
// Internal only: do not return these multipliers to any browser or API caller.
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
 * Full internal pricing result. Only server routes that persist an order or
 * return a restricted payout view may call this. Never serialize the whole
 * result to a public/customer response.
 */
export function calculatePhotographyPricing(gradeOneArtistFee) {
  const fee = Number(gradeOneArtistFee);
  if (!Number.isFinite(fee) || fee < BASELINE_ARTIST_FEE) {
    throw new Error('A valid Grade I artist fee of at least ₹1,000 is required.');
  }

  const ratesConfigured = Object.values(FRAMING_RATES_PLACEHOLDER)
    .every((value) => Number.isFinite(value) && value >= 0);

  return PHOTOGRAPHY_GRADES.map((grade, index) => {
    const gradeArtistFee = roundMoney(fee * ARTIST_PAYOUT_MULTIPLIERS[index]);
    const mediaRate = MEDIA_RATES_PER_SQ_IN[grade.media_key];
    const area = grade.width_inches * grade.height_inches;
    const sizeSurcharge = Math.max(grade.width_inches, grade.height_inches) > 44 ? (1 + OVER_44_SURCHARGE) : 1;
    const printCostWithOver44 = area * mediaRate * sizeSurcharge;
    const configuredFrameRate = FRAMING_RATES_PLACEHOLDER[grade.key];
    const frameCostForEstimate = Number.isFinite(configuredFrameRate) ? configuredFrameRate : 0;
    const totalLabCost = Math.round((printCostWithOver44 + frameCostForEstimate) * (1 + GST_RATE) + COA_AND_GLOVES_COST);
    const baselineArtistFee = roundMoney(BASELINE_ARTIST_FEE * ARTIST_PAYOUT_MULTIPLIERS[index]);
    const collectorPrice = ratesConfigured
      ? Math.round((gradeArtistFee + totalLabCost) * 2)
      : Math.round(BASELINE_RETAIL_PRICES[index] + (2 * (gradeArtistFee - baselineArtistFee)));
    const hostProfit = roundMoney(collectorPrice - gradeArtistFee - totalLabCost);

    return {
      grade: grade.grade,
      collector_price: collectorPrice,
      artist_payout: gradeArtistFee,
      lab_cost: totalLabCost,
      host_profit: hostProfit,
      pricing_mode: ratesConfigured ? 'confirmed_rates' : 'baseline_pending_framing_quotes',
      lab_cost_is_estimate: !ratesConfigured,
    };
  });
}

export function calculatePhotographyGrade(gradeOneArtistFee, gradeNumber) {
  return calculatePhotographyPricing(gradeOneArtistFee)
    .find((row) => row.grade === Number(gradeNumber)) || null;
}

/** Only the values an authenticated photographer is permitted to see. */
export function buildPhotographerPayoutPreview(gradeOneArtistFee) {
  return calculatePhotographyPricing(gradeOneArtistFee).map(({ grade, artist_payout }) => ({
    grade,
    artist_payout,
  }));
}
