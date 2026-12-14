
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

// These are the existing PhotoStop vendor costs. The fifth value is the
// separate Gallery Wrap + Floating Frame quote from the supplied B2B rate card.
// The 8 × 12 in / A4 group is proportionally estimated from the smallest quoted
// 12 × 18 in rate using the larger A4 area, rounded up to protect the same margin.
const COSTS = {
  grade_1: [[880,1610,1880,null],[1550,2580,2840,null],[2580,4770,5925,null],[3840,6815,8035,null],[5110,9380,11160,null],[7225,13135,14705,null],[10115,18355,20665,null]],
  grade_2: [[940,1670,1940,null],[1655,2685,2945,null],[2755,4945,6100,null],[4105,7080,8300,null],[5460,9730,11510,null],[7725,13635,15205,null],[10820,19060,21370,null]],
  grade_2_canvas: [[940,1670,1940,2150,2323],[1655,2685,2945,3665,5190],[2755,4945,6100,5495,7610],[4105,7080,8300,7965,10325],[5460,9730,11510,10445,13395],[7725,13635,15205,13725,17265],[10820,19060,21370,17450,21580]],
  grade_3: [[940,1670,1940,null],[1655,2685,2945,null],[2755,4945,6100,null],[4105,7080,8300,null],[5460,9730,11510,null],[7725,13635,15205,null],[10820,19060,21370,null]],
  grade_4: [[940,1670,1940,null],[1655,2685,2945,null],[2755,4945,6100,null],[4105,7080,8300,null],[5460,9730,11510,null],[7725,13635,15205,null],[10820,19060,21370,null]],
};

const SIZE_PAYOUT_MULTIPLIERS = Object.freeze([1, 1.05, 1.11, 1.16, 1.22, 1.28, 1.35]);
const GRADE_I_BASELINE_RETAIL = Object.freeze({
  only_print: [3200, 4000, 5000, 6500, 7500, 10000, 13000],
  print_1_frame: [4000, 5000, 7500, 9500, 12000, 16000, 21000],
  margin_2_frame: [4400, 5500, 8500, 10500, 13500, 17500, 23500],
});
const roundToTen = (value) => Math.round(Number(value || 0) / 10) * 10;
const BASE_FORMAT_KEYS = ['only_print', 'print_1_frame', 'margin_2_frame', 'gallery_wrap'];
const CANVAS_FORMAT_KEYS = [...BASE_FORMAT_KEYS, 'gallery_wrap_floating_frame'];
export const getMasterFormatsForSubstrate = (substrateKey) => (substrateKey === 'grade_2_canvas' ? MASTER_FORMATS : MASTER_FORMATS.filter((format) => !format.canvasOnly));

const SUBSTRATES = [
  { key: 'grade_1', grade: 1, label: 'Grade I', name: 'Canson® Edition Etching Rag 310 gsm', specs: '100% Cotton Rag · OBA-Free · Subtle Cold-Press Grain', ratio: 1, defaultArtistFee: 1000, experienceCap: 1500, markup: 25 },
  { key: 'grade_2', grade: 2, label: 'Grade II', name: 'Hahnemühle Photo Rag® Ultra Smooth 305 gsm', specs: '100% Cotton Rag · OBA-Free · Silky Smooth Matte', ratio: 2, defaultArtistFee: 2000, experienceCap: 3000, markup: 30 },
  { key: 'grade_2_canvas', grade: 2, label: 'Grade II Canvas', name: 'Hahnemühle Daguerre Canvas 400 gsm', specs: 'Polycotton Archival Canvas · Gallery Wrap presentation', ratio: 2, defaultArtistFee: 2000, experienceCap: 3000, markup: 30 },
  { key: 'grade_3', grade: 3, label: 'Grade III', name: 'Hahnemühle Photo Rag® 308 gsm', specs: '100% Cotton Rag · Iconic Velvet Matte', ratio: 3, defaultArtistFee: 3000, experienceCap: 4500, markup: 35 },
  { key: 'grade_4', grade: 4, label: 'Grade IV', name: 'Hahnemühle Photo Rag® Baryta 315 gsm', specs: '100% Cotton Rag + Barium Sulfate · Satin-Pearl Sheen', ratio: 5, defaultArtistFee: 5000, experienceCap: 7500, markup: 40 },
];

export function defaultMasterGradationMatrix() {
  return SUBSTRATES.map((substrate) => ({
    ...substrate,
    framing_specs: substrate.key === 'grade_2_canvas' ? 'Gallery Wrap is available on its own; Gallery Wrap + Floating Frame is a separate, optional 400 GSM canvas presentation with its own production rate.' : 'Standard 1-inch frame options are available for the two framed presentation formats.',
    description: substrate.specs,
    active: true,
    sizes: MASTER_SIZE_GROUPS.map((size, sizeIndex) => ({
      key: size.key,
      label: size.label,
      variants: size.variants,
      costs: Object.fromEntries((substrate.key === 'grade_2_canvas' ? CANVAS_FORMAT_KEYS : BASE_FORMAT_KEYS).map((format, formatIndex) => [format, COSTS[substrate.key][sizeIndex][formatIndex]])),
      retail_overrides: {},
      locked_cells: Object.fromEntries((substrate.key === 'grade_2_canvas' ? CANVAS_FORMAT_KEYS : BASE_FORMAT_KEYS).map((format) => [format, true])),
    })),
  }));
}

