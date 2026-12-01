import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../lib/security.js';
import { escapeHtml, safeReturnPath } from '../lib/html.js';

test('scrypt password hashes verify only the original password', async () => {
  const encoded = await hashPassword('a sufficiently long password');
  assert.match(encoded, /^scrypt\$/);
  assert.equal(await verifyPassword('a sufficiently long password', encoded), true);
  assert.equal(await verifyPassword('a different password', encoded), false);
});

test('HTML escaping protects user supplied meeting content', () => {
  const escaped = escapeHtml('<script>alert("x")</script>');
  const amp = String.fromCharCode(38);
  assert.equal(escaped.includes('<script>'), false);
  assert.equal(escaped.includes(`${amp}lt;script${amp}gt;`), true);
  assert.equal(escaped.includes('"'), false);
});

test('safe return paths reject absolute and protocol-relative URLs', () => {
  assert.equal(safeReturnPath('/projects?x=1'), '/projects?x=1');
  assert.equal(safeReturnPath('https://evil.example'), '/');
  assert.equal(safeReturnPath('//evil.example'), '/');
  assert.equal(safeReturnPath('/\\evil.example'), '/');
});
