const roundUpRupee = (value) => Math.ceil(Math.max(0, Number(value) || 0));
const finitePositive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;
const sortDescending = (values) => [...values].sort((a, b) => b - a);

/**
 * Published India/Kolkata market inputs used for the standard-partner estimator.
 * These are public supplier benchmarks, not a Ganesh Packers quotation.
 * Update this single table when Ganesh supplies his actual written tariff.
 */
export const PARTNER_PACKING_BENCHMARKS = Object.freeze({
  currency: 'INR',
  sourceBasis: 'Public India packaging supplier listings reviewed 10 Dec 2026',
  bubbleWrap40GsmPerLinearMetre: 24.99, // 1 m wide roll, listed supplier price
  corrugatedRoll24InPerLinearMetre: 32.45, // 24 in / 60.96 cm wide, 2-ply, listed supplier price
  glassine60To70GsmPerKg: 130, // Kolkata supplier listing for 50–70 GSM glassine rolls
  glassineGsm: 70,
  ldpeFilmPerKg: 159, // current Kolkata LDPE film supplier listing
  ldpeFilmGsm: 46, // approximate 50 micron LDPE film mass
  boppTapePerMetre: 0.91, // supplier listed per-metre rate
  cardboardCornerProtectorEach: 10, // conservative lower end of published Kolkata ₹10–₹15 listing
  kolkataFragileItemPackingServiceRate: 1020, // published Kolkata fragile-packing service rate; all-in benchmark, not added to materials
  skilledLabourMonthlyZoneA: 12777, // West Bengal Jul–Dec 2026 reference only; Ganesh's actual wage/cost is unconfirmed
  workingDaysPerMonth: 26,
  workingHoursPerDay: 8,
  bubbleWrapRollWidthCm: 100,
  corrugatedRollWidthCm: 60.96,
  glassineWasteFactor: 1.10,
  filmWasteFactor: 1.15,
  bubbleWasteFactor: 1.10,
  backingWasteFactor: 1.10,
  standardCartons: Object.freeze([
    // Price per unit derived from the supplier's smallest listed pack,
    // rather than assuming Ganesh buys 100 cartons at the lowest bulk rate.
    { label: '12 × 10 × 8 in, 5-ply', dimensionsCm: [30.48, 25.40, 20.32], price: 59.96 },
    { label: '18 × 12 × 12 in, 5-ply', dimensionsCm: [45.72, 30.48, 30.48], price: 99.80 },
    { label: '30 × 19 × 18 in, 5-ply', dimensionsCm: [76.20, 48.26, 45.72], price: 259.50 },
  ]),
});

const skilledLabourPerHour = () =>
  PARTNER_PACKING_BENCHMARKS.skilledLabourMonthlyZoneA /
  PARTNER_PACKING_BENCHMARKS.workingDaysPerMonth /
  PARTNER_PACKING_BENCHMARKS.workingHoursPerDay;

function isPhotographyOrPrintLab(artwork) {
  return Boolean(
    artwork?.print_lab_managed ||
    String(artwork?.creator_role || '').toLowerCase() === 'photographer' ||
    String(artwork?.category || '').toLowerCase() === 'photography'
  );
}

function dimensionsOf(artwork, keys) {
  return keys.map((key) => Number(artwork?.[key]));
}

function isFramedArtwork(artwork) {
  const status = String(artwork?.framed_status || '').trim().toLowerCase();
  if (status === 'framed') return true;
  if (status === 'unframed' || status === 'not framed') return false;
  const format = `${artwork?.delivery_format || ''} ${artwork?.delivery_format_other || ''}`;
  // Word boundaries deliberately prevent "Unframed" from matching "framed".
  return /\bframe(?:d)?\b/i.test(format);
}

