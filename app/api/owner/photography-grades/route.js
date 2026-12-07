import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { sanitisePhotographyGradeConfig, validatePhotographyGradeConfig } from '@/lib/photography-grade-config';
import { defaultMasterGradationMatrix, defaultPhotographyFrameCatalogue, defaultPhotographyProfitEngine, sanitiseMasterGradationMatrix, sanitisePhotographyFrameCatalogue, sanitisePhotographyProfitEngine, validateMasterGradation } from '@/lib/photography-master-gradation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const [{ data: settings, error: settingsError }, { data: artworks, error: artworksError }] = await Promise.all([
      supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('paintings').select('id,title,artist_name,is_approved').eq('category', 'Photography').eq('is_approved', true).order('title'),
    ]);
    if (settingsError) throw settingsError;
    if (artworksError) throw artworksError;
    const config = sanitisePhotographyGradeConfig(settings?.photography_grade_config);
    const artworkSettings = new Map();
    const ids = (artworks || []).map((row) => row.id);
    if (ids.length) {
      const { data, error } = await supabase.from('photography_artwork_settings').select('painting_id,grade_config_overrides').in('painting_id', ids);
      if (error) throw error;
      for (const row of data || []) artworkSettings.set(String(row.painting_id), row.grade_config_overrides || {});
    }
    return NextResponse.json({
      config,
      masterMatrix: sanitiseMasterGradationMatrix(settings?.photography_master_gradation_matrix),
      profitEngine: sanitisePhotographyProfitEngine(settings?.photography_profit_engine),
      frameCatalogue: sanitisePhotographyFrameCatalogue(settings?.photography_frame_catalogue),
      locked: Boolean(settings?.photography_grade_config_locked),
      grade5Unlocked: Boolean(settings?.grade_5_unlocked),
      artworks: (artworks || []).map((row) => ({ ...row, grade_config_overrides: artworkSettings.get(String(row.id)) || {} })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load the photography grades controller.' }, { status: 500 });
  }
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const supabase = requireServiceRole();
    if (body.action === 'save_master_matrix') {
      const validated = validateMasterGradation(body.masterMatrix, body.profitEngine);
      const frameCatalogue = sanitisePhotographyFrameCatalogue(body.frameCatalogue);
      const { error } = await supabase.from('photography_global_settings').upsert({
        id: 1,
        photography_master_gradation_matrix: validated.matrix,
        photography_profit_engine: validated.profit,
        photography_frame_catalogue: frameCatalogue,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'id' });
      if (error) throw error;
      return NextResponse.json({ ok: true, masterMatrix: validated.matrix, profitEngine: validated.profit, frameCatalogue, message: 'Master gradation matrix, Host profit engine and frame catalogues saved and locked.' });
    }
    if (body.action === 'artwork_override') {
      const paintingId = String(body.paintingId || '').trim();
      if (!/^[0-9a-f-]{20,40}$/i.test(paintingId)) return NextResponse.json({ error: 'Choose a valid photograph.' }, { status: 400 });
      const overrides = body.overrides && typeof body.overrides === 'object' && !Array.isArray(body.overrides) ? body.overrides : {};
      const clean = {};
      for (const [gradeKey, entry] of Object.entries(overrides)) {
        const grade = Number(gradeKey);
        if (!Number.isInteger(grade) || grade < 1 || grade > 5) continue;
        const sizes = {};
        for (const [sizeKey, raw] of Object.entries(entry?.sizes || {})) {
          if (!/^(8x12|12x18|16x24|20x30|24x36|30x40|36x48|smaller|large)$/.test(sizeKey)) continue;
          if (raw === '' || raw === null || raw === undefined) continue;
          const price = Number(raw);
          if (!Number.isFinite(price) || price <= 0 || price > 100000000) return NextResponse.json({ error: `Enter a valid retail price for Grade ${grade} · ${sizeKey}.` }, { status: 400 });
          sizes[sizeKey] = Math.round(price * 100) / 100;
        }
        if (Object.keys(sizes).length) clean[String(grade)] = { sizes };
      }
      const { error } = await supabase.from('photography_artwork_settings').upsert({ painting_id: paintingId, grade_config_overrides: clean, updated_at: new Date().toISOString() }, { onConflict: 'painting_id' });
      if (error) throw error;
      return NextResponse.json({ ok: true, overrides: clean, message: 'This photograph’s private rate overrides have been saved.' });
    }

    const config = validatePhotographyGradeConfig(body.config);
    const grade5Unlocked = Boolean(body.grade5Unlocked);
    const grade5 = config.grades.find((row) => row.grade === 5);
    if (grade5Unlocked && (!grade5?.active || !grade5.sizes.every((row) => Number(row.retail_price) > 0))) {
      return NextResponse.json({ error: 'Enable Grade V and configure both Sovereign size rates before unlocking it.' }, { status: 400 });
    }
    const { error } = await supabase.from('photography_global_settings').upsert({
      id: 1,
      photography_grade_config: config,
      photography_grade_config_locked: true,
      grade_5_unlocked: grade5Unlocked,
      grade_5_prices_published: grade5Unlocked,
      grade_5_small_retail_price: grade5.sizes.find((row) => row.key === 'smaller')?.retail_price,
      grade_5_large_retail_price: grade5.sizes.find((row) => row.key === 'large')?.retail_price,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });
    if (error) throw error;
    return NextResponse.json({ ok: true, config, locked: true, grade5Unlocked, message: 'Photography grades saved and locked. The public rate card is updated.' });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not save the photography grades configuration.' }, { status: 400 });
  }
}
