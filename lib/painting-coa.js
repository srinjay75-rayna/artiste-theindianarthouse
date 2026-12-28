import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { decodePng, inkBounds } from '@/lib/png-pixels';
import {
  BLANK_CERTIFICATE_PNG,
  FONT_CORMORANT_BOLD,
  FONT_CORMORANT_ITALIC,
  FONT_MONTSERRAT_REGULAR,
  FONT_MONTSERRAT_SEMIBOLD,
} from '@/lib/painting-coa-assets';

/*
 * Art O Adda original-painting certificate (A5).
 *
 * Sizes, colours and baselines were measured from the approved filled format.
 * The blank certificate already carries the logo, heading, opening sentence,
 * copyright line, rules and Co-Founders block, so only the details are drawn.
 * Fine-Art Photography certificates never pass through this file.
 */

const MM = 72 / 25.4;
const PAGE_WIDTH = 148 * MM;
const PAGE_HEIGHT = 210 * MM;
const CENTRE = 74;
const BUCKET = 'coa-assets';
const TEMPLATE_PATHS = ['templates/art_o_adda_painting_coa_shell.png', 'art_o_adda_painting_coa_shell.png'];

const colour = (hex) => rgb(...[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255));
const clean = (value) => String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s{2,}/g, ' ').trim();

// Baselines are millimetres from the top of the page.
export const PAINTING_COA_LAYOUT = Object.freeze({
  archive: { font: 'regular', size: 7, baseline: 76.3, colour: '#5A5852', width: 118 },
  collector: { font: 'italic', size: 10, baseline: 92.7, colour: '#4A4A45', width: 116 },
  title: { font: 'bold', size: 12, baseline: 107.85, colour: '#231F1E', width: 112 },
  artist: { font: 'italic', size: 9.5, baseline: 115.9, colour: '#4A4A45', width: 116 },
  organisation: { font: 'italic', size: 7, baseline: 120.3, colour: '#8A672E', width: 116 },
  edition: { font: 'regular', size: 7.7, baseline: 125.4, colour: '#B88746', width: 116 },
  medium: { font: 'italic', size: 8, baseline: 132.6, colour: '#000000', width: 116 },
  surface: { font: 'italic', size: 8, baseline: 137.6, colour: '#5A5852', width: 116 },
  signatory: { font: 'semibold', size: 7.6, baseline: 173.4, colour: '#231F1E', width: 38, centre: 37 },
});

function issueMonth(value) {
  const date = new Date(value || Date.now());
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
    .format(Number.isFinite(date.getTime()) ? date : new Date()).toUpperCase();
}

