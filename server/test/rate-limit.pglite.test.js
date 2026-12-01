import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { consumeRateLimit, releaseRateLimit } from '../services/rate-limit.js';

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // PGlite is optional in installations that only run the PostgreSQL integration suite.
}

const pgliteTest = PGlite ? test : test.skip;

async function createDatabase() {
  const database = new PGlite();
  const migrations = resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
  await database.exec(await readFile(resolve(migrations, '001_initial.sql'), 'utf8'));
  await database.exec(await readFile(resolve(migrations, '004_security_hardening.sql'), 'utf8'));
  return database;
}

pgliteTest('rate limits are persisted in PostgreSQL and keyed without storing identities', async (t) => {
  const database = await createDatabase();
  t.after(() => database.close());
  const request = { ip: '203.0.113.10' };
  const options = {
    action: 'login',
    request,
    identity: 'User@Example.com',
    maxAttempts: 2,
    ipMaxAttempts: 10,
    windowSeconds: 60,
    client: database,
  };

  assert.equal((await consumeRateLimit(options)).blocked, false);
  assert.equal((await consumeRateLimit(options)).blocked, false);
  const blocked = await consumeRateLimit(options);
  assert.equal(blocked.blocked, true);
  assert.ok(blocked.retryAfterSeconds > 0);

  const rows = await database.query('SELECT scope, subject_hash FROM rate_limit_buckets WHERE action = $1', ['login']);
  assert.ok(rows.rows.length >= 2);
  for (const row of rows.rows) {
    assert.match(row.subject_hash, /^[a-f0-9]{64}$/);
    assert.equal(row.subject_hash.includes('User@Example.com'), false);
    assert.equal(row.subject_hash.includes('203.0.113.10'), false);
  }
});

pgliteTest('identity and IP limits are enforced independently', async (t) => {
  const database = await createDatabase();
  t.after(() => database.close());
  const request = { ip: '203.0.113.12' };
  const base = {
    action: 'login',
    request,
    maxAttempts: 2,
    ipMaxAttempts: 3,
    windowSeconds: 60,
    client: database,
  };

  assert.equal((await consumeRateLimit({ ...base, identity: 'first@example.com' })).blocked, false);
  assert.equal((await consumeRateLimit({ ...base, identity: 'second@example.com' })).blocked, false);
  assert.equal((await consumeRateLimit({ ...base, identity: 'second@example.com' })).blocked, false);
  const blockedByIp = await consumeRateLimit({ ...base, identity: 'third@example.com' });
  assert.equal(blockedByIp.blocked, true);
  assert.ok(blockedByIp.retryAfterSeconds > 0);
});

pgliteTest('a successful attempt can release its reservation without clearing failures', async (t) => {
  const database = await createDatabase();
  t.after(() => database.close());
  const request = { ip: '203.0.113.11' };
  const options = {
    action: 'login',
    request,
    identity: 'user@example.com',
    maxAttempts: 2,
    ipMaxAttempts: 10,
    windowSeconds: 60,
    client: database,
  };

  await consumeRateLimit(options);
  await releaseRateLimit(options);
  assert.equal((await consumeRateLimit(options)).blocked, false);
  assert.equal((await consumeRateLimit(options)).blocked, false);
  assert.equal((await consumeRateLimit(options)).blocked, true);
});
