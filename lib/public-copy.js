const PUBLIC_COPY_FIELDS = [
  'title',
  'subtitle',
  'short_description',
  'product_description',
  'description',
  'caption',
  'tagline',
  'framing_specs',
  'specs',
  'print_details',
  'edition_details',
  'delivery_format',
  'delivery_format_other',
  'medium',
  'series_collection',
];

export function cleanPublicArtworkCopy(value) {
  if (value === null || value === undefined) return value;
  let text = String(value);
  text = text.replace(/Honeycomb\s+archival\s+fine-art\s+production\s+and\s+museum\s+framing\s+by\s+collector\s+grade/gi,
    'Archival fine-art production and museum framing by collector grade');
  text = text.replace(/\bHoneycomb\b/gi, '');
  text = text.replace(/\bPhoto\s*Stop\b/gi, 'production partner');
  text = text.replace(/\bGanesh\s+Packers\s*(?:and|&)\s*Movers\b/gi, 'Artiste-arranged packing partner');
  text = text.replace(/\s+([,.;:])/g, '$1').replace(/([,.;:]){2,}/g, '$1');
  text = text.replace(/\s*[|·•]\s*/g, ' · ').replace(/(?:\s*·\s*){2,}/g, ' · ');
  return text.replace(/\s{2,}/g, ' ').replace(/^\s*[·|,;:-]+\s*|\s*[·|,;:-]+\s*$/g, '').trim();
}

export function cleanPublicArtwork(painting = {}) {
  const result = { ...painting };
  for (const field of PUBLIC_COPY_FIELDS) {
    if (typeof result[field] === 'string') result[field] = cleanPublicArtworkCopy(result[field]);
  }
  return result;
}
