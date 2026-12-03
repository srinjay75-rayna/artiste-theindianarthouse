/**
 * Public, display-only Version 24 fine-art photography grade catalogue.
 * Production costs, vendor quotations and artist payout multipliers live only
 * in the server-only lib/pricingEngine.js module.
 */

/** Photostop 2025 size groups. Prices are computed privately on the server. */
export const PHOTOGRAPHY_SIZE_OPTIONS = [
  { key: '8x12', size: '8 × 12 Inches', width_inches: 8, height_inches: 12 },
  { key: '12x18', size: '12 × 18 Inches', width_inches: 12, height_inches: 18 },
  { key: '16x24', size: '16 × 24 Inches', width_inches: 16, height_inches: 24 },
  { key: '20x30', size: '20 × 30 Inches', width_inches: 20, height_inches: 30 },
  { key: '24x36', size: '24 × 36 Inches', width_inches: 24, height_inches: 36 },
  { key: '30x40', size: '30 × 40 Inches', width_inches: 30, height_inches: 40 },
  { key: '36x48', size: '36 × 48 Inches', width_inches: 36, height_inches: 48 },
];

export const PHOTOGRAPHY_GRADES = [
  {
    grade: 1, key: 'grade_1', name: 'The Cotton Sheet', label: 'GRADE I', size: '12 × 18 Inches', edition: 30,
    width_inches: 12, height_inches: 18, aspect_ratio: '2 / 3', media_key: 'photo_rag', frame_style: 'sheet',
    substrate: '308 GSM German Hahnemühle Photo Rag · 100% cotton archival paper',
    framing: 'Unframed archival sheet with a 2-inch cotton handling border. No frame, glazing or hanging hardware is supplied.',
    finish: 'Unframed Archival Sheet',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'An unframed archival cotton sheet presented with a generous 2-inch handling border.',
    package: { weight: 1, length_cm: 48, breadth_cm: 36, height_cm: 6 },
  },
  {
    grade: 2, key: 'grade_2', name: 'The Etching Frame', label: 'GRADE II', size: '16 × 24 Inches', edition: 20,
    width_inches: 16, height_inches: 24, aspect_ratio: '2 / 3', media_key: 'german_etching', frame_style: 'gallery',
    substrate: '310 GSM German Hahnemühle German Etching mould-made paper',
    framing: 'German Etching print with a 2-inch conservation margin and a 2-inch Standard Gallery Frame.',
    finish: 'Print + 2-inch Conservation Margin + 2-inch Standard Gallery Frame',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A mould-made German Etching print, conservation-matted and museum framed.',
    package: { weight: 3, length_cm: 68, breadth_cm: 54, height_cm: 14 },
  },
  {
    grade: 3, key: 'grade_3', name: 'The Daguerre Canvas', label: 'GRADE III', size: '24 × 36 Inches', edition: 10,
    width_inches: 24, height_inches: 36, aspect_ratio: '2 / 3', media_key: 'daguerre_canvas', frame_style: 'canvas-wrap',
    substrate: '400 GSM German Hahnemühle Daguerre Canvas',
    framing: 'Unframed stretched museum gallery wrap · 2 × 3 ft. No separate frame overlay or frame-colour selection.',
    finish: 'Unframed Stretched Museum Gallery Wrap',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A generous archival canvas edition, professionally stretched as an unframed museum gallery wrap.',
    package: { weight: 9, length_cm: 104, breadth_cm: 80, height_cm: 24 },
  },
  {
    grade: 4, key: 'grade_4', name: 'The Baryta Floating Edition', label: 'GRADE IV', size: '36 × 48 Inches', edition: 5,
    width_inches: 36, height_inches: 48, aspect_ratio: '3 / 4', media_key: 'photo_rag_baryta', frame_style: 'floating',
    substrate: '315 GSM German Hahnemühle Photo Rag Baryta',
    framing: 'Monumental 3 × 4 ft Photo Rag Baryta with a 2-inch floating margin and a deep L-profile floating frame.',
    finish: '2-inch Floating Margin + Deep L-Profile Floating Frame',
    permanence: '12-color archival pigment inks rated 100+ years under appropriate display and preservation conditions.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a numbered edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured doorstep transit protection with a complimentary replacement guarantee if the work is damaged in shipping.',
    copy: 'A monumental Photo Rag Baryta edition finished with a deep L-profile floating frame.',
    package: { weight: 14, length_cm: 132, breadth_cm: 108, height_cm: 28 },
  },
  {
    grade: 5, key: 'grade_5', name: 'The Sovereign Museum Edition — Single Edition 1 of 1', label: 'GRADE V · THE SOVEREIGN MUSEUM EDITION',
    size: '24 × 36 Inches or 36 × 54 Inches', sizes: [
      { key: 'smaller', label: 'Smaller Size', size: '24 × 36 Inches', width_inches: 24, height_inches: 36 },
      { key: 'large', label: 'Large Size', size: '36 × 54 Inches', width_inches: 36, height_inches: 54 },
    ],
    edition: 1, width_inches: 24, height_inches: 36, aspect_ratio: '2 / 3', media_key: 'photo_rag_baryta', frame_style: 'sovereign',
    substrate: '325 GSM German Hahnemühle Photo Rag Baryta · 3 mm Aluminum Dibond® 3D float-mounted in a bespoke solid hardwood shadow box with Tru Vue® Optium Museum Acrylic® (99% UV, anti-reflective and shatterproof).',
    framing: 'Bespoke solid hardwood shadow box and Tru Vue® Optium Museum Acrylic®. Available finishes are configured privately by the Host.',
    finish: 'Bespoke 3D Float-Mounted Museum Shadow Box',
    permanence: 'A singular museum-grade presentation; the two available sizes share one worldwide 1 of 1 edition pool.',
    provenance: 'A5 300+ GSM warm ivory Certificate of Authenticity, sealed with the metallic gold-foil ARTISTE™ emblem, a unique 1-of-1 edition record and a pair of white cotton handling gloves.',
    insurance: '100% insured, specialist-handled doorstep transit protection.',
    copy: 'A singular worldwide 1-of-1 Sovereign edition, available in two sizes from one shared edition pool.',
    package: { weight: 18, length_cm: 160, breadth_cm: 120, height_cm: 34 },
  },
];

