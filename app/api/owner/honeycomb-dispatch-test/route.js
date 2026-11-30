import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { sendHoneycombTestDispatchEmail } from '@/lib/print-lab-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const supabase = requireServiceRole();
    const { data: settings, error } = await supabase.from('photography_global_settings')
      .select('honeycomb_partner_email,honeycomb_hub_warehouse_address,honeycomb_hub_pincode')
      .eq('id', 1).maybeSingle();
    if (error) throw error;
    if (!settings?.honeycomb_partner_email) return NextResponse.json({ error: 'Save a Honeycomb Partner Email before sending a test.' }, { status: 400 });
    const result = await sendHoneycombTestDispatchEmail({
      supabase,
      to: settings.honeycomb_partner_email,
      warehouseAddress: settings.honeycomb_hub_warehouse_address || '',
      pincode: settings.honeycomb_hub_pincode || '',
    });
    return NextResponse.json({ ok: true, message: `Test dispatch email sent to ${result.recipient}.`, coa_storage_path: result.coa_storage_path });
  } catch (error) {
    console.error('Honeycomb test dispatch email failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Could not send the Honeycomb test email.' }, { status: 500 });
  }
}
