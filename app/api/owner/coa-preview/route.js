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
    const { data: artist, error } = await supabase.from('artists')
      .select('id,artist_name,signature_storage_path')
      .eq('is_approved', true)
      .eq('is_suspended', false)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;

    const now = new Date();
    const sample = {
      serial_no: 'ART-SAMPLE-COA-G1-01',
      issued_at: now.toISOString(),
      collector_name: 'Artiste™ Collector Sample',
      artwork_title: 'The Stillness of Monsoon Light',
      artist_name: artist?.artist_name || 'Artiste™ Sample Artist',
      artist_id: artist?.id || null,
      signature_storage_path: artist?.signature_storage_path || (artist?.id ? `signatures/artist_${artist.id}_sign.png` : ''),
      edition_number: 1,
      edition_total: 30,
      size: '12 × 18',
      substrate: '308 GSM Hahnemühle Photo Rag® · 100% pure German cotton rag',
      item: { artwork_year: String(now.getFullYear()), created_at: now.toISOString() },
      order: { paid_at: now.toISOString(), created_at: now.toISOString() },
    };
    const pdf = await buildCoaPdf(supabase, sample);
    const previewPath = `issued-coas/mock-preview-${Date.now()}.pdf`;
    const { error: storageError } = await supabase.storage.from('coa-assets').upload(previewPath, pdf, {
      contentType: 'application/pdf', cacheControl: '31536000', upsert: true,
    });
    if (storageError) throw storageError;
    return new Response(pdf, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="COA-SAMPLE-PREVIEW.pdf"',
        'Cache-Control': 'no-store, max-age=0',
        'Content-Length': String(pdf.length),
      },
    });
  } catch (error) {
    console.error('COA sample preview failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Could not generate the sample COA PDF.' }, { status: 500 });
  }
}
