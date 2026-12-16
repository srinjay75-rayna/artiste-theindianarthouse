const clean = (value) => String(value ?? '').trim();
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function normalizeEmailAddress(value) {
  const raw = clean(value);
  const bracketed = raw.match(/<([^<>]+)>/);
  const address = clean(bracketed ? bracketed[1] : raw).toLowerCase();
  return emailPattern.test(address) ? address : '';
}

/**
 * The partner address is the primary recipient. The Host receives a copy at
 * SMTP_TEST_COPY_TO, falling back to SMTP_USER, unless it is the same address.
 */
export function buildTestDispatchRecipients(partnerEmail, hostCopyEmail) {
  const to = normalizeEmailAddress(partnerEmail);
  if (!to) throw new Error('The saved Photo Stop / Grade V partner email is invalid. Correct it in Host Vault and save before testing.');
  const hostCopy = normalizeEmailAddress(hostCopyEmail);
  const cc = hostCopy && hostCopy !== to ? [hostCopy] : [];
  return { to, cc, expected: [...new Set([to, ...cc])] };
}

function addressFromRecipient(value) {
  if (typeof value === 'string') return normalizeEmailAddress(value);
  if (value && typeof value === 'object') return normalizeEmailAddress(value.address || value.name || '');
  return '';
}

/** Only reports success when the SMTP server explicitly accepted every target. */
export function evaluateSmtpDelivery(info = {}, expectedRecipients = []) {
  const accepted = [...new Set((Array.isArray(info.accepted) ? info.accepted : []).map(addressFromRecipient).filter(Boolean))];
  const rejected = [...new Set((Array.isArray(info.rejected) ? info.rejected : []).map(addressFromRecipient).filter(Boolean))];
  const expected = [...new Set((Array.isArray(expectedRecipients) ? expectedRecipients : []).map(normalizeEmailAddress).filter(Boolean))];
  const notAccepted = expected.filter((address) => !accepted.includes(address));
  const rejectedExpected = expected.filter((address) => rejected.includes(address));
  return {
    accepted,
    rejected,
    expected,
    not_accepted: notAccepted,
    rejected_expected: rejectedExpected,
    accepted_all_expected: expected.length > 0 && notAccepted.length === 0,
    message_id: clean(info.messageId),
    smtp_response: clean(info.response),
  };
}
