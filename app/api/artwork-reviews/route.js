import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { getUserFromRequest } from '@/lib/auth-server';
import { cleanText, enforceRateLimit } from '@/lib/request-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const artworkId = String(new URL(request.url).searchParams.get('artworkId') || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(artworkId)) return NextResponse.json({ error: 'A valid artwork is required.' }, { status: 400 });
    const supabase = requireServiceRole();
    const allReviews = [];
    for (let start = 0; ; start += 1000) {
      const { data, error } = await supabase.from('artwork_reviews')
        .select('id,artwork_id,display_name,rating,review,created_at')
        .eq('artwork_id', artworkId).order('created_at', { ascending: false }).range(start, start + 999);
      if (error) throw error;
      allReviews.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const average = allReviews.length ? allReviews.reduce((sum, row) => sum + Number(row.rating || 0), 0) / allReviews.length : 0;
    return NextResponse.json({ reviews: allReviews.slice(0, 100), average: Number(average.toFixed(2)), count: allReviews.length });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load collector reviews.' }, { status: 503 });
  }
}

export async function POST(request) {
  const rate = await enforceRateLimit(request, { scope: 'artwork-review-submit', limit: 6, windowSeconds: 3600 });
  if (!rate.allowed) return NextResponse.json({ error: 'Too many review submissions. Please try again later.' }, { status: rate.unavailable ? 503 : 429 });
  try {
    const user = await getUserFromRequest(request, { accountType: 'customer' });
    const body = await request.json();
    const artworkId = String(body.artwork_id || '').trim();
    const rating = Number(body.rating);
    const review = cleanText(body.review, 2000);
    if (!/^[0-9a-f-]{20,40}$/i.test(artworkId) || !Number.isInteger(rating) || rating < 1 || rating > 5 || review.length < 5) {
      return NextResponse.json({ error: 'Choose 1–5 stars and write a review of at least 5 characters.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    const [{ data: artwork, error: artworkError }, { data: profile }] = await Promise.all([
      supabase.from('paintings').select('id').eq('id', artworkId).maybeSingle(),
      supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    ]);
    if (artworkError) throw artworkError;
    if (!artwork) return NextResponse.json({ error: 'This artwork is no longer available for review.' }, { status: 404 });
    const displayName = cleanText(profile?.full_name || user.email?.split('@')[0] || 'Collector', 80) || 'Collector';
    const { data, error } = await supabase.from('artwork_reviews').upsert({
      artwork_id: artworkId,
      user_id: user.id,
      display_name: displayName,
      rating,
      review,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'artwork_id,user_id' }).select('id,artwork_id,display_name,rating,review,created_at').single();
    if (error) throw error;
    return NextResponse.json({ review: data, message: 'Thank you. Your collector review has been saved.' }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not submit your review.' }, { status: 400 });
  }
}
