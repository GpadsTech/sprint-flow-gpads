import { createHmac, randomUUID } from 'node:crypto';
import config from '../config.js';
import { getPool, withTransaction } from '../db/pool.js';
import { safeUser } from '../entities/definitions.js';
import { conflict, unauthorized, badRequest, forbidden } from '../lib/errors.js';
import { escapeHtml } from '../lib/html.js';
import {
  hashPassword,
  hmacSha256,
  randomDigits,
  randomToken,
  safeEqual,
  sha256,
  verifyPassword,
} from '../lib/security.js';
import { queueEmail } from './email.js';

const SESSION_COOKIE_MAX_AGE = Math.floor(config.sessionTtlMs / 1000);
const PASSWORD_RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const PRE_AUTH_CSRF_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
let dummyPasswordHashPromise;

function dummyPasswordHash() {
  dummyPasswordHashPromise ||= hashPassword(randomToken(32));
  return dummyPasswordHashPromise;
}

export function emailOtpDigest(id, code) {
  // Email OTPs are low-entropy values, so their persisted digest must be keyed.
  // The versioned context also makes every legacy, public SHA-256 digest fail.
  return createHmac('sha256', config.encryptionKey)
    .update(`email-verification:v1:${id}:${code}`)
    .digest('hex');
}

export function assertPasswordResetNotRequired(user) {
  if (user?.force_password_reset) {
    throw forbidden('A password reset is required before signing in', 'PASSWORD_RESET_REQUIRED');
  }
  return user;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_COOKIE_MAX_AGE,
  };
}

export function csrfCookieOptions() {
  return {
    httpOnly: false,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_COOKIE_MAX_AGE,
  };
}

export function csrfTokenForSession(rawToken) {
  return hmacSha256(`csrf:${rawToken}`, config.sessionSecret);
}

export async function createSession({ user, request, reply, client = null }) {
  assertPasswordResetNotRequired(user);
  const database = client || getPool();
  const rawToken = randomToken(32);
  const csrfToken = csrfTokenForSession(rawToken);
  const id = randomUUID();
  const expiresAt = new Date(Date.now() + config.sessionTtlMs);
  await database.query(
    `INSERT INTO sessions
       (id, user_id, token_hash, csrf_token_hash, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      user.id,
      sha256(rawToken),
      sha256(csrfToken),
      String(request.headers['user-agent'] || '').slice(0, 1000),
      String(request.ip || '').slice(0, 200),
      expiresAt,
    ],
  );
  reply.setCookie(config.SESSION_COOKIE_NAME, rawToken, sessionCookieOptions());
  reply.setCookie(config.CSRF_COOKIE_NAME, csrfToken, csrfCookieOptions());
  return { sessionId: id, csrfToken, expiresAt };
}

export async function revokeSession(rawToken, { client = null } = {}) {
  if (!rawToken) return;
  const database = client || getPool();
  await database.query(
    `UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
    [sha256(rawToken)],
  );
}

export async function revokeAllUserSessions(userId, { client = null } = {}) {
  const database = client || getPool();
  await database.query(
    `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId],
  );
}

async function invalidateUserMfaState(userId, { client = null } = {}) {
  const database = client || getPool();
  await database.query('DELETE FROM trusted_devices WHERE user_id = $1', [userId]);
  await database.query(
    `UPDATE mfa_challenges
        SET consumed_at = now()
      WHERE user_id = $1 AND consumed_at IS NULL`,
    [userId],
  );
}

export async function findSession(rawToken, { client = null } = {}) {
  if (!rawToken) return null;
  const database = client || getPool();
  const result = await database.query(
    `SELECT s.id AS session_id, s.token_hash, s.csrf_token_hash, s.expires_at,
            u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
        AND u.disabled = false
        AND u.force_password_reset = false`,
    [sha256(rawToken)],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.session_id,
    tokenHash: row.token_hash,
    csrfTokenHash: row.csrf_token_hash,
    expiresAt: row.expires_at,
    user: row,
  };
}

export async function getUserByEmail(email, { client = null } = {}) {
  const database = client || getPool();
  const result = await database.query('SELECT * FROM users WHERE lower(email) = lower($1) LIMIT 1', [email]);
  return result.rows[0] || null;
}

export async function getUserById(id, { client = null } = {}) {
  const database = client || getPool();
  const result = await database.query('SELECT * FROM users WHERE id = $1', [id]);
  return result.rows[0] || null;
}

export async function createAuthToken({ userId, purpose, token = randomToken(32), metadata = {}, expiresAt, client = null }) {
  const database = client || getPool();
  const id = randomUUID();
  const tokenHash = sha256(token);
  await database.query(
    `INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, userId, purpose, tokenHash, expiresAt, metadata],
  );
  return { id, token };
}

