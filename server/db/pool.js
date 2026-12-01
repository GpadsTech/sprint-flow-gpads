import pg from 'pg';
import { readFileSync } from 'node:fs';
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
          ...(config.DATABASE_SSL_CA
            ? { ca: config.DATABASE_SSL_CA.includes('-----BEGIN CERTIFICATE-----')
              ? config.DATABASE_SSL_CA
              : readFileSync(config.DATABASE_SSL_CA, 'utf8') }
            : {}),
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

export async function withTransaction(work, { client = null } = {}) {
  const database = client || getPool();
  const ownsClient = !client;
  const connection = ownsClient ? await database.connect() : client;
  try {
    await connection.query('BEGIN');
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