/** "12 × 16 in · approx. A3" becomes "12 × 16". Centimetres are converted. */
export function paintingSizeInInches(item = {}) {
  const tidy = (value) => String(Number(value));
  const width = Number(item.artwork_width_in);
  const height = Number(item.artwork_height_in);
  if (width > 0 && height > 0) return `${tidy(width)} × ${tidy(height)}`;
  const match = String(item.size || item.dimensions || '').match(/(\d+(?:\.\d+)?)\s*(?:cm|in(?:ch(?:es)?)?|["″])?\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(cm)?/i);
  if (!match) return '';
  const scale = match[3] ? 2.54 : 1;
  const dimension = value => scale === 1 ? tidy(value) : String(Number((Number(value) / scale).toFixed(6)));
  return `${dimension(match[1])} × ${dimension(match[2])}`;
}

/** Names the painting's support from what the artist already entered. */
export function paintingSurface({ surface = '', medium = '', delivery_format: format = '', delivery_format_other: other = '' } = {}) {
  if (clean(surface)) return clean(surface);
  const support = clean(medium).match(/\bon\s+(.+)$/i);
  if (/^canvas$/i.test(support?.[1] || '') && /^stretched canvas/i.test(format)) return 'Stretched canvas';
  if (support) return support[1].charAt(0).toUpperCase() + support[1].slice(1);
  if (/^stretched canvas/i.test(format)) return 'Stretched canvas';
  if (/^rolled canvas/i.test(format)) return 'Canvas';
  if (/^canvas board/i.test(format)) return 'Canvas board';
  if (/^unframed fine-art paper/i.test(format)) return 'Fine-art paper';
  if (/^other/i.test(format) && clean(other)) return clean(other);
  return 'Not recorded by artist';
}

/** Resolve one bought painting once; the mail and certificate share this data. */
export function resolvePaintingCoaArtwork(item = {}, listing = {}, artist = {}) {
  if (item.id && listing.id && String(item.id) !== String(listing.id)) throw new Error('Painting COA listing does not match the purchased painting.');
  if (item.artist_id && artist.id && String(item.artist_id) !== String(artist.id)) throw new Error('Painting COA signature owner does not match the purchased artist.');
  // Never combine one purchased side with one side from a later listing edit.
  const size = paintingSizeInInches(item) || paintingSizeInInches(listing);
  const medium = clean(item.medium || listing.medium);
  const title = clean(item.title || item.painting_title || listing.title);
  const artistName = clean(item.artist_name || artist.artist_name || listing.artist_name);
  const organization = clean(item.organization_name || artist.organization_name);
  const support = { ...listing, ...item, medium,
    surface: item.surface || item.presentation_options?.surface,
    delivery_format: item.delivery_format || listing.delivery_format,
    delivery_format_other: item.delivery_format_other || listing.delivery_format_other,
  };
  let surface = paintingSurface(support);
  // A framed purchase can hide the original support in its delivery format.
  if (surface === 'Not recorded by artist') surface = paintingSurface({ ...listing, medium });
  const missing = [!title && 'title', !artistName && 'artist name', !size && 'artwork dimensions',
    !medium && 'medium', surface === 'Not recorded by artist' && 'surface'].filter(Boolean);
  if (missing.length) throw new Error(`Painting COA requires the saved ${missing.join(', ')} for ${clean(item.id || listing.id)}.`);
  return { ...item, title, artist_name: artistName, organization_name: organization,
    size, dimensions: `${size} in`, medium, surface,
    delivery_format: support.delivery_format, delivery_format_other: support.delivery_format_other,
  };
}

export function paintingCoaFields(details = {}) {
  const item = details.item || {};
  const size = paintingSizeInInches({ ...item, size: details.size || item.size });
  const collector = clean(details.collector_name) || 'Artiste™ Collector';
  const artist = clean(details.artist_name || item.artist_name) || 'Artiste™ Studio';
  const isArtOAdda = clean(details.organization_name || item.organization_name) === 'Art O Adda';
  return {
    archive: `ARCHIVE NO. ART: ${clean(details.serial_no)} · ${issueMonth(details.issued_at)}`,
    collector: `Private Collection of ${collector.replace(/[.?!]+$/, '')}.`,
    title: (clean(details.artwork_title || item.title) || 'Untitled').toUpperCase(),
    artist: `By ${artist} · Represented by ARTISTE ™`,
    organisation: isArtOAdda ? 'Presented in collaboration with Art O Adda, Kolkata · Founder & Mentor: Sri Pranab Roy' : '',
    edition: ['UNIQUE ORIGINAL WORK', '1 OF 1', size ? `${size} INCHES` : ''].filter(Boolean).join(' · '),
    medium: `Medium: ${clean(details.medium || item.medium) || 'Original fine art'}`,
    surface: `Surface: ${clean(details.surface) || paintingSurface(item)}`,
    signatory: artist,
  };
}

/** Splits text into two lines at the space nearest the middle. */
function halve(text) {
  const spaces = [...text.matchAll(/ /g)].map((match) => match.index);
  if (!spaces.length) return [text];
  const middle = text.length / 2;
  const cut = spaces.reduce((best, at) => (Math.abs(at - middle) < Math.abs(best - middle) ? at : best));
  return [text.slice(0, cut), text.slice(cut + 1)];
}

/**
 * Draws one centred field. Normal text keeps its approved size. Very long text
 * first eases down in size, then breaks into two lines. It never fails.
 */
function drawField(page, fonts, spec, text) {
  if (!text) return;
  const font = fonts[spec.font];
  const maximum = spec.width * MM;
  const centre = (spec.centre || CENTRE) * MM;
  const tracking = spec.tracking || 0;
  const measure = (value, size) => tracking
    ? [...value].reduce((total, glyph) => total + font.widthOfTextAtSize(glyph, size) + tracking, -tracking)
    : font.widthOfTextAtSize(value, size);
  const fitted = (value, floor) => {
    let size = spec.size;
    while (size > floor && measure(value, size) > maximum) size = Math.round((size - 0.1) * 10) / 10;
    return size;
  };
  let lines = [text];
  let size = fitted(text, spec.size * 0.78);
  if (measure(text, size) > maximum) {
    lines = halve(text);
    size = Math.min(...lines.map((line) => fitted(line, 3.5)));
  }
  const gap = size * 1.12;
  lines.forEach((line, index) => {
    let x = centre - measure(line, size) / 2;
    const options = {
      y: PAGE_HEIGHT - spec.baseline * MM + (lines.length - 1) * gap * 0.5 - index * gap,
      size,
      font,
      color: colour(spec.colour),
    };
    for (const part of tracking ? [...line] : [line]) {
      page.drawText(part, { ...options, x });
      x += font.widthOfTextAtSize(part, size) + tracking;
    }
  });
}

/** True when the picture is A5-shaped and its detail area is still empty. */
export function isBlankCertificate(bytes) {
  const image = decodePng(bytes);
  if (!image || Math.abs(image.width / image.height - 148 / 210) > 0.01) return false;
  const [r0, g0, b0] = image.pixel(Math.round(image.width / 2), Math.round(image.height * 0.32));
  for (let y = Math.round(image.height * 0.42); y < image.height * 0.68; y += 2) {
    for (let x = Math.round(image.width * 0.12); x < image.width * 0.88; x += 2) {
      const [r, g, b] = image.pixel(x, y);
      if (Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0) > 90) return false;
    }
  }
  return true;
}

async function loadTemplate(supabase) {
  for (const path of TEMPLATE_PATHS) {
    try {
      const { data, error } = await supabase.storage.from(BUCKET).download(path);
      if (error || !data) continue;
      const bytes = Buffer.from(await data.arrayBuffer());
      if (isBlankCertificate(bytes)) return bytes;
      console.warn(`Painting certificate template ${path} is not the blank A5 PNG; using the bundled copy.`);
    } catch (error) {
      console.warn('Painting certificate template download failed; using the bundled copy:', error?.message || error);
    }
  }
  return Buffer.from(BLANK_CERTIFICATE_PNG, 'base64');
}

async function loadSignature(supabase, storedPath) {
  const path = String(storedPath || '').trim().replace(/^\/+/, '').replace(/^coa-assets\//, '');
  if (!path) return null;
  let reason = 'unknown error';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    try {
      const { data, error } = await supabase.storage.from(BUCKET).download(path);
      if (error || !data) throw error || new Error('empty file');
      return Buffer.from(await data.arrayBuffer());
    } catch (error) { reason = error?.message || reason; }
  }
  // An uploaded signature must never be replaced with something else.
  throw new Error(`The artist's saved signature could not be loaded (${reason}).`);
}

async function drawSignature(pdf, page, bytes) {
  const image = bytes.subarray(0, 2).toString('hex') === 'ffd8' ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
  const ink = inkBounds(decodePng(bytes)) || { left: 0, top: 0, width: image.width, height: image.height };
  const scale = Math.min((28 * MM) / ink.width, (11 * MM) / ink.height);
  // The ink, not the empty canvas around it, is centred and rests on the rule.
  const inkBottom = PAGE_HEIGHT - 168.6 * MM;
  page.drawImage(image, {
    x: 37 * MM - (ink.left + ink.width / 2) * scale,
    y: inkBottom - (image.height - ink.top - ink.height) * scale,
    width: image.width * scale,
    height: image.height * scale,
  });
}

export async function buildPaintingCoaPdf(supabase, details = {}) {
  const signature = details.artist_signature_bytes
    ? Buffer.from(details.artist_signature_bytes)
    : await loadSignature(supabase, details.signature_storage_path);
  const required = details.require_artist_signature === true;
  if (required && !signature) throw new Error('Missing artist signature for the sold painting.');
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`Certificate of Authenticity • ${clean(details.serial_no)}`);
  pdf.setAuthor('Artiste™ • The Indian Art House');
  pdf.setSubject('Original Painting Certificate of Authenticity');
  pdf.setCreator('Artiste™ COA Generator');
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const template = await pdf.embedPng(await loadTemplate(supabase));
  page.drawImage(template, { x: 0, y: 0, width: PAGE_WIDTH, height: PAGE_HEIGHT });

  // Already trimmed to Latin scripts; pdf-lib's own subsetting drops Cormorant glyphs.
  const embed = (base64) => pdf.embedFont(Buffer.from(base64, 'base64'), { subset: false });
  const fonts = {
    italic: await embed(FONT_CORMORANT_ITALIC),
    bold: await embed(FONT_CORMORANT_BOLD),
    regular: await embed(FONT_MONTSERRAT_REGULAR),
    semibold: await embed(FONT_MONTSERRAT_SEMIBOLD),
  };
  const fields = details.preview_fields || paintingCoaFields(details);
  for (const [name, spec] of Object.entries(PAINTING_COA_LAYOUT)) drawField(page, fonts, spec, fields[name]);
  if (signature) await drawSignature(pdf, page, signature);
  return Buffer.from(await pdf.save());
}
