import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { buildCoaPdf } from '@/lib/coaGenerator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAdminRequest(request))) {
    return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  }

  try {
    const supabase = requireServiceRole();
    const now = new Date();
    // This is a design specimen only. It uses a coherent Artiste™ studio
    // specimen and never queries, borrows, or attaches a real Artist profile.
    // The exact-photo test endpoint is the only route for selected artwork data.
    const sampleItem = {
      id: 'ARTISTE-COA-DESIGN-SPECIMEN',
      title: 'A STUDY IN MONSOON LIGHT',
      artist_id: null,
      artist_name: 'Artiste™ Studio',
      capture_year: 2026,
      edition_grade: 1,
      edition_grade_name: 'Grade I',
      photography_substrate_key: 'grade_1',
      edition_size: '12 × 18',
      edition_number: 1,
      edition_total: 30,
      edition_limit: 30,
    };
    const sample = {
      serial_no: 'ART-SAMPLE-COA-G1-01',
      issued_at: now.toISOString(),
      collector_name: 'Artiste™ Design Archive',
      artwork_title: sampleItem.title,
      artist_name: sampleItem.artist_name,
      artist_id: null,
      signature_storage_path: '',
      edition_number: 1,
      edition_total: 30,
      edition_grade: 1,
      edition_grade_name: 'Grade I',
      photography_substrate_key: 'grade_1',
      size: '12 × 18',
      test_only: false,
      layout_only: true,
      item: sampleItem,
      order: { paid_at: now.toISOString(), created_at: now.toISOString() },
    };

    const pdf = await buildCoaPdf(supabase, sample);
    return new Response(pdf, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="ARTISTE-COA-DESIGN-SPECIMEN.pdf"',
        'Cache-Control': 'no-store, max-age=0',
        'Content-Length': String(pdf.length),
      },
    });
  } catch (error) {
    console.error('COA design specimen failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Could not generate the COA design specimen.' }, { status: 500 });
  }
}
