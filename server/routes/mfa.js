import { z } from 'zod';
import config from '../config.js';
import { safeUser } from '../entities/definitions.js';
import { badRequest } from '../lib/errors.js';
import { createSession } from '../services/auth.js';
import {
  clearMfaChallengeTransferCookie,
  clearTrustedDevices,
  disableFactor,
  findChallenge,
  getFactor,
  listEnabledFactors,
  readMfaChallengeTransfer,
  rememberTrustedDevice,
  resendLoginCode,
  sendFactorCode,
  setupSms,
  setupTotp,
  trustedDeviceCookieOptions,
  verifyMfaChallenge,
  verifySmsSetup,
  verifyTotpSetup,
} from '../services/mfa.js';
import { enforceRateLimit, releaseRateLimit } from '../services/rate-limit.js';
import { authenticate } from './auth.js';

const challengeCodeSchema = z.object({
  challenge_token: z.string().min(20).max(512).optional(),
  code: z.string().regex(/^\d{6}$/),
  method: z.enum(['totp', 'sms']).optional(),
  remember_device: z.boolean().optional(),
}).strict();

function resolveChallengeToken(request, body) {
  const transfer = readMfaChallengeTransfer(request);
  return {
    transfer,
    token: body.challenge_token || transfer?.challengeToken || null,
  };
}

