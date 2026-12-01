import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import config from '../config.js';
import { getPool } from '../db/pool.js';

export function emailProviderConfigured() {
  return Boolean(config.SMTP_HOST);
}

export async function queueEmail({ to, subject, html, text = null, template = null }, { client = null } = {}) {
  if (!to) throw new Error('Email recipient is required');
  const database = client || getPool();
  const id = randomUUID();
  const result = await database.query(
    `INSERT INTO email_outbox (id, to_email, subject, html, text_body, template)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, status, created_at`,
    [id, to, subject, html, text, template],
  );
  return { ...result.rows[0], queued: true };
}

export function createTransport() {
  if (!emailProviderConfigured()) return null;
  return nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    auth: config.SMTP_USER
      ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD }
      : undefined,
  });
}

export async function processEmailOutbox({ limit = 25, transport = createTransport() } = {}) {
  if (!transport) {
    return { processed: 0, sent: 0, failed: 0, configured: false };
  }
  const pool = getPool();
  const claimed = await pool.query(
    `UPDATE email_outbox
       SET status = 'sending', attempts = attempts + 1,
           available_at = now() + interval '10 minutes'
     WHERE id IN (
       SELECT id FROM email_outbox
       WHERE (status IN ('pending', 'failed') AND available_at <= now())
          OR (status = 'sending' AND available_at <= now())
       ORDER BY created_at
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id, to_email, subject, html, text_body, attempts`,
    [Math.max(1, Math.min(100, limit))],
  );

  let sent = 0;
  let failed = 0;
  for (const message of claimed.rows) {
    try {
      await transport.sendMail({
        from: config.SMTP_FROM,
        to: message.to_email,
        subject: message.subject,
        html: message.html,
        text: message.text_body || undefined,
      });
      await pool.query(
        `UPDATE email_outbox SET status = 'sent', sent_at = now(), last_error = NULL WHERE id = $1`,
        [message.id],
      );
      sent += 1;
    } catch (error) {
      failed += 1;
      await pool.query(
        `UPDATE email_outbox
            SET status = 'failed', last_error = $2, available_at = now() + (interval '5 minutes' * LEAST(attempts, 12))
          WHERE id = $1`,
        [message.id, String(error.message || 'SMTP delivery failed').slice(0, 1000)],
      );
    }
  }
  return { processed: claimed.rows.length, sent, failed, configured: true };
}