const standardNames = Array.from({ length: 10 }, (_, index) => `Frame Finish ${String(index + 1).padStart(2, '0')}`);
const floatingNames = Array.from({ length: 4 }, (_, index) => `Canvas Floating Finish ${String(index + 1).padStart(2, '0')}`);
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
      framing_specs: (isCanvasSubstrate ? normaliseCanvasPresentationCopy(incomingFramingSpecs, 'framing') : incomingFramingSpecs).slice(0,1200),
      description: (isCanvasSubstrate ? normaliseCanvasPresentationCopy(incomingDescription) : incomingDescription).slice(0,1600),
      active: incoming.active !== false,
      grade_locked: incoming.grade_locked !== false,
      sizes: base.sizes.map((baseSize) => {
        const row = (Array.isArray(incoming.sizes) ? incoming.sizes : []).find((entry) => entry.key === baseSize.key) || {};
        const costs = { ...baseSize.costs };
        const retailOverrides = { ...(baseSize.retail_overrides || {}) };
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
          if (incomingValue !== undefined) costs[format] = incomingValue === null || incomingValue === '' ? null : Number(incomingValue);
        }
        const overrides = {};
        for (const [format, value] of Object.entries(row.retail_overrides || {})) {
          const number = Number(value);
          if (MASTER_FORMATS.some((entry) => entry.key === format) && Number.isFinite(number) && number > 0) overrides[format] = Math.round(number);
        }
        return { ...baseSize, costs, retail_overrides: overrides, locked_cells: Object.fromEntries(Object.keys(baseSize.costs).map((format) => [format, row.locked_cells?.[format] !== false])) };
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
  if (sizeIndex < 0) throw new Error('Choose an approved photography size.');
  const size = substrate.sizes.find((row) => row.key === sizeKey);
  if (!size) throw new Error('Choose an approved photography size.');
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
  const feeCap = 1500;
  if (!Number.isFinite(baseFee) || baseFee < 1000 || baseFee > feeCap) {
    throw new Error(`Grade I photographer fee must be between ₹1,000 and ₹${feeCap.toLocaleString('en-IN')}.`);
  }
  const gradeOneSizePayout = roundToTen(baseFee * SIZE_PAYOUT_MULTIPLIERS[sizeIndex]);
  const artistFee = roundToTen(gradeOneSizePayout * Number(substrate.ratio));
  const profitConfig = sanitisePhotographyProfitEngine(profit);
  const overrideMarkup = hostProfitMarkupPercent === null || hostProfitMarkupPercent === undefined || hostProfitMarkupPercent === '' ? null : Number(hostProfitMarkupPercent);
  const markup = Number.isFinite(overrideMarkup) && overrideMarkup >= 0 && overrideMarkup <= 300 ? overrideMarkup : profitConfig.markups[substrateKey];

  // Grade I's supplied baseline is the retail anchor. The Host margin is the
  // residual after the exact rate-card production cost and the size/grade fee.
  // Higher grades use the Host's saved grade markup, with an additional size
  // progression; presentation surcharges remain entirely in Host profit.
  const gradeOneRow = cleanMatrix.find((row) => row.key === 'grade_1')?.sizes?.[sizeIndex];
  const baselineFormat = ['only_print', 'print_1_frame', 'margin_2_frame'].includes(canonicalFormatKey)
    ? canonicalFormatKey
    : 'margin_2_frame';
  const baselineCost = Number(gradeOneRow?.costs?.[baselineFormat] ?? 0);
  const baselineRetail = GRADE_I_BASELINE_RETAIL[baselineFormat][sizeIndex];
  const baselinePayout = roundToTen(1000 * SIZE_PAYOUT_MULTIPLIERS[sizeIndex]);
  const baseHostMargin = baselineRetail - baselineCost - baselinePayout;
  if (!Number.isFinite(baseHostMargin) || baseHostMargin < 0) throw new Error('The baseline Host margin is invalid for this size and format.');
  const gradeMarginFactor = Math.max(0, Number(markup || 0)) / 25;
  const sizeMarginFactor = substrate.grade > 1 ? 1 + (sizeIndex * 0.025) : 1;
  const hostProfitBeforeDiscount = Math.max(0, baseHostMargin * gradeMarginFactor * sizeMarginFactor);
  const baseSP = roundToTen(cost + artistFee + hostProfitBeforeDiscount);
  const effectiveHostProfitBeforeDiscount = baseSP - cost - artistFee;
  const effectiveMarkupPercent = cost + artistFee > 0 ? (effectiveHostProfitBeforeDiscount / (cost + artistFee)) * 100 : 0;
  if (effectiveHostProfitBeforeDiscount < 0) throw new Error('The Host retail price cannot be below production cost and Photographer fee.');
  const requested = Math.max(0, Math.min(100, Number(discountPercent || 0)));
  const requestedDiscount = roundToTen(baseSP * requested / 100);
  const maxDiscount = Math.floor(effectiveHostProfitBeforeDiscount / 10) * 10;
  const discountAmount = Math.min(requestedDiscount, maxDiscount);
  const collectorPrice = roundToTen(baseSP - discountAmount);
  const hostProfit = Math.max(0, collectorPrice - cost - artistFee);
  return {
    substrate_key: substrateKey, grade: substrate.grade, size_key: sizeKey, format_key: canonicalFormatKey,
    vendor_cost: cost, lab_cost: cost, artist_payout: artistFee,
    markup_percent: effectiveMarkupPercent, configured_markup_percent: markup,
    retail_uplift_amount: 0, formula_price_before_uplift: baseSP, base_sp: baseSP, original_collector_price: baseSP,
    collector_price: collectorPrice, discount_amount: discountAmount,
    discount_percent: baseSP ? Math.round(discountAmount / baseSP * 100) : 0,
    host_profit_before_discount: effectiveHostProfitBeforeDiscount,
    host_profit: hostProfit,
    pricing_mode: 'v40_unified_size_grade_host_margin',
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