export async function createEmailOtp({ userId, client = null }) {
  const database = client || getPool();
  await database.query(
    `UPDATE auth_tokens
        SET consumed_at = now()
      WHERE user_id = $1 AND purpose = 'email_verification' AND consumed_at IS NULL`,
    [userId],
  );
  const id = randomUUID();
  const code = randomDigits(6);
  const tokenHash = emailOtpDigest(id, code);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await database.query(
    `INSERT INTO auth_tokens (id, user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, 'email_verification', $3, $4)`,
    [id, userId, tokenHash, expiresAt],
  );
  return { id, code, expiresAt };
}

export async function verifyLatestEmailOtp({ userId, code, client = null }) {
  return withTransaction(async (transaction) => {
    const result = await transaction.query(
      `SELECT * FROM auth_tokens
        WHERE user_id = $1 AND purpose = 'email_verification' AND consumed_at IS NULL AND expires_at > now()
        ORDER BY created_at DESC LIMIT 1
        FOR UPDATE`,
      [userId],
    );
    const token = result.rows[0];
    if (!token || Number(token.attempts) >= 5) return false;
    const expected = emailOtpDigest(token.id, code);
    if (!safeEqual(expected, token.token_hash)) {
      await transaction.query('UPDATE auth_tokens SET attempts = attempts + 1 WHERE id = $1', [token.id]);
      return false;
    }
    const consumed = await transaction.query(
      `UPDATE auth_tokens
          SET consumed_at = now()
        WHERE id = $1 AND consumed_at IS NULL
        RETURNING id`,
      [token.id],
    );
    return Boolean(consumed.rows[0]);
  }, { client });
}

export async function consumeAuthToken({ token, purpose, userId = null, client = null }) {
  if (!token) return null;
  const database = client || getPool();
  const values = [sha256(token), purpose];
  let userClause = '';
  if (userId) {
    values.push(userId);
    userClause = `AND user_id = $${values.length}`;
  }
  const result = await database.query(
    `UPDATE auth_tokens
        SET consumed_at = now()
      WHERE token_hash = $1 AND purpose = $2 ${userClause}
        AND consumed_at IS NULL AND expires_at > now()
      RETURNING *`,
    values,
  );
  return result.rows[0] || null;
}

export async function registerUser({ email, password, fullName = '', invitationToken = null, client: databaseClient = null }) {
  const normalizedEmail = email.trim().toLowerCase();
  const invitationValue = typeof invitationToken === 'string' ? invitationToken.trim() : '';
  return withTransaction(async (client) => {
    const existing = await getUserByEmail(normalizedEmail, { client });
    let invitation = null;
    if (invitationValue) {
      invitation = await consumeAuthToken({ token: invitationValue, purpose: 'invitation', client });
      if (!invitation) throw badRequest('Invitation token is invalid or expired', 'INVALID_INVITATION');
      if (invitation.user_id !== existing?.id) {
        throw badRequest('Invitation token does not match this email', 'INVALID_INVITATION');
      }
    } else {
      // The registration policy is enforced here, so every caller is covered:
      // without a valid invitation, self-registration is only possible when the
      // operator explicitly enabled it.
      if (!config.ALLOW_SELF_REGISTRATION) {
        throw badRequest('Self-registration is disabled', 'REGISTRATION_DISABLED');
      }
      if (existing) {
        throw conflict('An account with this email already exists', 'EMAIL_ALREADY_EXISTS');
      }
    }

    const passwordHash = await hashPassword(password);
    let user;
    if (existing) {
      const result = await client.query(
        `UPDATE users
            SET email = $2, password_hash = $3, full_name = COALESCE(NULLIF($4, ''), full_name),
                email_verified = false, force_password_reset = false, updated_date = now()
          WHERE id = $1 RETURNING *`,
        [existing.id, normalizedEmail, passwordHash, fullName.trim()],
      );
      user = result.rows[0];
      // A password change invalidates sessions and MFA shortcuts created with
      // the old credential.
      await revokeAllUserSessions(user.id, { client });
      await invalidateUserMfaState(user.id, { client });
    } else {
      const id = randomUUID();
      const result = await client.query(
        `INSERT INTO users (id, email, full_name, role, password_hash, email_verified, created_by_id)
         VALUES ($1, $2, $3, 'user', $4, false, $5) RETURNING *`,
        [id, normalizedEmail, fullName.trim() || null, passwordHash, null],
      );
      user = result.rows[0];
    }

    const otp = await createEmailOtp({ userId: user.id, client });
    const html = `<p>Seu código de verificação do ${escapeHtml(config.APP_NAME)} é <strong>${otp.code}</strong>.</p><p>Ele expira em 15 minutos.</p>`;
    await queueEmail(
      { to: normalizedEmail, subject: `${config.APP_NAME}: código de verificação`, html, text: `Seu código é ${otp.code}.`, template: 'email_verification' },
      { client },
    );
    return { user: safeUser(user), verificationQueued: true };
  }, { client: databaseClient });
}

