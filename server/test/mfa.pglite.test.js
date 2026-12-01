import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../config.js';
import { generateTotpSecret, totpCode } from '../lib/totp.js';
import { encryptStoredSecret } from '../lib/secret-vault.js';
import {
  createMfaChallenge,
  mfaChallengeRedirectUrl,
  readMfaChallengeTransfer,
  resendLoginCode,
  setMfaChallengeTransferCookie,
  setupSms,
  setupTotp,
  verifyMfaChallenge,
  verifySmsSetup,
  verifyTotpSetup,
} from '../services/mfa.js';

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // PGlite is optional in installations that only run the PostgreSQL integration suite.
}

const pgliteTest = PGlite ? test : test.skip;

async function createMfaFixture() {
  const database = new PGlite();
  const migrations = resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
  await database.exec(await readFile(resolve(migrations, '001_initial.sql'), 'utf8'));
  await database.exec(await readFile(resolve(migrations, '004_security_hardening.sql'), 'utf8'));
  await database.query(
    `INSERT INTO users (id, email, full_name, role, email_verified)
     VALUES ('mfa-user', 'mfa@example.com', 'MFA User', 'user', true)`,
  );
  const secret = generateTotpSecret();
  await database.query(
    `INSERT INTO mfa_factors (id, user_id, type, secret_encrypted, status)
     VALUES ('mfa-factor', 'mfa-user', 'totp', $1, 'enabled')`,
    [encryptStoredSecret(secret, 'mfa-factor')],
  );
  return { database, secret };
}

pgliteTest('an invalid MFA code does not consume the challenge', async (t) => {
  const { database, secret } = await createMfaFixture();
  t.after(() => database.close());
  const challenge = await createMfaChallenge({
    userId: 'mfa-user',
    purpose: 'login',
    factorId: 'mfa-factor',
    client: database,
  });
  const counter = Math.floor(Date.now() / 30_000);
  const validCode = totpCode(secret, counter);
  const invalidCode = validCode === '000000' ? '000001' : '000000';

  await assert.rejects(
    verifyMfaChallenge({ challengeToken: challenge.token, code: invalidCode, client: database }),
    (error) => error?.code === 'INVALID_OTP',
  );
  const afterFailure = await database.query('SELECT consumed_at, attempts FROM mfa_challenges WHERE id = $1', [challenge.id]);
  assert.equal(afterFailure.rows[0].consumed_at, null);
  assert.equal(afterFailure.rows[0].attempts, 1);

  const verified = await verifyMfaChallenge({ challengeToken: challenge.token, code: validCode, client: database });
  assert.equal(verified.userId, 'mfa-user');
  const afterSuccess = await database.query('SELECT consumed_at FROM mfa_challenges WHERE id = $1', [challenge.id]);
  assert.ok(afterSuccess.rows[0].consumed_at);
});

pgliteTest('a TOTP counter cannot be reused by another challenge', async (t) => {
  const { database, secret } = await createMfaFixture();
  t.after(() => database.close());
  const counter = Math.floor(Date.now() / 30_000);
  const code = totpCode(secret, counter);
  const first = await createMfaChallenge({
    userId: 'mfa-user',
    purpose: 'login',
    factorId: 'mfa-factor',
    client: database,
  });
  await verifyMfaChallenge({ challengeToken: first.token, code, client: database });

  const second = await createMfaChallenge({
    userId: 'mfa-user',
    purpose: 'login',
    factorId: 'mfa-factor',
    client: database,
  });
  await assert.rejects(
    verifyMfaChallenge({ challengeToken: second.token, code, client: database }),
    (error) => error?.code === 'INVALID_OTP',
  );
  const challenge = await database.query('SELECT consumed_at FROM mfa_challenges WHERE id = $1', [second.id]);
  assert.equal(challenge.rows[0].consumed_at, null);
});

pgliteTest('TOTP setup remains available and is consumed atomically', async (t) => {
  const { database } = await createMfaFixture();
  t.after(() => database.close());
  await database.query('DELETE FROM mfa_factors');
  const user = { id: 'mfa-user', email: 'mfa@example.com', full_name: 'MFA User' };
  const setup = await setupTotp(user, { client: database });
  const counter = Math.floor(Date.now() / 30_000);
  const code = totpCode(setup.secret, counter);

  const verified = await verifyTotpSetup({
    user,
    challengeToken: setup.challenge_token,
    code,
    client: database,
  });
  assert.equal(verified.status, 'enabled');
  const factor = await database.query('SELECT status, last_used_counter FROM mfa_factors WHERE id = $1', [setup.factor_id]);
  assert.equal(factor.rows[0].status, 'enabled');
  assert.equal(Number(factor.rows[0].last_used_counter), counter);
});

pgliteTest('SMS setup and resend remain available without external network calls', async (t) => {
  const { database } = await createMfaFixture();
  t.after(() => database.close());
  await database.query('DELETE FROM mfa_factors');
  const user = { id: 'mfa-user', email: 'mfa@example.com', full_name: 'MFA User' };
  let setupCode = null;
  const setup = await setupSms({
    user,
    phoneNumber: '+5511999999999',
    client: database,
    sendCode: async (_phone, code) => { setupCode = code; },
  });
  assert.match(setupCode, /^\d{6}$/);
  const verified = await verifySmsSetup({
    user,
    challengeToken: setup.challenge_token,
    code: setupCode,
    client: database,
  });
  assert.equal(verified.status, 'enabled');

  const login = await createMfaChallenge({
    userId: user.id,
    purpose: 'login',
    factorId: setup.factor_id,
    client: database,
  });
  let resentCode = null;
  const resent = await resendLoginCode({
    challengeToken: login.token,
    client: database,
    sendCode: async (_phone, code) => { resentCode = code; },
  });
  assert.equal(resent.sent, true);
  assert.match(resentCode, /^\d{6}$/);
  const result = await verifyMfaChallenge({
    challengeToken: login.token,
    code: resentCode,
    client: database,
  });
  assert.equal(result.userId, user.id);
});

pgliteTest('the OIDC MFA transfer stays in an opaque HttpOnly cookie and out of the URL', () => {
  const cookies = new Map();
  const reply = {
    setCookie(name, value, options) {
      cookies.set(name, { value, options });
    },
    clearCookie() {},
  };
  const challengeToken = 'opaque-provider-mfa-challenge-token-value';
  setMfaChallengeTransferCookie(reply, { challengeToken, returnTo: '/projects' });
  const cookie = cookies.get(config.MFA_CHALLENGE_COOKIE_NAME);
  assert.equal(cookie.options.httpOnly, true);
  assert.equal(cookie.value.includes(challengeToken), false);
  assert.deepEqual(readMfaChallengeTransfer({ cookies: { [config.MFA_CHALLENGE_COOKIE_NAME]: cookie.value } }), {
    challengeToken,
    returnTo: '/projects',
  });

  const redirect = new URL(mfaChallengeRedirectUrl('https://app.example.test'));
  assert.equal(redirect.pathname, '/mfa');
  assert.equal(redirect.search, '');
  assert.equal(redirect.hash, '');
});
