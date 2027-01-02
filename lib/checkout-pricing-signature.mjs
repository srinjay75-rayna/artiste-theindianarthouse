import { createHmac, timingSafeEqual } from 'node:crypto';
import { fasterDelivery } from './faster-delivery.mjs';

function signature(binding, expires, secret) {
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('Checkout signing secret is missing.');
  const upgrade = fasterDelivery.getStore();
  const signed = upgrade ? [2, expires, binding, upgrade] : [1, expires, binding];
  return createHmac('sha256', secret).update(JSON.stringify(signed)).digest('hex');
}

export function signCheckoutPrice(binding, secret, now = Date.now()) {
  const expires = now + 10 * 60 * 1000;
  return expires + '.' + signature(binding, expires, secret);
}

export function verifyCheckoutPrice(token, binding, secret, now = Date.now()) {
  const parts = /^(\d{13})\.([a-f0-9]{64})$/.exec(String(token || ''));
  if (!parts || Number(parts[1]) <= now) return false;
  const expected = signature(binding, Number(parts[1]), secret);
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(parts[2], 'hex'));
}
