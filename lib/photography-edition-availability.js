/**
 * Server-side live edition counters shared by rate quotes, saved-item checks
 * and order creation. Grade V uses the current worldwide 1-of-1 counter;
 * Grades I–IV use the per-grade photography_editions rows.
 */
export async function loadPhotographyEditionAvailability(supabase, selections = []) {
  const requested = (Array.isArray(selections) ? selections : [])
    .map((item) => ({
      paintingId: String(item?.paintingId || item?.id || '').trim(),
      grade: item?.edition_grade == null || item?.edition_grade === ''
        ? null
        : Math.max(1, Math.min(5, Number(item.edition_grade))),
    }))
    .filter((item) => item.paintingId);

  const ids = [...new Set(requested.map((item) => item.paintingId))];
  const regularIds = [...new Set(requested.filter((item) => item.grade == null || (item.grade >= 1 && item.grade <= 4)).map((item) => item.paintingId))];
  const gradeFiveIds = [...new Set(requested.filter((item) => item.grade == null || item.grade === 5).map((item) => item.paintingId))];
  const result = new Map();

  if (!ids.length) return result;

  const requests = [];
  if (regularIds.length) {
    requests.push(
      supabase.from('photography_editions')
        .select('painting_id,grade,edition_limit,sold_count')
        .in('painting_id', regularIds)
        .then(({ data, error }) => {
          if (error) throw error;
          for (const row of data || []) {
            const remaining = Math.max(0, Number(row.edition_limit || 0) - Number(row.sold_count || 0));
            result.set(`${row.painting_id}:${Number(row.grade)}`, { remaining_copies: remaining, available: remaining > 0 });
          }
        }),
    );
  }
  if (gradeFiveIds.length) {
    requests.push(
      supabase.from('photography_grade5_v23_editions')
        .select('painting_id,edition_limit,sold_count')
        .in('painting_id', gradeFiveIds)
        .then(({ data, error }) => {
          if (error) throw error;
          for (const row of data || []) {
            const remaining = Math.max(0, Number(row.edition_limit || 0) - Number(row.sold_count || 0));
            result.set(`${row.painting_id}:5`, { remaining_copies: remaining, available: remaining > 0 });
          }
        }),
    );
  }

  await Promise.all(requests);
  return result;
}

export function photographyEditionIsUnavailable(availability, paintingId, gradeNumber = 1) {
  const grade = Math.max(1, Math.min(5, Number(gradeNumber || 1)));
  const row = availability?.get(`${String(paintingId)}:${grade}`);
  // Missing counters are not treated as available: the edition quantity must
  // be affirmatively confirmed before a photography work can be purchased.
  return !row || Number(row.remaining_copies) <= 0;
}


export function photographyArtworkIsUnavailable(availability, paintingId) {
  const prefix = `${String(paintingId)}:`;
  for (const [key, row] of availability || []) {
    if (String(key).startsWith(prefix) && Number(row?.remaining_copies) > 0) return false;
  }
  return true;
}
