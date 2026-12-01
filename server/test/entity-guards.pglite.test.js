import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { withTransaction } from '../db/pool.js';
import { createEntity, deleteEntity, updateEntity } from '../entities/repository.js';
import { assertAnotherActiveAdmin } from '../services/admin-guard.js';

async function createDatabase(t) {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec(await readFile(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8'));
  return database;
}

test('parent deletion preserves linked records and validates new links', async (t) => {
  const database = await createDatabase(t);
  const transact = (work) => withTransaction(work, { client: database });
  await database.exec(`
    INSERT INTO projects (id, name) VALUES ('project', 'Project');
    INSERT INTO sprints (id, name, project_id) VALUES ('sprint', 'Sprint', 'project'), ('legacy', 'Legacy', 'missing');
    INSERT INTO tasks (id, title, sprint_id) VALUES ('task', 'Task', 'sprint');
  `);

  for (const [entity, id] of [['Project', 'project'], ['Sprint', 'sprint']]) {
    await assert.rejects(transact((client) => deleteEntity(entity, id, { client })), { code: 'ENTITY_HAS_DEPENDENTS' });
  }
  await assert.rejects(
    transact((client) => createEntity('Task', { title: 'Task', sprint_id: 'missing' }, { client })),
    { code: 'INVALID_REFERENCE' },
  );
  const legacy = await transact((client) => updateEntity('Sprint', 'legacy', { name: 'Renamed', project_id: 'missing' }, { client }));
  assert.equal(legacy.project_id, 'missing');

  await transact((client) => updateEntity('Task', 'task', { sprint_id: '' }, { client }));
  assert.deepEqual(await transact((client) => deleteEntity('Sprint', 'sprint', { client })), { id: 'sprint' });
  assert.deepEqual(await transact((client) => deleteEntity('Project', 'project', { client })), { id: 'project' });
});

test('removing administrator access requires another active administrator', async (t) => {
  const database = await createDatabase(t);
  const check = (id) => withTransaction((client) => assertAnotherActiveAdmin(client, id), { client: database });
  await database.exec(`
    INSERT INTO users (id, role, disabled, email_verified, force_password_reset) VALUES
      ('active', 'admin', false, true, false),
      ('disabled', 'admin', true, true, false),
      ('unverified', 'admin', false, false, false),
      ('reset-required', 'admin', false, true, true);
  `);
  await assert.rejects(check('active'), { code: 'LAST_ADMIN_REQUIRED' });
  await check('disabled');
  await database.query("UPDATE users SET disabled = false WHERE id = 'disabled'");
  await check('active');
});
