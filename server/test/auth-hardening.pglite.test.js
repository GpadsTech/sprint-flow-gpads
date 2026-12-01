import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../config.js';
import { parseServerEnvironment } from '../config.js';
import { registerSchema } from '../routes/auth.js';
import {
  authenticatePassword,
  createEmailOtp,
  createSession,
  csrfTokenForSession,
  emailOtpDigest,
  ensurePreAuthCsrf,
  findSession,
  registerUser,
  requestPasswordReset,
  resetPassword,
  verifyLatestEmailOtp,
} from '../services/auth.js';
import { hashPassword, sha256 } from '../lib/security.js';
import {
  createLoginChallenge,
  createMfaChallenge,
  isTrustedDevice,
  rememberTrustedDevice,
  setupSms,
  verifyMfaChallenge,
  verifySmsSetup,
} from '../services/mfa.js';
import {
  oidcBrowserBindingMatches,
  oidcBrowserTokenForStart,
  upsertOidcUser,
} from '../services/oidc.js';

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // PGlite is optional in installations that only run the PostgreSQL integration suite.
}

const pgliteTest = PGlite ? test : test.skip;

async function createAuthFixture() {
  const database = new PGlite();
  const migrations = resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
  const filenames = (await readdir(migrations))
    .filter((filename) => filename.endsWith('.sql'))
    .sort();
  for (const filename of filenames) {
    await database.exec(await readFile(resolve(migrations, filename), 'utf8'));
  }
  await database.query(
    `INSERT INTO users (id, email, full_name, role, email_verified)
     VALUES ('auth-user', 'auth@example.com', 'Auth User', 'user', true)`,
  );
  return database;
}

test('the registration payload keeps one canonical invitation token', () => {
  const snake = registerSchema.parse({
    email: 'invited@example.com',
    password: 'a-strong-password',
    invitation_token: 'a'.repeat(20),
  });
  assert.equal(snake.invitationToken, 'a'.repeat(20));
  assert.equal(Object.hasOwn(snake, 'invitation_token'), false);

  const camel = registerSchema.parse({
    email: 'invited@example.com',
    password: 'a-strong-password',
    invitationToken: 'b'.repeat(20),
  });
  assert.equal(camel.invitationToken, 'b'.repeat(20));
});

pgliteTest('an unverified invitation alias never creates an account', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());

  await assert.rejects(
    registerUser({
      email: 'attacker@example.com',
      password: 'a-strong-password',
      invitationToken: 'c'.repeat(24),
      client: database,
    }),
    (error) => error?.code === 'INVALID_INVITATION',
  );

  const users = await database.query('SELECT count(*)::integer AS count FROM users WHERE email = $1', [
    'attacker@example.com',
  ]);
  assert.equal(users.rows[0].count, 0);
});

pgliteTest('registration stays closed while self-registration is disabled', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());
  if (config.ALLOW_SELF_REGISTRATION) return;

  await assert.rejects(
    registerUser({
      email: 'attacker@example.com',
      password: 'a-strong-password',
      client: database,
    }),
    (error) => error?.code === 'REGISTRATION_DISABLED',
  );
  const users = await database.query('SELECT count(*)::integer AS count FROM users');
  assert.equal(users.rows[0].count, 1);
});

pgliteTest('a remembered device is honoured only for its own user and factor', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());

  const trusted = await rememberTrustedDevice({
    userId: 'auth-user',
    factorId: 'factor-a',
    userAgent: 'test-agent',
    client: database,
  });
  assert.match(trusted.token, /^[A-Za-z0-9_-]{20,}$/);

  const cookies = { [config.TRUSTED_DEVICE_COOKIE_NAME]: trusted.token };
  assert.equal(
    await isTrustedDevice({ request: { cookies }, userId: 'auth-user', factorId: 'factor-a', client: database }),
    true,
  );
  assert.equal(
    await isTrustedDevice({ request: { cookies }, userId: 'auth-user', factorId: 'factor-b', client: database }),
    false,
  );
  assert.equal(
    await isTrustedDevice({ request: { cookies }, userId: 'other-user', factorId: 'factor-a', client: database }),
    false,
  );
  assert.equal(
    await isTrustedDevice({ request: { cookies: {} }, userId: 'auth-user', factorId: 'factor-a', client: database }),
    false,
  );
});

