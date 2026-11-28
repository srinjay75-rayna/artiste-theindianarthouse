import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

export const COA_STORAGE_BUCKET = 'coa-assets';
const MM_TO_PT = 2.83465;
const PAGE_WIDTH_PT = 148 * MM_TO_PT;
const PAGE_HEIGHT_PT = 210 * MM_TO_PT;
const PAPER = rgb(0xFA / 255, 0xF7 / 255, 0xF0 / 255);

// Pin to the last Google Fonts revision that still published these Cormorant
// Garamond faces as static TTF files.
const GOOGLE_FONTS_STATIC_BASE_URL =
  'https://raw.githubusercontent.com/google/fonts/c06520efccd2c99d970b536d4f62cb4d95b4e6b2/ofl/cormorantgaramond';

const CORMORANT_STATIC_FONT_FILES = new Set([
  'CormorantGaramond-Bold.ttf',
  'CormorantGaramond-Italic.ttf',
]);

// Cache downloaded font bytes across COA generations.
const staticFontCache = new Map();

const cleanVariable = (value) => String(value ?? '')
  .replace(/[\[\]]/g, '')
  .replace(/_{2,}/g, ' ')
  .replace(/[\r\n\t]+/g, ' ')
  .replace(/\s{2,}/g, ' ')
  .trim();

const safePathPart = (value) => cleanVariable(value).replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'certificate';
const pdfY = (yMm) => (210 - Number(yMm)) * MM_TO_PT;
const mm = (value) => Number(value) * MM_TO_PT;

async function downloadStorageAsset(supabase, candidates) {
  for (const path of candidates) {
    try {
      const { data, error } = await supabase.storage.from(COA_STORAGE_BUCKET).download(path);

      if (!error && data) {
        return {
          bytes: Buffer.from(await data.arrayBuffer()),
          path,
        };
      }
    } catch (error) {
      console.warn(`COA asset unavailable (${path}):`, error?.message || error);
    }
  }

  return null;
}

async function downloadGoogleStaticFont(fileName) {
  const url = `${GOOGLE_FONTS_STATIC_BASE_URL}/${encodeURIComponent(fileName)}`;

  if (!staticFontCache.has(fileName)) {
    const downloadPromise = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);

      try {
        const response = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/octet-stream',
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(
            `Google Fonts returned HTTP ${response.status} for ${fileName}.`
          );
        }

        const bytes = Buffer.from(await response.arrayBuffer());

        if (bytes.length < 10000) {
          throw new Error(
            `Google Fonts returned an invalid or incomplete TTF for ${fileName}.`
          );
        }

        return bytes;
      } finally {
        clearTimeout(timeout);
      }
    })();

    staticFontCache.set(fileName, downloadPromise);
  }

  try {
    return await staticFontCache.get(fileName);
  } catch (error) {
    staticFontCache.delete(fileName);
    throw error;
  }
}

async function embedFont(pdfDoc, supabase, fileName, fallbackFont) {

  // Cormorant Garamond must come from Google's static TTF files.
  // Variable TTFs previously stored in Supabase can lose glyphs in fontkit.
  if (CORMORANT_STATIC_FONT_FILES.has(fileName)) {
    try {
      const staticFontBytes = await downloadGoogleStaticFont(fileName);

      return await pdfDoc.embedFont(staticFontBytes, {
        subset: true,
      });
    } catch (error) {
      console.warn(
        `Static Google Cormorant font ${fileName} is unavailable; trying the stored font:`,
        error?.message || error
      );
    }
  }

  // Montserrat continues loading from private Supabase Storage.
  // Stored Cormorant fonts are retained as a fallback.
  const asset = await downloadStorageAsset(supabase, [
    `fonts/${fileName}`,
    fileName,
  ]);

  if (asset?.bytes?.length) {
    try {
      return await pdfDoc.embedFont(asset.bytes, {
        subset: true,
      });
    } catch (error) {
      console.warn(
        `COA font ${fileName} could not be embedded; using PDF fallback:`,
        error?.message || error
      );
    }
  }

  return pdfDoc.embedFont(fallbackFont);
}

