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
      .select('order_id,artwork_title,artist_name,edition_number,edition_total,issued_at')
      .eq('serial_no', serial).limit(2);
    if (error || data.length > 1) throw new Error();
    if (data[0]?.issued_at) {
      const order = await db.from('orders').select('status,is_test_order').eq('id', data[0].order_id).maybeSingle();
      if (order.error) throw order.error;
      if (order.data?.is_test_order !== true && order.data?.status?.toLowerCase() === 'paid') return { record: data[0] };
    }
    return { message: 'No active certificate found. Check the serial or contact the studio.' };
  } catch {
    return { message: 'The archive is temporarily unavailable. Please try again later.' };
  }
}

export default async function Verify({ searchParams }) {
  const input = (await searchParams).serial;
  const serial = typeof input === 'string' ? input.trim().toUpperCase() : '';
  const { record, message } = serial ? await lookup(serial) : {};
  return <main className="paper-grain min-h-screen px-5 py-16">
    <section className="mx-auto max-w-xl rounded-3xl border border-[#D5C5AA] bg-[#F9F4EA] p-7 sm:p-12">
      <a href="/" className="eyebrow">Artiste? ? The Indian Art House</a>
      <h1 className="my-6 font-display text-5xl">Certificate archive</h1>
      <form action="/verify">
        <label className="label">Archive serial<input name="serial" className="field mt-2" defaultValue={serial} required maxLength={96} /></label>
        <button className="btn-primary my-5">Verify serial</button>
      </form>
      {message && <p role="status">{message}</p>}
      {record && <article className="seal-preview" role="status">
        <p className="eyebrow">Archive match ? {serial}</p>
        <h2 className="my-3 font-display text-3xl">{record.artwork_title}</h2>
        <p>{record.artist_name}</p>
        <p>{record.edition_total === 1 ? 'Unique original' : 'Edition ' + record.edition_number + ' of ' + record.edition_total}</p>
      </article>}
      <p className="mt-5 text-sm text-muted">Compare the archive details with your certificate. A serial match alone cannot confirm ownership or authenticate a physical work.</p>
    </section>
  </main>;
}