pgliteTest('an SMS code delivered for one challenge is rejected by another', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());

  const user = { id: 'auth-user', email: 'auth@example.com', full_name: 'Auth User' };
  let setupCode = null;
  const setup = await setupSms({
    user,
    phoneNumber: '+5511999999999',
    client: database,
    sendCode: async (_phone, code) => { setupCode = code; },
  });
  const enabled = await verifySmsSetup({
    user,
    challengeToken: setup.challenge_token,
    code: setupCode,
    client: database,
  });
  assert.equal(enabled.status, 'enabled');

  const challenge = await createMfaChallenge({
    userId: user.id,
    purpose: 'login',
    factorId: setup.factor_id,
    client: database,
  });
  await assert.rejects(
    verifyMfaChallenge({ challengeToken: challenge.token, code: setupCode, client: database }),
    (error) => error?.code === 'INVALID_OTP',
  );
});

pgliteTest('only the newest password-reset token can be consumed', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());

  const issued = [];
  const queue = async (message) => {
    const match = String(message.text || '').match(/reset-password\?token=([A-Za-z0-9_-]+)/);
    assert.ok(match, 'the reset email must contain a token');
    issued.push(match[1]);
  };

  await requestPasswordReset('auth@example.com', { client: database, queue });
  await requestPasswordReset('auth@example.com', { client: database, queue });
  assert.equal(issued.length, 2);
  assert.notEqual(issued[0], issued[1]);

  await assert.rejects(
    resetPassword({ token: issued[0], newPassword: 'a-new-strong-password', client: database }),
    (error) => error?.code === 'INVALID_RESET_TOKEN',
  );

  const reset = await resetPassword({
    token: issued[1],
    newPassword: 'a-new-strong-password',
    client: database,
  });
  assert.deepEqual(reset, { reset: true });

  const tokens = await database.query(
    `SELECT reset_version, consumed_at FROM auth_tokens
      WHERE user_id = 'auth-user' AND purpose = 'password_reset'
      ORDER BY reset_version DESC`,
  );
  assert.equal(tokens.rows.length, 2);
  assert.ok(tokens.rows[0].reset_version > tokens.rows[1].reset_version);
  assert.ok(tokens.rows.every((row) => row.consumed_at));
});

pgliteTest('email OTPs use a keyed digest and reject legacy public hashes', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());

  const otp = await createEmailOtp({ userId: 'auth-user', client: database });
  const stored = await database.query('SELECT token_hash FROM auth_tokens WHERE id = $1', [otp.id]);
  assert.equal(stored.rows[0].token_hash, emailOtpDigest(otp.id, otp.code));
  assert.notEqual(stored.rows[0].token_hash, sha256(`${otp.id}:email_verification:${otp.code}`));
  assert.equal(
    await verifyLatestEmailOtp({ userId: 'auth-user', code: otp.code, client: database }),
    true,
  );

  const legacyId = 'legacy-email-otp';
  const legacyCode = '123456';
  await database.query(
    `INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at)
     VALUES ($1, 'auth-user', 'email_verification', $2, now() + interval '15 minutes')`,
    [legacyId, sha256(`${legacyId}:email_verification:${legacyCode}`)],
  );
  assert.equal(
    await verifyLatestEmailOtp({ userId: 'auth-user', code: legacyCode, client: database }),
    false,
  );
});

