import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool, withTransaction } from '../db/pool.js';

function parseArguments(argv) {
  const values = { id: null, email: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const [rawName, inlineValue] = argument.split('=', 2);
    const name = rawName.replace(/^--/, '');
    if (!['id', 'email'].includes(name)) {
      throw new Error(`Unknown argument: ${rawName}`);
    }
    const value = inlineValue ?? argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`--${name} requires a value`);
    if (inlineValue === undefined) index += 1;
    values[name] = value.trim();
  }
  if (Boolean(values.id) === Boolean(values.email)) {
    throw new Error('Provide exactly one of --id or --email');
  }
  if (values.id && values.id.length > 128) throw new Error('--id is too long');
  if (values.email && (!values.email.includes('@') || values.email.length > 320)) {
    throw new Error('--email must be a valid email address');
  }
  return values;
}

export async function promoteAdmin({ id = null, email = null, client = null } = {}) {
  if (Boolean(id) === Boolean(email)) {
    throw new Error('Provide exactly one user id or email address');
  }
  const normalizedEmail = email ? email.trim().toLowerCase() : null;

  return withTransaction(async (transaction) => {
    const result = id
      ? await transaction.query(
        'SELECT id, email, role FROM users WHERE id = $1 FOR UPDATE',
        [id.trim()],
      )
      : await transaction.query(
        'SELECT id, email, role FROM users WHERE lower(email) = lower($1) LIMIT 1 FOR UPDATE',
        [normalizedEmail],
      );
    const user = result.rows[0];
    if (!user) throw new Error('No matching user was found');

    if (user.role === 'admin') {
      return { id: user.id, email: user.email, role: 'admin', changed: false };
    }
    const updated = await transaction.query(
      `UPDATE users
          SET role = 'admin', updated_date = now()
        WHERE id = $1
        RETURNING id, email, role`,
      [user.id],
    );
    return { ...updated.rows[0], changed: true };
  }, { client });
}

async function main() {
  const values = parseArguments(process.argv.slice(2));
  const pool = getPool();
  const client = await pool.connect();
  try {
    const result = await promoteAdmin({ ...values, client });
    console.log(JSON.stringify({
      id: result.id,
      email: result.email,
      role: result.role,
      changed: result.changed,
    }));
  } finally {
    client.release();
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
