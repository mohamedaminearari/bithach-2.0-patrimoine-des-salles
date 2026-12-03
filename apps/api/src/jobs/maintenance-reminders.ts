import { pool, query, withTransaction } from '../config/database';
import { env } from '../config/env';
import { tryLock } from '../config/redis';
import { logger } from '../shared/utils/logger';
import { slotLabel } from '../shared/utils/format';
import { purgeExpiredTokens } from '../modules/auth/auth.repository';
import { notify } from '../modules/notifications/notifications.service';
import { existsWithKey } from '../modules/notifications/notifications.repository';
import { findRoomManagerIds } from '../modules/users/users.repository';

const INTERVAL_MS = 10 * 60 * 1000;

interface UpcomingIntervention {
  id: string;
  ticketId: string;
  ticketNumber: string;
  title: string;
  roomId: string;
  roomCode: string;
  assignedToId: string | null;
  scheduledStart: Date;
  scheduledEnd: Date;
}

interface StaleTicket {
  id: string;
  ticketNumber: string;
  title: string;
  roomId: string;
  roomCode: string;
  urgency: string;
}

/** Notifies each user once per dedupe key (idempotent across runs and instances). */
async function notifyOnce(userIds: string[], key: string, n: Parameters<typeof notify>[2]): Promise<number> {
  let sent = 0;
  for (const userId of userIds) {
    if (await existsWithKey(pool, userId, key)) continue;
    await withTransaction((tx) => notify(tx, [userId], { ...n, data: { ...(n.data ?? {}), dedupeKey: key } }));
    sent += 1;
  }
  return sent;
}

/**
 * - reminds agents of interventions starting within 24 h;
 * - escalates high/critical reports not triaged after 4 h;
 * - purges expired refresh tokens.
 */
export async function runMaintenanceReminders(): Promise<{ reminders: number; escalations: number }> {
  let reminders = 0;
  let escalations = 0;

  const upcoming = await query<UpcomingIntervention>(
    pool,
    `SELECT i.id, t.id AS "ticketId", t.ticket_number AS "ticketNumber", t.title, r.id AS "roomId", r.code AS "roomCode",
            t.assigned_to_id AS "assignedToId", i.scheduled_start AS "scheduledStart", i.scheduled_end AS "scheduledEnd"
       FROM interventions i
       JOIN maintenance_tickets t ON t.id = i.ticket_id
       JOIN rooms r ON r.id = t.room_id
      WHERE i.status = 'scheduled' AND t.status = 'planned'
        AND i.scheduled_start BETWEEN now() AND now() + interval '24 hours'`,
  );
  for (const i of upcoming) {
    const recipients = i.assignedToId ? [i.assignedToId] : await findRoomManagerIds(pool, i.roomId, ['ats']);
    reminders += await notifyOnce(recipients, `intervention-reminder:${i.id}`, {
      type: 'maintenance_reminder',
      title: `Rappel : intervention ${i.ticketNumber}`,
      body: `${i.roomCode} — ${i.title} : ${slotLabel(i.scheduledStart, i.scheduledEnd)}.`,
      link: `/maintenance/${i.ticketId}`,
      data: { ticketId: i.ticketId, interventionId: i.id },
    });
  }

  const stale = await query<StaleTicket>(
    pool,
    `SELECT t.id, t.ticket_number AS "ticketNumber", t.title, r.id AS "roomId", r.code AS "roomCode", t.urgency
       FROM maintenance_tickets t JOIN rooms r ON r.id = t.room_id
      WHERE t.status = 'reported' AND t.urgency IN ('high', 'critical')
        AND t.created_at < now() - interval '4 hours'`,
  );
  for (const t of stale) {
    const managers = await findRoomManagerIds(pool, t.roomId);
    escalations += await notifyOnce(managers, `triage-escalation:${t.id}`, {
      type: 'maintenance_reminder',
      title: `Signalement ${t.urgency === 'critical' ? 'critique' : 'urgent'} non traité`,
      body: `${t.ticketNumber} (${t.roomCode}) : « ${t.title} » attend une qualification depuis plus de 4 h.`,
      link: `/maintenance/${t.id}`,
      data: { ticketId: t.id },
    });
  }

  await purgeExpiredTokens(pool);
  return { reminders, escalations };
}

let timer: NodeJS.Timeout | null = null;

export function startMaintenanceReminderJob(): void {
  if (!env.JOBS_ENABLED || timer) return;
  const tick = async () => {
    // Only one API instance runs the job per interval when Redis is available.
    if (!(await tryLock('job:maintenance-reminders', INTERVAL_MS - 5_000))) return;
    try {
      const result = await runMaintenanceReminders();
      if (result.reminders || result.escalations) logger.info(result, 'maintenance reminders sent');
    } catch (err) {
      logger.error({ err }, 'maintenance reminder job failed');
    }
  };
  setTimeout(tick, 15_000).unref();
  timer = setInterval(tick, INTERVAL_MS);
  timer.unref();
}

export function stopMaintenanceReminderJob(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
