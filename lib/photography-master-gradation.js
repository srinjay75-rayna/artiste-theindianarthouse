
export const MASTER_SIZE_GROUPS = [
  { key: '8x12', label: '8 × 12 in / A4', variants: ['8 × 12 in', 'A4'] },
  { key: '12x18_15x15', label: '12 × 18 in / 15 × 15 in', variants: ['12 × 18 in', '15 × 15 in'] },
  { key: '16x24_20x20', label: '16 × 24 in / 20 × 20 in', variants: ['16 × 24 in', '20 × 20 in'] },
  { key: '20x30_24x24', label: '20 × 30 in / 24 × 24 in', variants: ['20 × 30 in', '24 × 24 in'] },
  { key: '24x36_30x30', label: '24 × 36 in / 30 × 30 in', variants: ['24 × 36 in', '30 × 30 in'] },
  { key: '30x40_35x35', label: '30 × 40 in / 36 × 36 in', variants: ['30 × 40 in', '36 × 36 in'] },
  { key: '36x48_40x40', label: '36 × 48 in / 40 × 40 in', variants: ['36 × 48 in', '40 × 40 in'] },
];

export const MASTER_FORMATS = [
  { key: 'only_print', label: 'Only Print', requiresFrame: false },
  { key: 'print_1_frame', label: 'Print + 1\" Frame', requiresFrame: true },
  { key: 'margin_2_frame', label: '2\" Margin + 1\" Frame', requiresFrame: true },
  { key: 'gallery_wrap', label: 'Gallery Wrap', requiresFrame: false },
  { key: 'gallery_wrap_floating_frame', label: 'Gallery Wrap + Floating Frame', requiresFrame: true, frameCategory: 'floating_canvas', canvasOnly: true },
];

// PhotoStop supplier costs are stored per substrate and presentation format.
// Grade II Canvas uses only its two quoted canvas presentation rates.
const standardNames = Array.from({ length: 10 }, (_, index) => `Frame Finish ${String(index + 1).padStart(2, '0')}`);
const floatingNames = Array.from({ length: 4 }, (_, index) => `Canvas Floating Finish ${String(index + 1).padStart(2, '0')}`);

const COSTS = {
  grade_1: [[880,1610,1880],[1550,2580,2840],[2580,4770,5925],[3840,6815,8035],[5110,9380,11160],[7225,13135,14705],[10115,18355,20665]],
  grade_2: [[940,1670,1940],[1655,2685,2945],[2755,4945,6100],[4105,7080,8300],[5460,9730,11510],[7725,13635,15205],[10820,19060,21370]],
  // Hahnemühle Daguerre Canvas 400 GSM. The 8 × 12 in / A4 rates are
  // area-scaled from the first quoted 12 × 18 in PhotoStop tier (4/9).
  // All costs already include 18% GST and heavy-duty transit packing.
  grade_2_canvas: [[1630,2310],[3665,5190],[5495,7610],[7965,10325],[10445,13395],[13725,17265],[17450,21580]],
  grade_3: [[940,1670,1940],[1655,2685,2945],[2755,4945,6100],[4105,7080,8300],[5460,9730,11510],[7725,13635,15205],[10820,19060,21370]],
  grade_4: [[940,1670,1940],[1655,2685,2945],[2755,4945,6100],[4105,7080,8300],[5460,9730,11510],[7725,13635,15205],[10820,19060,21370]],
};

