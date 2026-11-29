"use client";
import { useEffect, useState } from 'react';
import { portalFetch, getPortalSession, subscribePortalSession } from '@/lib/client-auth';

function Star({ filled, onClick, label, disabled = false }) {
  const star = <svg width="22" height="22" viewBox="0 0 24 24" fill={filled ? '#B88746' : 'none'} stroke="#B88746" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 2.75 5.58 6.16.9-4.45 4.33 1.05 6.13L12 17.05l-5.51 2.89 1.05-6.13L3.1 9.48l6.16-.9L12 3Z"/></svg>;
  return onClick ? <button type="button" disabled={disabled} onClick={onClick} aria-label={label} className="rounded-sm disabled:opacity-60">{star}</button> : <span className="inline-flex">{star}</span>;
}

export default function ArtworkReviews({ artworkId }) {
  const [session, setSession] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [average, setAverage] = useState(0);
  const [count, setCount] = useState(0);
  const [rating, setRating] = useState(5);
  const [review, setReview] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const response = await fetch(`/api/artwork-reviews?artworkId=${encodeURIComponent(artworkId)}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Reviews are unavailable.');
      setReviews(data.reviews || []); setAverage(Number(data.average || 0)); setCount(Number(data.count || 0));
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }

  useEffect(() => {
    const sync = () => setSession(getPortalSession('customer'));
    sync();
    const unsubscribe = subscribePortalSession(sync);
    return () => unsubscribe();
  }, []);
  useEffect(() => { load(); }, [artworkId]);

  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const response = await portalFetch('/api/artwork-reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artwork_id: artworkId, rating, review }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save review.');
      setNotice(data.message || 'Review saved.'); setReview(''); await load();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <section className="mt-7 border-t border-[#D9C6A6] pt-6" aria-label="Collector ratings and reviews">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="eyebrow">Collector Ratings &amp; Reviews</p><h3 className="mt-1 font-display text-2xl">Collector voices</h3></div><div className="text-right"><div className="flex items-center justify-end gap-1">{[1,2,3,4,5].map((n) => <Star key={n} filled={n <= Math.round(average)} />)}</div><p className="mt-1 text-[10px] text-muted">{count ? `${average.toFixed(1)} / 5 · ${count} review${count === 1 ? '' : 's'}` : 'No reviews yet'}</p></div></div>
    {session?.user?.id ? <form onSubmit={submit} className="mt-4 rounded-2xl border border-[#D9C6A6] bg-white/65 p-4"><p className="text-xs font-semibold">Share your collector review</p><div className="mt-2 flex items-center gap-1">{[1,2,3,4,5].map((n) => <Star key={n} filled={n <= rating} onClick={() => setRating(n)} label={`${n} star${n > 1 ? 's' : ''}`} disabled={busy}/>)}</div><label className="mt-3 block text-xs text-muted">Your review<textarea className="field mt-1 min-h-20 w-full" required minLength={5} maxLength={2000} value={review} onChange={(event) => setReview(event.target.value)} placeholder="What should another collector know about this work?"/></label><button type="submit" disabled={busy || review.trim().length < 5} aria-busy={busy} className="btn-primary mt-3">{busy ? <><span className="inline-spinner"/> Submitting…</> : 'Submit Review'}</button></form> : <p className="mt-4 rounded-xl bg-white/65 p-3 text-xs leading-5 text-muted">Sign in to your Customer account to leave a rating and written review. <a className="font-semibold text-clay underline" href="/account">Customer Sign In</a></p>}
    {notice && <p role="status" className="mt-3 text-xs text-green-800">{notice}</p>}{error && <p role="alert" className="mt-3 text-xs text-red-700">{error}</p>}
    <div className="mt-4 grid gap-3">{reviews.map((row) => <article key={row.id} className="rounded-xl border border-[#E4D7C7] bg-white/55 p-3"><div className="flex items-center justify-between gap-2"><b className="text-xs">{row.display_name || 'Collector'}</b><div className="flex">{[1,2,3,4,5].map((n) => <Star key={n} filled={n <= row.rating}/>)}</div></div><p className="mt-2 whitespace-pre-line text-xs leading-5 text-[#62574c]">{row.review}</p><p className="mt-2 text-[9px] text-muted">{new Date(row.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</p></article>)}{!loading && reviews.length === 0 && <p className="text-xs text-muted">Be the first collector to review this work.</p>}{loading && <p className="text-xs text-muted">Loading collector reviews…</p>}</div>
  </section>;
}