pgliteTest('an account requiring a password reset cannot create a session', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());

  const rawSessionToken = 'known-session-token';
  const csrfToken = csrfTokenForSession(rawSessionToken);
  await database.query(
    `INSERT INTO sessions
       (id, user_id, token_hash, csrf_token_hash, expires_at)
     VALUES ('session-before-reset', 'auth-user', $1, $2, now() + interval '1 hour')`,
    [sha256(rawSessionToken), sha256(csrfToken)],
  );
  assert.ok(await findSession(rawSessionToken, { client: database }));

  const passwordHash = await hashPassword('a-valid-password');
  await database.query(
    `UPDATE users
        SET password_hash = $2::text, force_password_reset = true
      WHERE id = $1::text`,
    ['auth-user', passwordHash],
  );
  assert.equal(await findSession(rawSessionToken, { client: database }), null);

  await assert.rejects(
    authenticatePassword({ email: 'auth@example.com', password: 'a-valid-password', client: database }),
    (error) => error?.code === 'PASSWORD_RESET_REQUIRED',
  );
  await assert.rejects(
    createSession({
      user: { id: 'auth-user', force_password_reset: true },
      request: { headers: {}, ip: '127.0.0.1' },
      reply: { setCookie() {} },
      client: database,
    }),
    (error) => error?.code === 'PASSWORD_RESET_REQUIRED',
  );
});

pgliteTest('OIDC requires a verified email and honors a forced password reset', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());

  await database.query(
    `INSERT INTO oauth_accounts (id, provider, provider_subject, user_id, email)
     VALUES ('oauth-existing', 'sso', 'subject-existing', 'auth-user', 'auth@example.com')`,
  );
  await assert.rejects(
    upsertOidcUser('sso', {
      sub: 'subject-existing',
      email: 'auth@example.com',
      email_verified: false,
    }, { client: database }),
    (error) => error?.code === 'OIDC_EMAIL_NOT_VERIFIED',
  );

  await database.query('UPDATE users SET force_password_reset = true WHERE id = $1', ['auth-user']);
  await assert.rejects(
    upsertOidcUser('sso', {
      sub: 'subject-existing',
      email: 'auth@example.com',
      email_verified: true,
    }, { client: database }),
    (error) => error?.code === 'PASSWORD_RESET_REQUIRED',
  );
});

pgliteTest('a new MFA challenge atomically replaces the previous one and announces one method', async (t) => {
  const database = await createAuthFixture();
  t.after(() => database.close());

  await database.query(
    `INSERT INTO mfa_factors (id, user_id, type, status, confirmed_at, created_at)
     VALUES
       ('factor-totp', 'auth-user', 'totp', 'enabled', now(), now() - interval '2 minutes'),
       ('factor-sms', 'auth-user', 'sms', 'enabled', now(), now() - interval '1 minute')`,
  );
  const user = { id: 'auth-user', email: 'auth@example.com', full_name: 'Auth User' };

  const first = await createLoginChallenge(user, { client: database });
  const second = await createLoginChallenge(user, { client: database });
  assert.equal(first.method, 'totp');
  assert.equal(second.method, 'totp');
  assert.deepEqual(first.factors.map((factor) => factor.type), ['totp', 'sms']);
  assert.notEqual(first.challenge.token, second.challenge.token);

  const challenges = await database.query(
    `SELECT id, consumed_at FROM mfa_challenges WHERE user_id = 'auth-user' ORDER BY created_at`,
  );
  assert.equal(challenges.rows.length, 2);
  assert.ok(challenges.rows[0].consumed_at);
  assert.equal(challenges.rows[1].consumed_at, null);
});

test('OIDC and pre-auth CSRF tokens remain stable across concurrent tabs', () => {
  const browserToken = 'b'.repeat(32);
  assert.equal(oidcBrowserTokenForStart(browserToken), browserToken);
  assert.notEqual(oidcBrowserTokenForStart('too-short'), browserToken);

  const transaction = { browser_hash: 'a'.repeat(64) };
  assert.equal(oidcBrowserBindingMatches(transaction, 'browser-token'), false);
  assert.equal(oidcBrowserBindingMatches(transaction, null), false);
  assert.equal(oidcBrowserBindingMatches({ browser_hash: null }, 'browser-token'), false);

  const setCookieCalls = [];
  const reply = { setCookie(...args) { setCookieCalls.push(args); } };
  return Promise.all([
    ensurePreAuthCsrf(reply, 'c'.repeat(32)),
    ensurePreAuthCsrf(reply, 'c'.repeat(32)),
  ]).then(([first, second]) => {
    assert.equal(first, 'c'.repeat(32));
    assert.equal(second, first);
    assert.equal(setCookieCalls.length, 0);
  });
});