function fitFontSize(
  text,
  font,
  requestedSize,
  maxWidthPt,
  minimumSize = requestedSize
) {
  let size = requestedSize;

  while (
    size > minimumSize &&
    font.widthOfTextAtSize(text, size) > maxWidthPt
  ) {
    size = Math.max(minimumSize, size - 0.25);
  }

  if (font.widthOfTextAtSize(text, size) > maxWidthPt) {
    size = Math.max(
      4.5,
      size * maxWidthPt /
        Math.max(1, font.widthOfTextAtSize(text, size))
    );
  }

  return size;
}

function drawCentered(
  page,
  text,
  font,
  size,
  yMm,
  colorHex,
  maxWidthMm = 130,
  minimumSize = size
) {
  const safeText = cleanVariable(text);

  if (!safeText) return;

  const finalSize = fitFontSize(
    safeText,
    font,
    size,
    mm(maxWidthMm),
    minimumSize
  );

  const width = font.widthOfTextAtSize(safeText, finalSize);

  page.drawText(safeText, {
    x: (PAGE_WIDTH_PT - width) / 2,
    y: pdfY(yMm),
    size: finalSize,
    font,
    color: rgb(
      parseInt(colorHex.slice(1, 3), 16) / 255,
      parseInt(colorHex.slice(3, 5), 16) / 255,
      parseInt(colorHex.slice(5, 7), 16) / 255
    ),
  });
}

// Intentionally empty: master_coa_shell.png is already clean.
function drawMask(page, yMm, heightMm) {
}

async function embedShell(pdfDoc, page, supabase) {
  const shell = await downloadStorageAsset(supabase, [
    'templates/master_coa_shell.png',
    'master_coa_shell.png',
  ]);

  if (shell?.bytes?.length) {
    try {
      const image = await pdfDoc.embedPng(shell.bytes);

      page.drawImage(image, {
        x: 0,
        y: 0,
        width: PAGE_WIDTH_PT,
        height: PAGE_HEIGHT_PT,
      });

      return true;
    } catch (error) {
      console.warn(
        'COA shell could not be embedded; using the clean fallback background:',
        error.message
      );
    }
  }

  page.drawRectangle({
    x: 0,
    y: 0,
    width: PAGE_WIDTH_PT,
    height: PAGE_HEIGHT_PT,
    color: PAPER,
  });

  page.drawRectangle({
    x: mm(5),
    y: mm(5),
    width: PAGE_WIDTH_PT - mm(10),
    height: PAGE_HEIGHT_PT - mm(10),
    borderColor: rgb(0.72, 0.58, 0.28),
    borderWidth: 1.1,
  });

  page.drawRectangle({
    x: mm(7),
    y: mm(7),
    width: PAGE_WIDTH_PT - mm(14),
    height: PAGE_HEIGHT_PT - mm(14),
    borderColor: rgb(0.84, 0.76, 0.58),
    borderWidth: 0.45,
  });

  const heading = pdfDoc.embedFont(StandardFonts.TimesRomanBold);

  page.drawText('ARTISTE  ·  THE INDIAN ART HOUSE', {
    x: mm(19),
    y: pdfY(34),
    size: 8,
    font: await heading,
    color: rgb(0.60, 0.45, 0.24),
  });

  return false;
}

function formatIssueMonthYear(value) {
  const date = value ? new Date(value) : new Date();
  const valid = Number.isFinite(date.getTime()) ? date : new Date();

  return new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(valid).toUpperCase();
}

function extractArtworkYear(item, order) {
  const explicit = cleanVariable(
    item.artwork_year ||
    item.year ||
    item.creation_year ||
    item.created_year
  );

  if (explicit) return explicit;

  const date = item.created_at || order.paid_at || order.created_at;

  return date && Number.isFinite(new Date(date).getTime())
    ? String(new Date(date).getFullYear())
    : '';
}

