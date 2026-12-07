import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { calculatePaintingDiscountedPrice, effectivePaintingDiscountSettings } from '@/lib/painting-commerce';

export const dynamic = 'force-dynamic';

/** Public price-only lookup for original paintings; private margins never leave the server. */
export async function GET(request) {
  try {
    const paintingId = String(new URL(request.url).searchParams.get('paintingId') || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) {
      return NextResponse.json({ error: 'A valid painting ID is required.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    const [{ data: painting, error: paintingError }, { data: global, error: globalError }, { data: artwork, error: artworkError }] = await Promise.all([
      supabase.from('paintings').select('id,artist_id,category,is_approved,price,host_profit_markup_pct').eq('id', paintingId).maybeSingle(),
      supabase.from('photography_global_settings').select('painting_discount_enabled,painting_discount_percent,painting_discount_starts_at,painting_discount_ends_at').eq('id', 1).maybeSingle(),
      supabase.from('painting_discount_settings').select('discount_enabled,discount_percent,discount_starts_at,discount_ends_at').eq('painting_id', paintingId).maybeSingle(),
    ]);
    if (paintingError) throw paintingError;
    if (globalError) throw globalError;
    if (artworkError) throw artworkError;
    if (!painting || painting.category === 'Photography' || !painting.is_approved) {
      return NextResponse.json({ error: 'This original painting is not available.' }, { status: 404 });
    }
    const { data: artist, error: artistError } = await supabase.from('artists')
      .select('id,commission_rate,is_founding_artist,creator_role')
      .eq('id', painting.artist_id)
      .maybeSingle();
    if (artistError) throw artistError;
    if (!artist || artist.creator_role === 'Photographer') {
      return NextResponse.json({ error: 'This artwork does not use painting retail pricing.' }, { status: 404 });
    }
    const commissionRate = Number(artist.commission_rate ?? (artist.is_founding_artist ? 0.20 : 0.25));
    const pricing = calculatePaintingDiscountedPrice(
      painting.price,
      commissionRate,
      effectivePaintingDiscountSettings(global || {}, artwork || {}),
      new Date(), painting.host_profit_markup_pct,
    );
    return NextResponse.json({
      original_price: pricing.original_price,
      collector_price: pricing.collector_price,
      discount_amount: pricing.discount_amount,
      discount_percent: pricing.discount_percent,
      discount_active: pricing.discount_active,
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Painting retail price calculation failed:', error?.message || error);
    return NextResponse.json({ error: 'Painting price is temporarily unavailable.' }, { status: 500 });
  }
}
