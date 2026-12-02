import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { calculatePhotographyPricing, calculateSovereignPhotographyPricing, validateGradeOneArtistFee } from '@/lib/pricingEngine';
import { calculatePaintingDiscountedPrice, effectivePaintingDiscountSettings } from '@/lib/painting-commerce';
import { effectiveDiscountSettings, effectiveHostProfitOverrides, isDiscountCurrentlyActive } from '@/lib/photography-commerce';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const money = (value) => Math.round(Number(value || 0) * 100) / 100;
const settingFields = [1, 2, 3, 4, 5].map((grade) => `host_profit_grade_${grade}`);

function sovereignSummary(artist, size, global) {
  if (!artist) return null;
  try {
    const row = calculateSovereignPhotographyPricing(artist.grade_1_artist_fee ?? 1000, size, global);
    return row ? { retail_price: row.collector_price, vendor_cost: row.lab_cost, host_profit: row.host_profit } : null;
  } catch (error) {
    console.error('Host Sovereign grade preview unavailable:', error.message);
    return null;
  }
}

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
    const [globalResult, paintingsResult, artistsResult, settingsResult, paintingSettingsResult] = await Promise.all([
      supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('paintings').select('id,title,artist_id,category,is_approved,price').order('created_at', { ascending: false }),
      supabase.from('artists').select('id,artist_name,creator_role,experience_years_15_plus,grade_1_artist_fee,commission_rate,is_founding_artist'),
      supabase.from('photography_artwork_settings').select('*'),
      supabase.from('painting_discount_settings').select('*'),
    ]);
    if (globalResult.error) throw globalResult.error;
    if (paintingsResult.error) throw paintingsResult.error;
    if (artistsResult.error) throw artistsResult.error;
    if (settingsResult.error) throw settingsResult.error;
    if (paintingSettingsResult.error) throw paintingSettingsResult.error;

    const artistMap = new Map((artistsResult.data || []).map((artist) => [String(artist.id), artist]));
    const settingsMap = new Map((settingsResult.data || []).map((row) => [String(row.painting_id), row]));
    const paintingSettingsMap = new Map((paintingSettingsResult.data || []).map((row) => [String(row.painting_id), row]));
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
      const isPhotography = painting.category === 'Photography' || artist?.creator_role === 'Photographer';
      const artworkSettings = (isPhotography ? settingsMap : paintingSettingsMap).get(String(painting.id)) || {};
      let grades = [];
      let globalGrades = [];
      if (!isPhotography) {
        const pricing = artist && Number(painting.price) > 0 ? calculatePaintingDiscountedPrice(painting.price, Number(artist.commission_rate ?? (artist.is_founding_artist ? 0.20 : 0.25)), effectivePaintingDiscountSettings(global, artworkSettings)) : null;
        return { id: painting.id, title: painting.title, category: 'Painting', artist_name: artist?.artist_name || 'Painter', is_approved: Boolean(painting.is_approved), settings: artworkSettings, grades: [], global_grades: [], painting_pricing: pricing ? { original_price: pricing.original_price, retail_price: pricing.collector_price, artist_payout_locked: pricing.artist_payout, platform_margin: pricing.platform_fee, discount_amount: pricing.discount_amount } : null };
      }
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
        category: 'Photography',
        artist_name: artist?.artist_name || 'Photographer',
        is_approved: Boolean(painting.is_approved),
        settings: artworkSettings,
        grades,
        global_grades: globalGrades,
        grade_5: {
          smaller: sovereignSummary(artist, 'smaller', global),
          large: sovereignSummary(artist, 'large', global),
        },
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
      if (body.category === 'painting') {
        delete patch.discount_percent; delete patch.discount_enabled; delete patch.discount_starts_at; delete patch.discount_ends_at;
        for (let grade = 1; grade <= 5; grade += 1) delete patch[`host_profit_grade_${grade}`];
        if (body.discount_percent !== undefined) { const value = Number(body.discount_percent); if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('Discount percentage must be between 0 and 100.'); patch.painting_discount_percent = value; }
        if (body.discount_enabled !== undefined) { if (typeof body.discount_enabled !== 'boolean') throw new Error('Choose whether the painting discount is ON or OFF.'); patch.painting_discount_enabled = body.discount_enabled; }
        if (body.discount_starts_at !== undefined) patch.painting_discount_starts_at = parseNullableDate(body.discount_starts_at, 'Painting discount start date');
        if (body.discount_ends_at !== undefined) patch.painting_discount_ends_at = parseNullableDate(body.discount_ends_at, 'Painting discount end date');
        patch.painting_discount_saved_at = new Date().toISOString();
        const { error } = await supabase.from('photography_global_settings').upsert(patch, { onConflict: 'id' });
        if (error) throw error;
        return NextResponse.json({ ok: true, message: 'Painting discount settings saved successfully.', saved_at: patch.painting_discount_saved_at });
      }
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
      for (const key of ['grade_5_small_retail_price', 'grade_5_large_retail_price', 'grade_5_vendor_cost']) {
        if (body[key] === undefined) continue;
        if (body[key] === null || body[key] === '') { patch[key] = null; continue; }
        const value = Number(body[key]);
        if (!Number.isFinite(value) || value < 0 || value > 100000000) throw new Error(`${key.replaceAll('_', ' ')} must be a non-negative amount.`);
        patch[key] = money(value);
      }
      if (body.grade_5_material_note !== undefined) { const note = String(body.grade_5_material_note || '').trim(); if (note.length > 1200) throw new Error('Sovereign material note is too long.'); patch.grade_5_material_note = note; }
      if (body.grade_5_frame_finishes !== undefined) {
        if (!Array.isArray(body.grade_5_frame_finishes) || body.grade_5_frame_finishes.length > 8 || body.grade_5_frame_finishes.some((item) => !/^[a-z0-9_-]{1,60}$/i.test(String(item?.id || '')) || !String(item?.name || '').trim() || !/^#[0-9a-f]{6}$/i.test(String(item?.color || '')))) throw new Error('Provide up to eight valid Sovereign frame finishes.');
        patch.grade_5_frame_finishes = body.grade_5_frame_finishes.map((item) => ({ id: String(item.id), name: String(item.name).slice(0, 80), color: String(item.color), ...(item.innerLip && /^#[0-9a-f]{6}$/i.test(item.innerLip) ? { innerLip: item.innerLip } : {}) }));
      }
      const { error } = await supabase.from('photography_global_settings').upsert(patch, { onConflict: 'id' });
      if (error) throw error;
      return NextResponse.json({ ok: true, message: 'Global collector privileges saved.' });
    }

    const paintingId = String(body.painting_id || '').trim();
    if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) return NextResponse.json({ error: 'Choose a valid artwork.' }, { status: 400 });
    if (body.category === 'painting') {
      if (body.remove_discount_override === true) {
        const { error } = await supabase.from('painting_discount_settings').delete().eq('painting_id', paintingId);
        if (error) throw error;
        return NextResponse.json({ ok: true, message: 'Individual painting discount removed; the global default now applies.' });
      }
      const discountPatch = { painting_id: paintingId, updated_at: new Date().toISOString(), discount_saved_at: new Date().toISOString() };
      if (body.discount_percent !== undefined) { const value = Number(body.discount_percent); if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('Discount percentage must be between 0 and 100.'); discountPatch.discount_percent = value; }
      if (body.discount_enabled !== undefined) { if (typeof body.discount_enabled !== 'boolean') throw new Error('Choose whether the painting discount is ON or OFF.'); discountPatch.discount_enabled = body.discount_enabled; }
      if (body.discount_starts_at !== undefined) discountPatch.discount_starts_at = parseNullableDate(body.discount_starts_at, 'Painting discount start date');
      if (body.discount_ends_at !== undefined) discountPatch.discount_ends_at = parseNullableDate(body.discount_ends_at, 'Painting discount end date');
      const { error } = await supabase.from('painting_discount_settings').upsert(discountPatch, { onConflict: 'painting_id' });
      if (error) throw error;
      return NextResponse.json({ ok: true, message: 'Painting discount settings saved successfully.', saved_at: discountPatch.discount_saved_at });
    }
    patch.painting_id = paintingId;
    if (body.remove_discount_override === true) {
      patch.discount_enabled = null;
      patch.discount_percent = null;
      patch.discount_starts_at = null;
      patch.discount_ends_at = null;
      patch.discount_saved_at = new Date().toISOString();
    }
    if (body.edition_release_mode_v23 !== undefined) {
      if (!['all', 'grade_3_only', 'collector_sovereign', 'sovereign_single'].includes(body.edition_release_mode_v23)) throw new Error('Choose a valid Version 23 edition release mode.');
      patch.edition_release_mode_v23 = body.edition_release_mode_v23;
    }
    if (body.edition_release_note_v23 !== undefined) patch.edition_release_note_v23 = String(body.edition_release_note_v23 || '').trim().slice(0, 500);
    if (body.released_grade_numbers_v24 !== undefined) {
      if (!Array.isArray(body.released_grade_numbers_v24) || body.released_grade_numbers_v24.some((value) => !Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 5)) throw new Error('Select valid photography grades I–V.');
      patch.released_grade_numbers_v24 = [...new Set(body.released_grade_numbers_v24.map(Number))].sort((a,b) => a-b);
      patch.release_saved_at = new Date().toISOString();
    }
    if (body.edition_release_note_v24 !== undefined) patch.edition_release_note_v24 = String(body.edition_release_note_v24 || '').trim().slice(0, 500);
    const { error } = await supabase.from('photography_artwork_settings').upsert(patch, { onConflict: 'painting_id' });
    if (error) throw error;
    return NextResponse.json({ ok: true, message: 'Artwork collector settings saved.' });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not save commerce settings.' }, { status: 400 });
  }
}