export async function buildCoaPdf(supabase, details = {}) {
  const pdfDoc = await PDFDocument.create();

  pdfDoc.registerFontkit(fontkit);

  pdfDoc.setTitle(
    `Certificate of Authenticity · ${cleanVariable(details.serial_no)}`
  );

  pdfDoc.setAuthor('Artiste · The Indian Art House');
  pdfDoc.setSubject('Fine-Art Photography Certificate of Authenticity');
  pdfDoc.setCreator('Artiste COA Generator');

  const page = pdfDoc.addPage([
    PAGE_WIDTH_PT,
    PAGE_HEIGHT_PT,
  ]);

  await embedShell(pdfDoc, page, supabase);

  // These functions intentionally remain empty.
  drawMask(page, 71, 6);
  drawMask(page, 90, 44);
  drawMask(page, 170, 5);

  const [
    montSemi,
    montBold,
    montRegular,
    cormorantBold,
    cormorantItalic,
  ] = await Promise.all([
    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-SemiBold.ttf',
      StandardFonts.Helvetica
    ),

    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-Bold.ttf',
      StandardFonts.HelveticaBold
    ),

    embedFont(
      pdfDoc,
      supabase,
      'Montserrat-Regular.ttf',
      StandardFonts.Helvetica
    ),

    embedFont(
      pdfDoc,
      supabase,
      'CormorantGaramond-Bold.ttf',
      StandardFonts.TimesRomanBold
    ),

    embedFont(
      pdfDoc,
      supabase,
      'CormorantGaramond-Italic.ttf',
      StandardFonts.TimesRomanItalic
    ),
  ]);

  const serial = cleanVariable(
    details.serial_no ||
    details.coa_serial ||
    details.certificate_id
  );

  const monthYear = formatIssueMonthYear(
    details.issued_at || details.paid_at
  );

  const collectorName = cleanVariable(
    details.collector_name ||
    details.buyer_name ||
    'Artiste Collector'
  );

  const title = cleanVariable(
    details.artwork_title ||
    details.title ||
    'Fine-Art Photograph'
  );

  const year = extractArtworkYear(
    details.item || details,
    details.order || details
  );

  const artistName = cleanVariable(
    details.artist_name || 'Artiste Artist'
  );

  const editionNumber = cleanVariable(
    details.edition_number || '1'
  );

  const editionCap = cleanVariable(
    details.edition_total ||
    details.edition_cap ||
    '30'
  );

  const size = cleanVariable(
    details.size ||
    details.edition_size ||
    details.dimensions ||
    '12 × 18'
  );

  const substrate = cleanVariable(
    details.substrate ||
    details.substrate_specs ||
    'Hahnemühle archival fine-art substrate'
  );

  // ARCHIVE SERIAL & DATE
  drawCentered(
    page,
    `ARCHIVE NO. ${serial} · ${monthYear}`,
    montSemi,
    7,
    74,
    '#B89347',
    128
  );

  // COLLECTOR NAME
  drawCentered(
    page,
    collectorName,
    cormorantItalic,
    10,
    94,
    '#5A544E',
    100
  );

  // ARTWORK TITLE & YEAR
  drawCentered(
    page,
    year ? `${title}, ${year}` : title,
    cormorantBold,
    11,
    104,
    '#231F1E',
    104,
    9.5
  );

  // ARTIST & HOUSE CREDIT
  drawCentered(
    page,
    `by ${artistName} · Represented by ARTISTE ™`,
    cormorantItalic,
    9.5,
    112,
    '#5A544E',
    104
  );

  // EDITION & DIMENSIONS
  drawCentered(
    page,
    `LIMITED EDITION ${editionNumber} OF ${editionCap} · ${size} INCHES`,
    montBold,
    7.5,
    122,
    '#231F1E',
    108
  );

  // ARCHIVAL SUBSTRATE SPEC
  drawCentered(
    page,
    substrate,
    montRegular,
    7,
    130,
    '#6A655E',
    108
  );

  // ARTIST SIGNATURE PNG
  const signaturePath = cleanVariable(
    details.signature_storage_path || ''
  );

  const signature = signaturePath
    ? await downloadStorageAsset(supabase, [signaturePath])
    : null;

  if (signature?.bytes?.length) {
    try {
      const image = await pdfDoc.embedPng(signature.bytes);

      const boxX = mm(20);
      const boxY = PAGE_HEIGHT_PT - mm(155 + 14);
      const boxW = mm(38);
      const boxH = mm(14);

      const scale = Math.min(
        boxW / image.width,
        boxH / image.height
      );

      const width = image.width * scale;
      const height = image.height * scale;

      page.drawImage(image, {
        x: boxX + (boxW - width) / 2,
        y: boxY + (boxH - height) / 2,
        width,
        height,
      });
    } catch (error) {
      console.warn(
        'Artist COA signature PNG could not be embedded:',
        error.message
      );
    }
  }

  // ARTIST NAME
  // Existing position and dimensions preserved.
  const nameSize = fitFontSize(
    artistName,
    montBold,
    7.5,
    mm(38),
    6
  );

  const nameWidth = montBold.widthOfTextAtSize(
    artistName,
    nameSize
  );

  page.drawText(artistName, {
    x: mm(39) - nameWidth / 2,
    y: pdfY(172.5),
    size: nameSize,
    font: montBold,
    color: rgb(
      0x23 / 255,
      0x1F / 255,
      0x1E / 255
    ),
  });

  // GOLD-FOIL SEAL ZONE
  // X 54–94 mm / Y 165 mm remains completely untouched.
  // No vector or text is painted in this zone.

  return Buffer.from(await pdfDoc.save());
}

