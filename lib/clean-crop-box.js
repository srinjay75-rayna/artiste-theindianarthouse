import 'server-only';

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const MIME_BY_EXTENSION = Object.freeze({ '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' });

function validateBox(value) {
  const keys = ['ymin', 'xmin', 'ymax', 'xmax'];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Gemini did not return a valid artwork bounding box.');
  }
  const box = {};
  for (const key of keys) {
    const number = Number(value[key]);
    if (!Number.isInteger(number) || number < 0 || number > 1000) {
      throw new Error(`Gemini returned an invalid ${key} coordinate.`);
    }
    box[key] = number;
  }
  if (box.ymax <= box.ymin || box.xmax <= box.xmin) {
    throw new Error('Gemini returned an empty artwork bounding box.');
  }
  if ((box.ymax - box.ymin) < 20 || (box.xmax - box.xmin) < 20) {
    throw new Error('Gemini returned an implausibly small artwork bounding box.');
  }
  return box;
}

export async function detectArtworkBoundingBox(imageUrl) {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured.');
  const source = String(imageUrl || '').trim();
  if (!/^https:\/\//i.test(source)) throw new Error('A secure artwork image URL is required.');

  const imageResponse = await fetch(source, {
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
  });
  if (!imageResponse.ok) throw new Error(`Artwork image download failed (${imageResponse.status}).`);
  const contentType = String(imageResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  let extension = '';
  try { extension = new URL(source).pathname.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || ''; } catch {}
  const mimeType = contentType.startsWith('image/') && ALLOWED_IMAGE_TYPES.has(contentType)
    ? contentType
    : (MIME_BY_EXTENSION[extension] || 'image/jpeg');
  if (!ALLOWED_IMAGE_TYPES.has(mimeType)) throw new Error('AI isolation supports JPEG, PNG, WEBP and AVIF artwork previews.');
  const declaredLength = Number(imageResponse.headers.get('content-length') || 0);
  if (declaredLength > 20 * 1024 * 1024) throw new Error('Artwork preview is too large for AI isolation (20 MB maximum).');
  const bytes = Buffer.from(await imageResponse.arrayBuffer());
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error('Artwork preview is empty or exceeds the 20 MB limit.');

  const prompt = [
    'You are an image-boundary detector, not an image editor.',
    'Return ONLY the tightest axis-aligned bounding box around the complete physical artwork itself (the painted canvas, board, or paper) in this photograph.',
    'Exclude every surrounding room wall, sofa, furniture, floor, frame display stand, decor, and other background.',
    'Include the entire visible artwork surface and its physical outer canvas/paper edges; do not crop any painted area.',
    'Coordinates must be integers normalized from 0 to 1000 relative to the full input image: ymin, xmin, ymax, xmax.',
    'Do not generate, reconstruct, enhance, retouch, recolor, redraw, or otherwise alter any image pixels.',
  ].join(' ');

  const geminiResponse = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { text: prompt },
          { inlineData: { mimeType, data: bytes.toString('base64') } },
        ],
      }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            ymin: { type: 'INTEGER' },
            xmin: { type: 'INTEGER' },
            ymax: { type: 'INTEGER' },
            xmax: { type: 'INTEGER' },
          },
          required: ['ymin', 'xmin', 'ymax', 'xmax'],
        },
        temperature: 0,
        maxOutputTokens: 1024,
        thinkingConfig: { thinkingBudget: 0 },
      },
    }),
  });
  const payload = await geminiResponse.json().catch(() => ({}));
  if (!geminiResponse.ok) {
    const detail = payload?.error?.message || `Gemini Vision returned HTTP ${geminiResponse.status}.`;
    throw new Error(detail);
  }
  const candidateText = payload?.candidates?.[0]?.content?.parts
    ?.map((part) => part?.text || '')
    .join('')
    .trim();
  if (!candidateText) throw new Error('Gemini Vision returned no structured bounding box.');
  let parsed;
  try {
    parsed = JSON.parse(candidateText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  } catch {
    throw new Error('Gemini Vision returned malformed JSON for the artwork bounding box.');
  }
  return validateBox(parsed);
}

export async function detectAndSaveCleanCropBox(supabase, paintingId, imageUrl = '') {
  const id = String(paintingId || '').trim();
  if (!id) throw new Error('A painting ID is required to save the crop coordinates.');
  const { data: painting, error: paintingError } = await supabase.from('paintings')
    .select('id,image_url,category,artist_id,clean_crop_box')
    .eq('id', id)
    .maybeSingle();
  if (paintingError) throw paintingError;
  if (!painting) throw new Error('Painting not found.');
  if (String(painting.category || '').trim().toLowerCase() === 'photography') return null;

  if (painting.artist_id) {
    const { data: artist, error: artistError } = await supabase.from('artists')
      .select('creator_role')
      .eq('id', painting.artist_id)
      .maybeSingle();
    if (artistError) throw artistError;
    if (artist?.creator_role === 'Photographer') return null;
  }

  const targetImageUrl = String(imageUrl || painting.image_url || '').trim();
  if (!targetImageUrl) throw new Error('The painting does not have a master preview URL.');
  const box = await detectArtworkBoundingBox(targetImageUrl);
  const { error: saveError } = await supabase.from('paintings')
    .update({ clean_crop_box: box })
    .eq('id', id);
  if (saveError) throw saveError;
  return box;
}
