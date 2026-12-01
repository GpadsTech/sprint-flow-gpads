import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const databaseUrl = process.env.DATABASE_URL;
const describeDatabase = databaseUrl ? test : test.skip;

describeDatabase('database integration: concurrent task hour entries are serialized', async (t) => {
  const { runMigrations } = await import('../db/migrate.js');
  const { closePool, getPool, withTransaction } = await import('../db/pool.js');
  await runMigrations();
  const pool = getPool();
  const taskId = `test-task-hours-${randomUUID()}`;
  const entryIds = [randomUUID(), randomUUID()];
  t.after(async () => {
    await pool.query('DELETE FROM time_entries WHERE task_id = $1', [taskId]);
    await pool.query('DELETE FROM tasks WHERE id = $1', [taskId]);
    await closePool();
  });

  await pool.query(
    `INSERT INTO tasks (id, title, real_hours) VALUES ($1, 'Concurrency test', 3)`,
    [taskId],
  );

  await Promise.all([1, 2].map((hours, index) => withTransaction(async (client) => {
    await client.query('SELECT id FROM tasks WHERE id = $1 FOR UPDATE', [taskId]);
    await client.query(
      `INSERT INTO time_entries (id, task_id, hours) VALUES ($1, $2, $3)`,
      [entryIds[index], taskId, hours],
    );
  })));

  const task = await pool.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    [taskId],
  );
  assert.equal(Number(task.rows[0].real_hours), 6);
  assert.equal(Number(task.rows[0].legacy_real_hours), 3);
  const entries = await pool.query(
    'SELECT count(*)::integer AS count FROM time_entries WHERE task_id = $1',
    [taskId],
  );
  assert.equal(entries.rows[0].count, 2);
});
