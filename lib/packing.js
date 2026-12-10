/**
 * Artiste™ market-referenced, direct-cost estimate for one Ganesh partner-packed
 * original painting. This is NOT a Ganesh quotation, insurance premium, or
 * Artiste™ revenue. Every amount is a transparent estimate of materials and
 * minimum direct labour; no platform margin, profit, fixed minimum, or markup
 * is added. Reconcile against Ganesh's actual invoice when a written tariff is
 * available.
 *
 * Public benchmark inputs reviewed 10 Dec 2026:
 * - 40 GSM bubble wrap: approx ₹25 / linear metre from a 100 m roll.
 * - 24 in 2-ply corrugated roll: approx ₹32.45 / linear metre from a 20 m roll.
 * - Kolkata 5-ply box listings: approx ₹30 for 12×10×8 in; supplier guide range
 *   ₹25–₹80 by size/specification.
 * - West Bengal Zone A skilled minimum wage: ₹491.42/day (Jul-Dec 2026).
 *   Labour estimate assumes one skilled packer, 30–60 minutes by parcel size.
 *
 * Unpriced consumables (archival face barrier and corner protection) are
 * explicit conservative allowances, not supplier quotations. Oversize work
 * requiring a custom crate is quote-only: no guessed charge is collected.
 */

export const PARTNER_PACKING_BENCHMARKS = Object.freeze({
  bubbleWrapPerMetre: 25,
  corrugatedRollPerMetre: 32.45,
  tapePerMetre: 1.70,
  skilledDailyWage: 491.42,
  workingHoursPerDay: 8,
  manualCrateThresholdCm: 121.92, // Saatchi Art policy threshold: 48 inches
});

const positive = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

const roundRupees = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

export function getPartnerPackingDimensions(artwork) {
  return {
    length: positive(artwork?.length_cm),
    breadth: positive(artwork?.breadth_cm),
    depth: positive(artwork?.height_cm),
  };
}

export function requiresManualPartnerPackingQuote(artwork) {
  if (String(artwork?.packing_mode || 'self') !== 'partner') return false;
  const { length, breadth, depth } = getPartnerPackingDimensions(artwork);
  if (!length || !breadth || !depth) return true;
  return Math.max(length, breadth) >= PARTNER_PACKING_BENCHMARKS.manualCrateThresholdCm;
}

/**
 * Estimate direct materials + minimum labour for standard parcel packing.
 * Returns 0 for non-partner/photography; throws for missing dimensions or
 * custom-crate sizes so checkout cannot collect an invented amount.
 */
export function calculatePartnerPackingCharge(artwork) {
  if (String(artwork?.packing_mode || 'self') !== 'partner') return 0;
  if (artwork?.print_lab_managed || artwork?.category === 'Photography' || artwork?.creator_role === 'Photographer') return 0;

  const { length, breadth, depth } = getPartnerPackingDimensions(artwork);
  if (!length || !breadth || !depth) {
    throw new Error(`Enter the packed outside length, breadth and depth for “${artwork?.title || 'this artwork'}” before choosing Ganesh partner packing.`);
  }
  if (Math.max(length, breadth) >= PARTNER_PACKING_BENCHMARKS.manualCrateThresholdCm) {
    throw new Error(`“${artwork?.title || 'This artwork'}” needs a custom-crate quotation because one packed side is 48 inches (121.92 cm) or larger. Artiste™ will not guess or collect a crate price without a confirmed quote.`);
  }

  const areaSqM = (length * breadth) / 10000;
  const perimeterM = (2 * (length + breadth)) / 100;
  const format = `${artwork?.delivery_format || ''} ${artwork?.delivery_format_other || ''}`.toLowerCase();
  const isFramed = /framed/.test(format);
  const isPaper = /paper|print|photograph/.test(format);
  const isRolled = /rolled|tube/.test(format);

  // Box price follows Kolkata 5-ply market listings: ₹30–₹80 by size.
  const boxCost = isRolled ? 0 : (Math.max(length, breadth) <= 60 && areaSqM <= 0.25 ? 30 : Math.max(length, breadth) <= 90 && areaSqM <= 0.60 ? 50 : 80);
  // 1 m wide bubble roll; cover both faces with 25% overlap allowance.
  const bubbleMetres = isRolled ? Math.max(1, perimeterM * 0.55) : areaSqM * 2 * 1.25;
  const bubbleCost = bubbleMetres * PARTNER_PACKING_BENCHMARKS.bubbleWrapPerMetre;
  // Corrugated roll used as edge/outer reinforcement, not a full extra layer.
  const corrugatedMetres = isRolled ? 0 : perimeterM * 0.35;
  const corrugatedCost = corrugatedMetres * PARTNER_PACKING_BENCHMARKS.corrugatedRollPerMetre;
  const tapeMetres = isRolled ? 2 : 1.5;
  const tapeCost = tapeMetres * PARTNER_PACKING_BENCHMARKS.tapePerMetre;
  // Planning allowances for face barrier and corner protection. These are
  // shown as assumptions until supplier-specific bills are entered.
  const faceBarrierCost = isPaper ? 35 : 20;
  const cornerProtectionCost = isFramed ? 32 : 16;
  // Labour allowance: 45 minutes for a standard pack; larger parcels and
  // framed work take longer. Two handlers are costed for framed/large parcels.
  const labourMinutes = Math.min(120, 45 + Math.max(0, areaSqM - 0.25) * 45 + (isFramed ? 30 : 0));
  const handlerCount = (isFramed || areaSqM > 0.5) ? 2 : 1;
  const labourCost = (PARTNER_PACKING_BENCHMARKS.skilledDailyWage / PARTNER_PACKING_BENCHMARKS.workingHoursPerDay) * (labourMinutes / 60) * handlerCount;

  const directCost = boxCost + bubbleCost + corrugatedCost + tapeCost + faceBarrierCost + cornerProtectionCost + labourCost;
  return roundRupees(directCost);
}

/** Self-packing is an artist-entered cost recovery; it is never Artiste™ income. */
export function calculateSelfPackingRecovery(artwork) {
  if (String(artwork?.packing_mode || 'self') !== 'self') return 0;
  if (artwork?.print_lab_managed || artwork?.category === 'Photography' || artwork?.creator_role === 'Photographer') return 0;
  const amount = Number(artwork?.self_packing_cost || 0);
  return Number.isFinite(amount) && amount > 0 ? roundRupees(amount) : 0;
}
