import { randomUUID } from 'node:crypto';
import config from '../config.js';
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, forbidden, notFound, unavailable } from '../lib/errors.js';
import { safeReturnPath } from '../lib/html.js';
import { buildOtpAuthUri, generateTotpSecret, verifyTotp } from '../lib/totp.js';
import {
  hmacSha256,
  randomDigits,
  randomToken,
  safeEqual,
  sha256,
} from '../lib/security.js';
import { decryptStoredSecret, encryptStoredSecret } from '../lib/secret-vault.js';

const MFA_TRANSFER_VERSION = 1;
const TRUSTED_DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function smsProviderConfigured() {
  return Boolean(config.SMS_WEBHOOK_URL && config.SMS_WEBHOOK_TOKEN);
}

function smsCodeHash(challengeId, factorId, code) {
  // The code is bound to one challenge and one factor, so a code delivered for
  // one challenge can never be replayed against another. The keyed digest also
  // prevents an offline database dump from brute-forcing the six-digit code.
  return hmacSha256(`mfa-sms:${challengeId}:${factorId}:${code}`, config.encryptionKey);
}

export async function listEnabledFactors(userId, { client = null } = {}) {
  const database = client || getPool();
  const result = await database.query(
    `SELECT id, type, status, confirmed_at, created_at, updated_at
       FROM mfa_factors WHERE user_id = $1 AND status = 'enabled' ORDER BY created_at`,
    [userId],
  );
  return result.rows;
}

