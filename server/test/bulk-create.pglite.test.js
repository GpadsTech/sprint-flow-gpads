import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { withTransaction } from '../db/pool.js';
import { bulkCreateEntities } from '../entities/repository.js';

const ADMIN = { id: 'admin', email: 'admin@example.test', full_name: 'Admin' };

async function createDatabase(t) {
  const database = new PGlite();
  t.after(() => database.close());
  await database.exec(await readFile(new URL('../db/migrations/001_initial.sql', import.meta.url), 'utf8'));
  await database.exec(`
    INSERT INTO users (id, email, role) VALUES ('admin', 'admin@example.test', 'admin');
  `);
  return database;
}

test('bulk creation stores every row and keeps the order of the request', async (t) => {
  const database = await createDatabase(t);
  const items = Array.from({ length: 25 }, (_, index) => ({
    title: `Task ${index}`,
    description: index % 2 === 0 ? `Description ${index}` : '',
    priority: 'media',
  }));

  const created = await withTransaction(
    (client) => bulkCreateEntities('Task', items, { user: ADMIN, client }),
    { client: database },
  );

  assert.equal(created.length, items.length);
  assert.deepEqual(created.map((row) => row.title), items.map((item) => item.title));
  const count = await database.query('SELECT count(*)::integer AS count FROM tasks');
  assert.equal(count.rows[0].count, items.length);
  const authors = await database.query('SELECT DISTINCT created_by_id FROM tasks');
  assert.equal(authors.rows[0].created_by_id, ADMIN.id);
});

test('bulk creation links uploaded attachments to the created records', async (t) => {
  const database = await createDatabase(t);
  await database.exec(`
    INSERT INTO files (id, owner_id, storage_driver, storage_key, name, mime_type, size)
      VALUES ('file-1', 'admin', 'local', 'key-1', 'plan.pdf', 'application/pdf', 10);
  `);

  const [task] = await withTransaction(
    (client) => bulkCreateEntities(
      'Task',
      [{ title: 'With attachment', attachments: [{ url: '/api/files/file-1', name: 'plan.pdf' }] }],
      { user: ADMIN, client },
    ),
    { client: database },
  );

  const linked = await database.query('SELECT entity_type, entity_id FROM files WHERE id = $1', ['file-1']);
  assert.equal(linked.rows[0].entity_type, 'Task');
  assert.equal(linked.rows[0].entity_id, task.id);
});

test('bulk creation rejects a reference to a missing parent', async (t) => {
  const database = await createDatabase(t);
  await assert.rejects(
    withTransaction(
      (client) => bulkCreateEntities('Task', [{ title: 'Orphan', sprint_id: 'missing' }], { user: ADMIN, client }),
      { client: database },
    ),
    { code: 'INVALID_REFERENCE' },
  );
  const count = await database.query('SELECT count(*)::integer AS count FROM tasks');
  assert.equal(count.rows[0].count, 0);
});
