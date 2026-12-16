import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTestDispatchRecipients, evaluateSmtpDelivery, normalizeEmailAddress } from '../lib/test-email-delivery.mjs';

test('partner receives the test email and Host receives a copy at the configured test mailbox', () => {
  const recipients = buildTestDispatchRecipients(' PhotoStop@example.com ', ' host@example.com ');
  assert.equal(recipients.to, 'photostop@example.com');
  assert.deepEqual(recipients.cc, ['host@example.com']);
  assert.deepEqual(recipients.expected, ['photostop@example.com', 'host@example.com']);
});

test('do not duplicate Host copy when SMTP sender and partner recipient are the same', () => {
  const recipients = buildTestDispatchRecipients('host@example.com', 'HOST@example.com');
  assert.equal(recipients.to, 'host@example.com');
  assert.deepEqual(recipients.cc, []);
  assert.deepEqual(recipients.expected, ['host@example.com']);
});

test('invalid saved partner email fails before attempting SMTP', () => {
  assert.throws(() => buildTestDispatchRecipients('not-an-email', 'host@example.com'), /saved .* partner email is invalid/i);
});

test('SMTP relay acceptance requires every expected recipient to be accepted', () => {
  const result = evaluateSmtpDelivery({ accepted: ['photostop@example.com', 'host@example.com'], rejected: [], messageId: '<test-123>', response: '250 2.0.0 OK' }, ['photostop@example.com', 'host@example.com']);
  assert.equal(result.accepted_all_expected, true);
  assert.deepEqual(result.accepted, ['photostop@example.com', 'host@example.com']);
  assert.equal(result.message_id, '<test-123>');
});

test('partial SMTP acceptance is not reported as a successful test email', () => {
  const result = evaluateSmtpDelivery({ accepted: ['photostop@example.com'], rejected: ['host@example.com'] }, ['photostop@example.com', 'host@example.com']);
  assert.equal(result.accepted_all_expected, false);
  assert.deepEqual(result.not_accepted, ['host@example.com']);
  assert.deepEqual(result.rejected_expected, ['host@example.com']);
});

test('empty SMTP accepted list is not a successful delivery', () => {
  const result = evaluateSmtpDelivery({ accepted: [], rejected: [] }, ['photostop@example.com']);
  assert.equal(result.accepted_all_expected, false);
  assert.deepEqual(result.not_accepted, ['photostop@example.com']);
});

test('email normalizer supports display names and rejects malformed addresses', () => {
  assert.equal(normalizeEmailAddress('Photo Stop <PhotoStop@example.com>'), 'photostop@example.com');
  assert.equal(normalizeEmailAddress('bad address'), '');
});
