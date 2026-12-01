import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from './pool.js';

const migrationsDirectory = resolve(dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function runMigrations({ pool = getPool(), directory = migrationsDirectory } = {}) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      checksum char(64) NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  const applied = new Map(
    (await pool.query('SELECT filename, checksum FROM schema_migrations')).rows.map((row) => [row.filename, row.checksum]),
  );
  const results = [];

  for (const filename of files) {
    const sql = await readFile(join(directory, filename), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    if (applied.has(filename)) {
      if (applied.get(filename) !== checksum) {
        throw new Error(`Applied migration ${filename} has changed; create a new migration instead`);
      }
      results.push({ filename, status: 'already_applied' });
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [filename, checksum]);
      await client.query('COMMIT');
      results.push({ filename, status: 'applied' });
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${filename} failed: ${error.message}`, { cause: error });
    } finally {
      client.release();
    }
  }
  return results;
}

async function main() {
  const results = await runMigrations();
  for (const result of results) {
    console.log(`${result.filename}: ${result.status}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main()
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