export async function createMfaChallenge({
  userId,
  purpose,
  factorId = null,
  payload = {},
  client = null,
  id = randomUUID(),
  token = randomToken(32),
}) {
  const database = client || getPool();
  const expiresAt = new Date(Date.now() + config.mfaChallengeTtlMs);
  await database.query(
    `INSERT INTO mfa_challenges
       (id, user_id, factor_id, purpose, challenge_token_hash, payload, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, userId, factorId, purpose, sha256(token), payload, expiresAt],
  );
  return { id, token, expiresAt };
}

async function invalidatePreviousChallenges(userId, purposes, { client = null } = {}) {
  const database = client || getPool();
  await database.query(
    `UPDATE mfa_challenges
        SET consumed_at = now()
      WHERE user_id = $1
        AND purpose = ANY($2::text[])
        AND consumed_at IS NULL`,
    [userId, purposes],
  );
}

export async function findChallenge(token, { client = null } = {}) {
  if (!token) return null;
  const database = client || getPool();
  const result = await database.query(
    `SELECT * FROM mfa_challenges
      WHERE challenge_token_hash = $1 AND consumed_at IS NULL AND expires_at > now()`,
    [sha256(token)],
  );
  return result.rows[0] || null;
}

async function findChallengeForUpdate(client, token) {
  if (!token) return null;
  const result = await client.query(
    `SELECT * FROM mfa_challenges
      WHERE challenge_token_hash = $1 AND consumed_at IS NULL AND expires_at > now()
      FOR UPDATE`,
    [sha256(token)],
  );
  return result.rows[0] || null;
}

export async function getFactor(factorId, { client = null } = {}) {
  if (!factorId) return null;
  const database = client || getPool();
  const result = await database.query('SELECT * FROM mfa_factors WHERE id = $1', [factorId]);
  return result.rows[0] || null;
}

async function getFactorForUpdate(client, factorId) {
  if (!factorId) return null;
  const result = await client.query('SELECT * FROM mfa_factors WHERE id = $1 FOR UPDATE', [factorId]);
  return result.rows[0] || null;
}

async function incrementChallengeAttempts(client, challengeId) {
  await client.query(
    `UPDATE mfa_challenges
        SET attempts = attempts + 1
      WHERE id = $1 AND consumed_at IS NULL`,
    [challengeId],
  );
}

async function consumeChallenge(client, challengeId) {
  const result = await client.query(
    `UPDATE mfa_challenges
        SET consumed_at = now()
      WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()
      RETURNING id`,
    [challengeId],
  );
  return Boolean(result.rows[0]);
}

export function mfaChallengeRedirectUrl(origin = config.APP_ORIGIN) {
  const target = new URL('/mfa', origin);
  target.search = '';
  target.hash = '';
  return target.href;
}

export function setMfaChallengeTransferCookie(reply, { challengeToken, returnTo = '/' }) {
  const payload = encryptStoredSecret(
    JSON.stringify({
      version: MFA_TRANSFER_VERSION,
      challenge_token: challengeToken,
      return_to: safeReturnPath(returnTo, '/'),
    }),
    'mfa-transfer',
  );
  reply.setCookie(config.MFA_CHALLENGE_COOKIE_NAME, payload, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/api/auth/mfa',
    maxAge: Math.floor(config.mfaChallengeTtlMs / 1000),
  });
}

export function readMfaChallengeTransfer(request) {
  const raw = request?.cookies?.[config.MFA_CHALLENGE_COOKIE_NAME];
  if (!raw) return null;
  const plaintext = decryptStoredSecret(raw, 'mfa-transfer');
  if (!plaintext) return null;
  try {
    const payload = JSON.parse(plaintext);
    if (payload?.version !== MFA_TRANSFER_VERSION) return null;
    if (typeof payload.challenge_token !== 'string' || payload.challenge_token.length < 20) return null;
    return {
      challengeToken: payload.challenge_token,
      returnTo: safeReturnPath(payload.return_to, '/'),
    };
  } catch {
    return null;
  }
}

export function clearMfaChallengeTransferCookie(reply) {
  reply.clearCookie(config.MFA_CHALLENGE_COOKIE_NAME, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/api/auth/mfa',
  });
}

export async function setupTotp(user, { client = null } = {}) {
  const database = client || getPool();
  const secret = generateTotpSecret();
  const factorId = randomUUID();
  const encrypted = encryptStoredSecret(secret, 'mfa-factor');
  await database.query(
    `DELETE FROM mfa_factors WHERE user_id = $1 AND type = 'totp' AND status = 'pending'`,
    [user.id],
  );
  await database.query(
    `INSERT INTO mfa_factors (id, user_id, type, secret_encrypted, status)
     VALUES ($1, $2, 'totp', $3, 'pending')`,
    [factorId, user.id, encrypted],
  );
  const challenge = await createMfaChallenge({ userId: user.id, purpose: 'setup', factorId, client });
  const accountName = user.email || user.full_name || user.id;
  return {
    factor_id: factorId,
    challenge_token: challenge.token,
    secret,
    otpauth_uri: buildOtpAuthUri({ secret, accountName, issuer: config.APP_NAME }),
    expires_at: challenge.expiresAt,
  };
}

export async function verifyTotpSetup({ user, challengeToken, code, client = null }) {
  const result = await withTransaction(async (client) => {
    const challenge = await findChallengeForUpdate(client, challengeToken);
    if (!challenge || challenge.user_id !== user.id || challenge.purpose !== 'setup') {
      return { error: badRequest('MFA challenge is invalid or expired', 'INVALID_MFA_CHALLENGE') };
    }
    if (Number(challenge.attempts) >= 5) {
      return { error: forbidden('Too many invalid MFA attempts', 'MFA_ATTEMPTS_EXCEEDED') };
    }
    const factor = await getFactorForUpdate(client, challenge.factor_id);
    if (!factor || factor.status !== 'pending') {
      return { error: badRequest('MFA factor is invalid', 'INVALID_MFA_FACTOR') };
    }
    const secret = decryptStoredSecret(factor.secret_encrypted, 'mfa-factor');
    if (!secret) throw unavailable('Stored MFA secret cannot be decrypted', 'MFA_CONFIGURATION_ERROR');
    const verification = verifyTotp(secret, code);
    if (!verification.valid) {
      await incrementChallengeAttempts(client, challenge.id);
      return { error: badRequest('Invalid authenticator code', 'INVALID_OTP') };
    }
    const factorResult = await client.query(
      `UPDATE mfa_factors
          SET status = 'enabled', confirmed_at = now(), last_used_counter = $2, updated_at = now()
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [factor.id, verification.counter],
    );
    if (!factorResult.rows[0]) {
      return { error: badRequest('MFA factor is invalid', 'INVALID_MFA_FACTOR') };
    }
    if (!await consumeChallenge(client, challenge.id)) {
      throw badRequest('MFA challenge was already used', 'INVALID_MFA_CHALLENGE');
    }
    return { factorId: factor.id, type: 'totp', status: 'enabled' };
  }, { client });

  if (result.error) throw result.error;
  return { factor_id: result.factorId, type: result.type, status: result.status };
}

