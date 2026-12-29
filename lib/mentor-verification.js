import { isPranabRoyAuthenticated, readPranabRoySession } from '@/lib/pranab-roy-session';
import crypto from 'node:crypto';

export function otpHash({ email, accountType, purpose, code }) {
  const key = process.env.OTP_HASH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!key) {
    throw new Error('OTP_HASH_SECRET or SUPABASE_SERVICE_ROLE_KEY is not configured on the server.');
  }

  return crypto
    .createHmac('sha256', key)
    .update(`${email}|${accountType}|${purpose}|${code}`)
    .digest('hex');
}

export async function pendingMentorProfile(supabase, email) {
  const { data, error } = await supabase.from('art_o_adda_pending_claims')
    .select('artists!inner(artist_name)').eq('claim_email', email).maybeSingle();
  if (error) throw error;
  return data?.artists || null;
}

// Keep staged files separate from artist accounts and other mentor sessions.
export function mentorUploadIdentity(request, identity) {
  if (!isPranabRoyAuthenticated(request)) throw new Error('Mentor login required.');
  const name = String(identity?.name || '').trim();
  const email = String(identity?.email || '').trim().toLowerCase();
  if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter the exact artist name and email.');
  }
  const draft = String(identity?.draft || '');
  if (!/^[a-f0-9-]{36}$/.test(draft)) throw new Error('Invalid upload request.');
  const scope = crypto.createHash('sha256').update(JSON.stringify([readPranabRoySession(request), name, email, draft])).digest('hex');
  return { name, email, id: 'mentor-' + scope, creator_role: 'Painter', organization_name: 'Art O Adda' };
}
