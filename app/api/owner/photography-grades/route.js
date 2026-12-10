import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { sanitisePhotographyGradeConfig, validatePhotographyGradeConfig } from '@/lib/photography-grade-config';
import { defaultMasterGradationMatrix, defaultPhotographyFrameCatalogue, defaultPhotographyProfitEngine, sanitiseMasterGradationMatrix, sanitisePhotographyFrameCatalogue, sanitisePhotographyProfitEngine, validateMasterGradation } from '@/lib/photography-master-gradation';
import { effectiveDiscountSettings, isDiscountCurrentlyActive } from '@/lib/photography-commerce';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Host authentication required.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const [{ data: settings, error: settingsError }, { data: artworks, error: artworksError }] = await Promise.all([
      supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('paintings').select('id,title,artist_id,artist_name,is_approved,host_profit_markup_pct').eq('category', 'Photography').order('title'),
    ]);
    if (settingsError) throw settingsError;
    if (artworksError) throw artworksError;
    const artistIds = [...new Set((artworks || []).map((row) => row.artist_id).filter(Boolean))];
    const { data: artistRows, error: artistError } = artistIds.length
      ? await supabase.from('artists').select('id,grade_1_artist_fee,experience_years_15_plus,creator_role').in('id', artistIds)
      : { data: [], error: null };
    if (artistError) throw artistError;
    const artistsById = new Map((artistRows || []).map((row) => [String(row.id), row]));
    const config = sanitisePhotographyGradeConfig(settings?.photography_grade_config);
    const masterMatrix = sanitiseMasterGradationMatrix(settings?.photography_master_gradation_matrix);
    const profitEngine = sanitisePhotographyProfitEngine(settings?.photography_profit_engine);
    const artworkSettings = new Map();
    const ids = (artworks || []).map((row) => row.id);
    if (ids.length) {
      const { data, error } = await supabase.from('photography_artwork_settings').select('painting_id,grade_config_overrides,discount_enabled,discount_percent,discount_starts_at,discount_ends_at').in('painting_id', ids);
      if (error) throw error;
      for (const row of data || []) artworkSettings.set(String(row.painting_id), row);
    }
    return NextResponse.json({
      config,
      masterMatrix,
      profitEngine,
      frameCatalogue: sanitisePhotographyFrameCatalogue(settings?.photography_frame_catalogue),
      locked: Boolean(settings?.photography_grade_config_locked),
      grade5Unlocked: Boolean(settings?.grade_5_unlocked),
      artworks: (artworks || []).map((row) => {
        const artist = artistsById.get(String(row.artist_id)) || {};
        const savedArtworkSettings = artworkSettings.get(String(row.id)) || {};
        const discount = effectiveDiscountSettings({ global: settings || {}, artwork: savedArtworkSettings });
        return {
          ...row,
          creator_role: artist.creator_role || 'Photographer',
          artist_base_fee: Number(artist.grade_1_artist_fee || 1000),
          experience_years_15_plus: Boolean(artist.experience_years_15_plus),
          grade_config_overrides: savedArtworkSettings.grade_config_overrides || {},
          active_discount_percent: isDiscountCurrentlyActive(discount) ? Number(discount.percent || 0) : 0,
        };
      }),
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
    if (body.action === 'save_grade' || body.action === 'save_frame' || body.action === 'save_frame_catalogue' || body.action === 'save_vendor_costs') {
      const { data: current, error: currentError } = await supabase.from('photography_global_settings').select('photography_master_gradation_matrix,photography_profit_engine,photography_frame_catalogue').eq('id', 1).maybeSingle();
      if (currentError) throw currentError;
      const matrix = sanitiseMasterGradationMatrix(current?.photography_master_gradation_matrix);
      const profit = sanitisePhotographyProfitEngine(current?.photography_profit_engine);
      const frames = sanitisePhotographyFrameCatalogue(current?.photography_frame_catalogue);
      const updatedAt = new Date().toISOString();
      if (body.action === 'save_grade') {
        const key = String(body.key || '');
        if (!['grade_1','grade_2','grade_2_canvas','grade_3','grade_4'].includes(key)) throw new Error('Choose a valid photography grade.');
        const markup = Number(body.markupPercent);
        if (!Number.isFinite(markup) || markup < 0 || markup > 300) throw new Error('Host Profit Markup must be between 0% and 300%.');
        if (typeof body.active !== 'boolean') throw new Error('Choose whether this grade is active.');
        profit.markups[key] = markup;
        const nextMatrix = matrix.map((row) => row.key === key ? { ...row, active: body.active, grade_locked: true } : row);
        const { error } = await supabase.from('photography_global_settings').update({ photography_master_gradation_matrix: nextMatrix, photography_profit_engine: profit, updated_at: updatedAt }).eq('id', 1);
        if (error) throw error;
        return NextResponse.json({ ok: true, key, markupPercent: markup, active: body.active, profitEngine: profit, masterMatrix: nextMatrix, message: `${key.replaceAll('_',' ').toUpperCase()} saved and locked. Storefront pricing has been recalculated.` });
      }
      if (body.action === 'save_frame' || body.action === 'save_frame_catalogue') {
        const category = String(body.category || '');
        if (!['standard','floating_canvas'].includes(category)) throw new Error('Choose a valid frame catalogue.');
        if (body.action === 'save_frame') {
          const id = String(body.frame?.id || '');
          const name = String(body.frame?.name || '').trim();
          const imageUrl = String(body.frame?.image_url || '').trim();
          if (!/^[a-z0-9_-]{1,60}$/i.test(id) || !name || name.length > 100) throw new Error('Enter a valid frame title.');
          if (imageUrl && (!/^https:\/\//i.test(imageUrl) || imageUrl.length > 2000)) throw new Error('Upload a valid HTTPS frame reference photo.');
          if (typeof body.frame?.active !== 'boolean') throw new Error('Choose whether this frame finish is active.');
          const existingIndex = frames[category].findIndex((row) => row.id === id);
          if (existingIndex >= 0) {
            frames[category] = frames[category].map((row) => row.id === id ? { ...row, name, image_url: imageUrl, active: body.frame.active, color: '', category } : row);
          } else {
            if (frames[category].length >= 30) throw new Error('This frame catalogue has reached its 30-option limit.');
            frames[category] = [...frames[category], { id, name, image_url: imageUrl, active: body.frame.active, color: '', category }];
          }
        } else {
          if (!Array.isArray(body.frames) || body.frames.length > 30) throw new Error('The frame catalogue payload is invalid.');
          const next = sanitisePhotographyFrameCatalogue({ ...frames, [category]: body.frames });
          frames[category] = next[category];
        }
        const { error } = await supabase.from('photography_global_settings').update({ photography_frame_catalogue: frames, updated_at: updatedAt }).eq('id', 1);
        if (error) throw error;
        return NextResponse.json({ ok: true, frameCatalogue: frames, message: `${category === 'standard' ? 'All-Grades Standard Framing Catalogue' : 'Grade II Canvas Floating Frame Catalogue'} saved and locked.` });
      }
      if (body.action === 'save_vendor_costs') {
        const incoming = Array.isArray(body.masterMatrix) ? body.masterMatrix : [];
        if (incoming.length !== matrix.length) throw new Error('The CSV must contain all five substrates.');
        const baseFormats = ['only_print','print_1_frame','margin_2_frame','gallery_wrap'];
        for (const currentGrade of matrix) {
          const importedGrade = incoming.find((row) => row.key === currentGrade.key);
          if (!importedGrade) throw new Error(`The CSV is missing ${currentGrade.label}.`);
          for (const currentSize of currentGrade.sizes) {
            const importedSize = (importedGrade.sizes || []).find((row) => row.key === currentSize.key);
            if (!importedSize) throw new Error(`The CSV is missing ${currentGrade.label} · ${currentSize.label}.`);
            const formats = currentGrade.key === 'grade_2_canvas' ? [...baseFormats, 'gallery_wrap_floating_frame'] : baseFormats;
            for (const format of formats) {
              if (format === 'gallery_wrap_floating_frame' && !Object.hasOwn(importedSize.costs || {}, format)) continue;
              const raw = importedSize.costs?.[format];
              const value = raw === null || raw === '' || raw === undefined ? null : Number(raw);
              if (value !== null && (!Number.isFinite(value) || value < 0 || value > 10000000)) throw new Error(`Invalid vendor cost for ${currentGrade.label} · ${currentSize.label} · ${format}.`);
              currentSize.costs[format] = value;
            }
          }
        }
        const { error } = await supabase.from('photography_global_settings').update({ photography_master_gradation_matrix: matrix, updated_at: updatedAt }).eq('id', 1);
        if (error) throw error;
        return NextResponse.json({ ok: true, masterMatrix: matrix, message: 'Photo Stop vendor costs imported and saved. Retail pricing has been recalculated.' });
      }
    }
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