const DEFAULT_MARKUPS = Object.freeze({ grade_1: 25, grade_2: 30, grade_2_canvas: 30, grade_3: 35, grade_4: 40 });
const STANDARD_FORMAT_KEYS = ['only_print', 'print_1_frame', 'margin_2_frame'];
const CANVAS_FORMAT_KEYS = ['gallery_wrap', 'gallery_wrap_floating_frame'];
const BASE_GRADE_I_PAYOUTS = [1000, 1050, 1110, 1160, 1220, 1280, 1350];
const GRADE_RATIOS = Object.freeze({ grade_1: 1, grade_2: 2, grade_2_canvas: 2, grade_3: 3, grade_4: 5 });
const BASE_RETAIL_PRICES = Object.freeze({
  grade_1: [[3200,4000,4400],[4000,5000,5500],[5000,7500,8500],[6500,9500,10500],[7500,12000,13500],[10000,16000,17500],[13000,21000,23500]],
  grade_2: [[4800,6000,6600],[6000,7500,8250],[7500,11250,12750],[9750,14250,15750],[11250,18000,20250],[15000,24000,26250],[19500,31500,35250]],
  grade_3: [[6800,8500,9350],[8500,10600,11700],[10600,15900,18000],[13800,20200,22300],[16000,25500,28700],[21250,34000,37200],[27600,44600,50000]],
  grade_4: [[10500,13000,14300],[13000,16250,17900],[16250,24400,27650],[21150,30900,34150],[24400,39000,43900],[32500,52000,56900],[42250,68250,76400]],
});
const GRADE_2_CANVAS_BASE_RETAIL = [[5900,6990],[9450,11940],[12180,15520],[15980,19650],[19330,23760],[24880,30280],[30400,36630]];
// Canson Edition Etching Rag 310 GSM supplier-cost row from the supplied
// PhotoStop PDF, used only to derive the Grade II reference margin for Canvas.
// The first customer size uses the first available PDF tier's margin (12 × 18 in).
const FIRST_CANSON_TIER_SCALE = 4 / 9;
const GRADE_2_MARGIN_REFERENCE_COSTS = [[1550 * FIRST_CANSON_TIER_SCALE,2580 * FIRST_CANSON_TIER_SCALE,2840 * FIRST_CANSON_TIER_SCALE],[1550,2580,2840],[2580,4770,5925],[3840,6815,8035],[5110,9380,11160],[7225,13135,14705],[10115,18355,20665]];
const roundToTen = (value) => Math.round(Number(value || 0) / 10) * 10;
const payoutAtBaseFee = (substrateKey, sizeIndex) => Math.round(BASE_GRADE_I_PAYOUTS[sizeIndex] * (GRADE_RATIOS[substrateKey] || 1));
const marginFromBaseline = (retailPrice, vendorCost, artistPayout) => {
  const selling = Number(retailPrice);
  if (!(selling > 0)) return 0;
  return (selling - Number(vendorCost) - Number(artistPayout)) / selling;
};
const clampMargin = (value) => Math.min(0.9, Math.max(0, Number(value) || 0));

export const getMasterFormatsForSubstrate = (substrateKey) => {
  const allowedKeys = substrateKey === 'grade_2_canvas' ? CANVAS_FORMAT_KEYS : STANDARD_FORMAT_KEYS;
  return MASTER_FORMATS.filter((format) => allowedKeys.includes(format.key));
};

const SUBSTRATES = [
  { key: 'grade_1', grade: 1, label: 'Grade I', name: 'Canson® Edition Etching Rag 310 gsm', specs: '100% Cotton Rag · OBA-Free · Subtle Cold-Press Grain', ratio: 1, defaultArtistFee: 1000, experienceCap: 1500, markup: 25 },
  { key: 'grade_2', grade: 2, label: 'Grade II', name: 'Hahnemühle Photo Rag® Ultra Smooth 305 gsm', specs: '100% Cotton Rag · OBA-Free · Silky Smooth Matte', ratio: 2, defaultArtistFee: 2000, experienceCap: 3000, markup: 30 },
  { key: 'grade_2_canvas', grade: 2, label: 'Grade II Canvas', name: 'Hahnemühle Daguerre Canvas 400 gsm', specs: 'Polycotton Archival Canvas · Gallery Wrap or Gallery Wrap + Floating Frame', ratio: 2, defaultArtistFee: 2000, experienceCap: 3000, markup: 30 },
  { key: 'grade_3', grade: 3, label: 'Grade III', name: 'Hahnemühle Photo Rag® 308 gsm', specs: '100% Cotton Rag · Iconic Velvet Matte', ratio: 3, defaultArtistFee: 3000, experienceCap: 4500, markup: 35 },
  { key: 'grade_4', grade: 4, label: 'Grade IV', name: 'Hahnemühle Photo Rag® Baryta 315 gsm', specs: '100% Cotton Rag + Barium Sulfate · Satin-Pearl Sheen', ratio: 5, defaultArtistFee: 5000, experienceCap: 7500, markup: 40 },
];

