import 'server-only';
import crypto from 'node:crypto';

export const PRANAB_ROY_COOKIE = 'artiste_pranab_roy_session';
const SESSION_SECONDS = 12 * 60 * 60;

export function expectedPranabRoyPasscode() {
  return String(process.env.PRANAB_ROY_PASSCODE || '');
}

function signingSecret() {
  return String(process.env.PRANAB_ROY_SESSION_SECRET || expectedPranabRoyPasscode());
}

function signature(payload) {
  return crypto.createHmac('sha256', signingSecret()).update(payload).digest('base64url');
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyPranabRoyPasscode(candidate) {
  const expected = expectedPranabRoyPasscode();
  return Boolean(expected.trim()) && typeof candidate === 'string' && constantTimeEqual(candidate, expected);
}

export function createPranabRoySession() {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = `${expiresAt}.${crypto.randomBytes(18).toString('base64url')}`;
  return { token: `${payload}.${signature(payload)}`, maxAge: SESSION_SECONDS };
}

export function verifyPranabRoySession(token) {
  const parts = String(token || '').split('.');
  if (!expectedPranabRoyPasscode().trim() || parts.length !== 3) return false;
  const [expiresAtText, nonce, suppliedSignature] = parts;
  if (!/^\d{10}$/.test(expiresAtText) || !nonce || !suppliedSignature) return false;
  const expiresAt = Number(expiresAtText);
  if (!Number.isFinite(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return false;
  const payload = `${expiresAtText}.${nonce}`;
  return constantTimeEqual(signature(payload), suppliedSignature);
}

export function readPranabRoySession(request) {
  const cookieValue = request?.cookies?.get?.(PRANAB_ROY_COOKIE)?.value;
  if (cookieValue) return cookieValue;
  const rawCookie = String(request?.headers?.get?.('cookie') || '');
  const match = rawCookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${PRANAB_ROY_COOKIE}=`));
  try { return match ? decodeURIComponent(match.slice(PRANAB_ROY_COOKIE.length + 1)) : ''; } catch { return ''; }
}

export function isPranabRoyAuthenticated(request) {
  return verifyPranabRoySession(readPranabRoySession(request));
}
