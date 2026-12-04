import nodemailer, { type Transporter } from 'nodemailer';
import { pool, query, type Tx } from '../../config/database';
import { env } from '../../config/env';
import { logger } from '../../shared/utils/logger';

/**
 * N-02 — e-mails for maintenance escalations and recurrent breakdowns.
 *
 * Messages are written to `email_outbox` inside the business transaction (same atomicity as the
 * in-app notification) and sent after COMMIT. An SMTP failure only marks the outbox row as
 * failed: it can never roll back the ticket, the booking or the escalation. `dedupe_key`
 * guarantees one e-mail per recipient and event, even when a job or an API call is replayed.
 */
export interface OutgoingEmail {
  eventType: string;
  subject: string;
  body: string;
  dedupeKey: string;
}

let transporter: Transporter | null = null;
function transport(): Transporter | null {
  if (!env.SMTP_HOST) return null;
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    // Local test servers (Mailpit) do not offer TLS.
    ignoreTLS: !env.SMTP_SECURE && !env.SMTP_USER,
  });
  return transporter;
}

/** Test hook: drops the cached transport after the SMTP settings changed. */
export function resetEmailTransport(): void {
  transporter = null;
}

export async function queueEmail(tx: Tx, userIds: (string | null | undefined)[], mail: OutgoingEmail): Promise<number> {
  const ids = [...new Set(userIds.filter((id): id is string => !!id))];
  if (!ids.length) return 0;
  const res = await tx.client.query(
    `INSERT INTO email_outbox (to_user_id, to_address, subject, body, event_type, dedupe_key)
     SELECT u.id, u.email::text, $2, $3, $4, $5 FROM users u
      WHERE u.id = ANY($1::uuid[]) AND u.is_active AND NOT u.is_service_account
     ON CONFLICT (to_address, dedupe_key) DO NOTHING`,
    [ids, mail.subject, mail.body, mail.eventType, mail.dedupeKey],
  );
  tx.afterCommit(() => {
    void flushOutbox().catch((err) => logger.warn({ err }, 'e-mail outbox flush failed'));
  });
  return res.rowCount ?? 0;
}

let flushing: Promise<number> | null = null;

/** Sends pending e-mails (at most 5 attempts each). Returns the number sent. */
export function flushOutbox(): Promise<number> {
  flushing ??= doFlush().finally(() => {
    flushing = null;
  });
  return flushing;
}

async function doFlush(): Promise<number> {
  const t = transport();
  if (!t) return 0;
  const pending = await query<{ id: string; to: string; subject: string; body: string }>(
    pool,
    `SELECT id, to_address AS "to", subject, body FROM email_outbox
      WHERE status = 'pending' OR (status = 'failed' AND attempts < 5)
      ORDER BY created_at LIMIT 50`,
  );
  let sent = 0;
  for (const mail of pending) {
    try {
      await t.sendMail({ from: env.MAIL_FROM, to: mail.to, subject: mail.subject, text: mail.body });
      await pool.query(`UPDATE email_outbox SET status = 'sent', sent_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = $1`, [mail.id]);
      sent += 1;
    } catch (err) {
      await pool.query(`UPDATE email_outbox SET status = 'failed', attempts = attempts + 1, last_error = $2 WHERE id = $1`, [
        mail.id,
        (err as Error).message.slice(0, 500),
      ]);
      logger.warn({ err, emailId: mail.id }, 'e-mail delivery failed');
    }
  }
  return sent;
}
