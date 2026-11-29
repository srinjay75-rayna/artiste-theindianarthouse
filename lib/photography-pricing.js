export const PHOTOGRAPHY_GRADES = [
  {
    grade: 1, key: 'grade_1', name: "The Collector's Sheet", label: 'GRADE I', size: '12 × 18 Inches', edition: 30, multiplier: 1,
    substrate: '308 GSM German Hahnemühle Photo Rag® · 100% cotton paper · unframed archival sheet with a 2-inch warm cotton border',
    framing: 'Unframed archival sheet · 2-inch warm cotton border',
    copy: 'Multi-channel archival pigment inks, rated for 100+ years under appropriate display and preservation conditions.',
    packing: 'Protective archival flat-pack', package: { weight: 1, length_cm: 48, breadth_cm: 36, height_cm: 6 },
  },
  {
    grade: 2, key: 'grade_2', name: 'The Gallery Frame', label: 'GRADE II', size: '16 × 24 Inches', edition: 20, multiplier: 1.5,
    substrate: '308 GSM German Hahnemühle Photo Rag® · 100% cotton archival paper',
    framing: '2.5-inch acid-free bevel-cut conservation window mat · handcrafted matte-black kiln-dried hardwood frame · anti-reflective UV museum acrylic',
    copy: 'Conservation-grade matting and anti-reflective UV museum glazing, presented ready to hang.',
    packing: 'Museum-framed protective crate', package: { weight: 3, length_cm: 68, breadth_cm: 54, height_cm: 14 },
  },
  {
    grade: 3, key: 'grade_3', name: 'The Atelier Canvas', label: 'GRADE III', size: '24 × 36 Inches', edition: 10, multiplier: 2.5,
    substrate: '400 GSM German Hahnemühle Daguerre Canvas',
    framing: 'Stretched over solid kiln-dried pine bars · hand-rubbed solid walnut floating frame · 10 mm architectural shadow gap',
    copy: 'A substantial archival canvas with a warm walnut architectural float frame and precise 10 mm shadow reveal.',
    packing: 'Reinforced gallery crate', package: { weight: 5, length_cm: 100, breadth_cm: 76, height_cm: 18 },
  },
  {
    grade: 4, key: 'grade_4', name: 'The Museum Shadow Box', label: 'GRADE IV', size: '30 × 45 Inches', edition: 5, multiplier: 4,
    substrate: '310 GSM German Hahnemühle German Etching® mould-made paper',
    framing: '3D float-mounted over dark raw-linen archival backing · deep solid Burma teak shadow box · museum-grade UV glazing',
    copy: 'A dimensional float presentation inside a deep solid teak shadow box, finished with museum-grade UV protection.',
    packing: 'White-glove, air-crated dispatch', package: { weight: 9, length_cm: 126, breadth_cm: 96, height_cm: 28 },
  },
];

const LAB_DEFAULTS = [1400, 3200, 6800, 12500];
export function getPrintLabCosts() {
  // Static references are intentional: Next.js inlines NEXT_PUBLIC_* values
  // into browser bundles, so collector previews and server checkout use the
  // same environment-controlled production rates.
  const configured = [
    process.env.NEXT_PUBLIC_PRINT_GRADE_1_LAB_COST,
    process.env.NEXT_PUBLIC_PRINT_GRADE_2_LAB_COST,
    process.env.NEXT_PUBLIC_PRINT_GRADE_3_LAB_COST,
    process.env.NEXT_PUBLIC_PRINT_GRADE_4_LAB_COST,
  ];
  return configured.map((raw, index) => {
    const value = Number(raw);
    return raw !== undefined && raw !== '' && Number.isFinite(value) && value >= 0 ? value : LAB_DEFAULTS[index];
  });
}

export function calculatePhotographyGradePrices(gradeOneArtistFee, costs = getPrintLabCosts()) {
  const base = Number(gradeOneArtistFee);
  if (!Number.isFinite(base) || base <= 0) return [];
  return PHOTOGRAPHY_GRADES.map((grade, index) => {
    const artistFee = Math.round(base * grade.multiplier * 100) / 100;
    const labCost = Math.round(Number(costs[index] || 0) * 100) / 100;
    return { ...grade, artist_fee: artistFee, lab_cost: labCost, collector_price: Math.round((artistFee + labCost) * 100) / 100, edition_remaining: grade.edition };
  });
}

export function photographyGrade(value) {
  const grade = Number(value || 1);
  return PHOTOGRAPHY_GRADES.find((entry) => entry.grade === grade) || PHOTOGRAPHY_GRADES[0];
}