export default async function mfaRoutes(fastify) {
  fastify.get('/api/auth/mfa/status', { preHandler: authenticate }, async (request) => {
    const factors = await listEnabledFactors(request.authUser.id);
    return {
      enabled: factors.length > 0,
      methods: factors.map((factor) => factor.type),
      factors,
    };
  });

  fastify.get('/api/auth/mfa/challenge', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const transfer = readMfaChallengeTransfer(request);
    if (!transfer) throw badRequest('MFA challenge is invalid or expired', 'INVALID_MFA_CHALLENGE');
    const challenge = await findChallenge(transfer.challengeToken);
    if (!challenge || !['login', 'oauth'].includes(challenge.purpose)) {
      clearMfaChallengeTransferCookie(reply);
      throw badRequest('MFA challenge is invalid or expired', 'INVALID_MFA_CHALLENGE');
    }
    const factor = await getFactor(challenge.factor_id);
    if (!factor || factor.status !== 'enabled') {
      clearMfaChallengeTransferCookie(reply);
      throw badRequest('MFA challenge is invalid or expired', 'INVALID_MFA_CHALLENGE');
    }
    return {
      mfa_required: true,
      methods: [factor.type],
      expires_at: challenge.expires_at,
      return_to: transfer.returnTo,
    };
  });

  fastify.post('/api/auth/mfa/verify', async (request, reply) => {
    const body = challengeCodeSchema.parse(request.body || {});
    const challenge = resolveChallengeToken(request, body);
    await enforceRateLimit(request, {
      action: 'mfa_verify',
      identity: challenge.token || 'missing',
      maxAttempts: config.rateLimits.mfaVerify.maxAttempts,
      code: 'MFA_RATE_LIMITED',
    });
    const result = await verifyMfaChallenge({
      challengeToken: challenge.token,
      code: body.code,
      method: body.method,
    });
    await releaseRateLimit(request, {
      action: 'mfa_verify',
      identity: challenge.token || 'missing',
      maxAttempts: config.rateLimits.mfaVerify.maxAttempts,
    });
    const user = await import('../services/auth.js').then(({ getUserById }) => getUserById(result.userId));
    if (!user) throw badRequest('MFA user no longer exists', 'INVALID_MFA_CHALLENGE');
    if (body.remember_device) {
      const trusted = await rememberTrustedDevice({
        userId: user.id,
        factorId: result.factorId,
        userAgent: request.headers['user-agent'],
      });
      reply.setCookie(config.TRUSTED_DEVICE_COOKIE_NAME, trusted.token, trustedDeviceCookieOptions());
    }
    clearMfaChallengeTransferCookie(reply);
    const session = await createSession({ user, request, reply });
    return { user: safeUser(user), csrfToken: session.csrfToken };
  });

  fastify.post('/api/auth/mfa/exchange', async (request, reply) => {
    const body = challengeCodeSchema.parse(request.body || {});
    const challenge = resolveChallengeToken(request, body);
    await enforceRateLimit(request, {
      action: 'mfa_verify',
      identity: challenge.token || 'missing',
      maxAttempts: config.rateLimits.mfaVerify.maxAttempts,
      code: 'MFA_RATE_LIMITED',
    });
    const result = await verifyMfaChallenge({
      challengeToken: challenge.token,
      code: body.code,
      method: body.method,
    });
    await releaseRateLimit(request, {
      action: 'mfa_verify',
      identity: challenge.token || 'missing',
      maxAttempts: config.rateLimits.mfaVerify.maxAttempts,
    });
    const user = await import('../services/auth.js').then(({ getUserById }) => getUserById(result.userId));
    if (!user) throw badRequest('MFA user no longer exists', 'INVALID_MFA_CHALLENGE');
    clearMfaChallengeTransferCookie(reply);
    const session = await createSession({ user, request, reply });
    return { user: safeUser(user), csrfToken: session.csrfToken };
  });

  fastify.post('/api/auth/mfa/resend', async (request) => {
    const body = z.object({ challenge_token: z.string().min(20).max(512).optional() }).strict().parse(request.body || {});
    const challenge = resolveChallengeToken(request, body);
    await enforceRateLimit(request, {
      action: 'mfa_resend',
      identity: challenge.token || 'missing',
      maxAttempts: config.rateLimits.mfaResend.maxAttempts,
      code: 'MFA_RATE_LIMITED',
    });
    return resendLoginCode({ challengeToken: challenge.token });
  });

  fastify.post('/api/auth/mfa/totp/setup', { preHandler: authenticate }, async (request) => {
    return setupTotp(request.authUser);
  });

  fastify.post('/api/auth/mfa/totp/verify', { preHandler: authenticate }, async (request) => {
    const body = z.object({
      challenge_token: z.string().min(20).max(512),
      code: z.string().regex(/^\d{6}$/),
    }).strict().parse(request.body || {});
    await enforceRateLimit(request, {
      action: 'mfa_setup_verify',
      identity: body.challenge_token,
      maxAttempts: config.rateLimits.mfaSetupVerify.maxAttempts,
      code: 'MFA_RATE_LIMITED',
    });
    const result = await verifyTotpSetup({ user: request.authUser, ...body });
    await releaseRateLimit(request, {
      action: 'mfa_setup_verify',
      identity: body.challenge_token,
      maxAttempts: config.rateLimits.mfaSetupVerify.maxAttempts,
    });
    return result;
  });

  fastify.post('/api/auth/mfa/sms/send-code', { preHandler: authenticate }, async (request) => {
    const body = z.object({
      phone_number: z.string().min(5).max(30).optional(),
      factor_id: z.string().min(1).max(128).optional(),
    }).strict().refine((value) => Boolean(value.phone_number) !== Boolean(value.factor_id), {
      message: 'Provide either phone_number or factor_id',
    }).parse(request.body || {});
    await enforceRateLimit(request, {
      action: 'mfa_resend',
      identity: body.factor_id || body.phone_number,
      maxAttempts: config.rateLimits.mfaResend.maxAttempts,
      code: 'MFA_RATE_LIMITED',
    });
    if (body.factor_id) return sendFactorCode({ user: request.authUser, factorId: body.factor_id });
    return setupSms({ user: request.authUser, phoneNumber: body.phone_number });
  });

  fastify.post('/api/auth/mfa/sms/verify', { preHandler: authenticate }, async (request) => {
    const body = z.object({
      challenge_token: z.string().min(20).max(512),
      code: z.string().regex(/^\d{6}$/),
    }).strict().parse(request.body || {});
    await enforceRateLimit(request, {
      action: 'mfa_setup_verify',
      identity: body.challenge_token,
      maxAttempts: config.rateLimits.mfaSetupVerify.maxAttempts,
      code: 'MFA_RATE_LIMITED',
    });
    const result = await verifySmsSetup({ user: request.authUser, ...body });
    await releaseRateLimit(request, {
      action: 'mfa_setup_verify',
      identity: body.challenge_token,
      maxAttempts: config.rateLimits.mfaSetupVerify.maxAttempts,
    });
    return result;
  });

  fastify.post('/api/auth/mfa/disable', { preHandler: authenticate }, async (request) => {
    const body = z.object({
      factor_id: z.string().min(1).max(128),
      code: z.string().regex(/^\d{6}$/),
      challenge_token: z.string().min(20).max(512).optional(),
    }).strict().parse(request.body || {});
    await enforceRateLimit(request, {
      action: 'mfa_verify',
      identity: body.challenge_token || body.factor_id,
      maxAttempts: config.rateLimits.mfaVerify.maxAttempts,
      code: 'MFA_RATE_LIMITED',
    });
    const result = await disableFactor({ user: request.authUser, ...body });
    await releaseRateLimit(request, {
      action: 'mfa_verify',
      identity: body.challenge_token || body.factor_id,
      maxAttempts: config.rateLimits.mfaVerify.maxAttempts,
    });
    return result;
  });

  fastify.post('/api/auth/mfa/trusted-devices/clear', { preHandler: authenticate }, async (request, reply) => {
    const result = await clearTrustedDevices(request.authUser.id);
    reply.clearCookie(config.TRUSTED_DEVICE_COOKIE_NAME, {
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: 'lax',
      path: '/',
    });
    return result;
  });
}
