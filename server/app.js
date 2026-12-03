import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { ZodError } from 'zod';
import config from './config.js';
import { closePool, databaseAvailable } from './db/pool.js';
import { ApiError } from './lib/errors.js';
import { safeUser } from './entities/definitions.js';
import { safeEqual, sha256 } from './lib/security.js';
import { csrfTokenForSession, findSession } from './services/auth.js';
import { registerStaticFrontend } from './services/static.js';
import authRoutes from './routes/auth.js';
import mfaRoutes from './routes/mfa.js';
import entityRoutes from './routes/entities.js';
import functionRoutes from './routes/functions.js';
import fileRoutes from './routes/files.js';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CSRF_EXEMPT_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/password/forgot',
  '/api/auth/password/reset',
]);

function requestPath(request) {
  return String(request.url || '').split('?')[0];
}

function originAllowed(origin) {
  try {
    return config.allowedOrigins.has(new URL(origin).origin);
  } catch {
    return false;
  }
}

export async function buildApp(options = {}) {
  // A fábrica pode ser injetada pelo entrypoint (por exemplo `server.js` na
  // Vercel), que precisa importar `fastify` diretamente para ser reconhecido
  // como entrypoint pelo builder da Vercel.
  const createApp = options.fastifyFactory ?? Fastify;
  const app = createApp({
    logger: options.logger ?? { level: config.LOG_LEVEL },
    bodyLimit: options.bodyLimit ?? config.MAX_UPLOAD_BYTES + 1024 * 1024,
    trustProxy: options.trustProxy ?? (config.trustedProxy.length ? [...config.trustedProxy] : false),
  });

  if (config.isProduction && !config.trustedProxy.length) {
    app.log.warn(
      'TRUSTED_PROXY_CIDRS is empty: rate limits will group every client behind a reverse proxy into one bucket',
    );
  }

  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      fileSize: config.MAX_UPLOAD_BYTES,
      files: 1,
      parts: 10,
      fields: 10,
    },
    throwFileSizeLimit: true,
  });

  app.decorateRequest('authUser', null);
  app.decorateRequest('authSession', null);
  app.decorateRequest('authCsrfToken', null);

  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/')) return;
    const rawToken = request.cookies?.[config.SESSION_COOKIE_NAME];
    if (!rawToken) return;
    const session = await findSession(rawToken);
    if (!session) return;
    const csrfToken = csrfTokenForSession(rawToken);
    if (!safeEqual(sha256(csrfToken), session.csrfTokenHash)) return;
    request.authSession = session;
    request.authUser = safeUser(session.user);
    request.authCsrfToken = csrfToken;
  });

  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/')) return;
    if (!STATE_CHANGING_METHODS.has(request.method)) return;
    const path = requestPath(request);
    if (CSRF_EXEMPT_PATHS.has(path)) return;
    if (path.startsWith('/api/auth/oauth/') && path.endsWith('/callback')) return;

    const origin = request.headers.origin;
    if (origin && !originAllowed(origin)) {
      throw new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed');
    }
    if (!origin && request.headers['sec-fetch-site'] === 'cross-site') {
      throw new ApiError(403, 'CROSS_SITE_REQUEST', 'Cross-site state-changing requests are not allowed');
    }

    const headerToken = request.headers['x-csrf-token'];
    const cookieToken = request.cookies?.[config.CSRF_COOKIE_NAME];
    if (typeof headerToken !== 'string' || typeof cookieToken !== 'string' || !headerToken || !cookieToken) {
      throw new ApiError(403, 'CSRF_TOKEN_REQUIRED', 'A valid CSRF token is required');
    }
    if (!safeEqual(headerToken, cookieToken)) {
      throw new ApiError(403, 'INVALID_CSRF_TOKEN', 'The CSRF token is invalid');
    }
    if (request.authSession) {
      if (!safeEqual(headerToken, request.authCsrfToken)) {
        throw new ApiError(403, 'INVALID_CSRF_TOKEN', 'The CSRF token is invalid');
      }
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (reply.sent) return;
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      const field = issue?.path?.join('.');
      const message = field ? `${field}: ${issue.message}` : issue?.message || 'Invalid request';
      return reply.code(400).send({ error: { message, code: 'VALIDATION_ERROR' } });
    }
    if (error instanceof ApiError) {
      if (Number.isInteger(error.retryAfter) && error.retryAfter > 0) {
        reply.header('retry-after', String(error.retryAfter));
      }
      return reply.code(error.statusCode).send({ error: { message: error.message, code: error.code } });
    }
    if (error?.statusCode === 413) {
      return reply.code(413).send({ error: { message: 'Request body is too large', code: 'PAYLOAD_TOO_LARGE' } });
    }
    if (error?.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ error: { message: 'Uploaded file is too large', code: 'FILE_TOO_LARGE' } });
    }
    if (error?.code === '23505') {
      return reply.code(409).send({ error: { message: 'A record with these values already exists', code: 'CONFLICT' } });
    }
    if (error?.code === '23503') {
      return reply.code(400).send({ error: { message: 'A referenced record does not exist', code: 'INVALID_REFERENCE' } });
    }
    if (error?.code === '22P02' || error?.code === '23502' || error?.code === '23514') {
      return reply.code(400).send({ error: { message: 'A request value has an invalid format', code: 'VALIDATION_ERROR' } });
    }
    if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: { message: 'The request could not be processed', code: 'INVALID_REQUEST' } });
    }
    request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(500).send({ error: { message: 'Internal server error', code: 'INTERNAL_ERROR' } });
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({ error: { message: 'Route not found', code: 'NOT_FOUND' } });
  });

  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/api/health', async () => ({ status: 'ok', database: await databaseAvailable() }));

  await app.register(authRoutes);
  await app.register(mfaRoutes);
  await app.register(entityRoutes);
  await app.register(functionRoutes);
  await app.register(fileRoutes);

  // In production the API also serves the built SPA, so the browser only talks to
  // a single origin. The SPA fallback never shadows /api or /health routes.
  if (config.serveFrontend) {
    await registerStaticFrontend(app, { root: config.staticDir });
  }

  app.addHook('onClose', async () => {
    await closePool();
  });

  return app;
}

export default buildApp;