export function defaultMasterGradationMatrix() {
  return SUBSTRATES.map((substrate) => {
    const formats = substrate.key === 'grade_2_canvas' ? CANVAS_FORMAT_KEYS : STANDARD_FORMAT_KEYS;
    return {
      ...substrate,
      framing_specs: substrate.key === 'grade_2_canvas'
        ? 'Grade II Canvas offers exactly two choices: Gallery Wrap with wrapped canvas edges and no frame, or Gallery Wrap + Floating Frame with a visible separation around the wrapped canvas.'
        : 'Standard print presentation offers Only Print, Print + 1-inch Frame, and 2-inch Margin + 1-inch Frame with ordinary, flush-mounted standard frames.',
      description: substrate.specs,
      active: true,
      sizes: MASTER_SIZE_GROUPS.map((size, sizeIndex) => ({
        key: size.key,
        label: size.label,
        variants: size.variants,
        costs: Object.fromEntries(formats.map((format) => [format, COSTS[substrate.key][sizeIndex][formats.indexOf(format)]])),
        retail_overrides: {},
        locked_cells: Object.fromEntries(formats.map((format) => [format, true])),
      })),
    };
  });
}

export function defaultPhotographyFrameCatalogue() {
  return {
    standard: standardNames.map((name, index) => ({ id:`standard-${index+1}`, name, color:'', image_url:'', active:true, category:'standard' })),
    floating_canvas: floatingNames.map((name, index) => ({ id:`canvas-float-${index+1}`, name, color:'', image_url:'', active:true, category:'floating_canvas' })),
  };
}

export function defaultPhotographyProfitEngine() {
  return { markups: { grade_1:25, grade_2:30, grade_2_canvas:30, grade_3:35, grade_4:40 } };
}

function normaliseCanvasPresentationCopy(value, kind = 'description') {
  let text = String(value || '');
  text = text.replace(/gallery\s*wrap\s*[\/,]\s*floating\s*frame/gi, 'Gallery Wrap');
  if (kind === 'framing') {
    text = text.replace(/floating\s*frame presentation with Host-approved canvas-exclusive frame finishes\.?/i, 'Gallery Wrap presentation with the canvas edges finished for display.');
  }
  return text;
}

export function sanitiseMasterGradationMatrix(value) {
  const fallback = defaultMasterGradationMatrix();
  if (!Array.isArray(value)) return fallback;
  const source = new Map(value.map((row) => [String(row?.key || ''), row]));
  return fallback.map((base) => {
    const incoming = source.get(base.key) || {};
    const incomingSpecs = typeof incoming.specs === 'string' ? incoming.specs : base.specs;
    const incomingFramingSpecs = typeof incoming.framing_specs === 'string' ? incoming.framing_specs : base.framing_specs;
    const incomingDescription = typeof incoming.description === 'string' ? incoming.description : base.description;
    const isCanvasSubstrate = base.key === 'grade_2_canvas';
    return {
      ...base,
      name: typeof incoming.name === 'string' ? incoming.name.slice(0,160) : base.name,
      specs: (isCanvasSubstrate ? normaliseCanvasPresentationCopy(incomingSpecs) : incomingSpecs).slice(0,1200),
      framing_specs: (isCanvasSubstrate ? base.framing_specs : incomingFramingSpecs).slice(0,1200),
      description: (isCanvasSubstrate ? normaliseCanvasPresentationCopy(incomingDescription) : incomingDescription).slice(0,1600),
      active: incoming.active !== false,
      grade_locked: incoming.grade_locked !== false,
      sizes: base.sizes.map((baseSize) => {
        const row = (Array.isArray(incoming.sizes) ? incoming.sizes : []).find((entry) => entry.key === baseSize.key) || {};
        const costs = { ...baseSize.costs };
        for (const format of Object.keys(costs)) {
          let incomingValue = row.costs && Object.hasOwn(row.costs, format) ? row.costs[format] : undefined;
          if (format === 'gallery_wrap_floating_frame' && incomingValue === undefined && base.key === 'grade_2_canvas' && row.costs && Object.hasOwn(row.costs, 'floating_frame') && Object.hasOwn(row.costs, 'gallery_wrap')) {
            incomingValue = row.costs.floating_frame;
          }
          // Older matrices used `floating_frame` as the fourth Gallery Wrap key.
          // Keep that legacy meaning only when there is no separate Gallery Wrap cell.
          if (format === 'gallery_wrap' && incomingValue === undefined && row.costs && Object.hasOwn(row.costs, 'floating_frame') && !Object.hasOwn(row.costs, 'gallery_wrap')) {
            incomingValue = row.costs.floating_frame;
          }
          // Replace the original 8 × 12 in / A4 canvas estimates that were
          // stored before the PDF's missing smallest tier was area-scaled.
          const legacySmallCanvasEstimate = base.key === 'grade_2_canvas' && baseSize.key === '8x12'
            && ((format === 'gallery_wrap' && Number(incomingValue) === 2150)
              || (format === 'gallery_wrap_floating_frame' && Number(incomingValue) === 2323));
          if (incomingValue !== undefined && !legacySmallCanvasEstimate) costs[format] = incomingValue === null || incomingValue === '' ? null : Number(incomingValue);
        }
        // Saved per-cell MRP values are legacy overrides and must never replace
        // the authoritative grade/size/format schedule.
        return { ...baseSize, costs, retail_overrides: {}, locked_cells: Object.fromEntries(Object.keys(baseSize.costs).map((format) => [format, row.locked_cells?.[format] !== false])) };
      }),
    };
  });
}

