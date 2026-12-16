
export const MASTER_SIZE_GROUPS = [
  { key: '8x12', label: '8 × 12 in / A4', variants: ['8 × 12 in', 'A4 (8.27 × 11.69 in)'] },
  { key: '12x18_15x15', label: '12 × 18 in / A3 / 15 × 15 in', variants: ['12 × 18 in', 'A3 (11.69 × 16.54 in)', '15 × 15 in'] },
  { key: '16x24_20x20', label: '16 × 24 in / 20 × 20 in', variants: ['16 × 24 in', '20 × 20 in'] },
  { key: '20x30_24x24', label: '20 × 30 in / 24 × 24 in', variants: ['20 × 30 in', '24 × 24 in'] },
  { key: '24x36_30x30', label: '24 × 36 in / 30 × 30 in', variants: ['24 × 36 in', '30 × 30 in'] },
  { key: '30x40_35x35', label: '30 × 40 in / 35 × 35 in', variants: ['30 × 40 in', '35 × 35 in'] },
  { key: '36x48_40x40', label: '36 × 48 in / 40 × 40 in', variants: ['36 × 48 in', '40 × 40 in'] },
];


const BASELINE_RETAIL_PRICES = Object.freeze({
  grade_1: [[3200,4000,4400],[4000,5000,5500],[5000,7500,8500],[6500,9500,10500],[7500,12000,13500],[10000,16000,17500],[13000,21000,23500]],
  grade_2: [[4800,6000,6600],[6000,7500,8250],[7500,11250,12750],[9750,14250,15750],[11250,18000,20250],[15000,24000,26250],[19500,31500,35250]],
  grade_3: [[6800,8500,9350],[8500,10600,11700],[10600,15900,18000],[13800,20200,22300],[16000,25500,28700],[21250,34000,37200],[27600,44600,50000]],
  grade_4: [[10500,13000,14300],[13000,16250,17900],[16250,24400,27650],[21150,30900,34150],[24400,39000,43900],[32500,52000,56900],[42250,68250,76400]],
  grade_2_canvas: {
    gallery_wrap: [5900,9450,12180,15980,19330,24880,30400],
    gallery_wrap_floating_frame: [6990,11940,15520,19650,23760,30280,36630],
  },
});
const BASELINE_FORMAT_KEYS = ['only_print', 'print_1_frame', 'margin_2_frame'];
const ARTIST_PAYOUT_BASELINES = Object.freeze({
  grade_1: [1000,1050,1110,1160,1220,1280,1350],
  grade_2: [2000,2100,2220,2320,2440,2560,2700],
  grade_3: [3000,3150,3330,3480,3660,3840,4050],
  grade_4: [5000,5250,5550,5800,6100,6400,6750],
});

const roundToNearestTen = (value) => Math.round(Number(value || 0) / 10) * 10;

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
  grade_2_canvas: [[940,1670,1940,1630,2310],[1655,2685,2945,3665,5190],[2755,4945,6100,5495,7610],[4105,7080,8300,7965,10325],[5460,9730,11510,10445,13395],[7725,13635,15205,13725,17265],[10820,19060,21370,17450,21580]],
  grade_3: [[940,1670,1940,null],[1655,2685,2945,null],[2755,4945,6100,null],[4105,7080,8300,null],[5460,9730,11510,null],[7725,13635,15205,null],[10820,19060,21370,null]],
  grade_4: [[940,1670,1940,null],[1655,2685,2945,null],[2755,4945,6100,null],[4105,7080,8300,null],[5460,9730,11510,null],[7725,13635,15205,null],[10820,19060,21370,null]],
};


const BASE_FORMAT_KEYS = ['only_print', 'print_1_frame', 'margin_2_frame'];
const CANVAS_FORMAT_KEYS = [...BASE_FORMAT_KEYS, 'gallery_wrap', 'gallery_wrap_floating_frame'];
export const getMasterFormatsForSubstrate = (substrateKey) => (substrateKey === 'grade_2_canvas' ? MASTER_FORMATS : MASTER_FORMATS.filter((format) => !['gallery_wrap', 'gallery_wrap_floating_frame'].includes(format.key)));


function normaliseExactSizeLabel(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').replace(/×/g, 'x').toLowerCase();
}

