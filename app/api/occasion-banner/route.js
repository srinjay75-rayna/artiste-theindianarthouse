import { NextResponse } from 'next/server';
import { requireServiceRole } from '@/lib/supabase';
import { effectiveDiscountSettings, isDiscountCurrentlyActive } from '@/lib/photography-commerce';
import { effectivePaintingDiscountSettings } from '@/lib/painting-commerce';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const supabase = requireServiceRole();
    const [globalResult, photoSettingsResult, paintingSettingsResult] = await Promise.all([
      supabase.from('photography_global_settings').select('occasion_banner_message,occasion_banner_starts_at,occasion_banner_ends_at,occasion_banner_enabled,discount_enabled,discount_percent,discount_starts_at,discount_ends_at,painting_discount_enabled,painting_discount_percent,painting_discount_starts_at,painting_discount_ends_at').eq('id', 1).maybeSingle(),
      supabase.from('photography_artwork_settings').select('discount_enabled,discount_percent,discount_starts_at,discount_ends_at'),
      supabase.from('painting_discount_settings').select('discount_enabled,discount_percent,discount_starts_at,discount_ends_at'),
    ]);
    if (globalResult.error) throw globalResult.error;
    if (photoSettingsResult.error) throw photoSettingsResult.error;
    if (paintingSettingsResult.error) throw paintingSettingsResult.error;
    const settings = globalResult.data || {};
    if (!settings.occasion_banner_enabled || !String(settings.occasion_banner_message || '').trim()) {
      return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
    }
    const now = Date.now();
    const start = settings.occasion_banner_starts_at ? new Date(settings.occasion_banner_starts_at).getTime() : null;
    const end = settings.occasion_banner_ends_at ? new Date(settings.occasion_banner_ends_at).getTime() : null;
    if ((start !== null && (!Number.isFinite(start) || now < start)) || (end !== null && (!Number.isFinite(end) || now > end))) {
      return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
    }

    const categories = new Set();
    const globalPhotoDiscount = effectiveDiscountSettings({ global: settings, artwork: {} });
    if (isDiscountCurrentlyActive(globalPhotoDiscount)) categories.add('Fine-Art Photography');
    const globalPaintingDiscount = effectivePaintingDiscountSettings(settings, {});
    if (isDiscountCurrentlyActive(globalPaintingDiscount)) categories.add('Original Paintings');
    for (const artwork of photoSettingsResult.data || []) {
      if (isDiscountCurrentlyActive(effectiveDiscountSettings({ global: settings, artwork }))) {
        categories.add('Fine-Art Photography');
        break;
      }
    }
    for (const artwork of paintingSettingsResult.data || []) {
      if (isDiscountCurrentlyActive(effectivePaintingDiscountSettings({}, artwork))) {
        categories.add('Original Paintings');
        break;
      }
    }
    if (!categories.size) return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });

    return NextResponse.json({
      active: true,
      message: String(settings.occasion_banner_message).slice(0, 220),
      applicable_categories: [...categories],
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  } catch (error) {
    console.error('Occasion banner settings unavailable:', error.message);
    return NextResponse.json({ active: false }, { headers: { 'Cache-Control': 'no-store, max-age=0' } });
  }
}