function artworkDimensionsIn(artwork) {
  const widthIn = Number(artwork?.artwork_width_in);
  const heightIn = Number(artwork?.artwork_height_in);
  if (finitePositive(widthIn) && finitePositive(heightIn)) return [widthIn, heightIn];

  const widthCm = Number(artwork?.artwork_width_cm);
  const heightCm = Number(artwork?.artwork_height_cm);
  if (finitePositive(widthCm) && finitePositive(heightCm)) return [widthCm / 2.54, heightCm / 2.54];

  // Legacy paintings may only have the same unit-labelled value shown in the cart.
  // Never guess the unit: accept explicit inches or centimetres only.
  const match = String(artwork?.dimensions || '').trim().match(
    /^(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)\s*(inches|inch|in|cm)\s*$/i
  );
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    if (finitePositive(first) && finitePositive(second)) {
      return /^cm$/i.test(match[3]) ? [first / 2.54, second / 2.54] : [first, second];
    }
  }

  return [NaN, NaN];
}

/**
 * Resolve a conservative minimum parcel envelope for partner-packed paintings.
 * Older Painter records can contain parcel dimensions that are slightly smaller
 * than the artwork plus protective layers. Rather than blocking checkout, use
 * the artwork's real dimensions plus the same 10 cm overall material allowance
 * used by the packing estimator (12 cm for framed work). Preserve any larger
 * parcel dimensions the Painter has already entered. The returned dimensions
 * are used consistently for both courier rating and the packing estimate.
 */
export function resolvePartnerParcelDimensions(artwork) {
  const rawLength = finitePositive(Number(artwork?.length_cm)) ? Number(artwork.length_cm) : 0;
  const rawBreadth = finitePositive(Number(artwork?.breadth_cm)) ? Number(artwork.breadth_cm) : 0;
  const rawHeight = finitePositive(Number(artwork?.height_cm)) ? Number(artwork.height_cm) : 0;

  if (String(artwork?.packing_mode || 'self') !== 'partner' || isPhotographyOrPrintLab(artwork)) {
    return { length_cm: rawLength || artwork?.length_cm, breadth_cm: rawBreadth || artwork?.breadth_cm, height_cm: rawHeight || artwork?.height_cm };
  }

  const [artWidthIn, artHeightIn] = artworkDimensionsIn(artwork);
  if (![artWidthIn, artHeightIn].every(finitePositive)) {
    return { length_cm: rawLength, breadth_cm: rawBreadth, height_cm: rawHeight };
  }

  const isFramed = isFramedArtwork(artwork);
  const clearanceCm = isFramed ? 12 : 10;
  const requiredLong = Math.ceil(Math.max(artWidthIn, artHeightIn) * 2.54 + clearanceCm);
  const requiredShort = Math.ceil(Math.min(artWidthIn, artHeightIn) * 2.54 + clearanceCm);

  // Select the orientation that requires the least expansion of saved dimensions.
  const directExpansion = Math.max(0, requiredLong - rawLength) + Math.max(0, requiredShort - rawBreadth);
  const rotatedExpansion = Math.max(0, requiredShort - rawLength) + Math.max(0, requiredLong - rawBreadth);
  const requiredLength = rotatedExpansion < directExpansion ? requiredShort : requiredLong;
  const requiredBreadth = rotatedExpansion < directExpansion ? requiredLong : requiredShort;

  return {
    length_cm: Math.max(rawLength, requiredLength),
    breadth_cm: Math.max(rawBreadth, requiredBreadth),
    height_cm: Math.max(rawHeight, isFramed ? 10 : 8),
  };
}

function findStandardCarton(length, width, depth) {
  const parcel = sortDescending([length, width, depth]);
  return PARTNER_PACKING_BENCHMARKS.standardCartons
    .filter((carton) => {
      const available = sortDescending(carton.dimensionsCm);
      return parcel.every((dimension, index) => dimension <= available[index]);
    })
    .sort((a, b) => a.price - b.price)[0] || null;
}

/**
 * Returns a human-readable reason when a published standard-material estimate
 * would be unsafe. The caller must obtain a partner quote instead of guessing.
 */