function dimensionsFromExactSizeLabel(value) {
  const label = String(value || '').trim();
  const match = label.match(/(\d+(?:\.\d+)?)\s*[×x]\s*(\d+(?:\.\d+)?)/i);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
    ? { width, height }
    : null;
}

/**
 * Resolve and validate the exact customer-selected dimensions against the
 * Host-approved size tier. A parseable dimension alone is not sufficient:
 * the exact label must be one of the variants belonging to that price cell,
 * and the submitted grade must match the selected substrate.
 */
export function resolveMasterSizeVariant({ matrix, substrateKey, sizeKey, exactSizeLabel, grade }) {
  const clean = sanitiseMasterGradationMatrix(matrix);
  const substrate = clean.find((row) => row.key === String(substrateKey || '') && row.active);
  if (!substrate) throw new Error('The selected photography substrate is no longer available. Refresh the edition selector.');
  if (grade !== undefined && grade !== null && Number(grade) !== Number(substrate.grade)) {
    throw new Error('The selected photography grade does not match its substrate. Re-select the edition before checkout.');
  }
  const size = substrate.sizes.find((row) => row.key === String(sizeKey || ''));
  if (!size) throw new Error('The selected exact photography size tier is not available. Re-select the size before checkout.');
  const requestedLabel = normaliseExactSizeLabel(exactSizeLabel);
  const variant = size.variants.find((entry) => normaliseExactSizeLabel(entry) === requestedLabel);
  if (!variant) {
    throw new Error('The selected exact print size does not belong to the selected price tier. Please return to the photograph and select the size again.');
  }
  const dimensions = dimensionsFromExactSizeLabel(variant);
  if (!dimensions) throw new Error('The selected exact photography dimensions are invalid. Please select the size again.');
  return { substrate, size, variant, width: dimensions.width, height: dimensions.height };
}

/** Canonical material and grade metadata for COAs and production dispatches.
 * The saved substrate key is authoritative. Legacy snapshots that identify
 * 400 gsm Daguerre Canvas by material text are repaired to Grade II Canvas.
 */
