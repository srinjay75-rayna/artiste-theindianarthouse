import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { buildCoaPdf } from '@/lib/coaGenerator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const now = new Date();
    // This control previews the layout only. It must never borrow the first
    // approved Artist's identity, saved signature, artwork, or product details.
    const sample = {
      serial_no: 'ARTISTE-GENERIC-LAYOUT-ONLY-NOT-VALID',
      issued_at: now.toISOString(),
      collector_name: 'ARTISTE™ INTERNAL LAYOUT PREVIEW',
      artwork_title: 'GENERIC LAYOUT ONLY — NOT AN ARTWORK COA',
      artist_name: 'Sample Artist — Not a Real Artist',
      artist_id: null,
      signature_storage_path: '',
      edition_number: 1,
      edition_total: 1,
      edition_grade: 1,
      edition_grade_name: 'Grade I — Layout Preview Only',
      photography_substrate_label: 'Grade I — Layout Preview Only',
      photography_material_label: 'SAMPLE SUBSTRATE — NOT AN ORDER SPECIFICATION',
      size: '12 × 18',
      substrate: 'SAMPLE SUBSTRATE — NOT FOR PRODUCTION OR CUSTOMER CERTIFICATES',
      test_only: true,
      layout_only: true,
      item: { edition_grade: 1, edition_grade_name: 'Grade I — Layout Preview Only' },
      order: { paid_at: now.toISOString(), created_at: now.toISOString() },
    };
    const pdf = await buildCoaPdf(supabase, sample);
    return new Response(pdf, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="ARTISTE-GENERIC-LAYOUT-ONLY-NOT-AN-ARTWORK-COA.pdf"',
        'Cache-Control': 'no-store, max-age=0',
        'Content-Length': String(pdf.length),
      },
    });
  } catch (error) {
    console.error('COA layout preview failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Could not generate the generic COA layout preview.' }, { status: 500 });
  }
}
