import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { sendHoneycombTestDispatchEmail } from '@/lib/print-lab-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const grade = Number(body.grade) === 5 ? 5 : 3;
    const supabase = requireServiceRole();
    const { data: settings, error } = await supabase.from('photography_global_settings')
      .select('honeycomb_partner_email,photo_stop_partner_email,grade_5_bespoke_partner_email,honeycomb_hub_warehouse_address,honeycomb_hub_pincode')
      .eq('id', 1).maybeSingle();
    if (error) throw error;
    const recipient = grade === 5
      ? (settings?.grade_5_bespoke_partner_email || process.env.GRADE5_BESPOKE_PARTNER_EMAIL || settings?.honeycomb_partner_email || process.env.PRINT_LAB_EMAIL)
      : (settings?.photo_stop_partner_email || process.env.PHOTO_STOP_PARTNER_EMAIL || settings?.honeycomb_partner_email || process.env.PRINT_LAB_EMAIL);
    if (!recipient) return NextResponse.json({ error: `Save the ${grade === 5 ? 'Grade V bespoke partner' : 'Photo Stop Grades I–IV'} email before sending a test.` }, { status: 400 });
    const result = await sendHoneycombTestDispatchEmail({
      supabase,
      to: recipient,
      warehouseAddress: settings?.honeycomb_hub_warehouse_address || '',
      pincode: settings?.honeycomb_hub_pincode || '',
      grade,
    });
    const label = grade === 5 ? 'Grade V bespoke partner' : 'Photo Stop';
    return NextResponse.json({ ok: true, message: `Test dispatch email sent to ${label} (${result.recipient}).`, ...result });
  } catch (error) {
    console.error('Photography production partner test dispatch failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Could not send the photography partner test email.' }, { status: 500 });
  }
}