export function resolvePhotographyCoaMetadata(item = {}, matrix) {
  const savedKey = String(item.photography_substrate_key || '').trim();
  const legacyMaterialText = [
    item.photography_substrate_label,
    item.photography_material_label,
    item.edition_grade_name,
    item.substrate_specs,
    item.medium,
    item.substrate,
  ].map((value) => String(value || '')).join(' ');
  const inferredCanvas = /daguerre.{0,40}canvas|400\s*gsm.{0,40}canvas|canvas.{0,40}400\s*gsm/i.test(legacyMaterialText);
  // Some legacy rows persisted the canvas under the retired Grade III key.
  // When the material itself identifies 400 gsm Daguerre Canvas, repair that
  // stale Grade II/III key before resolving the grade and COA description.
  const legacyCanvasKey = inferredCanvas && ['', 'grade_2', 'grade_3'].includes(savedKey);
  const savedGrade = Number(item.edition_grade || 0);
  // Legacy orders without a substrate key still need a canonical material.
  // Numeric Grade I–IV resolves to the active master catalogue; Grade V keeps
  // its separate Sovereign configuration. Explicit 400 gsm Canvas text wins
  // over the retired legacy Grade III number and resolves to Grade II Canvas.
  const inferredStandardKey = !savedKey && [1, 2, 3, 4].includes(savedGrade) ? `grade_${savedGrade}` : '';
  const substrateKey = legacyCanvasKey ? 'grade_2_canvas' : (savedKey || inferredStandardKey);

  if (!substrateKey) {
    const grade = savedGrade;
    return {
      edition_grade: grade || null,
      edition_grade_name: String(item.photography_substrate_label || item.edition_grade_name || '').trim(),
      photography_substrate_key: '',
      photography_substrate_label: String(item.photography_substrate_label || '').trim(),
      photography_material_label: String(item.photography_material_label || '').trim(),
      substrate_specs: String(item.substrate_specs || item.medium || '').trim(),
    };
  }

  const substrate = sanitiseMasterGradationMatrix(matrix).find((row) => row.key === substrateKey);
  if (!substrate) throw new Error(`The saved photography substrate “${substrateKey}” is not recognised for this certificate.`);

  // A Grade II Canvas key is deliberately Grade II, even when an earlier
  // legacy order snapshot was written by the old Grade III Canvas catalogue.
  const grade = Number(substrate.grade);
  const gradeLabel = String(substrate.label || `Grade ${['', 'I', 'II', 'III', 'IV', 'V'][grade]}`).trim();
  const isGradeTwoCanvas = substrateKey === 'grade_2_canvas';
  // The active Host master-gradation matrix is the single source of truth.
  // Do not let stale order/client material labels overwrite its Grade I–IV data.
  const materialLabel = String(substrate.name || (isGradeTwoCanvas ? 'Hahnemühle Daguerre Canvas 400 gsm' : '')).trim();

  let substrateSpecs;
  if (isGradeTwoCanvas) {
    // Never let old Photo Rag / Grade III copy leak into the 400 gsm Canvas COA.
    substrateSpecs = `${materialLabel} · Polycotton Archival Canvas · Gallery Wrap presentation`;
  } else {
    const savedSpecs = String(item.substrate_specs || '').trim();
    const expectedMaterial = String(substrate.name || '').trim();
    const savedContainsExpectedMaterial = expectedMaterial && savedSpecs.toLowerCase().includes(expectedMaterial.toLowerCase());
    substrateSpecs = savedContainsExpectedMaterial
      ? savedSpecs
      : [materialLabel, substrate.specs].filter(Boolean).join(' · ');
  }

  return {
    edition_grade: grade,
    edition_grade_name: gradeLabel,
    photography_substrate_key: substrateKey,
    photography_substrate_label: gradeLabel,
    photography_material_label: materialLabel,
    substrate_specs: substrateSpecs,
  };
}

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
    framing_specs: substrate.key === 'grade_2_canvas' ? 'Canvas option: Only Print, Print + 1-inch Frame, 2-inch Margin + 1-inch Frame, Gallery Wrap, or Gallery Wrap + Floating Frame. Standard and floating frame finishes remain distinct.' : 'Standard 1-inch frame options are available for the two framed presentation formats.',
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
  return { markups: { grade_1:0, grade_2:0, grade_2_canvas:0, grade_3:0, grade_4:0 } };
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
        const hostEarningOverrides = {};
        for (const [format, value] of Object.entries(row.host_earning_overrides || {})) {
          const number = Number(value);
          if (Object.hasOwn(costs, format) && Number.isFinite(number) && number >= 0 && number <= 10000000) hostEarningOverrides[format] = Math.round(number * 100) / 100;
        }
        return { ...baseSize, costs, retail_overrides: overrides, host_earning_overrides: hostEarningOverrides, locked_cells: Object.fromEntries(Object.keys(baseSize.costs).map((format) => [format, row.locked_cells?.[format] !== false])) };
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

