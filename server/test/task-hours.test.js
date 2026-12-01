import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logTaskTime } from '../routes/functions.js';

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // PGlite is optional; the DATABASE_URL integration test remains gated too.
}

const pgliteTest = PGlite ? test : test.skip;
const migrationsDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');

async function applyMigration(database, filename) {
  const sql = await readFile(resolve(migrationsDirectory, filename), 'utf8');
  await database.exec(sql);
}

function transactionFor(database) {
  return (work) => database.transaction((transaction) => work(transaction));
}

const owner = {
  id: 'time-owner',
  full_name: 'Time Owner',
  email: 'owner@example.com',
  role: 'user',
};

const otherUser = {
  id: 'time-other',
  full_name: 'Other User',
  email: 'other@example.com',
  role: 'user',
};

pgliteTest('time-entry validation uses the API error contract', async () => {
  await assert.rejects(
    logTaskTime({ action: 'delete' }, { authUser: owner }),
    (error) => error?.statusCode === 400
      && error?.code === 'VALIDATION_ERROR'
      && error?.message === 'entry_id is required',
  );
  await assert.rejects(
    logTaskTime({ action: 'log', task_id: 'task-1', hours: 0 }, { authUser: owner }),
    (error) => error?.statusCode === 400 && error?.code === 'INVALID_HOURS',
  );
});

pgliteTest('legacy task hours remain as an explicit baseline after add and delete', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigration(database, '001_initial.sql');
  await applyMigration(database, '003_task_hours_baseline.sql');
  await database.query(
    `INSERT INTO tasks (id, title, real_hours) VALUES ('task-legacy', 'Legacy task', 3)`,
  );
  const { getEntity } = await import('../entities/repository.js');
  const serializedTask = await getEntity('Task', 'task-legacy', { client: database });
  assert.equal(Object.hasOwn(serializedTask, 'legacy_real_hours'), false);
  assert.equal(Object.hasOwn(serializedTask, 'legacy_hours_initialized_at'), false);

  const logged = await logTaskTime(
    { action: 'log', task_id: 'task-legacy', hours: 2, note: 'new entry' },
    { authUser: owner },
    { transaction: transactionFor(database) },
  );
  assert.equal(logged.real_hours, 5);
  assert.equal(logged.legacy_real_hours, 3);
  assert.equal(logged.entry.user_id, owner.id);

  let task = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['task-legacy'],
  );
  assert.equal(Number(task.rows[0].real_hours), 5);
  assert.equal(Number(task.rows[0].legacy_real_hours), 3);

  const activities = await database.query(
    'SELECT details FROM task_activities WHERE task_id = $1 ORDER BY created_date',
    ['task-legacy'],
  );
  assert.equal(activities.rows.length, 1);
  assert.match(activities.rows[0].details, /Registrou 2h \(total: 5h; base legada: 3h\)/);

  const removed = await logTaskTime(
    { action: 'delete', entry_id: logged.entry.id },
    { authUser: owner },
    { transaction: transactionFor(database) },
  );
  assert.equal(removed.real_hours, 3);
  assert.equal(removed.legacy_real_hours, 3);

  task = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['task-legacy'],
  );
  assert.equal(Number(task.rows[0].real_hours), 3);
  assert.equal(Number(task.rows[0].legacy_real_hours), 3);

  const entries = await database.query(
    'SELECT count(*)::integer AS count FROM time_entries WHERE task_id = $1',
    ['task-legacy'],
  );
  assert.equal(entries.rows[0].count, 0);

  const removalActivity = await database.query(
    'SELECT details FROM task_activities WHERE task_id = $1 ORDER BY created_date DESC LIMIT 1',
    ['task-legacy'],
  );
  assert.match(removalActivity.rows[0].details, /Removeu 2h \(total: 3h; base legada: 3h\)/);
});

pgliteTest('deleting another member entry is denied without changing the total', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigration(database, '001_initial.sql');
  await applyMigration(database, '003_task_hours_baseline.sql');
  await database.query(
    `INSERT INTO tasks (id, title, real_hours) VALUES ('task-owned', 'Owned task', 1)`,
  );
  const logged = await logTaskTime(
    { action: 'log', task_id: 'task-owned', hours: 1.5 },
    { authUser: owner },
    { transaction: transactionFor(database) },
  );

  await assert.rejects(
    logTaskTime(
      { action: 'delete', entry_id: logged.entry.id },
      { authUser: otherUser },
      { transaction: transactionFor(database) },
    ),
    (error) => error?.code === 'PERMISSION_DENIED' && error?.statusCode === 403,
  );

  const task = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['task-owned'],
  );
  assert.equal(Number(task.rows[0].real_hours), 2.5);
  assert.equal(Number(task.rows[0].legacy_real_hours), 1);
  const entry = await database.query('SELECT count(*)::integer AS count FROM time_entries WHERE id = $1', [logged.entry.id]);
  assert.equal(entry.rows[0].count, 1);

  const removedByAdmin = await logTaskTime(
    { action: 'delete', entry_id: logged.entry.id },
    { authUser: { ...otherUser, id: 'time-admin', role: 'admin' } },
    { transaction: transactionFor(database) },
  );
  assert.equal(removedByAdmin.real_hours, 1);
  assert.equal(removedByAdmin.legacy_real_hours, 1);
  const remaining = await database.query('SELECT count(*)::integer AS count FROM time_entries WHERE id = $1', [logged.entry.id]);
  assert.equal(remaining.rows[0].count, 0);
});