export function sanitisePhotographyFrameCatalogue(value) {
  const fallback = defaultPhotographyFrameCatalogue();
  const legacyNames = new Set(['Matte Gallery Black','Antique Champagne Gold','Warm Natural Teak','Deep Espresso Walnut','Museum White','Heritage Mahogany','Brushed Bronze','Soft Satin Silver','Smoked Oak','Classic Walnut','Matte Black Float','Antique Gold Float','Warm Walnut Float','Deep Bronze Float']);
  const cleanCategory = (incoming, base, category) => {
    const source = Array.isArray(incoming?.[category]) ? incoming[category] : [];
    return base.map((defaultEntry) => {
      const row = source.find((entry) => entry.id === defaultEntry.id) || {};
      const candidateName = String(row.name || '').trim();
      return {
        ...defaultEntry,
        name: (candidateName && !legacyNames.has(candidateName) ? candidateName : defaultEntry.name).slice(0,100),
        color: '',
        image_url: /^https:\/\//i.test(String(row.image_url || '')) ? String(row.image_url) : '',
        active: row.active !== false,
      };
    }).concat(source.filter((row) => row && typeof row.id === 'string' && !base.some((entry) => entry.id === row.id)).slice(0,20).map((row) => ({
      id: row.id.slice(0,80), name:String(row.name || 'Frame Finish').slice(0,100),
      color:'', image_url:/^https:\/\//i.test(String(row.image_url || '')) ? String(row.image_url) : '',
      active:row.active !== false, category,
    })));
  };
  return { standard: cleanCategory(value, fallback.standard, 'standard'), floating_canvas: cleanCategory(value, fallback.floating_canvas, 'floating_canvas') };
}

export function sanitisePhotographyProfitEngine(value) {
  const fallback = defaultPhotographyProfitEngine();
  const markups = {};
  for (const key of Object.keys(fallback.markups)) {
    const raw = Number(value?.markups?.[key] ?? fallback.markups[key]);
    markups[key] = Number.isFinite(raw) ? Math.min(300, Math.max(0, raw)) : fallback.markups[key];
  }
  // Gloves and certificates are tracked as monthly operating expenses, never as artwork retail inputs.
  return { markups };
}

export function validateMasterGradation(matrix, profit) {
  const clean = sanitiseMasterGradationMatrix(matrix);
  for (const substrate of clean) {
    const expected = SUBSTRATES.find((row) => row.key === substrate.key);
    if (substrate.name.trim().length < 3 || substrate.specs.trim().length < 5) throw new Error(`Complete the name and specifications for ${substrate.label}.`);
    for (const size of substrate.sizes) for (const [format, raw] of Object.entries(size.costs)) {
      if (raw === null || raw === '') continue;
      const cost = Number(raw);
      if (!Number.isFinite(cost) || cost < 0 || cost > 10000000) throw new Error(`Invalid vendor cost for ${substrate.label} · ${size.label} · ${format}.`);
    }
    if (!expected) throw new Error('Unknown photography substrate.');
  }
  return { matrix: clean, profit: sanitisePhotographyProfitEngine(profit) };
}

