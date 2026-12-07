import { NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { requireServiceRole } from '@/lib/supabase';
import { getGaneshPartnerContact, sendPartnerPackingNotifications, sendPartnerTestDispatch } from '@/lib/packer-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validText(value, max = 254) { return String(value ?? '').trim().slice(0, max); }
function normalizeIndianContact(value) { const digits = String(value || '').replace(/\D/g, ''); return digits.length === 10 ? `91${digits}` : digits; }

export async function GET(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const contact = await getGaneshPartnerContact(requireServiceRole());
    return NextResponse.json({ partner: { phone: contact.partner_phone || '', whatsapp: contact.partner_whatsapp || '', email: contact.partner_email || '', address: contact.partner_address || '' } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return NextResponse.json({ error: error.message || 'Could not load the existing Ganesh partner entry.' }, { status: 404 }); }
}

export async function PATCH(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const phone = normalizeIndianContact(validText(body.phone, 32));
    const whatsapp = normalizeIndianContact(validText(body.whatsapp, 32));
    const email = validText(body.email, 254).toLowerCase();
    const address = validText(body.address, 1200);
    const digits = (value) => value.replace(/\D/g, '');
    if (phone && (digits(phone).length < 8 || digits(phone).length > 15)) return NextResponse.json({ error: 'Enter a valid partner phone number.' }, { status: 400 });
    if (whatsapp && (digits(whatsapp).length < 8 || digits(whatsapp).length > 15)) return NextResponse.json({ error: 'Enter a valid WhatsApp number with country code.' }, { status: 400 });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: 'Enter a valid partner email address.' }, { status: 400 });
    const supabase = requireServiceRole();
    const existing = await getGaneshPartnerContact(supabase);
    const { error } = await supabase.from('accounting_ledgers').update({ partner_phone: phone || null, partner_whatsapp: whatsapp || null, partner_email: email || null, partner_address: address }).eq('id', existing.id).eq('ledger_code', '2020').eq('ledger_name', 'Ganesh Packers and Movers Payable');
    if (error) throw error;
    return NextResponse.json({ ok: true, partner: { phone, whatsapp, email, address }, message: 'Ganesh Packers and Movers contact details saved on the existing partner ledger entry.' });
  } catch (error) { return NextResponse.json({ error: error.message || 'Could not save Ganesh partner details.' }, { status: 500 }); }
}

export async function POST(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const supabase = requireServiceRole();
    if (body.action === 'test') {
      const result = await sendPartnerTestDispatch(supabase);
      const success = result.email.sent || result.whatsapp.sent;
      return NextResponse.json(result, { status: success ? 200 : 409 });
    }
    const orderId = validText(body.orderId, 40);
    if (!/^[0-9a-f-]{20,40}$/i.test(orderId)) return NextResponse.json({ error: 'Choose a valid paid order.' }, { status: 400 });
    const { data: order, error } = await supabase.from('orders').select('*').eq('id', orderId).eq('status', 'Paid').maybeSingle();
    if (error) throw error;
    if (!order) return NextResponse.json({ error: 'Paid order not found.' }, { status: 404 });
    const result = await sendPartnerPackingNotifications(supabase, order);
    if (!result.partnerPacking) return NextResponse.json({ error: 'This order is not configured for Ganesh Packers and Movers.' }, { status: 409 });
    return NextResponse.json({ ...result, message: `Ganesh dispatch retried. Email: ${result.email?.sent ? 'sent' : 'not sent'}; WhatsApp: ${result.whatsapp?.sent ? 'sent' : 'not sent'}.` }, { status: 200 });
  } catch (error) { return NextResponse.json({ error: error.message || 'Could not send Ganesh dispatch.' }, { status: 500 }); }
}