export async function authenticatePassword({ email, password, client = null }) {
  const user = await getUserByEmail(email.trim().toLowerCase(), { client });
  const encoded = user?.password_hash || await dummyPasswordHash();
  const passwordMatches = await verifyPassword(password, encoded);
  if (!user || !user.password_hash || !passwordMatches) {
    throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }
  if (user.disabled || !user.email_verified) {
    throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }
  assertPasswordResetNotRequired(user);
  return user;
}

export async function requestPasswordReset(email, {
  client: databaseClient = null,
  queue = queueEmail,
} = {}) {
  const user = await getUserByEmail(email.trim().toLowerCase(), { client: databaseClient });
  if (!user || user.disabled || !user.email) return { queued: false };
  const token = randomToken(32);

  await withTransaction(async (client) => {
    // Serialize reset issuance and consumption on the user row. Issuing a new
    // link invalidates every older outstanding link for the same account.
    const userLock = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    if (!userLock.rows[0]) {
      throw badRequest('Account no longer exists', 'ACCOUNT_NOT_FOUND');
    }
    await client.query(
      `UPDATE auth_tokens
          SET consumed_at = now()
        WHERE user_id = $1 AND purpose = 'password_reset' AND consumed_at IS NULL`,
      [user.id],
    );
    await createAuthToken({
      userId: user.id,
      purpose: 'password_reset',
      token,
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TOKEN_TTL_MS),
      client,
    });
  }, { client: databaseClient });

  const link = `${config.APP_ORIGIN.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
  await queue({
    to: user.email,
    subject: `${config.APP_NAME}: redefinição de senha`,
    html: `<p>Use este link para redefinir sua senha:</p><p><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p><p>O link expira em uma hora.</p>`,
    text: `Redefina sua senha: ${link}`,
    template: 'password_reset',
  });
  return { queued: true };
}

export async function resetPassword({ token, newPassword, client: databaseClient = null }) {
  return withTransaction(async (client) => {
    const tokenHash = sha256(token);
    // Resolve the user before locking any row. The user row is then always the
    // first lock, matching requestPasswordReset and avoiding a user/token lock
    // inversion during concurrent issuance and reset.
    const candidate = await client.query(
      `SELECT id, user_id FROM auth_tokens
        WHERE token_hash = $1 AND purpose = 'password_reset'
        LIMIT 1`,
      [tokenHash],
    );
    const candidateToken = candidate.rows[0];
    if (!candidateToken) throw badRequest('Reset token is invalid or expired', 'INVALID_RESET_TOKEN');

    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [candidateToken.user_id]);
    const recordResult = await client.query(
      `SELECT * FROM auth_tokens
        WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()
        FOR UPDATE`,
      [candidateToken.id],
    );
    const record = recordResult.rows[0];
    if (!record) throw badRequest('Reset token is invalid or expired', 'INVALID_RESET_TOKEN');

    const latestResult = await client.query(
      `SELECT id FROM auth_tokens
        WHERE user_id = $1 AND purpose = 'password_reset' AND consumed_at IS NULL AND expires_at > now()
        ORDER BY reset_version DESC NULLS LAST, created_at DESC, id DESC
        LIMIT 1`,
      [record.user_id],
    );
    if (latestResult.rows[0]?.id !== record.id) {
      throw badRequest('Reset token is invalid or expired', 'INVALID_RESET_TOKEN');
    }

    const passwordHash = await hashPassword(newPassword);
    await client.query(
      `UPDATE auth_tokens
          SET consumed_at = now()
        WHERE user_id = $1 AND purpose = 'password_reset' AND consumed_at IS NULL`,
      [record.user_id],
    );
    await client.query(
      `UPDATE users SET password_hash = $2, force_password_reset = false, updated_date = now() WHERE id = $1`,
      [record.user_id, passwordHash],
    );
    await revokeAllUserSessions(record.user_id, { client });
    await invalidateUserMfaState(record.user_id, { client });
    return { reset: true };
  }, { client: databaseClient });
}

export async function ensurePreAuthCsrf(reply, existingToken = null) {
  if (typeof existingToken === 'string' && PRE_AUTH_CSRF_TOKEN_PATTERN.test(existingToken)) {
    return existingToken;
  }
  const token = randomToken(24);
  reply.setCookie(config.CSRF_COOKIE_NAME, token, csrfCookieOptions());
  return token;
}
