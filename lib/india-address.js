export const INDIAN_STATES_UTS = [
  'Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chhattisgarh','Goa','Gujarat','Haryana','Himachal Pradesh','Jharkhand','Karnataka','Kerala','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal',
  'Andaman and Nicobar Islands','Chandigarh','Dadra and Nagar Haveli and Daman and Diu','Delhi','Jammu and Kashmir','Ladakh','Lakshadweep','Puducherry'
];

/** Return the Indian national 10-digit mobile number, accepting pasted +91 / 91 / 0 prefixes. */
export function normaliseIndianPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('0091') && digits.length >= 14) digits = digits.slice(4);
  else if (digits.startsWith('91') && digits.length >= 12) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  return digits;
}

/** Meta WhatsApp and Shiprocket expect the country code without a plus sign. */
export function toIndianPhone91(value) {
  const local = normaliseIndianPhone(value);
  return /^[6-9]\d{9}$/.test(local) ? `91${local}` : '';
}

/** Human-facing Indian mobile formatting. Invalid or incomplete values stay editable as supplied. */
export function formatIndianPhone(value) {
  const local = normaliseIndianPhone(value);
  return /^[6-9]\d{9}$/.test(local) ? `+91 ${local.slice(0, 5)} ${local.slice(5)}` : String(value || '').trim();
}

/** India Post PIN lookup shared by Host-managed partner address editors. */
export async function lookupIndianPincode(pincode, { signal } = {}) {
  const pin = String(pincode || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(pin)) throw new Error('Enter a valid 6-digit Indian PIN code.');
  const response = await fetch(`https://api.postalpincode.in/pincode/${pin}`, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('India Post PIN lookup is temporarily unavailable.');
  const data = await response.json();
  const record = Array.isArray(data) ? data[0] : null;
  if (!record || record.Status !== 'Success' || !Array.isArray(record.PostOffice) || !record.PostOffice.length) {
    throw new Error('No post office details were found for this PIN code.');
  }
  const offices = record.PostOffice;
  const first = offices[0];
  const rawState = String(first.State || '').trim();
  const stateAliases = {
    'orissa': 'Odisha',
    'pondicherry': 'Puducherry',
    'nct of delhi': 'Delhi',
    'national capital territory of delhi': 'Delhi',
    'jammu & kashmir': 'Jammu and Kashmir',
    'andaman & nicobar islands': 'Andaman and Nicobar Islands',
    'dadra and nagar haveli': 'Dadra and Nagar Haveli and Daman and Diu',
    'daman and diu': 'Dadra and Nagar Haveli and Daman and Diu',
  };
  const state = stateAliases[rawState.toLowerCase()] || INDIAN_STATES_UTS.find((item) => item.toLowerCase() === rawState.toLowerCase()) || rawState;
  const district = String(first.District || first.Block || '').trim();
  return {
    pincode: pin,
    locality: String(first.Name || '').trim(),
    district,
    city: district,
    state,
    areas: [...new Set(offices.map((office) => String(office.Name || '').trim()).filter(Boolean))],
  };
}

export function isCompleteIndianAddress(value, { includeContact = true } = {}) {
  const required = ['address','landmark','locality','city','state','pincode'];
  if (includeContact) required.push('full_name','phone');
  return required.every((key) => String(value?.[key] || '').trim()) && /^\d{6}$/.test(String(value?.pincode || '')) && (!includeContact || /^[6-9]\d{9}$/.test(normaliseIndianPhone(value?.phone)));
}
