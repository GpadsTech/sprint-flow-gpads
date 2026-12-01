import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import config from '../config.js';
import { getPool, withTransaction } from '../db/pool.js';
import { safeUser } from '../entities/definitions.js';
import { badRequest, notFound, unauthorized } from '../lib/errors.js';
import { safeReturnPath } from '../lib/html.js';
import { hashPassword } from '../lib/security.js';
import {
  authenticatePassword,
  createEmailOtp,
  createSession,
  ensurePreAuthCsrf,
  getUserByEmail,
  registerUser,
  requestPasswordReset,
  resetPassword,
  revokeSession,
  verifyLatestEmailOtp,
} from '../services/auth.js';
import { queueEmail } from '../services/email.js';
import {
  clearMfaChallengeTransferCookie,
  createLoginChallenge,
  isTrustedDevice,
  listEnabledFactors,
  mfaChallengeRedirectUrl,
  setMfaChallengeTransferCookie,
} from '../services/mfa.js';
import {
  completeOidcLogin,
  enabledProviders,
  getProviderConfig,
  oidcBindingCookieOptions,
  startOidcLogin,
  supportedProviders,
} from '../services/oidc.js';
import { enforceRateLimit, releaseRateLimit } from '../services/rate-limit.js';

const loginSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(1024),
}).strict();

export const registerSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(config.PASSWORD_MIN_LENGTH).max(128),
  full_name: z.string().max(300).optional(),
  invitation_token: z.string().min(16).max(512).optional(),
  invitationToken: z.string().min(16).max(512).optional(),
}).strict().transform((value) => ({
  email: value.email,
  password: value.password,
  fullName: value.full_name?.trim() || '',
  // One canonical field: both spellings are accepted on the wire, but only the
  // canonical value is ever used to consume an invitation.
  invitationToken: value.invitation_token || value.invitationToken || null,
}));

const otpSchema = z.object({
  email: z.string().email().max(320),
  otpCode: z.string().regex(/^\d{6}$/).optional(),
  code: z.string().regex(/^\d{6}$/).optional(),
}).strict().refine((value) => value.otpCode || value.code, { message: 'A six-digit OTP code is required' });

async function loginChallengeResponse(user, request) {
  const factors = await listEnabledFactors(user.id);
  if (!factors.length) return null;
  // A remembered device was verified for this factor: the MFA step is skipped.
  if (await isTrustedDevice({ request, userId: user.id, factorId: factors[0].id })) return null;
  await enforceRateLimit(request, {
    action: 'mfa_challenge',
    identity: user.id,
    maxAttempts: config.rateLimits.mfaChallenge.maxAttempts,
    code: 'MFA_RATE_LIMITED',
  });
  const login = await createLoginChallenge(user, { factors });
  if (!login) return null;
  return {
    mfa_required: true,
    mfa_challenge_token: login.challenge.token,
    methods: [login.method],
    expires_at: login.challenge.expiresAt,
  };
}

