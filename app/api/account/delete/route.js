import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { cleanText } from '@/lib/request-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const accountType = body.account_type === 'artist' ? 'artist' : 'customer';
    const user = await getUserFromRequest(request, { accountType });
    const supabase = requireServiceRole();
    const feedback = cleanText(body.feedback, 1500);
    if (feedback) {
      const { error: feedbackError } = await supabase.from('account_deletion_feedback').insert({ user_id: user.id, account_type: accountType, feedback });
      if (feedbackError) console.warn('Account deletion feedback could not be recorded:', feedbackError.message);
    }

    let originalArtist = null;
    if (accountType === 'artist') {
      const role = user.user_metadata?.creator_role === 'Photographer' ? 'Photographer' : 'Painter';
      let { data, error } = await supabase.from('artists').select('id,is_suspended,is_approved,approved').eq('user_id', user.id).eq('creator_role', role).maybeSingle();
      if (!data && role === 'Painter' && !error) {
        const legacy = await supabase.from('artists').select('id,is_suspended,is_approved,approved').eq('user_id', user.id).is('creator_role', null).maybeSingle();
        data = legacy.data || null;
        error = legacy.error;
      }
      if (error) throw error;
      originalArtist = data;
      if (data) {
        const { error: suspendError } = await supabase.from('artists').update({ is_suspended: true, is_approved: false, approved: false, updated_at: new Date().toISOString() }).eq('id', data.id);
        if (suspendError) throw suspendError;
      }
    }

    // Supabase soft-deletion disables authentication while retaining the auth user
    // row referenced by historic orders, ledger entries and issued COA records.
    const { error: deleteError } = await supabase.auth.admin.deleteUser(user.id, true);
    if (deleteError) {
      if (originalArtist) await supabase.from('artists').update({ is_suspended: originalArtist.is_suspended, is_approved: originalArtist.is_approved, approved: originalArtist.approved, updated_at: new Date().toISOString() }).eq('id', originalArtist.id);
      throw deleteError;
    }
    return NextResponse.json({ ok: true, message: 'Your account has been deactivated. Existing order and Certificate of Authenticity records remain in the Artiste™ audit history.' });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not delete this account.' }, { status: 400 });
  }
}
