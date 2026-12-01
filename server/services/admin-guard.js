import { badRequest } from '../lib/errors.js';

export async function assertAnotherActiveAdmin(client, userId) {
  await client.query('SELECT pg_advisory_xact_lock(19857231)');
  const { rows: [result] } = await client.query(`
    WITH active_admins AS (
      SELECT id FROM users
      WHERE role = 'admin' AND NOT disabled AND email_verified AND NOT force_password_reset
    )
    SELECT EXISTS (SELECT 1 FROM active_admins WHERE id = $1)
       AND NOT EXISTS (SELECT 1 FROM active_admins WHERE id <> $1) AS is_last
  `, [userId]);
  if (result.is_last) {
    throw badRequest('At least one active administrator is required', 'LAST_ADMIN_REQUIRED');
  }
}
