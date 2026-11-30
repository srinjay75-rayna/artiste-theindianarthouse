import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { requireServiceRole } from '@/lib/supabase';

export const ADMIN_COOKIE = 'artiste_admin';
const SESSION_TTL_SECONDS = 60 * 60 * 12;
function configuredPassword() { return process.env.ADMIN_PASSWORD || ''; }
function sign(value, secret) { return crypto.createHmac('sha256', secret).update(value).digest('hex'); }
export function passwordMatches(candidate) {
  const expected = configuredPassword();
  if (!expected || typeof candidate !== 'string') return false;
  const a = Buffer.from(candidate); const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function createAdminToken() {
  const secret = configuredPassword();
  if (!secret) throw new Error('Set ADMIN_PASSWORD on the server before using the admin page.');
  const issuedAt = Math.floor(Date.now() / 1000).toString();
  return `${issuedAt}.${sign(`artiste:${issuedAt}`, secret)}`;
}
export function verifyAdminToken(token) {
  const secret = configuredPassword();
  if (!secret || typeof token !== 'string') return false;
  const [issuedAt, signature, extra] = token.split('.');
  if (!issuedAt || !signature || extra) return false;
  const time = Number(issuedAt); const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(time) || time > now + 60 || now - time > SESSION_TTL_SECONDS) return false;
  const a = Buffer.from(signature); const b = Buffer.from(sign(`artiste:${issuedAt}`, secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function requestCookie(request, name) {
  try {
    const value = request?.cookies?.get(name)?.value;
    if (value) return value;
  } catch {}
  const header = request?.headers?.get('cookie') || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return '';
}

function isConfiguredHostUser(user) {
  const app = user?.app_metadata || {};
  const role = String(app.role || app.user_role || app.account_type || '').trim().toLowerCase();
  const hostRoles = new Set(['host', 'owner', 'admin', 'super_admin', 'super-admin']);
  if (hostRoles.has(role)) return true;
  const email = String(user?.email || '').trim().toLowerCase();
  const allowlist = String(process.env.HOST_OWNER_EMAIL || process.env.ADMIN_EMAIL || '')
    .split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
  return Boolean(email && allowlist.includes(email));
}

/**
 * Validate either the existing signed Host password cookie or a Supabase Auth
 * bearer JWT belonging to the explicitly designated Host/Owner account.
 * Ordinary customer and artist JWTs are never accepted as Host credentials.
 */
export async function verifyHostAuth(request = null) {
  let cookieToken = requestCookie(request, ADMIN_COOKIE);
  if (!cookieToken && !request) {
    try {
      const cookieStore = await cookies();
      cookieToken = cookieStore.get(ADMIN_COOKIE)?.value || '';
    } catch {}
  }
  if (verifyAdminToken(cookieToken)) return true;

  const authorization = request?.headers?.get('authorization') || '';
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!bearer) return false;
  try {
    const { data, error } = await requireServiceRole().auth.getUser(bearer);
    return !error && isConfiguredHostUser(data?.user);
  } catch (error) {
    console.error('Host bearer authentication failed:', error?.message || error);
    return false;
  }
}

export async function isAdminRequest(request = null) {
  return verifyHostAuth(request);
}