async function sendSmsCode(phone, code, purpose) {
  if (!smsProviderConfigured()) {
    throw unavailable('SMS delivery is unavailable because SMS_WEBHOOK_URL and SMS_WEBHOOK_TOKEN are not configured', 'SMS_UNAVAILABLE');
  }
  const response = await fetch(config.SMS_WEBHOOK_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.SMS_WEBHOOK_TOKEN ? { authorization: `Bearer ${config.SMS_WEBHOOK_TOKEN}` } : {}),
    },
    body: JSON.stringify({ phone, code, purpose, message: `Your ${config.APP_NAME} verification code is ${code}` }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw unavailable(`SMS provider returned HTTP ${response.status}`, 'SMS_DELIVERY_FAILED');
  }
  return true;
}

export async function setupSms({ user, phoneNumber, client = null, sendCode = null }) {
  if (!sendCode && !smsProviderConfigured()) {
    throw unavailable('SMS delivery is unavailable because SMS_WEBHOOK_URL and SMS_WEBHOOK_TOKEN are not configured', 'SMS_UNAVAILABLE');
  }
  const database = client || getPool();
  const sender = sendCode || sendSmsCode;
  const phone = phoneNumber.trim();
  const factorId = randomUUID();
  const encrypted = encryptStoredSecret(phone, 'mfa-phone');
  await database.query(
    `DELETE FROM mfa_factors WHERE user_id = $1 AND type = 'sms' AND status = 'pending'`,
    [user.id],
  );
  await database.query(
    `INSERT INTO mfa_factors (id, user_id, type, phone_encrypted, status)
     VALUES ($1, $2, 'sms', $3, 'pending')`,
    [factorId, user.id, encrypted],
  );
  const code = randomDigits(6);
  const challenge = await createMfaChallenge({
    userId: user.id,
    purpose: 'setup',
    factorId,
    payload: {},
    client,
  });
  await database.query(
    `UPDATE mfa_challenges
        SET payload = jsonb_set(payload, '{code_hash}', to_jsonb($2::text))
      WHERE id = $1`,
    [challenge.id, smsCodeHash(challenge.id, factorId, code)],
  );
  try {
    await sender(phone, code, 'mfa_setup');
  } catch (error) {
    await database.query('DELETE FROM mfa_challenges WHERE id = $1', [challenge.id]);
    await database.query('DELETE FROM mfa_factors WHERE id = $1', [factorId]);
    throw error;
  }
  return { factor_id: factorId, challenge_token: challenge.token, sent: true, expires_at: challenge.expiresAt };
}