function isLocalRequest(request) {
  const address = request.raw.socket.remoteAddress;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

export default async function authRoutes(fastify) {
  fastify.get('/api/auth/first-admin/status', async (request) => {
    if (config.NODE_ENV !== 'development' || !isLocalRequest(request)) return { required: false };
    const result = await getPool().query('SELECT EXISTS (SELECT 1 FROM users) AS has_users');
    return { required: !result.rows[0].has_users };
  });

  fastify.post('/api/auth/first-admin', async (request, reply) => {
    if (config.NODE_ENV !== 'development' || !isLocalRequest(request)) {
      throw notFound('Initial setup is unavailable', 'NOT_FOUND');
    }
    const body = z.object({
      email: z.string().email().max(320),
      full_name: z.string().trim().max(300).optional(),
      password: z.string().min(config.PASSWORD_MIN_LENGTH).max(128),
    }).strict().parse(request.body || {});
    const email = body.email.trim().toLowerCase();
    const passwordHash = await hashPassword(body.password);
    return withTransaction(async (client) => {
      await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
      const existing = await client.query('SELECT id FROM users LIMIT 1');
      if (existing.rows.length) throw badRequest('Initial setup has already been completed', 'SETUP_COMPLETE');
      const result = await client.query(
        `INSERT INTO users (id, email, full_name, role, password_hash, email_verified)
         VALUES ($1, $2, $3, 'admin', $4, true) RETURNING *`,
        [randomUUID(), email, body.full_name?.trim() || null, passwordHash],
      );
      const user = result.rows[0];
      const session = await createSession({ user, request, reply, client });
      return { user: safeUser(user), csrfToken: session.csrfToken };
    });
  });

  fastify.get('/api/auth/options', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const csrfToken = request.authUser && request.authCsrfToken
      ? request.authCsrfToken
      : await ensurePreAuthCsrf(reply, request.cookies?.[config.CSRF_COOKIE_NAME]);
    return {
      app_name: config.APP_NAME,
      enable_username_password: true,
      allow_registration: config.ALLOW_SELF_REGISTRATION,
      oauth_providers: enabledProviders(),
      mfa_policy: 'optional',
      csrfToken,
    };
  });

  fastify.get('/api/auth/session', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (!request.authUser) return { user: null, csrfToken: null };
    if (request.cookies?.[config.CSRF_COOKIE_NAME] !== request.authCsrfToken) {
      reply.setCookie(config.CSRF_COOKIE_NAME, request.authCsrfToken, {
        httpOnly: false,
        secure: config.cookieSecure,
        sameSite: 'lax',
        path: '/',
      });
    }
    return {
      user: safeUser(request.authUser),
      csrfToken: request.authCsrfToken,
    };
  });

  fastify.post('/api/auth/login', async (request, reply) => {
    const body = loginSchema.parse(request.body || {});
    const identity = body.email.trim().toLowerCase();
    await enforceRateLimit(request, {
      action: 'login',
      identity,
      maxAttempts: config.rateLimits.login.maxAttempts,
      code: 'LOGIN_RATE_LIMITED',
    });
    const user = await authenticatePassword({ ...body, request, reply });
    await releaseRateLimit(request, {
      action: 'login',
      identity,
      maxAttempts: config.rateLimits.login.maxAttempts,
    });
    const challenge = await loginChallengeResponse(user, request);
    if (challenge) return reply.code(200).send(challenge);
    const session = await createSession({ user, request, reply });
    return { user: safeUser(user), csrfToken: session.csrfToken };
  });

  fastify.post('/api/auth/register', async (request, reply) => {
    const body = registerSchema.parse(request.body || {});
    const identity = body.email.trim().toLowerCase();
    await enforceRateLimit(request, {
      action: 'register',
      identity,
      maxAttempts: config.rateLimits.register.maxAttempts,
      code: 'REGISTER_RATE_LIMITED',
    });
    if (!config.ALLOW_SELF_REGISTRATION && !body.invitationToken) {
      throw badRequest('Self-registration is disabled', 'REGISTRATION_DISABLED');
    }
    const result = await registerUser({ ...body, request, reply });
    const csrfToken = await ensurePreAuthCsrf(reply, request.cookies?.[config.CSRF_COOKIE_NAME]);
    return { user: result.user, csrfToken };
  });

  fastify.post('/api/auth/logout', { preHandler: authenticate }, async (request, reply) => {
    const rawToken = request.cookies?.[config.SESSION_COOKIE_NAME];
    await revokeSession(rawToken);
    reply.clearCookie(config.SESSION_COOKIE_NAME, { path: '/', secure: config.cookieSecure, sameSite: 'lax' });
    reply.clearCookie(config.CSRF_COOKIE_NAME, { path: '/', secure: config.cookieSecure, sameSite: 'lax' });
    return { success: true };
  });

  fastify.post('/api/auth/verify-otp', async (request, reply) => {
    const body = otpSchema.parse(request.body || {});
    const identity = body.email.trim().toLowerCase();
    await enforceRateLimit(request, {
      action: 'email_otp',
      identity,
      maxAttempts: config.rateLimits.emailOtp.maxAttempts,
      code: 'EMAIL_OTP_RATE_LIMITED',
    });
    const user = await getUserByEmail(body.email);
    if (!user) throw unauthorized('Invalid or expired verification code', 'INVALID_OTP');
    const code = body.otpCode || body.code;
    const valid = await verifyLatestEmailOtp({ userId: user.id, code });
    if (!valid) throw unauthorized('Invalid or expired verification code', 'INVALID_OTP');
    await releaseRateLimit(request, {
      action: 'email_otp',
      identity,
      maxAttempts: config.rateLimits.emailOtp.maxAttempts,
    });
    const result = await getPool().query(
      `UPDATE users SET email_verified = true, updated_date = now() WHERE id = $1 RETURNING *`,
      [user.id],
    );
    const verifiedUser = result.rows[0];
    const challenge = await loginChallengeResponse(verifiedUser, request);
    if (challenge) return reply.code(200).send(challenge);
    const session = await createSession({ user: verifiedUser, request, reply });
    return { user: safeUser(verifiedUser), csrfToken: session.csrfToken };
  });

  fastify.post('/api/auth/resend-otp', async (request, reply) => {
    const body = z.object({ email: z.string().email().max(320) }).strict().parse(request.body || {});
    const identity = body.email.trim().toLowerCase();
    await enforceRateLimit(request, {
      action: 'otp_resend',
      identity,
      maxAttempts: config.rateLimits.otpResend.maxAttempts,
      code: 'OTP_RESEND_RATE_LIMITED',
    });
    const user = await getUserByEmail(body.email);
    if (user && !user.email_verified && !user.disabled) {
      const otp = await createEmailOtp({ userId: user.id });
      await queueEmail({
        to: user.email,
        subject: `${config.APP_NAME}: novo código de verificação`,
        html: `<p>Seu novo código de verificação é <strong>${otp.code}</strong>.</p><p>Ele expira em 15 minutos.</p>`,
        text: `Seu novo código é ${otp.code}.`,
        template: 'email_verification',
      });
    }
    return reply.code(202).send({ queued: true });
  });

  fastify.post('/api/auth/password/forgot', async (request) => {
    const body = z.object({ email: z.string().email().max(320) }).strict().parse(request.body || {});
    const identity = body.email.trim().toLowerCase();
    await enforceRateLimit(request, {
      action: 'password_reset_request',
      identity,
      maxAttempts: config.rateLimits.passwordResetRequest.maxAttempts,
      code: 'PASSWORD_RESET_RATE_LIMITED',
    });
    await requestPasswordReset(body.email, { request });
    return { queued: true };
  });

  fastify.post('/api/auth/password/reset', async (request) => {
    const body = z.object({
      token: z.string().min(16).max(512).optional(),
      resetToken: z.string().min(16).max(512).optional(),
      newPassword: z.string().min(config.PASSWORD_MIN_LENGTH).max(128),
    }).strict().refine((value) => value.token || value.resetToken, { message: 'A reset token is required' }).parse(request.body || {});
    const token = body.token || body.resetToken;
    await enforceRateLimit(request, {
      action: 'password_reset',
      identity: token,
      maxAttempts: config.rateLimits.passwordReset.maxAttempts,
      code: 'PASSWORD_RESET_RATE_LIMITED',
    });
    await resetPassword({ token, newPassword: body.newPassword });
    await releaseRateLimit(request, {
      action: 'password_reset',
      identity: token,
      maxAttempts: config.rateLimits.passwordReset.maxAttempts,
    });
    return { success: true };
  });

  fastify.get('/api/auth/oauth/:provider/start', async (request, reply) => {
    const provider = String(request.params.provider || '').toLowerCase();
    if (!supportedProviders().includes(provider)) {
      throw badRequest('Unsupported OIDC provider', 'OIDC_PROVIDER_NOT_FOUND');
    }
    getProviderConfig(provider);
    await enforceRateLimit(request, {
      action: 'oidc_start',
      // The provider is not a user identity. Limiting it globally would let a
      // small number of requests block every user of that provider.
      identity: '',
      maxAttempts: config.rateLimits.oidcStart.maxAttempts,
      ipMaxAttempts: config.rateLimits.oidcStart.maxAttempts,
      code: 'OIDC_RATE_LIMITED',
    });
    const returnTo = safeReturnPath(request.query?.return_to || request.query?.returnTo, '/');
    const result = await startOidcLogin({
      provider,
      returnTo,
      browserToken: request.cookies?.[config.OIDC_BIND_COOKIE_NAME],
    });
    reply.setCookie(config.OIDC_BIND_COOKIE_NAME, result.browserToken, oidcBindingCookieOptions());
    return reply.redirect(result.authorizationUrl, 302);
  });

  fastify.get('/api/auth/oauth/:provider/callback', async (request, reply) => {
    const provider = String(request.params.provider || '').toLowerCase();
    if (!supportedProviders().includes(provider)) {
      throw badRequest('Unsupported OIDC provider', 'OIDC_PROVIDER_NOT_FOUND');
    }
    const result = await completeOidcLogin({ provider, request });
    // Keep the short-lived binding cookie until it expires. A second OIDC tab
    // may still have a transaction bound to the same browser token.
    if (result.mfaRequired) {
      setMfaChallengeTransferCookie(reply, {
        challengeToken: result.challengeToken,
        returnTo: result.returnTo,
      });
      return reply.redirect(mfaChallengeRedirectUrl(), 302);
    }
    clearMfaChallengeTransferCookie(reply);
    const session = await createSession({ user: result.user, request, reply });
    if (String(request.headers.accept || '').includes('application/json')) {
      return { user: safeUser(result.user), csrfToken: session.csrfToken };
    }
    return reply.redirect(safeReturnPath(result.returnTo, '/'), 302);
  });
}

export async function authenticate(request) {
  if (!request.authUser) throw unauthorized();
  return request.authUser;
}
