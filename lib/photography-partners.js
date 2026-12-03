import { normaliseIndianPhone } from '@/lib/india-address';

const clean = (value) => String(value ?? '').trim();

/**
 * Resolve the Host-saved pickup/dispatch details for the edition's production
 * partner. Photo Stop and the Grade V bespoke vendor are intentionally kept
 * separate. Only their dedicated Host-saved address/contact fields are used;
 * legacy shared partner and fallback fields are never consulted.
 */
export function photographyPartnerForGrade(globalSettings = {}, gradeNumber = 1) {
  const grade = Number(gradeNumber);
  if (grade === 5) {
    return {
      type: 'grade_5_vendor',
      name: clean(globalSettings.grade_5_vendor_name) || 'Grade V Bespoke Vendor',
      email: clean(globalSettings.grade_5_bespoke_partner_email),
      phone: clean(globalSettings.grade_5_vendor_phone),
      whatsapp: clean(globalSettings.grade_5_vendor_whatsapp),
      address: clean(globalSettings.grade_5_vendor_warehouse_address),
      city: clean(globalSettings.grade_5_vendor_city),
      state: clean(globalSettings.grade_5_vendor_state),
      pincode: clean(globalSettings.grade_5_vendor_pincode),
    };
  }
  return {
    type: 'photo_stop',
    name: clean(globalSettings.photo_stop_partner_name) || 'Photo Stop',
    email: clean(globalSettings.photo_stop_partner_email),
    phone: clean(globalSettings.photo_stop_partner_phone),
    whatsapp: clean(globalSettings.photo_stop_partner_whatsapp),
    address: clean(globalSettings.photo_stop_partner_warehouse_address),
    city: clean(globalSettings.photo_stop_partner_city),
    state: clean(globalSettings.photo_stop_partner_state),
    pincode: clean(globalSettings.photo_stop_partner_pincode),
  };
}

export function validatePhotographyPartner(partner) {
  if (!partner || !clean(partner.address)) throw new Error(`Save the complete ${partner?.type === 'grade_5_vendor' ? 'Grade V bespoke vendor' : 'Photo Stop'} warehouse address before booking photography pickup.`);
  if (!clean(partner.city) || !clean(partner.state)) throw new Error(`Save the ${partner.type === 'grade_5_vendor' ? 'Grade V vendor' : 'Photo Stop'} city and state before booking photography pickup.`);
  if (!/^\d{6}$/.test(clean(partner.pincode))) throw new Error(`Save a valid six-digit pickup pincode for ${partner.type === 'grade_5_vendor' ? 'the Grade V vendor' : 'Photo Stop'}.`);
  const rawPhone = clean(partner.phone || partner.whatsapp);
  const phone = normaliseIndianPhone(rawPhone);
  if (!/^\d{10}$/.test(phone)) throw new Error(`Save a valid 10-digit Indian mobile number for ${partner.type === 'grade_5_vendor' ? 'the Grade V vendor' : 'Photo Stop'}.`);
  return { ...partner, phone, whatsapp: normaliseIndianPhone(partner.whatsapp || partner.phone) };
}
