import type { ActivityItem, AuditLogEntry, Booking } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import { SqlParams, whereClause } from '../../shared/utils/sql';
import { BOOKING_COLUMNS, BOOKING_FROM } from '../bookings/bookings.repository';

type ScopeFn = ((p: SqlParams) => string) | null;

const todayRange = (p: SqlParams, tz: string) => {
  const t = p.add(tz);
  return {
    start: `(date_trunc('day', now() AT TIME ZONE ${t}) AT TIME ZONE ${t})`,
    end: `((date_trunc('day', now() AT TIME ZONE ${t}) + interval '1 day') AT TIME ZONE ${t})`,
  };
};

export async function roomCounters(db: Queryable) {
  return queryOne<{ total: number; available: number; maintenance: number; inactive: number }>(
    db,
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'available')::int AS available,
            count(*) FILTER (WHERE status = 'maintenance')::int AS maintenance,
            count(*) FILTER (WHERE status = 'inactive')::int AS inactive
       FROM rooms`,
  );
}

export async function bookingCounters(db: Queryable, userId: string, scope: ScopeFn, tz: string, bookingScope: ScopeFn = scope) {
  const p = new SqlParams();
  const { start, end } = todayRange(p, tz);
  const me = p.add(userId);
  const visible = bookingScope ? `(bk.requester_id = ${me} OR ${bookingScope(p)})` : `bk.requester_id = ${me}`;
  return queryOne<{ today: number; pendingRequests: number; pendingArbitrations: number }>(
    db,
    `SELECT
       (SELECT count(*) FROM bookings b2 WHERE b2.status = 'confirmed' AND b2.starts_at < ${end} AND b2.ends_at > ${start})::int AS today,
       count(*) FILTER (WHERE bk.status = 'requested' AND bk.ends_at > now())::int AS "pendingRequests",
       count(*) FILTER (WHERE bk.status = 'pending_arbitration')::int AS "pendingArbitrations"
     FROM bookings bk JOIN rooms r ON r.id = bk.room_id
     WHERE ${visible}`,
    p.values,
  );
}

export async function maintenanceCounters(db: Queryable, userId: string, scope: ScopeFn) {
  const p = new SqlParams();
  const me = p.add(userId);
  const visible = scope ? `(t.reporter_id = ${me} OR t.assigned_to_id = ${me} OR ${scope(p)})` : `t.reporter_id = ${me}`;
  return queryOne<{ open: number; critical: number; overdue: number }>(
    db,
    `SELECT count(*)::int AS open, count(*) FILTER (WHERE t.urgency = 'urgent')::int AS critical,
            count(*) FILTER (WHERE t.status IN ('reported', 'qualified', 'planned', 'in_progress') AND app_now() > t.due_at)::int AS overdue
       FROM maintenance_tickets t JOIN rooms r ON r.id = t.room_id
      WHERE t.status NOT IN ('accepted', 'cancelled') AND ${visible}`,
    p.values,
  );
}

export async function upcomingBookings(db: Queryable, userId: string, limit = 6): Promise<Booking[]> {
  return query<Booking>(
    db,
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM}
      WHERE bk.requester_id = $1 AND bk.ends_at > now()
        AND bk.status IN ('confirmed', 'requested', 'pending_arbitration')
      ORDER BY bk.starts_at LIMIT $2`,
    [userId, limit],
  );
}

export async function todayBookings(db: Queryable, scope: ScopeFn, tz: string, limit = 8): Promise<Booking[]> {
  const p = new SqlParams();
  const { start, end } = todayRange(p, tz);
  const conds = [`bk.status = 'confirmed'`, `bk.ends_at > now()`, `bk.starts_at < ${end}`, `bk.ends_at > ${start}`];
  if (scope) conds.push(scope(p));
  return query<Booking>(
    db,
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} ${whereClause(conds)} ORDER BY bk.starts_at, r.code LIMIT ${p.add(limit)}`,
    p.values,
  );
}

/** Latest booking and maintenance events visible to the user. */
export async function recentActivity(db: Queryable, userId: string, scope: ScopeFn, limit = 10): Promise<ActivityItem[]> {
  const p = new SqlParams();
  const me = p.add(userId);
  const bookingVisible = scope ? `(bk.requester_id = ${me} OR ${scope(p)})` : `bk.requester_id = ${me}`;
  const ticketVisible = scope ? `(t.reporter_id = ${me} OR t.assigned_to_id = ${me} OR ${scope(p)})` : `t.reporter_id = ${me}`;
  return query<ActivityItem>(
    db,
    `(SELECT e.id, 'booking.' || e.to_status AS action, 'booking' AS "entityType", bk.id AS "entityId",
             '« ' || bk.title || ' » — ' || r.code || COALESCE(' · ' || e.note, '') AS summary,
             CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS "actorName",
             e.created_at AS "createdAt"
        FROM booking_events e
        JOIN bookings bk ON bk.id = e.booking_id
        JOIN rooms r ON r.id = bk.room_id
        LEFT JOIN users u ON u.id = e.actor_id
       WHERE ${bookingVisible}
       ORDER BY e.created_at DESC LIMIT ${p.add(limit)})
     UNION ALL
     (SELECT ev.id, 'maintenance.' || ev.event_type AS action, 'maintenance_ticket', t.id,
             t.ticket_number || ' — ' || r.code || COALESCE(' · ' || ev.message, ''),
             CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END,
             ev.created_at
        FROM maintenance_ticket_events ev
        JOIN maintenance_tickets t ON t.id = ev.ticket_id
        JOIN rooms r ON r.id = t.room_id
        LEFT JOIN users u ON u.id = ev.actor_id
       WHERE ${ticketVisible}
       ORDER BY ev.created_at DESC LIMIT ${p.add(limit)})
     ORDER BY "createdAt" DESC LIMIT ${p.add(limit)}`,
    p.values,
  );
}

export async function listAuditLogs(
  db: Queryable,
  f: { entityType?: string; action?: string; actorId?: string; page: number; pageSize: number },
): Promise<{ rows: AuditLogEntry[]; total: number }> {
  const p = new SqlParams();
  const conds: string[] = [];
  if (f.entityType) conds.push(`a.entity_type = ${p.add(f.entityType)}`);
  if (f.action) conds.push(`a.action LIKE ${p.add(`${f.action}%`)}`);
  if (f.actorId) conds.push(`a.actor_id = ${p.add(f.actorId)}`);
  const where = whereClause(conds);
  const total = await queryOne<{ count: number }>(db, `SELECT count(*) AS count FROM audit_logs a ${where}`, p.values);
  const limit = p.add(f.pageSize);
  const offset = p.add((f.page - 1) * f.pageSize);
  const rows = await query<AuditLogEntry>(
    db,
    `SELECT a.id, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId", a.details,
            CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS "actorName",
            a.actor_label AS "actorLabel", a.ip_address AS "ipAddress", a.created_at AS "createdAt"
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
      ${where} ORDER BY a.created_at DESC LIMIT ${limit} OFFSET ${offset}`,
    p.values,
  );
  return { rows, total: total?.count ?? 0 };
}
