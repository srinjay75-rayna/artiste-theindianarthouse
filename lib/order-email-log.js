import 'server-only';

/*
 * Remembers every sale email so each one is sent once, and a failed one is
 * tried again later. If schema-v62-order-email-log.sql has not been run, emails
 * still go out; only the memory of them is missing.
 */

const TABLE = 'order_email_log';
const STALE_AFTER = 10 * 60 * 1000;
export const MAX_EMAIL_ATTEMPTS = 8;

const missing = (error) => /42P01|PGRST205/.test(String(error?.code || '')) || /order_email_log.*(does not exist|schema cache)|could not find the table/i.test(String(error?.message || ''));

/** Records that these emails are owed before any slow work begins. */
export async function planOrderEmails(supabase, orderId, plans) {
  const rows = plans.filter((plan) => plan.recipientKey).map((plan) => ({ order_id: orderId, email_kind: plan.kind, recipient_key: String(plan.recipientKey) }));
  if (!rows.length) return true;
  const { error } = await supabase.from(TABLE).upsert(rows, { onConflict: 'order_id,email_kind,recipient_key', ignoreDuplicates: true });
  if (!error) return true;
  if (!missing(error)) console.error('Order email log could not be written:', error.message);
  return false;
}

/**
 * Runs `send` only when this email has not already been sent.
 * Returns { sent, alreadySent, tracked, ... }.
 */
export async function sendOrderEmailOnce(supabase, { orderId, kind, recipientKey, untrackedAllowed = true }, send) {
  const tracked = await planOrderEmails(supabase, orderId, [{ kind, recipientKey }]);
  if (!tracked) {
    if (!untrackedAllowed) return { sent: false, tracked: false, alreadySent: true };
    return { tracked: false, ...(await send()) };
  }
  const mine = (query) => query.eq('order_id', orderId).eq('email_kind', kind).eq('recipient_key', String(recipientKey));
  const { data: row, error: readError } = await mine(supabase.from(TABLE).select('id,status,attempts,claimed_at,sent_at')).maybeSingle();
  if (readError) throw readError;
  const busy = row?.status === 'sending' && Date.now() - new Date(row.claimed_at || 0).getTime() < STALE_AFTER;
  if (!row || row.sent_at || busy) return { sent: false, alreadySent: true, tracked: true };

  // Compare-and-set on the attempt number: the webhook and the browser cannot both win.
  const attempts = Number(row.attempts || 0);
  const { data: claim, error: claimError } = await supabase.from(TABLE)
    .update({ status: 'sending', attempts: attempts + 1, claimed_at: new Date().toISOString() })
    .eq('id', row.id).eq('attempts', attempts).is('sent_at', null).select('id').maybeSingle();
  if (claimError) throw claimError;
  if (!claim) return { sent: false, alreadySent: true, tracked: true };

  const finish = async (patch) => {
    const { error } = await supabase.from(TABLE).update(patch).eq('id', row.id);
    if (error) console.error('Order email status could not be saved:', error.message);
  };
  try {
    const result = await send();
    await finish(result?.sent
      ? { status: 'sent', sent_at: new Date().toISOString(), last_error: '' }
      : { status: 'failed', last_error: String(result?.reason || 'Not sent').slice(0, 900) });
    return { tracked: true, ...result };
  } catch (error) {
    await finish({ status: 'failed', last_error: String(error?.message || error).slice(0, 900) });
    throw error;
  }
}
