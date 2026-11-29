import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { calculatePhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import {
  effectiveDiscountSettings,
  effectiveHostProfitOverrides,
  isDiscountCurrentlyActive,
  loadPhotographyCommerceSettings,
  publicReleaseSettings,
} from '@/lib/photography-commerce';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const paintingId = String(new URL(request.url).searchParams.get('paintingId') || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) {
      return NextResponse.json({ error: 'A valid photography artwork ID is required.' }, { status: 400 });
    }
    const supabase = requireServiceRole();
    const { data: painting, error } = await supabase.from('paintings')
      .select('id,artist_id,category,is_approved,artist_fee_grade_1,grade_1_artist_fee')
      .eq('id', paintingId)
      .eq('category', 'Photography')
      .eq('is_approved', true)
      .maybeSingle();
    if (error) throw error;
    if (!painting) return NextResponse.json({ error: 'This photography edition is not available.' }, { status: 404 });

    let experienceYears15Plus = false;
    let artist = null;
    if (painting.artist_id) {
      const { data, error: artistError } = await supabase.from('artists')
        .select('id,experience_years_15_plus,grade_1_artist_fee')
        .eq('id', painting.artist_id)
        .maybeSingle();
      if (artistError) throw artistError;
      artist = data || null;
      experienceYears15Plus = Boolean(artist?.experience_years_15_plus);
    }
    const fee = validateGradeOneArtistFee(
      artist?.grade_1_artist_fee ?? painting.grade_1_artist_fee ?? painting.artist_fee_grade_1 ?? 1000,
      experienceYears15Plus,
    );
    const commerce = await loadPhotographyCommerceSettings(supabase, paintingId);
    const discount = effectiveDiscountSettings(commerce);
    const discountActive = isDiscountCurrentlyActive(discount);
    const pricing = calculatePhotographyPricing(fee, {
      hostProfitOverrides: effectiveHostProfitOverrides(commerce),
      discountPercent: discountActive ? discount.percent : 0,
    });
    const release = publicReleaseSettings(commerce);
    const prices = pricing.map((row) => ({
      grade: row.grade,
      collector_price: row.collector_price,
      original_price: row.original_collector_price,
      discount_percent: discountActive ? row.discount_percent : 0,
      discount_active: discountActive && row.discount_amount > 0,
    }));
    return NextResponse.json({
      prices,
      discount_active: discountActive,
      discount_percent: discountActive ? discount.percent : 0,
      ...release,
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Photography price calculation failed:', error.message);
    return NextResponse.json({ error: 'Photography edition prices are temporarily unavailable.' }, { status: 500 });
  }
}
