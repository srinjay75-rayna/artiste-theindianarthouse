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
    const requestedGrade = Number(body.grade);
    const grade = Number.isInteger(requestedGrade) && requestedGrade >= 1 && requestedGrade <= 5 ? requestedGrade : 3;
    const supabase = requireServiceRole();
    const { data: settings, error } = await supabase.from('photography_global_settings')
      .select('photo_stop_partner_name,photo_stop_partner_email,photo_stop_partner_phone,photo_stop_partner_warehouse_address,photo_stop_partner_city,photo_stop_partner_state,photo_stop_partner_pincode,grade_5_vendor_name,grade_5_bespoke_partner_email,grade_5_vendor_phone,grade_5_vendor_warehouse_address,grade_5_vendor_city,grade_5_vendor_state,grade_5_vendor_pincode')
      .eq('id', 1).maybeSingle();
    if (error) throw error;
    const partner = grade === 5 ? {
      name: settings?.grade_5_vendor_name || 'Grade V Bespoke Vendor',
      email: settings?.grade_5_bespoke_partner_email || process.env.GRADE5_BESPOKE_PARTNER_EMAIL || '',
      phone: settings?.grade_5_vendor_phone || '',
      address: settings?.grade_5_vendor_warehouse_address || '',
      city: settings?.grade_5_vendor_city || '',
      state: settings?.grade_5_vendor_state || '',
      pincode: settings?.grade_5_vendor_pincode || '',
    } : {
      name: settings?.photo_stop_partner_name || 'Photo Stop',
      email: settings?.photo_stop_partner_email || process.env.PHOTO_STOP_PARTNER_EMAIL || '',
      phone: settings?.photo_stop_partner_phone || process.env.PHOTO_STOP_PARTNER_PHONE || '',
      address: settings?.photo_stop_partner_warehouse_address || '',
      city: settings?.photo_stop_partner_city || '',
      state: settings?.photo_stop_partner_state || '',
      pincode: settings?.photo_stop_partner_pincode || '',
    };
    const recipient = String(partner.email || '').trim();
    if (!recipient) return NextResponse.json({ error: `Save the ${grade === 5 ? 'Grade V bespoke vendor' : 'Photo Stop Grades I–IV'} email before sending a test.` }, { status: 400 });
    if (!partner.address || !partner.city || !partner.state || !/^\d{6}$/.test(String(partner.pincode || '')) || !/^\d{10,12}$/.test(String(partner.phone || '').replace(/\D/g, ''))) {
      return NextResponse.json({ error: `Save the complete ${grade === 5 ? 'Grade V vendor' : 'Photo Stop'} pickup name, phone, address, city, state and six-digit pincode before sending a test.` }, { status: 400 });
    }
    const result = await sendHoneycombTestDispatchEmail({
      supabase,
      to: recipient,
      warehouseAddress: partner.address,
      pincode: partner.pincode,
      grade,
      partnerName: partner.name,
      phone: partner.phone,
      city: partner.city,
      state: partner.state,
    });
    const label = grade === 5 ? 'Grade V bespoke partner' : 'Photo Stop';
    return NextResponse.json({ ok: true, message: `Test dispatch email sent to ${label} (${result.recipient}).`, ...result });
  } catch (error) {
    console.error('Photography production partner test dispatch failed:', error?.message || error);
    return NextResponse.json({ error: error.message || 'Could not send the photography partner test email.' }, { status: 500 });
  }
}