pgliteTest('the follow-up migration removes unbound OIDC transactions and versions legacy reset tokens', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  const migrations = resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');

  for (const filename of [
    '001_initial.sql',
    '002_legacy_file_metadata.sql',
    '003_task_hours_baseline.sql',
    '004_security_hardening.sql',
    '005_auth_hardening.sql',
  ]) {
    await database.exec(await readFile(resolve(migrations, filename), 'utf8'));
  }
  await database.query(
    `INSERT INTO users (id, email, full_name, role, email_verified)
     VALUES ('migration-user', 'migration@example.com', 'Migration User', 'user', true)`,
  );
  await database.query(
    `INSERT INTO oauth_transactions
       (id, provider, state_hash, state_encrypted, code_verifier_encrypted,
        nonce_encrypted, return_to, expires_at)
     VALUES ('legacy-oidc', 'sso', $1, 'state', 'verifier', 'nonce', '/', now() + interval '10 minutes')`,
    ['d'.repeat(64)],
  );
  await database.query(
    `INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at)
     VALUES ('legacy-reset', 'migration-user', 'password_reset', $1, now() + interval '1 hour')`,
    ['c'.repeat(64)],
  );

  await database.exec(await readFile(resolve(migrations, '006_auth_hardening_followup.sql'), 'utf8'));
  const transactions = await database.query('SELECT id FROM oauth_transactions WHERE id = $1', ['legacy-oidc']);
  assert.equal(transactions.rows.length, 0);
  const column = await database.query(
    `SELECT is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'oauth_transactions' AND column_name = 'browser_hash'`,
  );
  assert.equal(column.rows[0].is_nullable, 'NO');
  const reset = await database.query('SELECT reset_version FROM auth_tokens WHERE id = $1', ['legacy-reset']);
  assert.equal(Number(reset.rows[0].reset_version) > 0, true);
});

test('production requires HTTPS for the authentication endpoints', () => {
  const base = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://example.invalid/app',
    SESSION_SECRET: 's'.repeat(32),
    ENCRYPTION_KEY: 'e'.repeat(32),
    COOKIE_SECURE: 'true',
    APP_ORIGIN: 'https://example.test',
  };
  assert.throws(() => parseServerEnvironment({ ...base, API_BASE_URL: 'http://api.example.test' }), /API_BASE_URL/);
  assert.throws(() => parseServerEnvironment({ ...base, SMS_WEBHOOK_URL: 'http://sms.example.test' }), /SMS_WEBHOOK_URL/);
  assert.throws(() => parseServerEnvironment({ ...base, LLM_BASE_URL: 'http://llm.example.test' }), /LLM_BASE_URL/);
  assert.throws(() => parseServerEnvironment({ ...base, S3_ENDPOINT: 'http://s3.example.test' }), /S3_ENDPOINT/);
  assert.throws(
    () => parseServerEnvironment({ ...base, OIDC_SSO_ISSUER: 'http://sso.example.test' }),
    /OIDC issuers/,
  );
  assert.doesNotThrow(() => parseServerEnvironment({
    ...base,
    API_BASE_URL: 'https://api.example.test',
    SMS_WEBHOOK_URL: 'https://sms.example.test',
    LLM_BASE_URL: 'https://llm.example.test',
    S3_ENDPOINT: 'https://s3.example.test',
    OIDC_SSO_ISSUER: 'https://sso.example.test',
  }));
});
