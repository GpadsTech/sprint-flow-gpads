import pg from 'pg';
import config from '../config.js';

const { Pool } = pg;
let pool = null;

export function getPool() {
  if (!config.DATABASE_URL) {
    const error = new Error('DATABASE_URL is not configured');
    error.code = 'DATABASE_NOT_CONFIGURED';
    throw error;
  }
  if (!pool) {
    pool = new Pool({
      connectionString: config.DATABASE_URL,
      max: config.DATABASE_POOL_MAX,
      ssl: config.DATABASE_SSL
        ? {
          rejectUnauthorized: true,
          ...(config.databaseSslCa ? { ca: config.databaseSslCa } : {}),
        }
        : false,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'sprintflow-api',
    });
    pool.on('error', (error) => {
      console.error('Unexpected PostgreSQL pool error', error);
    });
  }
  return pool;
}

export async function closePool() {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end();
  }
}

const TRANSACTION_ISOLATIONS = new Map([
  ['REPEATABLE READ READ ONLY', 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'],
]);

export async function withTransaction(work, { client = null, isolation = null } = {}) {
  const database = client || getPool();
  const ownsClient = !client;
  const connection = ownsClient ? await database.connect() : client;
  try {
    await connection.query('BEGIN');
    const isolationStatement = isolation ? TRANSACTION_ISOLATIONS.get(isolation) : null;
    if (isolation && !isolationStatement) {
      throw new Error(`Unsupported transaction isolation: ${isolation}`);
    }
    // The isolation level must be the first statement after BEGIN.
    if (isolationStatement) await connection.query(isolationStatement);
    const result = await work(connection);
    await connection.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await connection.query('ROLLBACK');
    } catch {
      // Preserve the original failure.
    }
    throw error;
  } finally {
    if (ownsClient) connection.release();
  }
}

export async function databaseAvailable() {
  if (!config.DATABASE_URL) return false;
  try {
    await getPool().query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
