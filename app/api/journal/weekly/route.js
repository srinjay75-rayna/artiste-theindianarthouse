import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { cleanText, readJsonBody } from '@/lib/request-guard';
import { getWeeklyJournal, parseJournalWeek, recurateCurrentWeek, saveHostEdits } from '@/lib/weekly-journal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PRIVATE = { 'Cache-Control': 'no-store, max-age=0' };
const PUBLIC = { 'Cache-Control': 'public, max-age=0, s-maxage=120, stale-while-revalidate=300' };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const host = params.get('host') === '1';
  if (host && !(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Host authentication required.' }, { status: 401, headers: PRIVATE });
  }
  try {
    const journal = await getWeeklyJournal({ week: parseJournalWeek(params.get('week')), host });
    return NextResponse.json(journal, { headers: host ? PRIVATE : PUBLIC });
  } catch (error) {
    console.error('Weekly Journal read failed:', error?.message || error);
    return NextResponse.json({ error: 'The Weekly Journal is temporarily unavailable.' }, { status: 503, headers: PRIVATE });
  }
}

/** Optional Host controls. The Journal publishes itself without them. */
export async function POST(request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Host authentication required.' }, { status: 401, headers: PRIVATE });
  }
  try {
    const body = await readJsonBody(request, 8 * 1024);
    let message = '';
    if (body.action === 'recurate') {
      await recurateCurrentWeek();
      message = 'This week’s issue was curated again from the live gallery.';
    } else if (body.action === 'save') {
      const leadPaintingId = String(body.lead_painting_id || '').trim();
      if (leadPaintingId && !UUID_PATTERN.test(leadPaintingId)) {
        return NextResponse.json({ error: 'Choose a valid lead artwork.' }, { status: 400, headers: PRIVATE });
      }
      await saveHostEdits({
        headline: cleanText(body.headline, 140),
        note: cleanText(body.note, 700),
        leadPaintingId: leadPaintingId || null,
        isPublished: body.is_published !== false,
      });
      message = body.is_published === false ? 'Saved. This week’s issue is hidden.' : 'Saved. Collectors see the change within a few minutes.';
    } else {
      return NextResponse.json({ error: 'Unknown Journal action.' }, { status: 400, headers: PRIVATE });
    }
    return NextResponse.json({ ok: true, message, ...(await getWeeklyJournal({ host: true })) }, { headers: PRIVATE });
  } catch (error) {
    console.error('Weekly Journal Host action failed:', error?.message || error);
    return NextResponse.json({ error: error?.message || 'The Journal could not be updated.' }, { status: Number(error?.status) || 500, headers: PRIVATE });
  }
}
