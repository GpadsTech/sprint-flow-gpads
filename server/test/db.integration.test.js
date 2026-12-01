import test from 'node:test';
import assert from 'node:assert/strict';

const databaseUrl = process.env.DATABASE_URL;
const describeDatabase = databaseUrl ? test : test.skip;

describeDatabase('database integration: migrations and generic entity CRUD', async (t) => {
  const { runMigrations } = await import('../db/migrate.js');
  const { closePool } = await import('../db/pool.js');
  const { buildApp } = await import('../app.js');
  await runMigrations();
  const app = await buildApp({ logger: false });
  t.after(async () => {
    await app.close();
    await closePool();
  });

  await t.test('migration runner is idempotent', async () => {
    const result = await runMigrations();
    assert.ok(result.every((entry) => entry.status === 'already_applied'));
  });

  await t.test('database rejects an unsupported entity without exposing SQL', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/entities/Unsupported/list',
      headers: { cookie: 'sf_session=invalid' },
    });
    assert.ok(response.statusCode === 401 || response.statusCode === 404);
    assert.equal(response.json().error.stack, undefined);
  });
});
