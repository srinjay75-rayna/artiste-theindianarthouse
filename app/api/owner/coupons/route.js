import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try { const { data, error } = await requireServiceRole().from('host_coupon_codes').select('*').order('created_at', { ascending: false }); if (error) throw error; return NextResponse.json({ coupons: data || [] }, { headers: { 'Cache-Control': 'no-store' } }); }
  catch (error) { return NextResponse.json({ error: error.message || 'Could not load coupon codes.' }, { status: 500 }); }
}
export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const body = await request.json(); const supabase = requireServiceRole();
    if (body.action === 'delete') { const id = String(body.id || ''); if (!/^[0-9a-f-]{20,40}$/i.test(id)) throw new Error('Choose a valid coupon.'); const { error } = await supabase.from('host_coupon_codes').delete().eq('id', id); if (error) throw error; return NextResponse.json({ ok: true }); }
    const id = String(body.id || '').trim(); const code = String(body.code || '').trim().toUpperCase(); const percent = Number(body.discount_percent);
    const category = ['all','Photography','Painting'].includes(body.category) ? body.category : 'all'; const artworkIds = Array.isArray(body.artwork_ids) ? [...new Set(body.artwork_ids.map(String))] : [];
    if (!/^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(code)) throw new Error('Coupon code must be 3–24 characters using letters, numbers, hyphens or underscores.');
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) throw new Error('Enter a discount between 0.01% and 100%.');
    if (body.enabled !== true && body.enabled !== false) throw new Error('Choose whether this coupon is ON or OFF.');
    const startsAt = body.starts_at ? new Date(body.starts_at).toISOString() : null; const endsAt = body.ends_at ? new Date(body.ends_at).toISOString() : null;
    if (startsAt && endsAt && new Date(endsAt) < new Date(startsAt)) throw new Error('Coupon end date must be on or after its start date.');
    if (artworkIds.length) { const { data, error } = await supabase.from('paintings').select('id,category').in('id', artworkIds); if (error) throw error; if ((data || []).length !== artworkIds.length) throw new Error('One or more selected artworks could not be verified.'); if (category !== 'all' && (data || []).some((row) => String(row.category || 'Painting') !== category)) throw new Error('Selected works must match the coupon category.'); }
    const row = { code, discount_percent: percent, category, artwork_ids: artworkIds, enabled: body.enabled, starts_at: startsAt, ends_at: endsAt, updated_at: new Date().toISOString() };
    const result = id ? await supabase.from('host_coupon_codes').update(row).eq('id', id).select('*').single() : await supabase.from('host_coupon_codes').insert(row).select('*').single();
    if (result.error) throw result.error; return NextResponse.json({ ok: true, coupon: result.data });
  } catch (error) { return NextResponse.json({ error: error.message || 'Could not save coupon code.' }, { status: 400 }); }
}
