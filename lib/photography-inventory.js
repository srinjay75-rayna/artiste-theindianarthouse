/**
 * Canonical Grade I–IV photography inventory projection.
 * public.photography_editions is the only source used for public/portal stock;
 * Grade V records are intentionally excluded from launched stock totals.
 */
export const LAUNCHED_PHOTOGRAPHY_GRADES = Object.freeze([1, 2, 3, 4]);
export const LAUNCHED_PHOTOGRAPHY_GRADE_LABELS = Object.freeze(['I', 'II', 'III', 'IV']);

const clean = (value) => String(value ?? '').trim();
const isPhotography = (item) => {
  const category = clean(item?.category).toLowerCase();
  const medium = clean(item?.medium).toLowerCase();
  return category.includes('photography')
    || medium.includes('photography')
    || item?.creator_role === 'Photographer'
    || Boolean(item?.print_lab_managed)
    || Number(item?.edition_grade || 0) >= 1;
};

export function summarizePhotographyEditionRows(rows) {
  const byGrade = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const grade = Number(row?.grade);
    if (!LAUNCHED_PHOTOGRAPHY_GRADES.includes(grade)) continue;
    const limit = Math.max(0, Math.floor(Number(row?.edition_limit || 0)));
    const sold = Math.max(0, Math.floor(Number(row?.sold_count || 0)));
    byGrade.set(grade, Math.max(0, limit - sold));
  }
  const remainingByGrade = Object.fromEntries(LAUNCHED_PHOTOGRAPHY_GRADES.map((grade) => [grade, byGrade.get(grade) || 0]));
  const gradeBreakdown = LAUNCHED_PHOTOGRAPHY_GRADES.map((grade) => remainingByGrade[grade]);
  const totalRemaining = gradeBreakdown.reduce((sum, value) => sum + value, 0);
  return {
    remaining_by_grade: remainingByGrade,
    grade_breakdown: gradeBreakdown,
    total_remaining: totalRemaining,
    edition_details: `Grades I–IV remaining: ${gradeBreakdown.join(' / ')}`,
    has_edition_rows: byGrade.size > 0,
  };
}

export async function loadPhotographyEditionInventoryMap(supabase, paintingIds) {
  const ids = [...new Set((Array.isArray(paintingIds) ? paintingIds : []).map(clean).filter(Boolean))];
  if (!ids.length) return new Map();
  const { data, error } = await supabase.from('photography_editions')
    .select('painting_id,grade,edition_limit,sold_count')
    .in('painting_id', ids)
    .gte('grade', 1)
    .lte('grade', 4)
    .order('grade', { ascending: true });
  if (error) throw error;
  const grouped = new Map();
  for (const row of data || []) {
    const id = clean(row.painting_id);
    if (!grouped.has(id)) grouped.set(id, []);
    grouped.get(id).push(row);
  }
  return new Map(ids.map((id) => [id, summarizePhotographyEditionRows(grouped.get(id) || [])]));
}

export async function enrichPhotographyInventory(supabase, paintings) {
  const rows = Array.isArray(paintings) ? paintings : [];
  const photographyRows = rows.filter(isPhotography);
  if (!photographyRows.length) return rows;
  const inventory = await loadPhotographyEditionInventoryMap(supabase, photographyRows.map((painting) => painting.id));
  return rows.map((painting) => {
    if (!isPhotography(painting)) return painting;
    const summary = inventory.get(clean(painting.id)) || summarizePhotographyEditionRows([]);
    return {
      ...painting,
      category: 'Photography',
      edition_inventory: summary,
      stock_quantity: summary.total_remaining,
      is_sold: summary.total_remaining <= 0,
      edition_details: summary.edition_details,
    };
  });
}

/**
 * Synchronize the legacy paintings.stock_quantity projection after the atomic
 * edition RPC has changed sold_count. The source remains photography_editions.
 */
export async function syncPhotographyStockForOrder(supabase, order, shipmentItemRows = []) {
  const orderItems = Array.isArray(order?.items) ? order.items : [];
  const shipmentItems = (Array.isArray(shipmentItemRows) ? shipmentItemRows : [])
    .flatMap((row) => Array.isArray(row?.items) ? row.items : [row]);
  const combined = new Map();
  for (const item of [...orderItems, ...shipmentItems]) {
    const id = clean(item?.id || item?.painting_id);
    if (!id) continue;
    combined.set(id, { ...(combined.get(id) || {}), ...item, id });
  }
  if (!combined.size && order?.painting_id) {
    combined.set(clean(order.painting_id), { id: clean(order.painting_id), category: order.category, medium: order.medium });
  }
  if (!combined.size) return { synced: 0, paintings: [] };

  const ids = [...combined.keys()];
  const { data: catalogueRows, error: catalogueError } = await supabase.from('paintings')
    .select('id,artist_id,category,medium,print_lab_managed')
    .in('id', ids);
  if (catalogueError) throw catalogueError;
  const catalogueById = new Map((catalogueRows || []).map((row) => [clean(row.id), row]));
  const photographyItems = [...combined.values()].filter((item) => isPhotography({ ...catalogueById.get(clean(item.id)), ...item }));
  if (!photographyItems.length) return { synced: 0, paintings: [] };

  const inventory = await loadPhotographyEditionInventoryMap(supabase, photographyItems.map((item) => item.id));
  const updated = [];
  for (const item of photographyItems) {
    const summary = inventory.get(clean(item.id)) || summarizePhotographyEditionRows([]);
    if (!summary.has_edition_rows) {
      console.warn(`Photography stock projection skipped for ${item.id}: no Grade I–IV edition rows exist.`);
      continue;
    }
    const { error } = await supabase.from('paintings').update({
      stock_quantity: summary.total_remaining,
      is_sold: summary.total_remaining <= 0,
      updated_at: new Date().toISOString(),
    }).eq('id', item.id);
    if (error) throw error;
    updated.push({ painting_id: item.id, ...summary });
  }
  return { synced: updated.length, paintings: updated };
}
