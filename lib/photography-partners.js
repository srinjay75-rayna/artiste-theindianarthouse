import { normaliseIndianPhone } from '@/lib/india-address';

const clean = (value) => String(value ?? '').trim();

/**
 * Resolve the Host-saved production and courier contact for a photography
 * grade. Photo Stop (Grades I–IV) and the Grade V bespoke vendor stay separate.
 * All values are read from the current photography_global_settings row so a
 * Host Vault save is used automatically by the next paid-order dispatch.
 */
export function photographyPartnerForGrade(globalSettings = {}, gradeNumber = 1) {
  const grade = Number(gradeNumber);
  if (grade === 5) {
    return {
      type: 'grade_5_vendor',
      name: clean(globalSettings.grade_5_vendor_name) || 'Grade V Bespoke Vendor',
      contactName: clean(globalSettings.grade_5_vendor_contact_name),
      email: clean(globalSettings.grade_5_bespoke_partner_email).toLowerCase(),
      phone: clean(globalSettings.grade_5_vendor_phone),
      whatsapp: clean(globalSettings.grade_5_vendor_whatsapp),
      address: clean(globalSettings.grade_5_vendor_warehouse_address),
      landmark: clean(globalSettings.grade_5_vendor_landmark),
      locality: clean(globalSettings.grade_5_vendor_locality),
      city: clean(globalSettings.grade_5_vendor_city),
      state: clean(globalSettings.grade_5_vendor_state),
      pincode: clean(globalSettings.grade_5_vendor_pincode),
      pickupInstructions: clean(globalSettings.grade_5_vendor_pickup_instructions),
    };
  }
  return {
    type: 'photo_stop',
    name: clean(globalSettings.photo_stop_partner_name) || 'Photo Stop',
    contactName: clean(globalSettings.photo_stop_partner_contact_name),
    email: clean(globalSettings.photo_stop_partner_email).toLowerCase(),
    phone: clean(globalSettings.photo_stop_partner_phone),
    whatsapp: clean(globalSettings.photo_stop_partner_whatsapp),
    address: clean(globalSettings.photo_stop_partner_warehouse_address),
    landmark: clean(globalSettings.photo_stop_partner_landmark),
    locality: clean(globalSettings.photo_stop_partner_locality),
    city: clean(globalSettings.photo_stop_partner_city),
    state: clean(globalSettings.photo_stop_partner_state),
    pincode: clean(globalSettings.photo_stop_partner_pincode),
    pickupInstructions: clean(globalSettings.photo_stop_partner_pickup_instructions),
  };
}

export function validatePhotographyPartner(partner) {
  const label = partner?.type === 'grade_5_vendor' ? 'Grade V bespoke vendor' : 'Photo Stop';
  if (!partner || !clean(partner.address)) throw new Error(`Save the complete ${label} warehouse address before booking photography pickup.`);
  if (!clean(partner.city) || !clean(partner.state)) throw new Error(`Save the ${label} city and state before booking photography pickup.`);
  if (!/^\d{6}$/.test(clean(partner.pincode))) throw new Error(`Save a valid six-digit pickup pincode for ${label}.`);
  const rawPhone = clean(partner.phone || partner.whatsapp);
  const phone = normaliseIndianPhone(rawPhone);
  if (!/^\d{10}$/.test(phone)) throw new Error(`Save a valid 10-digit Indian mobile number for ${label}.`);
  const whatsapp = normaliseIndianPhone(partner.whatsapp || partner.phone);
  const email = clean(partner.email).toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`Save a valid email address for ${label} in the Host Vault before booking pickup.`);
  return { ...partner, phone, whatsapp, email };
}
