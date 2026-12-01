import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupStoredObject } from '../routes/files.js';
import { importBackup } from '../scripts/import-backup.js';

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // PGlite is optional in installations that only run the PostgreSQL integration suite.
}

const pgliteTest = PGlite ? test : test.skip;

async function applyMigrations(database) {
  const migrationsDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations');
  const filenames = (await readdir(migrationsDirectory))
    .filter((filename) => filename.endsWith('.sql'))
    .sort();
  for (const filename of filenames) {
    await database.exec(await readFile(resolve(migrationsDirectory, filename), 'utf8'));
  }
}

test('a failed storage cleanup is logged instead of silently ignored', async () => {
  const logged = [];
  const cleanupError = new Error('storage is unavailable');
  const result = await cleanupStoredObject({
    storage: { delete: async () => { throw cleanupError; } },
    key: 'files/example/object.txt',
    request: { log: { error: (...args) => logged.push(args) } },
    reason: 'test_failure',
  });

  assert.equal(result.cleaned, false);
  assert.equal(result.error, cleanupError);
  assert.equal(logged.length, 1);
  assert.equal(logged[0][1], 'Storage object cleanup failed');
});

pgliteTest('the legacy importer reports an object that could not be cleaned up', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  await applyMigrations(database);

  const deletedKeys = [];
  const storage = {
    driver: 'local',
    async exists() { return false; },
    async put() { throw new Error('upload failed after creating a partial object'); },
    async delete({ key }) {
      deletedKeys.push(key);
      throw new Error('storage cleanup failed');
    },
  };

  const result = await importBackup(null, { database, storage });
  assert.equal(result.ok, false);
  assert.equal(result.imported, false);
  assert.equal(result.filesImported, 0);
  assert.equal(result.storageCleanupFailures.length, 1);
  assert.equal(result.storageCleanupFailures[0].key, deletedKeys[0]);
  assert.match(result.storageCleanupFailures[0].message, /storage cleanup failed/);
});
