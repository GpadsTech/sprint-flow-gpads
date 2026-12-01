import config from '../config.js';
import { withTransaction } from '../db/pool.js';
import { tooManyRequests } from '../lib/errors.js';
import { hmacSha256, sha256 } from '../lib/security.js';

function bucketSpecs({ request, identity, maxAttempts, ipMaxAttempts }) {
  const values = [
    {
      scope: 'identity',
      subject: typeof identity === 'string' ? identity.trim() : '',
      limit: maxAttempts,
    },
    {
      scope: 'ip',
      subject: String(request?.ip || '').trim() || 'unknown',
      limit: ipMaxAttempts,
    },
  ];
  return values
    .filter((value) => value.subject && Number.isInteger(value.limit) && value.limit > 0)
    .sort((left, right) => left.scope.localeCompare(right.scope));
}

function subjectHash(action, scope, subject) {
  return sha256(hmacSha256(`rate-limit:${action}:${scope}:${subject}`, config.encryptionKey));
}

async function databaseNow(client) {
  const result = await client.query('SELECT now() AS now');
  return new Date(result.rows[0].now);
}

async function lockBucket(client, { action, scope, subjectHash: hash, now, windowMs }) {
  await client.query(
    `INSERT INTO rate_limit_buckets
       (action, scope, subject_hash, attempts, window_started_at, blocked_until, expires_at, updated_at)
     VALUES ($1, $2, $3, 0, $4, NULL, $5, $4)
     ON CONFLICT (action, scope, subject_hash) DO NOTHING`,
    [action, scope, hash, now, new Date(now.getTime() + windowMs)],
  );
  const result = await client.query(
    `SELECT attempts, window_started_at, blocked_until, expires_at
       FROM rate_limit_buckets
      WHERE action = $1 AND scope = $2 AND subject_hash = $3
      FOR UPDATE`,
    [action, scope, hash],
  );
  return result.rows[0];
}

export async function consumeRateLimit({
  action,
  request,
  identity,
  maxAttempts,
  ipMaxAttempts = config.RATE_LIMIT_IP_MAX_ATTEMPTS,
  windowSeconds = config.RATE_LIMIT_WINDOW_SECONDS,
  client = null,
}) {
  const specs = bucketSpecs({ request, identity, maxAttempts, ipMaxAttempts });
  if (!specs.length) return { blocked: false, retryAfterSeconds: 0 };

  return withTransaction(async (transaction) => {
    const now = await databaseNow(transaction);
    const windowMs = windowSeconds * 1000;
    await transaction.query(
      `DELETE FROM rate_limit_buckets
        WHERE action = $1 AND expires_at < $2 AND (blocked_until IS NULL OR blocked_until < $2)`,
      [action, now],
    );

    const locked = [];
    for (const spec of specs) {
      const hash = subjectHash(action, spec.scope, spec.subject);
      const row = await lockBucket(transaction, {
        action,
        scope: spec.scope,
        subjectHash: hash,
        now,
        windowMs,
      });
      locked.push({ ...spec, hash, row });
    }

    const blockedBuckets = locked.filter(({ row }) => row.blocked_until && new Date(row.blocked_until) > now);
    if (blockedBuckets.length) {
      // The client must wait for the longest active block, otherwise it would
      // retry while another bucket is still blocking it.
      const retryAt = Math.max(...blockedBuckets.map(({ row }) => new Date(row.blocked_until).getTime()));
      const retryAfterSeconds = Math.max(1, Math.ceil((retryAt - now.getTime()) / 1000));
      return { blocked: true, retryAfterSeconds };
    }

    let blocked = false;
    let blockedUntil = null;
    for (const bucket of locked) {
      const windowExpired = new Date(bucket.row.window_started_at).getTime() <= now.getTime() - windowMs;
      const attempts = windowExpired ? 1 : Number(bucket.row.attempts) + 1;
      const exceedsLimit = attempts > bucket.limit;
      const nextBlockedUntil = exceedsLimit ? new Date(now.getTime() + windowMs) : null;
      const expiresAt = nextBlockedUntil || new Date(now.getTime() + windowMs);
      await transaction.query(
        `UPDATE rate_limit_buckets
            SET attempts = $4,
                window_started_at = $5,
                blocked_until = $6,
                expires_at = $7,
                updated_at = $8
          WHERE action = $1 AND scope = $2 AND subject_hash = $3`,
        [
          action,
          bucket.scope,
          bucket.hash,
          attempts,
          windowExpired ? now : bucket.row.window_started_at,
          nextBlockedUntil,
          expiresAt,
          now,
        ],
      );
      if (exceedsLimit) {
        blocked = true;
        blockedUntil = nextBlockedUntil;
      }
    }

    if (blocked) {
      const retryAfterSeconds = Math.max(1, Math.ceil((blockedUntil.getTime() - now.getTime()) / 1000));
      return { blocked: true, retryAfterSeconds };
    }
    return { blocked: false, retryAfterSeconds: 0 };
  }, { client });
}

export async function releaseRateLimit({
  action,
  request,
  identity,
  maxAttempts,
  ipMaxAttempts = config.RATE_LIMIT_IP_MAX_ATTEMPTS,
  client = null,
}) {
  const specs = bucketSpecs({ request, identity, maxAttempts, ipMaxAttempts });
  if (!specs.length) return;

  await withTransaction(async (transaction) => {
    for (const spec of specs) {
      const hash = subjectHash(action, spec.scope, spec.subject);
      const result = await transaction.query(
        `SELECT attempts FROM rate_limit_buckets
          WHERE action = $1 AND scope = $2 AND subject_hash = $3
          FOR UPDATE`,
        [action, spec.scope, hash],
      );
      const row = result.rows[0];
      if (!row || Number(row.attempts) <= 0) continue;
      const attempts = Number(row.attempts) - 1;
      await transaction.query(
        `UPDATE rate_limit_buckets
            SET attempts = $4,
                blocked_until = CASE WHEN $4::integer <= $5::integer THEN NULL ELSE blocked_until END,
                updated_at = now()
          WHERE action = $1 AND scope = $2 AND subject_hash = $3`,
        [action, spec.scope, hash, attempts, spec.limit],
      );
    }
  }, { client });
}

export async function enforceRateLimit(request, {
  action,
  identity,
  maxAttempts,
  ipMaxAttempts = config.RATE_LIMIT_IP_MAX_ATTEMPTS,
  code = 'RATE_LIMITED',
}) {
  const result = await consumeRateLimit({
    action,
    request,
    identity,
    maxAttempts,
    ipMaxAttempts,
  });
  if (!result.blocked) return result;

  request.log?.warn?.(
    { action, retryAfterSeconds: result.retryAfterSeconds },
    'Authentication rate limit exceeded',
  );
  throw tooManyRequests(
    'Too many attempts. Try again later.',
    code,
    result.retryAfterSeconds,
  );
}