export function getPartnerPackingQuoteReason(artwork) {
  if (String(artwork?.packing_mode || 'self') !== 'partner' || isPhotographyOrPrintLab(artwork)) return '';

  const [artWidthIn, artHeightIn] = artworkDimensionsIn(artwork);
  if (![artWidthIn, artHeightIn].every(finitePositive)) {
    return 'Add the actual artwork width and height before pricing partner packing.';
  }

  const resolvedParcel = resolvePartnerParcelDimensions(artwork);
  const [parcelLength, parcelWidth, parcelDepth] = dimensionsOf(resolvedParcel, ['length_cm', 'breadth_cm', 'height_cm']);
  if (![parcelLength, parcelWidth, parcelDepth].every(finitePositive)) {
    return 'The parcel dimensions could not be estimated. Add the artwork dimensions and packed weight, then retry.';
  }
  const packedWeightKg = Number(artwork?.weight_kg);
  if (!finitePositive(packedWeightKg) || packedWeightKg > 10) {
    return 'The standard carton benchmark has no verified load rating for this parcel weight. A separate partner quotation is required above 10 kg.';
  }

  const format = `${artwork?.delivery_format || ''} ${artwork?.delivery_format_other || ''}`.toLowerCase();
  if (/rolled|tube|sculpture|three[- ]dimensional|\b3d\b|other \(specify/.test(format)) {
    return 'Rolled, tubular, sculptural or custom formats need a correctly sized protective package and a separate partner quotation.';
  }

  const longArtSideCm = Math.max(artWidthIn, artHeightIn) * 2.54;
  const shortArtSideCm = Math.min(artWidthIn, artHeightIn) * 2.54;
  const isFramed = isFramedArtwork(artwork);

  // International art-shipping guidance calls for custom crating beyond these
  // sizes; do not extrapolate a small-carton rate to a crate.
  if (isFramed && (longArtSideCm > 60.96 || shortArtSideCm > 45.72)) {
    return 'This framed size crosses the published framed-art carton/crating threshold and needs a separate quotation.';
  }
  if (longArtSideCm >= 121.92 || (artWidthIn > 48 && artHeightIn > 48)) {
    return 'This artwork is in the large-format range and needs a separate protective-crate quotation.';
  }

  // Two 24-inch corrugated support panels need the artwork's shorter side plus
  // a 10 cm protective border to fit across the roll width.
  if (shortArtSideCm + 10 > PARTNER_PACKING_BENCHMARKS.corrugatedRollWidthCm) {
    return 'The protective backing exceeds the available standard corrugated-roll width and needs a custom quote.';
  }

  if (!findStandardCarton(parcelLength, parcelWidth, parcelDepth)) {
    return 'The finished parcel does not fit the published standard 5-ply carton sizes; a custom carton/crate quote is required.';
  }

  return '';
}

export function requiresManualPartnerPackingQuote(artwork) {
  return Boolean(getPartnerPackingQuoteReason(artwork));
}

/**
 * Market-benchmarked partner packing recovery for standard painter parcels only.
 * Use the higher of itemised material/labour and a published Kolkata fragile-
 * packing service benchmark. The benchmark is an all-in reference, not an extra
 * charge stacked on top of materials. No Artiste margin or zone uplift is added.
 * Custom crates/tubes and unsupported parcels remain quote-only.
 */
export function calculatePartnerPackingCharge(artwork, partnerPackingBufferRupees = 1500) {
  if (String(artwork?.packing_mode || 'self') !== 'partner' || isPhotographyOrPrintLab(artwork)) return 0;

  const quoteReason = getPartnerPackingQuoteReason(artwork);
  if (quoteReason) {
    throw new Error(`Ganesh partner packing needs a separate quotation: ${quoteReason} Choose self-packing or contact Artiste™ support before checkout.`);
  }

  const resolvedParcel = resolvePartnerParcelDimensions(artwork);
  const [parcelLengthCm, parcelWidthCm, parcelDepthCm] = dimensionsOf(resolvedParcel, ['length_cm', 'breadth_cm', 'height_cm']);
  const carton = findStandardCarton(parcelLengthCm, parcelWidthCm, parcelDepthCm);
  if (!carton) throw new Error('A separate Ganesh partner packing quotation is required for this parcel.');

  const [artworkWidthIn, artworkHeightIn] = artworkDimensionsIn(artwork);
  const artworkLongCm = Math.max(artworkWidthIn, artworkHeightIn) * 2.54;
  const artworkShortCm = Math.min(artworkWidthIn, artworkHeightIn) * 2.54;
  const artworkAreaSqM = (artworkLongCm * artworkShortCm) / 10000;
  const isFramed = isFramedArtwork(artwork);
  const rates = PARTNER_PACKING_BENCHMARKS;

  // Surface-contact barrier: one 70 GSM glassine sheet, with cut allowance.
  const glassineAreaSqM = ((artworkLongCm + 10) * (artworkShortCm + 10) / 10000) * rates.glassineWasteFactor;
  const glassineKg = glassineAreaSqM * (rates.glassineGsm / 1000);
  const glassineCost = glassineKg * rates.glassine60To70GsmPerKg;

  // Moisture barrier: 50-micron-equivalent LDPE sheet, folded around the work.
  const filmAreaSqM = ((artworkLongCm + 10) * (artworkShortCm + 10) / 10000) * 1.6 * rates.filmWasteFactor;
  const filmKg = filmAreaSqM * (rates.ldpeFilmGsm / 1000);
  const filmCost = filmKg * rates.ldpeFilmPerKg;

  // 24-inch corrugated roll used for the two-piece protective backing sandwich.
  // Charge for the actual sheet area used (not the entire unused roll width).
  const backingSheetAreaSqM = ((artworkLongCm + 10) * (artworkShortCm + 10) / 10000) * 2 * rates.backingWasteFactor;
  const backingRollMetres = backingSheetAreaSqM / (rates.corrugatedRollWidthCm / 100);
  const backingCost = backingRollMetres * rates.corrugatedRoll24InPerLinearMetre;

  // Saatchi Art specifies two layers for smaller works and three for framed work.
  // The 1 metre roll is priced by the sheet area actually consumed.
  const bubbleLayers = isFramed ? 3 : 2;
  const bubbleSheetAreaSqM = ((artworkLongCm + 10) * (artworkShortCm + 10) / 10000) * bubbleLayers * rates.bubbleWasteFactor;
  const bubbleMetres = bubbleSheetAreaSqM / (rates.bubbleWrapRollWidthCm / 100);
  const bubbleCost = bubbleMetres * rates.bubbleWrap40GsmPerLinearMetre;

  // Four corner protectors and an H-seal on the selected carton.
  const cornerCost = 4 * rates.cardboardCornerProtectorEach;
  const [cartonLongCm, cartonShortCm] = sortDescending([parcelLengthCm, parcelWidthCm, parcelDepthCm]);
  const tapeMetres = (2 * cartonLongCm + 4 * cartonShortCm + 60) / 100;
  const tapeCost = tapeMetres * rates.boppTapePerMetre;

  // Two-person handling for framed or larger works; one packer for small flat work.
  const packedWeightKg = Number(artwork.weight_kg);
  const workerCount = isFramed || artworkAreaSqM > 0.35 || packedWeightKg > 5 ? 2 : 1;
  const labourMinutesPerWorker = 35 + Math.min(25, artworkAreaSqM * 20) + Math.min(10, Math.max(0, packedWeightKg - 5) * 2);
  const labourCost = (labourMinutesPerWorker / 60) * workerCount * skilledLabourPerHour();

  const cartonCost = carton.price;
  const directMaterialCost = cartonCost + glassineCost + filmCost + backingCost + bubbleCost + cornerCost + tapeCost;
  const itemisedMaterialAndLabourCost = directMaterialCost + labourCost;
  const marketBaseCharge = roundUpRupee(Math.max(itemisedMaterialAndLabourCost, rates.kolkataFragileItemPackingServiceRate));
  const buffer = Number(partnerPackingBufferRupees);
  const safeBuffer = Number.isFinite(buffer) ? Math.max(0, Math.min(50000, Math.round(buffer))) : 1500;
  return marketBaseCharge + safeBuffer;
}
