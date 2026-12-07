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
    return NextResponse.json({ partner: { businessName: contact.partner_business_name || 'Ganesh Packers and Movers', contactName: contact.partner_contact_name || '', phone: contact.partner_phone || '', whatsapp: contact.partner_whatsapp || '', email: contact.partner_email || '', address: contact.partner_address || '', landmark: contact.partner_landmark || '', locality: contact.partner_locality || '', city: contact.partner_city || '', state: contact.partner_state || '', pincode: contact.partner_pincode || '', instructions: contact.partner_pickup_instructions || '' } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return NextResponse.json({ error: error.message || 'Could not load the existing Ganesh partner entry.' }, { status: 404 }); }
}

export async function PATCH(request) {
  if (!(await isAdminRequest(request))) return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 });
  try {
    const body = await request.json().catch(() => ({}));
    const businessName = validText(body.businessName, 100) || 'Ganesh Packers and Movers';
    const phone = normalizeIndianContact(validText(body.phone, 32));
    const whatsapp = normalizeIndianContact(validText(body.whatsapp, 32));
    const email = validText(body.email, 254).toLowerCase();
    const address = validText(body.address, 1200);
    const contactName = validText(body.contactName, 120);
    const landmark = validText(body.landmark, 120);
    const locality = validText(body.locality, 120);
    const city = validText(body.city, 100);
    const state = validText(body.state, 100);
    const pincode = validText(body.pincode, 6);
    const instructions = validText(body.instructions, 1500);
    const digits = (value) => value.replace(/\D/g, '');
    if (phone && (digits(phone).length < 8 || digits(phone).length > 15)) return NextResponse.json({ error: 'Enter a valid partner phone number.' }, { status: 400 });
    if (whatsapp && (digits(whatsapp).length < 8 || digits(whatsapp).length > 15)) return NextResponse.json({ error: 'Enter a valid WhatsApp number with country code.' }, { status: 400 });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: 'Enter a valid partner email address.' }, { status: 400 });
    if (pincode && !/^\d{6}$/.test(pincode)) return NextResponse.json({ error: 'Partner office PIN code must contain six digits.' }, { status: 400 });
    const supabase = requireServiceRole();
    const existing = await getGaneshPartnerContact(supabase);
    const { error } = await supabase.from('accounting_ledgers').update({ partner_business_name: businessName, partner_contact_name: contactName, partner_phone: phone || null, partner_whatsapp: whatsapp || null, partner_email: email || null, partner_address: address, partner_landmark: landmark, partner_locality: locality, partner_city: city, partner_state: state, partner_pincode: pincode, partner_pickup_instructions: instructions }).eq('id', existing.id).eq('ledger_code', '2020').eq('ledger_name', 'Ganesh Packers and Movers Payable');
    if (error) throw error;
    return NextResponse.json({ ok: true, partner: { businessName, contactName, phone, whatsapp, email, address, landmark, locality, city, state, pincode, instructions }, message: 'Partner business name, contact, dispatch and pickup coordination details saved in the existing Host Vault ledger entry. New painting dispatches will use them automatically.' });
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
      const failureDetails = [
        !result.email.sent && result.email.reason ? `Email detail: ${result.email.reason}` : '',
        !result.whatsapp.sent && result.whatsapp.message ? `WhatsApp detail: ${result.whatsapp.message}` : '',
      ].filter(Boolean).join(' ');
      const partnerName = result.partnerName || 'Ganesh Packers and Movers';
      const message = `${partnerName} Host Vault test — Email: ${result.email.sent ? 'sent' : 'not sent'}; WhatsApp: ${result.whatsapp.sent ? 'sent' : 'not sent'}. ${failureDetails}`;
      return NextResponse.json({ ...result, message }, { status: success ? 200 : 409 });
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