export async function verifySmsSetup({ user, challengeToken, code, client = null }) {
  const result = await withTransaction(async (client) => {
    const challenge = await findChallengeForUpdate(client, challengeToken);
    if (!challenge || challenge.user_id !== user.id || challenge.purpose !== 'setup') {
      return { error: badRequest('MFA challenge is invalid or expired', 'INVALID_MFA_CHALLENGE') };
    }
    if (Number(challenge.attempts) >= 5) {
      return { error: forbidden('Too many invalid MFA attempts', 'MFA_ATTEMPTS_EXCEEDED') };
    }
    const factor = await getFactorForUpdate(client, challenge.factor_id);
    if (!factor || factor.status !== 'pending') {
      return { error: badRequest('MFA factor is invalid', 'INVALID_MFA_FACTOR') };
    }
    if (!safeEqual(smsCodeHash(challenge.id, factor.id, code), challenge.payload?.code_hash || '')) {
      await incrementChallengeAttempts(client, challenge.id);
      return { error: badRequest('Invalid SMS code', 'INVALID_OTP') };
    }
    const factorResult = await client.query(
      `UPDATE mfa_factors
          SET status = 'enabled', confirmed_at = now(), updated_at = now()
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [factor.id],
    );
    if (!factorResult.rows[0]) {
      return { error: badRequest('MFA factor is invalid', 'INVALID_MFA_FACTOR') };
    }
    if (!await consumeChallenge(client, challenge.id)) {
      throw badRequest('MFA challenge was already used', 'INVALID_MFA_CHALLENGE');
    }
    return { factorId: factor.id, type: 'sms', status: 'enabled' };
  }, { client });

  if (result.error) throw result.error;
  return { factor_id: result.factorId, type: result.type, status: result.status };
}

export async function createLoginChallenge(user, {
  purpose = 'login',
  factors: providedFactors = null,
  sendCode = null,
  client = null,
} = {}) {
  const factors = providedFactors || await listEnabledFactors(user.id, { client });
  if (!factors.length) return null;
  const selectedFactor = factors[0];
  const sender = sendCode || sendSmsCode;

  const prepared = await withTransaction(async (transaction) => {
    // The user row serializes challenge creation. Invalidation and insertion are
    // committed together, so concurrent logins cannot leave two active login or
    // OAuth challenges for the same account.
    const userLock = await transaction.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    if (!userLock.rows[0]) throw notFound('MFA user no longer exists', 'MFA_USER_NOT_FOUND');
    await invalidatePreviousChallenges(user.id, ['login', 'oauth'], { client: transaction });

    const factor = await getFactorForUpdate(transaction, selectedFactor.id);
    if (!factor || factor.status !== 'enabled') {
      throw badRequest('MFA factor is invalid', 'INVALID_MFA_FACTOR');
    }

    const id = randomUUID();
    const token = randomToken(32);
    if (factor.type === 'sms') {
      const phone = decryptStoredSecret(factor.phone_encrypted, 'mfa-phone');
      if (!phone) throw unavailable('Stored phone number cannot be decrypted', 'MFA_CONFIGURATION_ERROR');
      const code = randomDigits(6);
      const challenge = await createMfaChallenge({
        id,
        token,
        userId: user.id,
        purpose,
        factorId: factor.id,
        payload: { code_hash: smsCodeHash(id, factor.id, code) },
        client: transaction,
      });
      return { challenge, factor, code, phone };
    }

    const challenge = await createMfaChallenge({
      id,
      token,
      userId: user.id,
      purpose,
      factorId: factor.id,
      payload: {},
      client: transaction,
    });
    return { challenge, factor, code: null, phone: null };
  }, { client });

  if (prepared.factor.type === 'sms') {
    try {
      await sender(prepared.phone, prepared.code, 'mfa_login');
    } catch (error) {
      try {
        await (client || getPool()).query('DELETE FROM mfa_challenges WHERE id = $1', [prepared.challenge.id]);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'SMS delivery failed and the reserved MFA challenge could not be removed',
        );
      }
      throw error;
    }
  }

  return {
    challenge: prepared.challenge,
    factor: prepared.factor,
    method: prepared.factor.type,
    factors,
    smsSent: prepared.factor.type === 'sms',
  };
}

export async function resendLoginCode({ challengeToken, client = null, sendCode = null }) {
  const sender = sendCode || sendSmsCode;
  const database = client || getPool();
  // Phase 1: reserve the new code inside a short transaction. The previous code
  // stays valid until the new one is actually delivered.
  const prepared = await withTransaction(async (transaction) => {
    const challenge = await findChallengeForUpdate(transaction, challengeToken);
    if (!challenge || !['login', 'oauth'].includes(challenge.purpose)) {
      throw badRequest('MFA challenge is invalid or expired', 'INVALID_MFA_CHALLENGE');
    }
    const factor = await getFactorForUpdate(transaction, challenge.factor_id);
    if (!factor || factor.type !== 'sms' || factor.status !== 'enabled') {
      throw badRequest('This MFA challenge does not support SMS', 'INVALID_MFA_CHALLENGE');
    }
    const phone = decryptStoredSecret(factor.phone_encrypted, 'mfa-phone');
    if (!phone) throw unavailable('Stored phone number cannot be decrypted', 'MFA_CONFIGURATION_ERROR');
    const pendingSince = Date.parse(challenge.payload?.pending_created_at || '');
    if (challenge.payload?.pending_code_hash && pendingSince && Date.now() - pendingSince < 60_000) {
      throw badRequest('A code was already sent. Try again in one minute.', 'MFA_RESEND_IN_PROGRESS');
    }
    const code = randomDigits(6);
    const codeHash = smsCodeHash(challenge.id, factor.id, code);
    await transaction.query(
      `UPDATE mfa_challenges
          SET payload = jsonb_set(payload, '{pending_code_hash}', to_jsonb($2::text))
                         || jsonb_set(payload, '{pending_created_at}', to_jsonb($3::text)),
              attempts = 0
        WHERE id = $1`,
      [challenge.id, codeHash, new Date().toISOString()],
    );
    return { challengeId: challenge.id, code, codeHash, phone, expiresAt: challenge.expires_at };
  }, { client });

  // Phase 2: deliver the code outside the transaction, so no database lock is
  // held while the provider is contacted.
  try {
    await sender(prepared.phone, prepared.code, 'mfa_login');
  } catch (error) {
    await database.query(
      `UPDATE mfa_challenges
          SET payload = payload - 'pending_code_hash' - 'pending_created_at'
        WHERE id = $1`,
      [prepared.challengeId],
    );
    throw error;
  }

  // Phase 3: activate the delivered code.
  await database.query(
    `UPDATE mfa_challenges
        SET payload = jsonb_set(payload, '{code_hash}', to_jsonb($2::text))
                       - 'pending_code_hash' - 'pending_created_at'
      WHERE id = $1`,
    [prepared.challengeId, prepared.codeHash],
  );
  return { sent: true, expires_at: prepared.expiresAt };
}

export async function verifyMfaChallenge({ challengeToken, code, method = null, client = null }) {
  const result = await withTransaction(async (transaction) => {
    const challenge = await findChallengeForUpdate(transaction, challengeToken);
    if (!challenge || !['login', 'oauth'].includes(challenge.purpose)) {
      return { error: badRequest('MFA challenge is invalid or expired', 'INVALID_MFA_CHALLENGE') };
    }
    if (Number(challenge.attempts) >= 5) {
      return { error: forbidden('Too many invalid MFA attempts', 'MFA_ATTEMPTS_EXCEEDED') };
    }
    const factor = await getFactorForUpdate(transaction, challenge.factor_id);
    if (!factor || factor.status !== 'enabled') {
      return { error: badRequest('MFA factor is invalid', 'INVALID_MFA_FACTOR') };
    }
    if (method && method !== factor.type) {
      return { error: badRequest('MFA method does not match this challenge', 'INVALID_MFA_CHALLENGE') };
    }

    if (factor.type === 'totp') {
      const secret = decryptStoredSecret(factor.secret_encrypted, 'mfa-factor');
      if (!secret) throw unavailable('Stored MFA secret cannot be decrypted', 'MFA_CONFIGURATION_ERROR');
      const verification = verifyTotp(secret, code);
      const previousCounter = factor.last_used_counter === null ? null : Number(factor.last_used_counter);
      if (!verification.valid || (previousCounter !== null && verification.counter <= previousCounter)) {
        await incrementChallengeAttempts(transaction, challenge.id);
        return { error: badRequest('Invalid authenticator code', 'INVALID_OTP') };
      }
      const factorResult = await transaction.query(
        `UPDATE mfa_factors
            SET last_used_counter = $2, updated_at = now()
          WHERE id = $1
            AND (last_used_counter IS NULL OR last_used_counter < $2)
          RETURNING id`,
        [factor.id, verification.counter],
      );
      if (!factorResult.rows[0]) {
        return { error: badRequest('Invalid authenticator code', 'INVALID_OTP') };
      }
    } else if (!safeEqual(smsCodeHash(challenge.id, factor.id, code), challenge.payload?.code_hash || '')) {
      await incrementChallengeAttempts(transaction, challenge.id);
      return { error: badRequest('Invalid SMS code', 'INVALID_OTP') };
    }

    if (!await consumeChallenge(transaction, challenge.id)) {
      throw badRequest('MFA challenge was already used', 'INVALID_MFA_CHALLENGE');
    }
    return { userId: challenge.user_id, factorType: factor.type, factorId: factor.id };
  }, { client });

  if (result.error) throw result.error;
  return { userId: result.userId, factorType: result.factorType, factorId: result.factorId };
}

export async function sendFactorCode({ user, factorId, client = null, sendCode = null }) {
  if (!sendCode && !smsProviderConfigured()) {
    throw unavailable('SMS delivery is unavailable because SMS_WEBHOOK_URL and SMS_WEBHOOK_TOKEN are not configured', 'SMS_UNAVAILABLE');
  }
  const database = client || getPool();
  const sender = sendCode || sendSmsCode;
  const factor = await getFactor(factorId, { client });
  if (!factor || factor.user_id !== user.id || factor.type !== 'sms') {
    throw notFound('SMS MFA factor not found', 'INVALID_MFA_FACTOR');
  }
  const phone = decryptStoredSecret(factor.phone_encrypted, 'mfa-phone');
  if (!phone) throw unavailable('Stored phone number cannot be decrypted', 'MFA_CONFIGURATION_ERROR');
  const code = randomDigits(6);
  const challenge = await createMfaChallenge({
    userId: user.id,
    purpose: 'disable',
    factorId: factor.id,
    payload: {},
    client,
  });
  await database.query(
    `UPDATE mfa_challenges
        SET payload = jsonb_set(payload, '{code_hash}', to_jsonb($2::text))
      WHERE id = $1`,
    [challenge.id, smsCodeHash(challenge.id, factor.id, code)],
  );
  try {
    await sender(phone, code, 'mfa_disable');
  } catch (error) {
    await database.query('DELETE FROM mfa_challenges WHERE id = $1', [challenge.id]);
    throw error;
  }
  return { challenge_token: challenge.token, sent: true, expires_at: challenge.expiresAt };
}

export async function disableFactor({ user, factorId, code, challengeToken = null }) {
  await withTransaction(async (client) => {
    const factor = await getFactorForUpdate(client, factorId);
    if (!factor || factor.user_id !== user.id || factor.status !== 'enabled') {
      throw notFound('MFA factor not found', 'INVALID_MFA_FACTOR');
    }
    if (factor.type === 'totp') {
      const secret = decryptStoredSecret(factor.secret_encrypted, 'mfa-factor');
      if (!secret || !verifyTotp(secret, code).valid) {
        throw badRequest('Invalid authenticator code', 'INVALID_OTP');
      }
    } else {
      const challenge = await findChallengeForUpdate(client, challengeToken);
      if (!challenge || challenge.user_id !== user.id || challenge.purpose !== 'disable' || challenge.factor_id !== factor.id) {
        throw badRequest('SMS disable challenge is invalid or expired', 'INVALID_MFA_CHALLENGE');
      }
      if (!safeEqual(smsCodeHash(challenge.id, factor.id, code), challenge.payload?.code_hash || '')) {
        throw badRequest('Invalid SMS code', 'INVALID_OTP');
      }
      if (!await consumeChallenge(client, challenge.id)) {
        throw badRequest('SMS disable challenge was already used', 'INVALID_MFA_CHALLENGE');
      }
    }
    await client.query('DELETE FROM mfa_factors WHERE id = $1', [factor.id]);
  });
  return { disabled: true };
}

export async function clearTrustedDevices(userId) {
  const result = await getPool().query('DELETE FROM trusted_devices WHERE user_id = $1', [userId]);
  return { cleared: result.rowCount };
}

export function trustedDeviceCookieOptions() {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(TRUSTED_DEVICE_TTL_MS / 1000),
  };
}

// A remembered device is a random, revocable token stored in an HttpOnly cookie.
// Only its digest is persisted, together with the MFA factor that was verified.
export async function rememberTrustedDevice({ userId, factorId, userAgent, client = null }) {
  const database = client || getPool();
  const token = randomToken(32);
  const tokenHash = sha256(token);
  const deviceHash = sha256(hmacSha256(`${userId}:${userAgent || ''}`, config.encryptionKey));
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + TRUSTED_DEVICE_TTL_MS);
  await database.query(
    `INSERT INTO trusted_devices (id, user_id, device_hash, token_hash, factor_id, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (device_hash) DO UPDATE
       SET token_hash = EXCLUDED.token_hash,
           factor_id = EXCLUDED.factor_id,
           expires_at = EXCLUDED.expires_at,
           last_used_at = now()`,
    [id, userId, deviceHash, tokenHash, factorId || null, String(userAgent || '').slice(0, 1000), expiresAt],
  );
  return { trusted: true, token, expires_at: expiresAt };
}

export async function isTrustedDevice({ request, userId, factorId, client = null }) {
  const raw = request?.cookies?.[config.TRUSTED_DEVICE_COOKIE_NAME];
  if (!raw) return false;
  const database = client || getPool();
  const result = await database.query(
    `SELECT id FROM trusted_devices
      WHERE user_id = $1
        AND factor_id = $2
        AND token_hash = $3
        AND expires_at > now()`,
    [userId, factorId, sha256(raw)],
  );
  const row = result.rows[0];
  if (!row) return false;
  await database.query('UPDATE trusted_devices SET last_used_at = now() WHERE id = $1', [row.id]);
  return true;
}
