/**
 * Public photography edition catalogue.
 * This module contains display specifications only. All prices, artist-fee
 * multipliers, laboratory rates and host margin calculations live in the
 * server-only lib/pricingEngine.js module.
 */
export const PHOTOGRAPHY_GRADES = [
  {
    grade: 1, key: 'grade_1', name: "The Collector's Sheet", label: 'GRADE I', size: '12 × 18 Inches', edition: 30,
    width_inches: 18, height_inches: 12, media_key: 'photo_rag', frame_style: 'sheet',
    substrate: '308 GSM German Hahnemühle Photo Rag® · 100% cotton paper',
    framing: 'Unframed archival sheet with a 2-inch warm cotton handling border and a soft paper drop-shadow on the gallery wall.',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'An unframed archival sheet presented with a generous warm cotton handling border.',
    package: { weight: 1, length_cm: 48, breadth_cm: 36, height_cm: 6 },
  },
  {
    grade: 2, key: 'grade_2', name: 'The Gallery Frame', label: 'GRADE II', size: '16 × 24 Inches', edition: 20,
    width_inches: 24, height_inches: 16, media_key: 'photo_rag', frame_style: 'gallery',
    substrate: '308 GSM German Hahnemühle Photo Rag® · 100% cotton archival paper',
    framing: 'Mounted behind a 2.5-inch acid-free bevel-cut off-white conservation window mat inside a handcrafted matte-black kiln-dried hardwood frame with anti-reflective UV museum acrylic.',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A conservation-matted paper edition, protected by anti-reflective UV museum acrylic and ready to hang.',
    package: { weight: 3, length_cm: 68, breadth_cm: 54, height_cm: 14 },
  },
  {
    grade: 3, key: 'grade_3', name: 'The Atelier Canvas', label: 'GRADE III', size: '24 × 36 Inches', edition: 10,
    width_inches: 36, height_inches: 24, media_key: 'daguerre_canvas', frame_style: 'walnut',
    substrate: '400 GSM German Hahnemühle Daguerre Canvas',
    framing: 'Stretched over solid kiln-dried pine bars inside a hand-rubbed solid walnut floating frame with a 10 mm architectural shadow gap.',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'An expansive archival canvas with a walnut floating frame and an architectural shadow reveal.',
    package: { weight: 5, length_cm: 100, breadth_cm: 76, height_cm: 18 },
  },
  {
    grade: 4, key: 'grade_4', name: 'The Museum Shadow Box', label: 'GRADE IV', size: '30 × 45 Inches', edition: 5,
    width_inches: 45, height_inches: 30, media_key: 'german_etching', frame_style: 'teak',
    substrate: '310 GSM German Hahnemühle German Etching® mould-made paper',
    framing: '3D float-mounted over dark raw-linen archival backing inside a deep solid Burma teak shadow box with museum-grade UV glazing.',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A monumental float-mounted museum presentation with a deep teak shadow box and UV glazing.',
    package: { weight: 9, length_cm: 126, breadth_cm: 96, height_cm: 28 },
  },
  {
    grade: 5, key: 'grade_5', name: 'The Sovereign Edition', label: 'GRADE V', size: '36 × 54 Inches', edition: 3,
    width_inches: 54, height_inches: 36, media_key: 'photo_rag_baryta', frame_style: 'sovereign',
    substrate: '325 GSM German Hahnemühle Photo Rag Baryta · barium-sulphate luxury silver-halide finish',
    framing: 'Float-mounted inside a hand-finished solid ebony / rosewood museum box with antique-brass corner accents and museum anti-reflective UV glazing.',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE ™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'The flagship gallery-wall edition, finished in an ebony / rosewood museum box with antique-brass accents.',
    // Conservative crate envelope for initial Shiprocket quoting; confirm the
    // final packed dimensions and weight with the selected framing partner.
    package: { weight: 14, length_cm: 150, breadth_cm: 112, height_cm: 30 },
  },
];

export function photographyGrade(value) {
  const grade = Number(value || 1);
  return PHOTOGRAPHY_GRADES.find((entry) => entry.grade === grade) || PHOTOGRAPHY_GRADES[0];
}
