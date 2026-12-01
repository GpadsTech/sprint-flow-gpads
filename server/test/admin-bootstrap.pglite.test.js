import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// This file exercises the registration path with open registration explicitly
// enabled. Other test files keep the production-safe default (disabled).
const previousRegistrationSetting = process.env.ALLOW_SELF_REGISTRATION;
process.env.ALLOW_SELF_REGISTRATION = 'true';
const { registerUser } = await import('../services/auth.js');
const { promoteAdmin } = await import('../scripts/promote-admin.js');
if (previousRegistrationSetting === undefined) delete process.env.ALLOW_SELF_REGISTRATION;
else process.env.ALLOW_SELF_REGISTRATION = previousRegistrationSetting;

let PGlite = null;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  // PGlite is optional in installations that only run the PostgreSQL integration suite.
}

const pgliteTest = PGlite ? test : test.skip;

pgliteTest('registration never promotes the first user to admin', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  const migration = await readFile(
    resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations/001_initial.sql'),
    'utf8',
  );
  await database.exec(migration);

  const registered = await registerUser({
    email: 'first@example.com',
    password: 'a sufficiently long password',
    fullName: 'First User',
    client: database,
  });
  assert.equal(registered.user.role, 'user');
  const stored = await database.query('SELECT role FROM users WHERE id = $1', [registered.user.id]);
  assert.equal(stored.rows[0].role, 'user');
});

pgliteTest('admin promotion is explicit and idempotent', async (t) => {
  const database = new PGlite();
  t.after(() => database.close());
  const migration = await readFile(
    resolve(dirname(fileURLToPath(import.meta.url)), '../db/migrations/001_initial.sql'),
    'utf8',
  );
  await database.exec(migration);
  await database.query(
    `INSERT INTO users (id, email, full_name, role, email_verified)
     VALUES ('bootstrap-user', 'admin@example.com', 'Admin', 'user', true)`,
  );

  const first = await promoteAdmin({ email: 'ADMIN@example.com', client: database });
  assert.equal(first.role, 'admin');
  assert.equal(first.changed, true);

  const second = await promoteAdmin({ id: 'bootstrap-user', client: database });
  assert.equal(second.role, 'admin');
  assert.equal(second.changed, false);
});
