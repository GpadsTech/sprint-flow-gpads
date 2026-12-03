import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';

const rootDir = resolve(import.meta.dirname, '..');

function loadDotEnv(file) {
  if (!existsSync(file)) return;
  const content = readFileSync(file, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^export\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, name) => process.env[name] ?? match);
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadDotEnv(resolve(rootDir, '.env'));

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((value) => (typeof value === 'boolean' ? value : ['1', 'true', 'yes', 'on'].includes(value.toLowerCase())));

const optionalUrl = z.preprocess(
  (value) => (value === '' || value === undefined ? undefined : value),
  z.string().url().optional(),
);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    LOG_LEVEL: z.string().default('info'),
    APP_NAME: z.string().min(1).default('SprintFlow IDIS'),
    APP_ORIGIN: z.string().url().default('http://localhost:5173'),
    API_BASE_URL: z.string().url().optional(),
    ALLOWED_ORIGINS: z.string().default(''),
    TRUSTED_PROXY_CIDRS: z.string().default(''),
    SERVE_FRONTEND: booleanFromEnv.optional(),
    STATIC_DIR: z.string().min(1).default(resolve(rootDir, 'dist')),

    DATABASE_URL: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(1).optional()),
    DATABASE_SSL: booleanFromEnv.default(false),
    DATABASE_SSL_CA: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(1).optional()),
    VERCEL: booleanFromEnv.optional(),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

    SESSION_SECRET: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(32).optional()),
    ENCRYPTION_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(32).optional()),
    ENCRYPTION_KEY_PREVIOUS: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    SESSION_COOKIE_NAME: z.string().min(1).default('sf_session'),
    CSRF_COOKIE_NAME: z.string().min(1).default('sf_csrf'),
    MFA_CHALLENGE_COOKIE_NAME: z.string().min(1).default('sf_mfa_challenge'),
    OIDC_BIND_COOKIE_NAME: z.string().min(1).default('sf_oidc_bind'),
    TRUSTED_DEVICE_COOKIE_NAME: z.string().min(1).default('sf_trusted_device'),
    COOKIE_SECURE: booleanFromEnv.optional(),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(168),
    MFA_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(60).max(30 * 60).default(10 * 60),

    ALLOW_SELF_REGISTRATION: booleanFromEnv.default(false),
    PASSWORD_MIN_LENGTH: z.coerce.number().int().min(8).max(128).default(10),

    RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(24 * 60 * 60).default(15 * 60),
    RATE_LIMIT_IP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10_000).default(50),
    RATE_LIMIT_LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
    RATE_LIMIT_REGISTER_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
    RATE_LIMIT_OIDC_START_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(1000).default(20),
    RATE_LIMIT_EMAIL_OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
    RATE_LIMIT_OTP_RESEND_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(3),
    RATE_LIMIT_PASSWORD_RESET_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
    RATE_LIMIT_MFA_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(5),
    RATE_LIMIT_MFA_RESEND_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(3),
    RATE_LIMIT_MFA_CHALLENGE_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(10),
    RATE_LIMIT_ENTITY_BULK_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(1000).default(30),
    RATE_LIMIT_ENTITY_BULK_IP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10000).default(300),

    SMTP_HOST: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: booleanFromEnv.default(false),
    SMTP_USER: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    SMTP_PASSWORD: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    SMTP_FROM: z.string().min(3).refine((value) => /@[^@\s]+$/.test(value.trim()), 'must contain a valid email address').default('SprintFlow <no-reply@sprintflow.local>'),

    SMS_WEBHOOK_URL: optionalUrl,
    SMS_WEBHOOK_TOKEN: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),

    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    LOCAL_STORAGE_PATH: z.string().min(1).default(resolve(rootDir, 'server/storage/uploads')),
    S3_BUCKET: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    S3_REGION: z.string().default('us-east-1'),
    S3_ENDPOINT: optionalUrl,
    S3_ACCESS_KEY_ID: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    S3_SECRET_ACCESS_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    S3_FORCE_PATH_STYLE: booleanFromEnv.default(false),
    S3_SIGNED_URL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    AWS_ACCESS_KEY_ID: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    AWS_SECRET_ACCESS_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(100 * 1024 * 1024).default(10 * 1024 * 1024),
    ALLOWED_MIME_TYPES: z
      .string()
      .default('image/jpeg,image/png,image/gif,image/webp,application/pdf,text/plain,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document'),

    LLM_BASE_URL: optionalUrl,
    LLM_API_KEY: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    LLM_MODEL: z.string().default('gpt-4o-mini'),

    OIDC_GOOGLE_ISSUER: optionalUrl,
    OIDC_GOOGLE_CLIENT_ID: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    OIDC_GOOGLE_CLIENT_SECRET: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    OIDC_MICROSOFT_ISSUER: optionalUrl,
    OIDC_MICROSOFT_CLIENT_ID: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    OIDC_MICROSOFT_CLIENT_SECRET: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    OIDC_APPLE_ISSUER: optionalUrl,
    OIDC_APPLE_CLIENT_ID: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    OIDC_APPLE_CLIENT_SECRET: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    OIDC_SSO_ISSUER: optionalUrl,
    OIDC_SSO_CLIENT_ID: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
    OIDC_SSO_CLIENT_SECRET: z.preprocess((value) => (value === '' ? undefined : value), z.string().optional()),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (!env.DATABASE_URL) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['DATABASE_URL'], message: 'DATABASE_URL is required in production' });
      if (!env.SESSION_SECRET) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SESSION_SECRET'], message: 'SESSION_SECRET (at least 32 characters) is required in production' });
      if (!env.ENCRYPTION_KEY) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ENCRYPTION_KEY'], message: 'ENCRYPTION_KEY (at least 32 characters) is required in production' });
      if (env.COOKIE_SECURE !== true) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['COOKIE_SECURE'], message: 'COOKIE_SECURE=true is required in production' });
      if (!env.APP_ORIGIN.startsWith('https://')) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['APP_ORIGIN'], message: 'APP_ORIGIN must use HTTPS in production' });
      if (env.API_BASE_URL && !env.API_BASE_URL.startsWith('https://')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['API_BASE_URL'], message: 'API_BASE_URL must use HTTPS in production' });
      }
      if (env.SMS_WEBHOOK_URL && !env.SMS_WEBHOOK_URL.startsWith('https://')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SMS_WEBHOOK_URL'], message: 'SMS_WEBHOOK_URL must use HTTPS in production' });
      }
      if (env.LLM_BASE_URL && !env.LLM_BASE_URL.startsWith('https://')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['LLM_BASE_URL'], message: 'LLM_BASE_URL must use HTTPS in production' });
      }
      if (env.S3_ENDPOINT && !env.S3_ENDPOINT.startsWith('https://')) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['S3_ENDPOINT'], message: 'S3_ENDPOINT must use HTTPS in production' });
      }
      const issuerPaths = {
        OIDC_GOOGLE_ISSUER: env.OIDC_GOOGLE_ISSUER,
        OIDC_MICROSOFT_ISSUER: env.OIDC_MICROSOFT_ISSUER,
        OIDC_APPLE_ISSUER: env.OIDC_APPLE_ISSUER,
        OIDC_SSO_ISSUER: env.OIDC_SSO_ISSUER,
      };
      for (const [path, issuer] of Object.entries(issuerPaths)) {
        if (issuer && !issuer.startsWith('https://')) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message: 'OIDC issuers must use HTTPS in production' });
        }
      }
    }
    if (env.ENCRYPTION_KEY && env.SESSION_SECRET && env.ENCRYPTION_KEY === env.SESSION_SECRET) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ENCRYPTION_KEY'], message: 'ENCRYPTION_KEY must be different from SESSION_SECRET' });
    }
    const previousKeys = (env.ENCRYPTION_KEY_PREVIOUS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const seenPreviousKeys = new Set();
    previousKeys.forEach((key, index) => {
      const path = ['ENCRYPTION_KEY_PREVIOUS', index];
      if (key.length < 32) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: 'previous encryption keys must contain at least 32 characters' });
      if (key === env.SESSION_SECRET) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: 'previous encryption keys must be different from SESSION_SECRET' });
      if (key === env.ENCRYPTION_KEY) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: 'previous encryption keys must be different from ENCRYPTION_KEY' });
      if (seenPreviousKeys.has(key)) ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: 'previous encryption keys must be unique' });
      seenPreviousKeys.add(key);
    });
    if (env.STORAGE_DRIVER === 's3' && !env.S3_BUCKET) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['S3_BUCKET'], message: 'S3_BUCKET is required when STORAGE_DRIVER=s3' });
    }
    if (env.STORAGE_DRIVER === 's3') {
      const hasExplicitCredentials = Boolean(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY);
      const hasAmbientCredentials = Boolean(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY);
      if (!hasExplicitCredentials && !hasAmbientCredentials) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['S3_ACCESS_KEY_ID'],
          message: 'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required when STORAGE_DRIVER=s3',
        });
      }
    }
    if (env.NODE_ENV === 'production' && env.VERCEL) {
      if (env.STORAGE_DRIVER !== 's3') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['STORAGE_DRIVER'], message: 'STORAGE_DRIVER=s3 is required on Vercel because function filesystems are ephemeral' });
      }
      if (env.MAX_UPLOAD_BYTES > 3 * 1024 * 1024) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['MAX_UPLOAD_BYTES'], message: 'MAX_UPLOAD_BYTES must be 3 MiB or less on Vercel' });
      }
    }
  });