pgliteTest('migration separates represented entries from the remaining legacy baseline', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigration(database, '001_initial.sql');
  await database.query(
    `INSERT INTO tasks (id, title, real_hours) VALUES ('task-mixed', 'Mixed task', 5)`,
  );
  await database.query(
    `INSERT INTO time_entries (id, task_id, hours) VALUES ('entry-mixed', 'task-mixed', 2)`,
  );
  await database.query(
    `INSERT INTO tasks (id, title, real_hours) VALUES ('task-entries-first', 'Entries first', 2)`,
  );
  await database.query(
    `INSERT INTO time_entries (id, task_id, hours) VALUES ('entry-entries-first', 'task-entries-first', 5)`,
  );

  await applyMigration(database, '003_task_hours_baseline.sql');
  let task = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['task-mixed'],
  );
  assert.equal(Number(task.rows[0].real_hours), 5);
  assert.equal(Number(task.rows[0].legacy_real_hours), 3);

  const entriesFirst = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['task-entries-first'],
  );
  assert.equal(Number(entriesFirst.rows[0].real_hours), 5);
  assert.equal(Number(entriesFirst.rows[0].legacy_real_hours), 0);

  // The SQL is safe to rerun and does not reinitialize an existing baseline.
  await applyMigration(database, '003_task_hours_baseline.sql');
  task = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['task-mixed'],
  );
  assert.equal(Number(task.rows[0].real_hours), 5);
  assert.equal(Number(task.rows[0].legacy_real_hours), 3);

  await database.query('DELETE FROM time_entries WHERE id = $1', ['entry-mixed']);
  task = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['task-mixed'],
  );
  assert.equal(Number(task.rows[0].real_hours), 3);
  assert.equal(Number(task.rows[0].legacy_real_hours), 3);
});

pgliteTest('backup import preserves legacy real_hours and initializes its baseline', async (t) => {
  const database = new PGlite();
  const temporaryDirectory = await mkdtemp(resolve(process.env.TEMP || tmpdir(), 'sprintflow-hours-'));
  t.after(async () => {
    await database.close();
    await rm(temporaryDirectory, { recursive: true, force: true });
  });
  await applyMigration(database, '001_initial.sql');
  await applyMigration(database, '003_task_hours_baseline.sql');

  const backupPath = resolve(temporaryDirectory, 'backup.json');
  const manifestPath = resolve(temporaryDirectory, 'manifest.json');
  await writeFile(backupPath, JSON.stringify({
    data: {
      users: [{ id: 'import-user', email: 'import@example.com', role: 'admin' }],
      projects: [],
      sprints: [],
      tasks: [{ id: 'import-task', title: 'Imported legacy task', real_hours: 7 }],
      notes: [],
      comments: [],
    },
  }));
  await writeFile(manifestPath, JSON.stringify({
    files: [],
    expected_files: 0,
    migrated_files: 0,
    failed_files: 0,
    failures: [],
  }));

  const { importBackup } = await import('../scripts/import-backup.js');
  const storage = {
    exists: async () => false,
    put: async () => { throw new Error('No file should be stored in this fixture'); },
    delete: async () => undefined,
  };
  const result = await importBackup(backupPath, { database, storage, manifestPath });
  assert.equal(result.ok, true);
  assert.equal(result.imported, true);

  const task = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['import-task'],
  );
  assert.equal(Number(task.rows[0].real_hours), 7);
  assert.equal(Number(task.rows[0].legacy_real_hours), 7);
  const entries = await database.query(
    'SELECT count(*)::integer AS count FROM time_entries WHERE task_id = $1',
    ['import-task'],
  );
  assert.equal(entries.rows[0].count, 0);
});

pgliteTest('concurrent logical additions serialize without losing either entry', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigration(database, '001_initial.sql');
  await applyMigration(database, '003_task_hours_baseline.sql');
  await database.query(
    `INSERT INTO tasks (id, title, real_hours) VALUES ('task-concurrent', 'Concurrent task', 4)`,
  );

  const transaction = transactionFor(database);
  const [first, second] = await Promise.all([
    logTaskTime(
      { action: 'log', task_id: 'task-concurrent', hours: 1 },
      { authUser: owner },
      { transaction },
    ),
    logTaskTime(
      { action: 'log', task_id: 'task-concurrent', hours: 2 },
      { authUser: otherUser },
      { transaction },
    ),
  ]);

  assert.equal(first.real_hours + second.real_hours, 12);
  const task = await database.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    ['task-concurrent'],
  );
  assert.equal(Number(task.rows[0].real_hours), 7);
  assert.equal(Number(task.rows[0].legacy_real_hours), 4);
  const entries = await database.query(
    'SELECT count(*)::integer AS count FROM time_entries WHERE task_id = $1',
    ['task-concurrent'],
  );
  assert.equal(entries.rows[0].count, 2);
});
