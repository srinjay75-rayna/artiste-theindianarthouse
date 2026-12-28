import { headers } from 'next/headers';
import { requireServiceRole } from '@/lib/supabase';
import { enforceRateLimit } from '@/lib/request-guard';

export const metadata = { title: 'Verify an archive serial ? Artiste?', robots: { index: false } };

async function lookup(serial) {
  if (!/^[A-Z0-9][A-Z0-9._/-]{3,95}$/.test(serial)) return { message: 'Check the serial printed on your certificate.' };
  try {
    const rate = await enforceRateLimit({ headers: await headers() }, { scope: 'verify-certificate', limit: 12, windowSeconds: 60 });
    if (rate.unavailable) throw new Error();
    if (!rate.allowed) return { message: 'Please wait a minute before checking again.' };
    const db = requireServiceRole();
    const { data, error } = await db.from('certificates')
      .select('order_id,issued_at')
      .eq('serial_no', serial).limit(2);
    if (error || data.length > 1) throw new Error();
    if (data[0]?.issued_at) {
      const order = await db.from('orders').select('status,is_test_order').eq('id', data[0].order_id).maybeSingle();
      if (order.error) throw order.error;
      if (order.data?.is_test_order !== true && order.data?.status?.toLowerCase() === 'paid') return { verified: true };
    }
    return { message: 'No active certificate found. Check the serial or contact the studio.' };
  } catch {
    return { message: 'The archive is temporarily unavailable. Please try again later.' };
  }
}

export default async function Verify({ searchParams }) {
  const input = (await searchParams).serial;
  const serial = typeof input === 'string' ? input.trim().toUpperCase() : '';
  const { verified, message } = serial ? await lookup(serial) : {};
  return <main className="paper-grain min-h-screen px-5 py-16">
    <section className="mx-auto max-w-xl rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-7 sm:p-12">
      <a href="/" className="eyebrow">Artiste? ? The Indian Art House</a>
      <h1 className="my-6 font-display text-5xl">Certificate archive</h1>
      <form action="/verify">
        <label className="label">Archive serial<input name="serial" className="field mt-2" defaultValue={serial} required maxLength={96} /></label>
        <button className="btn-primary my-5">Verify serial</button>
      </form>
      {message && <p role="status">{message}</p>}
      {verified && <article className="mt-5 rounded-xl border border-green-800 p-4" role="status">
        <p className="eyebrow">Archive match</p>
        <p className="mt-2">This serial matches an active certificate.</p>
      </article>}
      <p className="mt-5 text-sm text-muted">The public archive confirms certificate status. For ownership or physical artwork verification, contact the studio.</p>
    </section>
  </main>;
}
