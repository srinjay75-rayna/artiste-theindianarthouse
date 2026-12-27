import { payoutEligibleAt } from '@/lib/payout-hold';
import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ORGANIZATION = 'Art O Adda';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const money = (value) => Math.round(Number(value || 0) * 100) / 100;

function jsonError(message, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store, max-age=0' } });
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return jsonError('Admin authentication required.', 401);
  try {
    const body = await request.json();
    const payoutId = String(body?.payout_id || '').trim();
    const utr = String(body?.utr || '').trim();
    if (!UUID_PATTERN.test(payoutId)) return jsonError('A valid Art O Adda mentor payout record is required.');
    if (utr.length > 200) return jsonError('The mentor transfer UTR must be 200 characters or fewer.');

    const supabase = requireServiceRole();
    const { data: payout, error: readError } = await supabase.from('artist_payouts')
      .select('id,delivered_at,payout_available_at,artist_id,organization_name,organization_fee,organization_payout_status,organization_paid_amount,organization_paid_at,organization_utr')
      .eq('id', payoutId)
      .maybeSingle();
    if (readError) throw readError;
    if (!payout || String(payout.organization_name || '').trim() !== ORGANIZATION) {
      return jsonError('This record is not an Art O Adda mentor share.', 404);
    }
    if (body?.status === 'Pending') {
      // Correct the ledger only. This does not reverse a bank transfer.
      const { data, error } = await supabase.from('artist_payouts')
        .update({ organization_payout_status: 'Pending', organization_paid_amount: 0, organization_paid_at: null })
        .eq('id', payoutId).eq('organization_name', ORGANIZATION).eq('organization_payout_status', 'Paid')
        .eq('organization_paid_at', body.paid_at).select('id').maybeSingle();
      if (error) throw error;
      if (!data) return jsonError('The ledger changed. Refresh before making a correction.', 409);
      return NextResponse.json({ ok: true, message: 'Mentor share marked unpaid. The transfer reference has been retained.' });
    }
    if (body?.status && body.status !== 'Paid') return jsonError('Unknown settlement status.');
    if (String(payout.organization_payout_status || '').toLowerCase() === 'paid') {
      return NextResponse.json({ ok: true, already_paid: true, message: 'This mentor 15% share is already marked as paid.' }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
    }

    if (Date.now() < payoutEligibleAt(payout)) return jsonError('The mentor share unlocks 72 hours after confirmed delivery.', 409);
    const amount = money(payout.organization_fee);
    const paidAt = new Date().toISOString();
    const { data: updated, error: updateError } = await supabase.from('artist_payouts').update({
      organization_payout_status: 'Paid',
      organization_paid_amount: amount,
      organization_paid_at: paidAt,
      organization_utr: utr,
    }).eq('id', payoutId).eq('organization_name', ORGANIZATION)
      .select('id,organization_payout_status,organization_paid_amount,organization_paid_at,organization_utr')
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) {
      const { data: latest, error: latestError } = await supabase.from('artist_payouts')
        .select('organization_payout_status,organization_paid_amount,organization_paid_at,organization_utr')
        .eq('id', payoutId).maybeSingle();
      if (latestError) throw latestError;
      if (String(latest?.organization_payout_status || '').toLowerCase() === 'paid') {
        return NextResponse.json({ ok: true, already_paid: true, message: 'This mentor 15% share is already marked as paid.' }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
      }
      return jsonError('The mentor payout could not be updated. Refresh and try again.', 409);
    }
    return NextResponse.json({ ok: true, payout: updated, amount, message: 'Mentor 15% share marked as paid in the Host Vault and Mentor Portal.' }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Host Art O Adda mentor payout update failed:', error?.message || error);
    return jsonError(error?.message || 'Could not mark the mentor share as paid.', 500);
  }
}
