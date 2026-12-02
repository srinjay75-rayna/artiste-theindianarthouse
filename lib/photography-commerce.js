import 'server-only';

/**
 * Load the private commerce settings used by server routes. This module must
 * never be imported by a Client Component or exposed directly to a browser.
 */
export async function loadPhotographyCommerceSettings(supabase, paintingId = null) {
  const [{ data: global, error: globalError }, artworkResult] = await Promise.all([
    supabase.from('photography_global_settings').select('*').eq('id', 1).maybeSingle(),
    paintingId
      ? supabase.from('photography_artwork_settings').select('*').eq('painting_id', paintingId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (globalError) throw globalError;
  if (artworkResult.error) throw artworkResult.error;
  return { global: global || {}, artwork: artworkResult.data || {} };
}

export function effectiveHostProfitOverrides(settings = {}) {
  const global = settings.global || {};
  const artwork = settings.artwork || {};
  const values = {};
  for (let grade = 1; grade <= 5; grade += 1) {
    const key = `host_profit_grade_${grade}`;
    const value = artwork[key] != null ? artwork[key] : global[key];
    if (value !== null && value !== undefined && value !== '') values[grade] = Number(value);
  }
  return values;
}

export function effectiveDiscountSettings(settings = {}) {
  const global = settings.global || {};
  const artwork = settings.artwork || {};
  const useArtworkDiscount = artwork.discount_enabled !== null && artwork.discount_enabled !== undefined;
  return {
    enabled: useArtworkDiscount ? Boolean(artwork.discount_enabled) : Boolean(global.discount_enabled),
    percent: Number(artwork.discount_percent ?? global.discount_percent ?? 0),
    starts_at: artwork.discount_starts_at ?? global.discount_starts_at ?? null,
    ends_at: artwork.discount_ends_at ?? global.discount_ends_at ?? null,
  };
}

export function isDiscountCurrentlyActive(discount, now = new Date()) {
  if (!discount?.enabled || !(Number(discount.percent) > 0)) return false;
  const start = discount.starts_at ? new Date(discount.starts_at).getTime() : null;
  const end = discount.ends_at ? new Date(discount.ends_at).getTime() : null;
  const current = now.getTime();
  if (start !== null && (!Number.isFinite(start) || current < start)) return false;
  if (end !== null && (!Number.isFinite(end) || current > end)) return false;
  return true;
}

export function releasedPhotographyGrades(modeOrSettings) {
  const configured = Array.isArray(modeOrSettings)
    ? modeOrSettings
    : Array.isArray(modeOrSettings?.released_grade_numbers_v24)
      ? modeOrSettings.released_grade_numbers_v24
      : null;
  if (configured) {
    const valid = [...new Set(configured.map(Number).filter((grade) => Number.isInteger(grade) && grade >= 1 && grade <= 5))].sort((a, b) => a - b);
    return valid;
  }
  const mode = typeof modeOrSettings === 'string'
    ? modeOrSettings
    : modeOrSettings?.edition_release_mode_v23 ?? modeOrSettings?.edition_release_mode;
  if (mode === 'grade_3_only') return [3];
  if (mode === 'grade_4_5') return [4, 5];
  if (mode === 'grade_5') return [5];
  if (mode === 'collector_sovereign') return [4, 5];
  if (mode === 'sovereign_single') return [5];
  return [1, 2, 3, 4, 5];
}

export function isPhotographyGradeReleased(settingsOrMode, grade) {
  return releasedPhotographyGrades(settingsOrMode).includes(Number(grade));
}

export function publicReleaseSettings(settings = {}) {
  const artwork = settings.artwork || {};
  const legacyMode = artwork.edition_release_mode_v23 ?? artwork.edition_release_mode;
  const allowed = releasedPhotographyGrades(artwork);
  const mode = ['all', 'grade_3_only', 'collector_sovereign', 'sovereign_single'].includes(legacyMode)
    ? legacyMode
    : legacyMode === 'grade_4_5' ? 'collector_sovereign'
      : legacyMode === 'grade_5' ? 'sovereign_single' : 'all';
  return {
    edition_release_mode: mode,
    edition_release_note: String(artwork.edition_release_note_v24 ?? artwork.edition_release_note_v23 ?? artwork.edition_release_note ?? '').slice(0, 500),
    allowed_grades: allowed,
  };
}