export async function generateAndStoreOrderCoa(
  supabase,
  order,
  item
) {
  const serial = cleanVariable(
    item?.coa_serial || item?.certificate_id
  );

  if (!serial) {
    throw new Error(
      'The confirmed photography order has no reserved COA serial number.'
    );
  }

  const {
    data: existing,
    error: existingError,
  } = await supabase
    .from('certificates')
    .select('*')
    .eq('order_id', order.id)
    .eq('order_item_id', item.id)
    .maybeSingle();

  if (existingError) throw existingError;

  // Reuse an already issued certificate.
  if (existing?.storage_path) {
    const {
      data: existingPdf,
      error: downloadError,
    } = await supabase.storage
      .from(COA_STORAGE_BUCKET)
      .download(existing.storage_path);

    if (!downloadError && existingPdf) {
      return {
        certificate: existing,
        bytes: Buffer.from(await existingPdf.arrayBuffer()),
      };
    }
  }

  let artist = null;

  if (item.artist_id) {
    const {
      data,
      error,
    } = await supabase
      .from('artists')
      .select('id,artist_name,signature_storage_path')
      .eq('id', item.artist_id)
      .maybeSingle();

    if (error) throw error;

    artist = data || null;
  }

  const detail = {
    serial_no: serial,

    issued_at: order.paid_at || new Date().toISOString(),

    paid_at: order.paid_at,

    collector_name:
      order.customer_name ||
      order.buyer_name ||
      '',

    collector_email:
      order.customer_email ||
      order.buyer_email ||
      '',

    artwork_title:
      item.title ||
      item.painting_title ||
      'Fine-Art Photograph',

    artist_name:
      item.artist_name ||
      artist?.artist_name ||
      'Artiste Artist',

    artist_id: item.artist_id || null,

    signature_storage_path:
      artist?.signature_storage_path ||
      (
        item.artist_id
          ? `signatures/artist_${item.artist_id}_sign.png`
          : ''
      ),

    edition_number: item.edition_number,

    edition_total:
      item.edition_total ||
      item.edition_limit,

    size:
      item.edition_size ||
      item.dimensions ||
      '',

    substrate:
      item.substrate_specs ||
      item.medium ||
      'Hahnemühle archival fine-art substrate',

    item,
    order,
  };

  const bytes = await buildCoaPdf(
    supabase,
    detail
  );

  const storagePath = `issued/COA-${safePathPart(serial)}.pdf`;

  // Upload generated PDF.
  const {
    error: uploadError,
  } = await supabase.storage
    .from(COA_STORAGE_BUCKET)
    .upload(storagePath, bytes, {
      contentType: 'application/pdf',
      cacheControl: '31536000',
      upsert: true,
    });

  if (uploadError) throw uploadError;

  // Save certificate record.
  const {
    data: certificate,
    error: saveError,
  } = await supabase
    .from('certificates')
    .upsert({
      order_id: order.id,
      order_item_id: item.id,
      artist_id: item.artist_id || null,
      serial_no: serial,
      storage_path: storagePath,
      collector_name: detail.collector_name,
      collector_email: detail.collector_email,
      artwork_title: detail.artwork_title,
      artist_name: detail.artist_name,
      edition_number: Number(item.edition_number || 1),
      edition_total: Number(
        item.edition_total ||
        item.edition_limit ||
        30
      ),
      substrate: detail.substrate,
      issued_at: detail.issued_at,
    }, {
      onConflict: 'order_id,order_item_id',
    })
    .select('*')
    .single();

  if (saveError) throw saveError;

  return {
    certificate,
    bytes,
  };
}