export function calculateMasterGradationPrice({ matrix, profit, artistBaseFee, substrateKey, sizeKey, formatKey, discountPercent = 0, experienceYears15Plus = false, hostProfitMarkupPercent = null }) {
  const cleanMatrix = sanitiseMasterGradationMatrix(matrix);
  const substrate = cleanMatrix.find((row) => row.key === substrateKey);
  if (!substrate || !substrate.active) throw new Error('The selected photography substrate is not currently active.');
  const sizeIndex = MASTER_SIZE_GROUPS.findIndex((row) => row.key === sizeKey);
  const size = substrate.sizes.find((row) => row.key === sizeKey);
  if (!size || sizeIndex < 0) throw new Error('Choose an approved photography size.');

  const canonicalFormatKey = formatKey === 'floating_frame'
    ? (substrateKey === 'grade_2_canvas' ? 'gallery_wrap_floating_frame' : 'gallery_wrap')
    : formatKey;
  const format = getMasterFormatsForSubstrate(substrateKey).find((row) => row.key === canonicalFormatKey);
  if (!format) throw new Error('The selected presentation format is not available for this substrate.');

  const rawCost = size.costs[canonicalFormatKey];
  if (rawCost === null || rawCost === undefined || rawCost === '') throw new Error('The selected production format is not available for this size.');
  const cost = Number(rawCost);
  if (!Number.isFinite(cost) || cost < 0) throw new Error('The selected production format is not available for this size.');

  const baseFee = Number(artistBaseFee);
  const feeCap = experienceYears15Plus ? 1000000 : 1500;
  if (!Number.isFinite(baseFee) || baseFee < 1000 || baseFee > feeCap) throw new Error(`Grade I photographer fee must be between ₹1,000 and ₹${feeCap.toLocaleString('en-IN')} for this experience band.`);

  const gradeOneBasePayout = BASE_GRADE_I_PAYOUTS[sizeIndex];
  const artistFee = Math.round(gradeOneBasePayout * (GRADE_RATIOS[substrateKey] || 1) * (baseFee / 1000));
  const profitConfig = sanitisePhotographyProfitEngine(profit);
  const overrideMarkup = hostProfitMarkupPercent === null || hostProfitMarkupPercent === undefined || hostProfitMarkupPercent === '' ? null : Number(hostProfitMarkupPercent);
  const markup = Number.isFinite(overrideMarkup) && overrideMarkup >= 0 && overrideMarkup <= 300
    ? overrideMarkup
    : profitConfig.markups[substrateKey];
  const defaultMarkup = DEFAULT_MARKUPS[substrateKey] || DEFAULT_MARKUPS.grade_1;
  const marginScale = defaultMarkup > 0 ? markup / defaultMarkup : 1;
  let baseSP;
  let baselineMargin;

  if (substrateKey === 'grade_2_canvas') {
    // Derive the Grade II reference margin from the Canson Edition Etching Rag
    // supplier-cost row specified for this Canvas calculation. The 8 × 12 / A4
    // group inherits the first available 12 × 18 in tier's effective margin.
    const gradeTwoPrices = BASE_RETAIL_PRICES.grade_2[sizeIndex];
    const gradeTwoPayout = payoutAtBaseFee('grade_2', sizeIndex);
    const gradeTwoReferenceCosts = GRADE_2_MARGIN_REFERENCE_COSTS[sizeIndex];
    const standardMargins = STANDARD_FORMAT_KEYS.map((key, index) => marginFromBaseline(
      gradeTwoPrices[index],
      Number(gradeTwoReferenceCosts[index] || 0),
      gradeTwoPayout,
    ));
    baselineMargin = standardMargins.reduce((sum, value) => sum + value, 0) / standardMargins.length;
    const canvasFormatIndex = CANVAS_FORMAT_KEYS.indexOf(canonicalFormatKey);
    const authoritativeCanvasPrice = GRADE_2_CANVAS_BASE_RETAIL[sizeIndex][canvasFormatIndex];
    const canvasBasePayout = payoutAtBaseFee('grade_2', sizeIndex);
    const theoreticalBaseline = (cost + canvasBasePayout) / (1 - clampMargin(baselineMargin));
    const baselineCalibration = theoreticalBaseline > 0 ? authoritativeCanvasPrice / theoreticalBaseline : 1;
    const adjustedMargin = clampMargin(baselineMargin * marginScale);
    const theoreticalCurrent = (cost + artistFee) / (1 - adjustedMargin);
    baseSP = roundToTen(theoreticalCurrent * baselineCalibration);
  } else {
    const formats = STANDARD_FORMAT_KEYS;
    const formatIndex = formats.indexOf(canonicalFormatKey);
    const schedule = BASE_RETAIL_PRICES[substrateKey];
    const authoritativePrice = schedule?.[sizeIndex]?.[formatIndex];
    if (!Number.isFinite(authoritativePrice)) throw new Error('The authoritative photography retail schedule is unavailable for this selection.');
    const basePayout = payoutAtBaseFee(substrateKey, sizeIndex);
    baselineMargin = marginFromBaseline(authoritativePrice, cost, basePayout);
    const adjustedMargin = clampMargin(baselineMargin * marginScale);
    baseSP = roundToTen((cost + artistFee) / (1 - adjustedMargin));
  }

  // Guard against a nearest-ten rounding result below the actual cost + payout.
  baseSP = Math.max(baseSP, Math.ceil((cost + artistFee) / 10) * 10);
  const hostProfitBeforeDiscount = baseSP - cost - artistFee;
  const effectiveMarginPercent = baseSP > 0 ? (hostProfitBeforeDiscount / baseSP) * 100 : 0;
  if (hostProfitBeforeDiscount < 0) throw new Error('The Host retail price cannot be below production cost and Photographer fee.');

  const requested = Math.max(0, Math.min(100, Number(discountPercent || 0)));
  const discountAmount = Math.min(Math.round(baseSP * requested / 100), hostProfitBeforeDiscount);
  return {
    substrate_key: substrateKey,
    grade: substrate.grade,
    size_key: sizeKey,
    format_key: canonicalFormatKey,
    vendor_cost: cost,
    lab_cost: cost,
    artist_payout: artistFee,
    markup_percent: effectiveMarginPercent,
    configured_markup_percent: markup,
    retail_uplift_amount: 0,
    formula_price_before_uplift: baseSP,
    base_sp: baseSP,
    original_collector_price: baseSP,
    collector_price: baseSP - discountAmount,
    discount_amount: discountAmount,
    discount_percent: baseSP ? Math.round(discountAmount / baseSP * 100) : 0,
    host_profit_before_discount: hostProfitBeforeDiscount,
    host_profit: hostProfitBeforeDiscount - discountAmount,
    pricing_mode: 'authoritative_grade_schedule_with_margin_scaling',
  };
}

