export const ART_O_ADDA_NAME = 'Art O Adda';
export const ART_O_ADDA_OWNER = 'Sri Pranab Roy';
export const INTERNATIONAL_PRICE_MULTIPLIER = 2.25;
export const INTERNATIONAL_USD_INR_RATE = 84;

export const ART_O_ADDA_PRESENTATIONS = Object.freeze([
  { key: 'unframed', label: 'Unframed', framed: false, addedInches: 0 },
  { key: 'frame_1', label: '1" Frame', framed: true, addedInches: 2 },
  { key: 'frame_2', label: '2" Frame', framed: true, addedInches: 4 },
  { key: 'margin_2_frame_1', label: '2" Margin + 1" Frame', framed: true, addedInches: 6 },
]);

export function isArtOAddaArtist(artist) {
  return String(artist?.organization_name || '').trim() === ART_O_ADDA_NAME;
}

export function parseArtworkDimensionsInches(painting) {
  const width = Number(painting?.artwork_width_in ?? painting?.width_in ?? 0);
  const height = Number(painting?.artwork_height_in ?? painting?.height_in ?? 0);
  if (width > 0 && height > 0) return { width, height };
  const match = String(painting?.dimensions || '').match(/(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)/);
  if (match) return { width: Number(match[1]), height: Number(match[2]) };
  const cmWidth = Number(painting?.artwork_width_cm || 0);
  const cmHeight = Number(painting?.artwork_height_cm || 0);
  if (cmWidth > 0 && cmHeight > 0) return { width: cmWidth / 2.54, height: cmHeight / 2.54 };
  return null;
}

export function expandArtOAddaDimensions(painting, presentationKey) {
  const option = ART_O_ADDA_PRESENTATIONS.find((entry) => entry.key === presentationKey);
  if (!option) throw new Error('Choose a valid Art O Adda painting presentation.');
  const base = parseArtworkDimensionsInches(painting);
  if (!base) throw new Error('This painting needs saved width and height in inches before framing can be selected.');
  return {
    width: base.width,
    height: base.height,
    framedOuterWidthIn: base.width + option.addedInches,
    framedOuterHeightIn: base.height + option.addedInches,
    framed_status: option.framed ? 'Framed' : 'Unframed',
    delivery_format: option.framed ? 'Framed Artwork (Canvas or Paper, Ready to Hang)' : 'Rolled / Unframed Original Artwork',
    option,
  };
}

export function artOAddaOptionPrice(rates, sizeKey, optionKey) {
  const source = rates && typeof rates === 'object' ? rates : {};
  const size = source[sizeKey] || source.default || {};
  const amount = Number(size?.[optionKey] ?? source?.[optionKey] ?? 0);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) throw new Error('The Art O Adda framing rate is invalid.');
  return Math.round(amount * 100) / 100;
}

export const INTERNATIONAL_ZONES = Object.freeze({
  ASIA_UAE: { label: 'UAE & Middle East', rate: 4500 },
  SINGAPORE_ASIA: { label: 'Singapore & Asia-Pacific', rate: 4500 },
  UK_EUROPE: { label: 'UK & Europe', rate: 6800 },
  USA_CANADA_AUSTRALIA: { label: 'USA & Canada / Australia', rate: 7500 },
});

export const INTERNATIONAL_DESTINATIONS = Object.freeze([
  { value: 'IN', label: 'India (Domestic)', zone: '' },
  { value: 'ASIA_UAE', label: 'UAE & Middle East', zone: 'ASIA_UAE' },
  { value: 'SINGAPORE_ASIA', label: 'Singapore & Asia-Pacific', zone: 'SINGAPORE_ASIA' },
  { value: 'UK_EUROPE', label: 'UK & Europe', zone: 'UK_EUROPE' },
  { value: 'USA_CANADA_AUSTRALIA', label: 'USA & Canada / Australia', zone: 'USA_CANADA_AUSTRALIA' },
]);

export function internationalShippingRate(destination) {
  return INTERNATIONAL_ZONES[destination]?.rate || 0;
}

export function internationalExportPrice(inr) {
  const amount = Math.round(Number(inr || 0) * INTERNATIONAL_PRICE_MULTIPLIER * 100) / 100;
  return { inr: amount, usdApprox: Math.round((amount / INTERNATIONAL_USD_INR_RATE) * 100) / 100 };
}

export function artOAddaSizeKey(painting) {
  const source = String(painting?.dimensions || '');
  const match = source.match(/(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)/);
  const parsed = match
    ? [Number(match[1]), Number(match[2])]
    : [Number(painting?.artwork_width_in || 0), Number(painting?.artwork_height_in || 0)];
  if (parsed.every((value) => Number.isFinite(value) && value > 0)) {
    const [shortSide, longSide] = [...parsed].sort((a, b) => a - b);
    return `${Number(shortSide.toFixed(2))}x${Number(longSide.toFixed(2))}`;
  }
  return 'default';
}