export function parseServerEnvironment(environment = process.env) {
  const parsed = envSchema.safeParse(environment);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`).join('; ');
    throw new Error(`Invalid server configuration: ${details}`);
  }
  return parsed.data;
}

// The CA certificate is resolved while the process boots, so a wrong path or a
// missing file fails with a clear configuration error instead of a generic 500
// in the middle of a request.
export function resolveDatabaseSslCa(value) {
  if (!value) return undefined;
  if (value.includes('-----BEGIN CERTIFICATE-----')) {
    return value.replace(/\\n/g, '\n');
  }
  const candidate = isAbsolute(value) ? value : resolve(rootDir, value);
  if (!existsSync(candidate)) {
    throw new Error(`Invalid server configuration: DATABASE_SSL_CA: file not found (${value})`);
  }
  return readFileSync(candidate, 'utf8');
}

const env = parseServerEnvironment(process.env);
const isProduction = env.NODE_ENV === 'production';
const allowedOrigins = new Set(
  [env.APP_ORIGIN, ...env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)].map(
    (origin) => new URL(origin).origin,
  ),
);

export const config = Object.freeze({
  ...env,
  rootDir,
  isProduction,
  allowedOrigins,
  apiBaseUrl: env.API_BASE_URL || env.APP_ORIGIN,
  serveFrontend: env.SERVE_FRONTEND ?? isProduction,
  staticDir: env.STATIC_DIR,
  cookieSecure: env.COOKIE_SECURE ?? isProduction,
  sessionSecret: env.SESSION_SECRET || randomBytes(48).toString('base64url'),
  encryptionKey: env.ENCRYPTION_KEY || randomBytes(48).toString('base64url'),
  previousEncryptionKeys: Object.freeze(
    (env.ENCRYPTION_KEY_PREVIOUS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  ),
  sessionTtlMs: env.SESSION_TTL_HOURS * 60 * 60 * 1000,
  mfaChallengeTtlMs: env.MFA_CHALLENGE_TTL_SECONDS * 1000,
  databaseSslCa: resolveDatabaseSslCa(env.DATABASE_SSL_CA),
  allowedMimeTypes: new Set(
    env.ALLOWED_MIME_TYPES.split(',').map((value) => value.trim().toLowerCase()).filter(Boolean),
  ),
  rateLimits: Object.freeze({
    login: Object.freeze({ maxAttempts: env.RATE_LIMIT_LOGIN_MAX_ATTEMPTS }),
    register: Object.freeze({ maxAttempts: env.RATE_LIMIT_REGISTER_MAX_ATTEMPTS }),
    oidcStart: Object.freeze({ maxAttempts: env.RATE_LIMIT_OIDC_START_MAX_ATTEMPTS }),
    emailOtp: Object.freeze({ maxAttempts: env.RATE_LIMIT_EMAIL_OTP_MAX_ATTEMPTS }),
    otpResend: Object.freeze({ maxAttempts: env.RATE_LIMIT_OTP_RESEND_MAX_ATTEMPTS }),
    passwordReset: Object.freeze({ maxAttempts: env.RATE_LIMIT_PASSWORD_RESET_MAX_ATTEMPTS }),
    passwordResetRequest: Object.freeze({ maxAttempts: env.RATE_LIMIT_PASSWORD_RESET_MAX_ATTEMPTS }),
    mfaVerify: Object.freeze({ maxAttempts: env.RATE_LIMIT_MFA_MAX_ATTEMPTS }),
    mfaSetupVerify: Object.freeze({ maxAttempts: env.RATE_LIMIT_MFA_MAX_ATTEMPTS }),
    mfaResend: Object.freeze({ maxAttempts: env.RATE_LIMIT_MFA_RESEND_MAX_ATTEMPTS }),
    mfaChallenge: Object.freeze({ maxAttempts: env.RATE_LIMIT_MFA_CHALLENGE_MAX_ATTEMPTS }),
    entityBulk: Object.freeze({
      maxAttempts: env.RATE_LIMIT_ENTITY_BULK_MAX_ATTEMPTS,
      ipMaxAttempts: env.RATE_LIMIT_ENTITY_BULK_IP_MAX_ATTEMPTS,
    }),
  }),
  trustedProxy: Object.freeze(
    env.TRUSTED_PROXY_CIDRS.split(',').map((value) => value.trim()).filter(Boolean),
  ),
  providers: Object.freeze({
    google: { issuer: env.OIDC_GOOGLE_ISSUER, clientId: env.OIDC_GOOGLE_CLIENT_ID, clientSecret: env.OIDC_GOOGLE_CLIENT_SECRET },
    microsoft: { issuer: env.OIDC_MICROSOFT_ISSUER, clientId: env.OIDC_MICROSOFT_CLIENT_ID, clientSecret: env.OIDC_MICROSOFT_CLIENT_SECRET },
    apple: { issuer: env.OIDC_APPLE_ISSUER, clientId: env.OIDC_APPLE_CLIENT_ID, clientSecret: env.OIDC_APPLE_CLIENT_SECRET },
    sso: { issuer: env.OIDC_SSO_ISSUER, clientId: env.OIDC_SSO_CLIENT_ID, clientSecret: env.OIDC_SSO_CLIENT_SECRET },
  }),
});

export default config;