export function publicMasterGradationCatalogue({ matrix, profit, artistBaseFee, experienceYears15Plus, discountPercent = 0, hostProfitMarkupPercent = null }) {
  const cleanMatrix = sanitiseMasterGradationMatrix(matrix);
  const profitConfig = sanitisePhotographyProfitEngine(profit);
  return cleanMatrix.filter((row) => row.active).map((substrate) => ({
    key: substrate.key, grade: substrate.grade, label: substrate.label, name: substrate.name, specs: substrate.specs, framing_specs: substrate.framing_specs, description: substrate.description, ratio: substrate.ratio,
    sizes: substrate.sizes.map((size) => ({
      key: size.key, label: size.label, variants: size.variants,
      formats: getMasterFormatsForSubstrate(substrate.key).map((format) => {
        const mappedCostFormat = format.key;
        try {
          const pricing = calculateMasterGradationPrice({ matrix: cleanMatrix, profit: profitConfig, artistBaseFee, substrateKey: substrate.key, sizeKey: size.key, formatKey: format.key, discountPercent, experienceYears15Plus, hostProfitMarkupPercent });
          return { key: format.key, label: format.label, available: true, collector_price: pricing.collector_price, original_price: pricing.base_sp, discount_amount: pricing.discount_amount, discount_percent: pricing.discount_percent, discount_active: pricing.discount_amount > 0 };
        } catch {
          return { key: format.key, label: format.label, available: false, collector_price: null, original_price: null, discount_amount: 0, discount_percent: 0, discount_active: false, cost_format: mappedCostFormat };
        }
      }),
    })),
  }));
}

export function publicFrameCatalogue(value) {
  const clean = sanitisePhotographyFrameCatalogue(value);
  const publish = (entries) => entries.filter((row) => row.active && row.image_url).map(({ id, name, image_url, category }) => ({ id, name, image_url, category }));
  return { standard: publish(clean.standard), floating_canvas: publish(clean.floating_canvas) };
}
