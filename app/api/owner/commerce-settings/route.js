import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { calculatePhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { effectiveDiscountSettings, effectiveHostProfitOverrides, isDiscountCurrentlyActive } from '@/lib/photography-commerce';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const settingFields = [1, 2, 3, 4, 5].map((grade) => `host_profit_grade_${grade}`);

function parseNullableDate(value, label) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label} must be a valid date and time.`);
  return date.toISOString();
}

function addCommonCommerceFields(patch, body, prefix = '') {
  const percentKey = `${prefix}discount_percent`;
  const enabledKey = `${prefix}discount_enabled`;
  const startsKey = `${prefix}discount_starts_at`;
  const endsKey = `${prefix}discount_ends_at`;
  if (body.discount_percent !== undefined) {
    const percent = Number(body.discount_percent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('Discount percentage must be between 0 and 100.');
    patch[percentKey] = percent;
  }
  if (body.discount_enabled !== undefined) {
    if (typeof body.discount_enabled !== 'boolean') throw new Error('Choose whether the Collector Privilege Discount is ON or OFF.');
    patch[enabledKey] = body.discount_enabled;
  }
  if (body.discount_starts_at !== undefined) patch[startsKey] = parseNullableDate(body.discount_starts_at, 'Discount start date');
  if (body.discount_ends_at !== undefined) patch[endsKey] = parseNullableDate(body.discount_ends_at, 'Discount end date');
  for (let grade = 1; grade <= 5; grade += 1) {
    const key = `host_profit_grade_${grade}`;
    if (body[key] === undefined) continue;
    if (body[key] === null || body[key] === '') {
      patch[key] = null;
      continue;
    }
    const amount = Number(body[key]);
    if (!Number.isFinite(amount) || amount < 0 || amount > 10000000) throw new Error(`Grade ${grade} Host Profit must be a non-negative amount.`);
    patch[key] = money(amount);
  }
}

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const [globalResult, paintingsResult, artistsResult, settingsResult] = await Promise.all([
      supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('paintings').select('id,title,artist_id,category,is_approved').eq('category', 'Photography').order('created_at', { ascending: false }),
      supabase.from('artists').select('id,artist_name,creator_role,experience_years_15_plus,grade_1_artist_fee').eq('creator_role', 'Photographer'),
      supabase.from('photography_artwork_settings').select('*'),
    ]);
    if (globalResult.error) throw globalResult.error;
    if (paintingsResult.error) throw paintingsResult.error;
    if (artistsResult.error) throw artistsResult.error;
    if (settingsResult.error) throw settingsResult.error;

    const artistMap = new Map((artistsResult.data || []).map((artist) => [String(artist.id), artist]));
    const settingsMap = new Map((settingsResult.data || []).map((row) => [String(row.painting_id), row]));
    const global = globalResult.data || {};
    const toHostRows = (pricing) => pricing.map((row) => ({
      grade: row.grade,
      fixed_lab_cost: money(row.lab_cost),
      artist_payout_locked: money(row.artist_payout),
      host_profit: money(row.host_profit_before_discount),
      host_profit_after_discount: money(row.host_profit),
      retail_price: money(row.collector_price),
      original_retail_price: money(row.original_collector_price),
      discount_amount: money(row.discount_amount),
      lab_cost_is_estimate: false,
    }));
    const globalDiscount = effectiveDiscountSettings({ global, artwork: {} });
    const globalGrades = toHostRows(calculatePhotographyPricing(1000, {
      hostProfitOverrides: effectiveHostProfitOverrides({ global, artwork: {} }),
      discountPercent: isDiscountCurrentlyActive(globalDiscount) ? globalDiscount.percent : 0,
    }));
    const artworks = (paintingsResult.data || []).map((painting) => {
      const artist = artistMap.get(String(painting.artist_id));
      const artworkSettings = settingsMap.get(String(painting.id)) || {};
      let grades = [];
      let globalGrades = [];
      if (artist) {
        const fee = validateGradeOneArtistFee(
          artist.grade_1_artist_fee ?? 1000,
          Boolean(artist.experience_years_15_plus),
        );
        const artworkSettingsBundle = { global, artwork: artworkSettings };
        const artworkDiscount = effectiveDiscountSettings(artworkSettingsBundle);
        const pricing = calculatePhotographyPricing(fee, {
          hostProfitOverrides: effectiveHostProfitOverrides(artworkSettingsBundle),
          discountPercent: isDiscountCurrentlyActive(artworkDiscount) ? artworkDiscount.percent : 0,
        });
        const globalPricing = calculatePhotographyPricing(fee, {
          hostProfitOverrides: effectiveHostProfitOverrides({ global, artwork: {} }),
          discountPercent: isDiscountCurrentlyActive(globalDiscount) ? globalDiscount.percent : 0,
        });
        grades = toHostRows(pricing);
        globalGrades = toHostRows(globalPricing);
      }
      return {
        id: painting.id,
        title: painting.title,
        artist_name: artist?.artist_name || 'Photographer',
        is_approved: Boolean(painting.is_approved),
        settings: artworkSettings,
        grades,
        global_grades: globalGrades,
      };
    });
    return NextResponse.json({ global, global_grades: globalGrades, artworks }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Owner commerce settings load failed:', error.message);
    return NextResponse.json({ error: error.message || 'Could not load private commerce settings.' }, { status: 500 });
  }
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const body = await request.json();
    const supabase = requireServiceRole();
    const scope = body.scope === 'global' ? 'global' : 'artwork';
    const patch = { updated_at: new Date().toISOString() };
    addCommonCommerceFields(patch, body);

    if (scope === 'global') {
      patch.id = 1;
      for (const [key, max] of [['honeycomb_partner_email', 254], ['honeycomb_hub_warehouse_address', 1000], ['honeycomb_hub_pincode', 6]]) {
        if (body[key] === undefined) continue;
        const value = String(body[key] || '').trim();
        if (value.length > max) throw new Error(`${key.replaceAll('_', ' ')} is too long.`);
        if (key === 'honeycomb_partner_email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error('Enter a valid Honeycomb Partner Email.');
        if (key === 'honeycomb_hub_pincode' && value && !/^\d{6}$/.test(value)) throw new Error('Honeycomb Hub Pincode must contain six digits.');
        patch[key] = value;
      }
      if (body.occasion_banner_message !== undefined) {
        const message = String(body.occasion_banner_message || '').trim();
        if (message.length > 220) throw new Error('Occasion banner message must be 220 characters or fewer.');
        patch.occasion_banner_message = message;
      }
      if (body.occasion_banner_enabled !== undefined) {
        if (typeof body.occasion_banner_enabled !== 'boolean') throw new Error('Choose whether the Occasion Privilege Banner is ON or OFF.');
        patch.occasion_banner_enabled = body.occasion_banner_enabled;
      }
      if (body.occasion_banner_starts_at !== undefined) patch.occasion_banner_starts_at = parseNullableDate(body.occasion_banner_starts_at, 'Banner start date');
      if (body.occasion_banner_ends_at !== undefined) patch.occasion_banner_ends_at = parseNullableDate(body.occasion_banner_ends_at, 'Banner end date');
      const { error } = await supabase.from('photography_global_settings').upsert(patch, { onConflict: 'id' });
      if (error) throw error;
      return NextResponse.json({ ok: true, message: 'Global collector privileges saved.' });
    }

    const paintingId = String(body.painting_id || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) return NextResponse.json({ error: 'Choose a valid photography artwork.' }, { status: 400 });
    patch.painting_id = paintingId;
    if (body.edition_release_mode_v23 !== undefined) {
      if (!['all', 'grade_3_only', 'collector_sovereign', 'sovereign_single'].includes(body.edition_release_mode_v23)) throw new Error('Choose a valid Version 23 edition release mode.');
      patch.edition_release_mode_v23 = body.edition_release_mode_v23;
    }
    if (body.edition_release_note_v23 !== undefined) patch.edition_release_note_v23 = String(body.edition_release_note_v23 || '').trim().slice(0, 500);
    const { error } = await supabase.from('photography_artwork_settings').upsert(patch, { onConflict: 'painting_id' });
    if (error) throw error;
    return NextResponse.json({ ok: true, message: 'Artwork collector settings saved.' });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not save commerce settings.' }, { status: 400 });
  }
}
