import { pool, query, withTransaction } from '../config/database';
import { env } from '../config/env';
import { tryLock } from '../config/redis';
import { logger } from '../shared/utils/logger';
import { slotLabel } from '../shared/utils/format';
import { purgeExpiredTokens } from '../modules/auth/auth.repository';
import { notify } from '../modules/notifications/notifications.service';
import { flushOutbox } from '../modules/notifications/email.service';
import { runEscalations } from '../modules/maintenance/maintenance.service';
import { getSettings } from '../modules/settings/settings.service';
import { findRoomManagerIdsAt } from '../modules/users/users.repository';

/**
 * Scheduled task (« Horloge » in the CDC): runs every 10 minutes and immediately after the demo
 * clock is advanced. Every check uses the application clock `app_now()`.
 *
 * - RG-10 / RE-05: booking requests without a manager decision after 48 h → reminder to the room
 *   manager (once per request);
 * - RG-13 / MA-04: ticket deadline exceeded → maintenance manager; doubled → faculty SG (+ e-mail);
 * - N-02: pending e-mails are (re)sent;
 * - expired refresh tokens are purged.
 */
const INTERVAL_MS = 10 * 60 * 1000;

interface StaleRequest {
  id: string;
  title: string;
  requesterId: string;
  roomId: string;
  roomCode: string;
  facultyId: string | null;
  assignedDepartmentId: string | null;
  startsAt: Date;
  endsAt: Date;
}

export async function runBookingReminders(): Promise<number> {
  const settings = await getSettings();
  const stale = await query<StaleRequest>(
    pool,
    `SELECT bk.id, bk.title, bk.requester_id AS "requesterId", r.id AS "roomId", r.code AS "roomCode", b.faculty_id AS "facultyId",
            (SELECT ra.department_id FROM room_assignment_at(bk.room_id, bk.starts_at, bk.ends_at, $2) ra) AS "assignedDepartmentId",
            bk.starts_at AS "startsAt", bk.ends_at AS "endsAt"
       FROM bookings bk JOIN rooms r ON r.id = bk.room_id JOIN buildings b ON b.id = r.building_id
      WHERE bk.status = 'requested' AND bk.reminder_sent_at IS NULL AND bk.ends_at > now()
        AND bk.created_at <= app_now() - make_interval(hours => $1::int)`,
    [settings.approvalReminderHours, env.APP_TIMEZONE],
  );
  let sent = 0;
  for (const b of stale) {
    const done = await withTransaction(async (tx) => {
      const claimed = await tx.client.query(
        `UPDATE bookings SET reminder_sent_at = app_now() WHERE id = $1 AND status = 'requested' AND reminder_sent_at IS NULL`,
        [b.id],
      );
      if (!claimed.rowCount) return false;
      const managers = await findRoomManagerIdsAt(tx.client, { facultyId: b.facultyId }, b.assignedDepartmentId);
      await notify(tx, managers, {
        type: 'booking_reminder',
        title: `Relance : demande en attente depuis ${settings.approvalReminderHours} h — ${b.roomCode}`,
        body: `« ${b.title} » (${slotLabel(b.startsAt, b.endsAt)}) attend toujours votre décision (RG-10).`,
        link: `/bookings/${b.id}`,
        data: { bookingId: b.id, dedupeKey: `booking-reminder:${b.id}` },
      });
      await tx.client.query(
        `INSERT INTO booking_events (booking_id, actor_id, from_status, to_status, note) VALUES ($1, NULL, 'requested', 'requested', $2)`,
        [b.id, `Relance automatique du gestionnaire après ${settings.approvalReminderHours} h sans réponse`],
      );
      return true;
    });
    if (done) sent += 1;
  }
  return sent;
}

export async function runScheduledJobs(): Promise<{ bookingReminders: number; escalations: number; emailsSent: number }> {
  const bookingReminders = await runBookingReminders();
  const escalations = await runEscalations();
  const emailsSent = await flushOutbox();
  await purgeExpiredTokens(pool);
  return { bookingReminders, escalations, emailsSent };
}

/** @deprecated kept for compatibility — use runScheduledJobs. */
export const runMaintenanceReminders = runScheduledJobs;

let timer: NodeJS.Timeout | null = null;

export function startMaintenanceReminderJob(): void {
  if (!env.JOBS_ENABLED || timer) return;
  const tick = async () => {
    // Only one API instance runs the job per interval when Redis is available.
    if (!(await tryLock('job:scheduled-tasks', INTERVAL_MS - 5_000))) return;
    try {
      const result = await runScheduledJobs();
      if (result.bookingReminders || result.escalations || result.emailsSent) logger.info(result, 'scheduled tasks');
    } catch (err) {
      logger.error({ err }, 'scheduled task failed');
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