export function calculateMasterGradationPrice({ matrix, artistBaseFee, substrateKey, sizeKey, formatKey, discountPercent = 0, experienceYears15Plus = false }) {
  const substrate = sanitiseMasterGradationMatrix(matrix).find((row) => row.key === substrateKey);
  if (!substrate || !substrate.active) throw new Error('The selected photography substrate is not currently active.');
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
  const feeCap = experienceYears15Plus ? 1000000 : 1500;
  if (!Number.isFinite(baseFee) || baseFee < 1000 || baseFee > feeCap) throw new Error(`Grade I photographer fee must be between ₹1,000 and ₹${feeCap.toLocaleString('en-IN')} for this experience band.`);
  const sizeIndexForPayout = MASTER_SIZE_GROUPS.findIndex((entry) => entry.key === sizeKey);
  const payoutGradeKey = substrateKey === 'grade_2_canvas' ? 'grade_2' : substrateKey;
  const artistFee = Math.round((ARTIST_PAYOUT_BASELINES[payoutGradeKey]?.[sizeIndexForPayout] || 0) * (baseFee / 1000));
  // Photographer retail is driven by the approved baseline schedule and an optional
  // Host-entered rupee earning saved on this exact grade / size / presentation cell.
  // Legacy percentage profit settings and artwork percentage overrides are ignored.
  const sizeIndex = MASTER_SIZE_GROUPS.findIndex((entry) => entry.key === sizeKey);
  const formatIndex = BASELINE_FORMAT_KEYS.indexOf(canonicalFormatKey);
  let baselinePrice;
  if (substrateKey === 'grade_2_canvas' && !BASELINE_FORMAT_KEYS.includes(canonicalFormatKey)) {
    baselinePrice = BASELINE_RETAIL_PRICES.grade_2_canvas[canonicalFormatKey]?.[sizeIndex];
  } else {
    const baselineGradeKey = substrateKey === 'grade_2_canvas' ? 'grade_2' : substrateKey;
    baselinePrice = BASELINE_RETAIL_PRICES[baselineGradeKey]?.[sizeIndex]?.[formatIndex];
  }
  if (!Number.isFinite(Number(baselinePrice))) throw new Error('The approved baseline retail price is missing for this grade, size, or presentation.');
  // The approved baseline schedule already includes the Grade I artist fee of ₹1,000.
  // Only the change in the artist's actual grade-ratio payout is added automatically.
  const baselineArtistFee = ARTIST_PAYOUT_BASELINES[payoutGradeKey]?.[sizeIndexForPayout] || 0;
  const artistFeeDelta = artistFee - baselineArtistFee;
  const baselineAdjustedPrice = Number(baselinePrice) + artistFeeDelta;
  // Preserve the two approved Grade II Canvas prices exactly until the Host deliberately
  // edits that individual cell's Host earning.
  const preserveCanvasPrice = substrateKey === 'grade_2_canvas' && !BASELINE_FORMAT_KEYS.includes(canonicalFormatKey);
  const hasHostEarningOverride = Object.hasOwn(size.host_earning_overrides || {}, canonicalFormatKey);
  const hostEarningOverride = hasHostEarningOverride ? Number(size.host_earning_overrides[canonicalFormatKey]) : null;
  const baseSP = hasHostEarningOverride
    ? roundToNearestTen(cost + artistFee + hostEarningOverride)
    : preserveCanvasPrice && baseFee === 1000
      ? baselineAdjustedPrice
      : roundToNearestTen(baselineAdjustedPrice);
  const hostProfitBeforeDiscount = baseSP - cost - artistFee;
  const effectiveMarkupPercent = cost + artistFee > 0 ? (hostProfitBeforeDiscount / (cost + artistFee)) * 100 : 0;
  if (hostProfitBeforeDiscount < 0) throw new Error('The Host retail price cannot be below production cost and Photographer fee.');
  const requested = Math.max(0, Math.min(100, Number(discountPercent || 0)));
  const discountAmount = Math.min(Math.round(baseSP * requested / 100), hostProfitBeforeDiscount);
  return {
    substrate_key: substrateKey, grade: substrate.grade, size_key: sizeKey, format_key: canonicalFormatKey,
    vendor_cost: cost, lab_cost: cost, artist_payout: artistFee,
    markup_percent: effectiveMarkupPercent, host_earning_override: hasHostEarningOverride ? hostEarningOverride : null, baseline_price: Number(baselinePrice), base_sp: baseSP, original_collector_price: baseSP,
    collector_price: baseSP - discountAmount, discount_amount: discountAmount,
    discount_percent: baseSP ? Math.round(discountAmount / baseSP * 100) : 0,
    host_profit_before_discount: hostProfitBeforeDiscount,
    host_profit: hostProfitBeforeDiscount - discountAmount,
    pricing_mode: 'v36_master_gradation_base_sp',
  };
}

export function publicMasterGradationCatalogue({ matrix, artistBaseFee, experienceYears15Plus, discountPercent = 0 }) {
  const cleanMatrix = sanitiseMasterGradationMatrix(matrix);
  return cleanMatrix.filter((row) => row.active).map((substrate) => ({
    key: substrate.key, grade: substrate.grade, label: substrate.label, name: substrate.name, specs: substrate.specs, framing_specs: substrate.framing_specs, description: substrate.description, ratio: substrate.ratio,
    sizes: substrate.sizes.map((size) => ({
      key: size.key, label: size.label, variants: size.variants,
      formats: getMasterFormatsForSubstrate(substrate.key).map((format) => {
        const mappedCostFormat = format.key;
        try {
          const pricing = calculateMasterGradationPrice({ matrix: cleanMatrix, artistBaseFee, substrateKey: substrate.key, sizeKey: size.key, formatKey: format.key, discountPercent, experienceYears15Plus });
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
