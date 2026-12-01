import test from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, base32Encode, generateTotpSecret, totpCode, verifyTotp } from '../lib/totp.js';

test('base32 round trips binary data', () => {
  const input = Buffer.from([0, 1, 2, 3, 127, 128, 255]);
  assert.deepEqual(base32Decode(base32Encode(input)), input);
});

test('TOTP generates and verifies a six-digit code', () => {
  const secret = generateTotpSecret();
  const counter = 2_000_000_000;
  const code = totpCode(secret, counter);
  assert.match(code, /^\d{6}$/);
  const result = verifyTotp(secret, code, { window: 0, now: counter * 30_000 });
  assert.equal(result.valid, true);
  assert.equal(result.counter, counter);
});

test('TOTP rejects an invalid code', () => {
  const secret = generateTotpSecret();
  assert.equal(verifyTotp(secret, '000000', { window: 0, now: 1_700_000_000_000 }).valid, false);
});
