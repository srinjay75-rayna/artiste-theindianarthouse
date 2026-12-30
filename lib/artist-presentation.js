export const PAINTING_UNFRAMED_FORMATS = [
  'Canvas Board',
  'Stretched Canvas (Gallery-Wrapped, Unframed)',
  'Rolled Canvas (Unstretched, Shipped in Protective Tube)',
  'Unframed Fine-Art Paper / Print (Flat)',
  'Unframed Fine-Art Paper / Print (Rolled in Protective Tube)',
  // Retained for existing listings created before flat/tube handling was separated.
  'Unframed Fine-Art Paper / Print (Flat or Tube)',
  'Rigid Panel / Canvas Board / Wood / Metal',
  'Other (Specify exact format)',
];
export const PAINTING_FRAMED_FORMAT = 'Framed Artwork (Canvas or Paper, Ready to Hang)';
export const PAINTING_DELIVERY_FORMATS = [...PAINTING_UNFRAMED_FORMATS, PAINTING_FRAMED_FORMAT];

export function validatePaintingPresentationOptions(value, fallback = {}, awaitingPricing = false) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const rawOptions = Array.isArray(source.options) && source.options.length ? source.options : [{
    key: fallback.framed_status === 'Framed' ? 'framed' : 'unframed',
    label: fallback.framed_status === 'Framed' ? 'Framed' : 'Unframed',
    framed_status: fallback.framed_status === 'Framed' ? 'Framed' : 'Unframed',
    delivery_format: fallback.delivery_format || 'Canvas Board',
    delivery_format_other: fallback.delivery_format_other || '',
    price: fallback.price,
  }];
  if (rawOptions.length > 2) throw new Error('Offer one format or the Unframed + Framed pair only.');
  const seen = new Set();
  const options = rawOptions.map((raw) => {
    const key = String(raw?.key || '').trim().toLowerCase();
    if (!['unframed', 'framed'].includes(key) || seen.has(key)) throw new Error('Presentation choices must be unique Unframed and/or Framed options.');
    seen.add(key);
    const framed = key === 'framed';
    const status = framed ? 'Framed' : 'Unframed';
    const requestedFormat = String(raw?.delivery_format || (framed ? PAINTING_FRAMED_FORMAT : 'Canvas Board')).trim();
    // The presentation key is authoritative. Older form versions allowed the
    // Framed/Unframed status and format selects to drift out of sync, so
    // canonicalise that known mismatch instead of blocking a valid artwork.
    let format = framed ? PAINTING_FRAMED_FORMAT : requestedFormat;
    if (!framed && format === PAINTING_FRAMED_FORMAT) format = 'Canvas Board';
    if (!PAINTING_DELIVERY_FORMATS.includes(format)) {
      throw new Error(`Choose a supported ${status.toLowerCase()} presentation format.`);
    }
    const other = String(raw?.delivery_format_other || '').trim().slice(0, 160);
    if (format === 'Other (Specify exact format)' && !other) throw new Error('Specify the exact unframed presentation format.');
    const price = awaitingPricing ? 0 : Number(raw?.price);
    if (!Number.isFinite(price) || (!awaitingPricing && price <= 0) || price > 100000000) throw new Error(`Enter a valid ${status.toLowerCase()} price.`);
    return { key, label: status, framed_status: status, delivery_format: format, delivery_format_other: other, price: Math.round(price * 100) / 100 };
  });
  if (options.length === 2 && (!seen.has('unframed') || !seen.has('framed'))) throw new Error('The paired presentation must include both Unframed and Framed options.');
  const defaultKey = String(source.default_key || options[0].key).trim().toLowerCase();
  if (!options.some((option) => option.key === defaultKey)) throw new Error('The default presentation must be one of the offered options.');
  const selfPackingCost = awaitingPricing ? 0 : Number(source.self_packing_cost ?? fallback.self_packing_cost ?? 0);
  if (!Number.isFinite(selfPackingCost) || selfPackingCost < 0 || selfPackingCost > 1000000) {
    throw new Error('Self-packing cost must be between ₹0 and ₹10,00,000.');
  }
  return { default_key: defaultKey, options, self_packing_cost: Math.round(selfPackingCost * 100) / 100 };
}

export function validateArtistVideoUrls(value) {
  if (value == null || value === '') return [];
  const rows = Array.isArray(value) ? value : String(value).split(/[\n,]+/);
  const urls = [...new Set(rows.map((entry) => String(entry || '').trim()).filter(Boolean))];
  if (urls.length > 5) throw new Error('Add up to five optional video links.');
  return urls.map((entry) => {
    if (entry.length > 2000) throw new Error('A video link is too long.');
    let url;
    try { url = new URL(entry); } catch { throw new Error('Enter a valid HTTPS video link.'); }
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || ['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Video links must use a public HTTPS address.');
    return url.toString();
  });
}
