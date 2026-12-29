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
