import crypto from 'node:crypto';

export const ART_O_ADDA_COOKIE = 'artiste_art_o_adda_session';
const MAX_AGE_SECONDS = 60 * 60 * 12;

function secret() {
  return process.env.ART_O_ADDA_SESSION_SECRET || process.env.ART_O_ADDA_PASSCODE || '';
}
function signature(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}
export function createArtOAddaSession(now = Date.now()) {
  const payload = Buffer.from(String(Math.floor(now / 1000) + MAX_AGE_SECONDS)).toString('base64url');
  return `${payload}.${signature(payload)}`;
}
export function verifyArtOAddaSession(token, now = Date.now()) {
  const [payload, supplied, extra] = String(token || '').split('.');
  if (!process.env.ART_O_ADDA_PASSCODE?.trim() || !payload || !supplied || extra !== undefined) return false;
  const expected = signature(payload);
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expected);
  if (suppliedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) return false;
  try {
    const expiry = Number(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isSafeInteger(expiry) && expiry > Math.floor(now / 1000);
  } catch { return false; }
}
export function artOAddaPasscodeMatches(input) {
  const expected = String(process.env.ART_O_ADDA_PASSCODE || '');
  if (!expected.trim() || typeof input !== 'string') return false;
  const suppliedBuffer = Buffer.from(input, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  return suppliedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
}
export function isArtOAddaSessionRequest(request) {
  const value = request.cookies?.get?.(ART_O_ADDA_COOKIE)?.value
    || request.headers.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${ART_O_ADDA_COOKIE}=`))?.slice(ART_O_ADDA_COOKIE.length + 1)
    || '';
  try { return verifyArtOAddaSession(decodeURIComponent(value)); } catch { return false; }
}