/** Grade II Standard Gallery Frame finishes from the V26 rate card. */
export const GRADE_II_FRAME_FINISHES = [
  { id: 'matte-gallery-black', name: 'Matte Gallery Black', color: '#1C1C1E', profile: 'matte' },
  { id: 'crisp-gallery-white', name: 'Crisp Gallery White', color: '#F5F4F0', profile: 'painted' },
  { id: 'charcoal-ash-grey', name: 'Charcoal Ash Grey', color: '#4A4B4D', profile: 'wood' },
  { id: 'natural-light-oak', name: 'Natural Light Oak', color: '#C9A684', profile: 'wood' },
  { id: 'warm-golden-teak', name: 'Warm Golden Teak', color: '#A86B3E', profile: 'wood' },
  { id: 'honey-oak-woodgrain', name: 'Honey Oak Woodgrain', color: '#B97A45', profile: 'wood' },
  { id: 'deep-espresso-walnut', name: 'Deep Espresso Walnut', color: '#3B261D', profile: 'wood' },
  { id: 'reddish-mahogany', name: 'Reddish Mahogany', color: '#5E261D', profile: 'wood' },
  { id: 'chestnut-brown', name: 'Chestnut Brown', color: '#6E422B', profile: 'wood' },
  { id: 'dark-smoked-bronze', name: 'Dark Smoked Bronze', color: '#382E29', profile: 'metal' },
  { id: 'brushed-champagne-gold', name: 'Brushed Champagne Gold', color: '#C8AE6E', profile: 'metal' },
  { id: 'antique-gold-fillet-wood', name: 'Antique Gold Fillet Wood', color: '#8C6A36', profile: 'ornate' },
  { id: 'silver-lip-dark-walnut', name: 'Silver-Lip Dark Walnut', color: '#4B362A', profile: 'ornate' },
  { id: 'ornate-antique-bronze', name: 'Ornate Antique Bronze', color: '#5C4938', profile: 'ornate' },
];

/** Grade IV Deep L-Profile Floating Frame finishes from the V26 rate card. */
export const GRADE_IV_FRAME_FINISHES = [
  { id: 'floating-matte-charcoal-black', name: 'Matte Charcoal Black', color: '#1D1E20', profile: 'metal' },
  { id: 'floating-brushed-champagne-gold-black-interior', name: 'Brushed Champagne Gold / Black Interior', color: '#C5B393', innerLip: '#1D1E20', profile: 'metal' },
  { id: 'floating-dark-espresso-walnut', name: 'Dark Espresso Walnut', color: '#3E2A21', profile: 'wood' },
  { id: 'floating-gallery-pure-white', name: 'Gallery Pure White', color: '#F4F4F2', profile: 'painted' },
  { id: 'floating-natural-light-oak', name: 'Natural Light Oak', color: '#C9A684', profile: 'wood' },
];

export function photographyGrade(value) {
  const grade = Number(value || 1);
  return PHOTOGRAPHY_GRADES.find((entry) => entry.grade === grade) || PHOTOGRAPHY_GRADES[0];
}
