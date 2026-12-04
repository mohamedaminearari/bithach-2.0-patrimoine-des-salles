import type {
  ArbitrationDecision,
  ArbitrationStatus,
  Booking,
  BookingEvent,
  BookingListQuery,
  BookingSource,
  BookingStatus,
  BookingType,
  SessionKind,
} from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import { SqlParams, likePattern, whereClause } from '../../shared/utils/sql';
import { roomSummaryJson } from '../rooms/rooms.repository';

const userJson = (alias: string) =>
  `CASE WHEN ${alias}.id IS NULL THEN NULL ELSE json_build_object('id', ${alias}.id, 'firstName', ${alias}.first_name, 'lastName', ${alias}.last_name, 'role', ${alias}.role) END`;

export const BOOKING_COLUMNS = `
  bk.id, bk.title, bk.reason, bk.booking_type AS "bookingType", bk.priority, bk.status, bk.headcount,
  bk.required_equipment AS "requiredEquipment", bk.starts_at AS "startsAt", bk.ends_at AS "endsAt",
  bk.source, bk.external_ref AS "externalRef", bk.department_id AS "departmentId",
  ${roomSummaryJson('r', 'b')} AS room,
  ${userJson('u')} AS requester,
  bk.decision_note AS "decisionNote", bk.decided_at AS "decidedAt", ${userJson('du')} AS "decidedBy",
  bk.cancellation_reason AS "cancellationReason", bk.cancelled_at AS "cancelledAt",
  bk.flagged_ticket_id AS "flaggedTicketId", mt.ticket_number AS "flaggedTicketNumber",
  (SELECT a.id FROM arbitrations a
     WHERE a.incoming_booking_id = bk.id
        OR EXISTS (SELECT 1 FROM arbitration_conflicts ac WHERE ac.arbitration_id = a.id AND ac.booking_id = bk.id)
     ORDER BY (a.status = 'pending') DESC, a.created_at DESC LIMIT 1) AS "arbitrationId",
  bk.session_kind AS "sessionKind", bk.is_edt AS "isEdt", bk.usage_status AS "usageStatus",
  bk.usage_declared_at AS "usageDeclaredAt",
  (SELECT ce.opened_at FROM r2_call_events ce WHERE ce.booking_id = bk.id) AS "r2CallOpenedAt",
  bk.moved_at AS "movedAt", (SELECT mr.code FROM rooms mr WHERE mr.id = bk.moved_from_room_id) AS "movedFromRoomCode",
  CASE WHEN bk.status = 'confirmed' AND bk.moved_at IS NOT NULL THEN 'moved' ELSE bk.status::text END AS "lifecycleStatus",
  bk.created_at AS "createdAt", bk.updated_at AS "updatedAt"`;

export const BOOKING_FROM = `
  FROM bookings bk
  JOIN rooms r ON r.id = bk.room_id
  JOIN buildings b ON b.id = r.building_id
  JOIN users u ON u.id = bk.requester_id
  LEFT JOIN users du ON du.id = bk.decided_by_id
  LEFT JOIN maintenance_tickets mt ON mt.id = bk.flagged_ticket_id`;

export async function findBookingById(db: Queryable, id: string): Promise<Booking | null> {
  return queryOne<Booking>(db, `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE bk.id = $1`, [id]);
}

export async function findBookingsByIds(db: Queryable, ids: string[]): Promise<Booking[]> {
  if (!ids.length) return [];
  return query<Booking>(db, `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE bk.id = ANY($1::uuid[]) ORDER BY bk.starts_at`, [
    ids,
  ]);
}

const SORTS: Record<BookingListQuery['sort'], string> = {
  startsAt: 'bk.starts_at',
  createdAt: 'bk.created_at',
  priority: 'bk.priority',
};

/**
 * Lists bookings. `scopeSql` (built with the same SqlParams) restricts visibility; it is OR-ed
 * with the requester's own bookings.
 */
export async function listBookings(
  db: Queryable,
  q: BookingListQuery,
  visibility: { userId: string; scopeSql?: (p: SqlParams) => string; onlyMine?: boolean; scopeOnly?: boolean },
): Promise<{ rows: Booking[]; total: number }> {
  const p = new SqlParams();
  const conds: string[] = [];
  const me = p.add(visibility.userId);
  if (visibility.onlyMine || !visibility.scopeSql) conds.push(`bk.requester_id = ${me}`);
  else if (visibility.scopeOnly) conds.push(`(${visibility.scopeSql(p)})`);
  else conds.push(`(bk.requester_id = ${me} OR ${visibility.scopeSql(p)})`);
  if (q.status?.length) conds.push(`bk.status = ANY(${p.add(q.status)}::booking_status[])`);
  if (q.bookingType?.length) conds.push(`bk.booking_type = ANY(${p.add(q.bookingType)}::booking_type[])`);
  if (q.roomId) conds.push(`bk.room_id = ${p.add(q.roomId)}`);
  if (q.buildingId) conds.push(`r.building_id = ${p.add(q.buildingId)}`);
  if (q.from) conds.push(`bk.ends_at > ${p.add(q.from)}`);
  if (q.to) conds.push(`bk.starts_at < ${p.add(q.to)}`);
  if (q.flagged) conds.push(`bk.flagged_ticket_id IS NOT NULL`);
  if (q.q) {
    const like = p.add(likePattern(q.q));
    conds.push(`(bk.title ILIKE ${like} OR r.code ILIKE ${like} OR u.last_name ILIKE ${like})`);
  }
  const where = whereClause(conds);
  const total = await queryOne<{ count: number }>(db, `SELECT count(*) AS count ${BOOKING_FROM} ${where}`, p.values);
  const limit = p.add(q.pageSize);
  const offset = p.add((q.page - 1) * q.pageSize);
  const rows = await query<Booking>(
    db,
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} ${where}
      ORDER BY ${SORTS[q.sort]} ${q.order === 'desc' ? 'DESC' : 'ASC'}, bk.id
      LIMIT ${limit} OFFSET ${offset}`,
    p.values,
  );
  return { rows, total: total?.count ?? 0 };
}

export interface LockedBooking {
  id: string;
  roomId: string;
  requesterId: string;
  departmentId: string | null;
  title: string;
  bookingType: BookingType;
  priority: number;
  status: BookingStatus;
  headcount: number;
  requiredEquipment: string[];
  startsAt: Date;
  endsAt: Date;
  sessionKind: SessionKind | null;
  isEdt: boolean;
  usageStatus: 'unknown' | 'used' | 'not_used';
  createdAt: Date;
}

const coreColumns = (a: string) => `${a}.id, ${a}.room_id AS "roomId", ${a}.requester_id AS "requesterId",
  ${a}.department_id AS "departmentId", ${a}.title, ${a}.booking_type AS "bookingType", ${a}.priority, ${a}.status,
  ${a}.headcount, ${a}.required_equipment AS "requiredEquipment", ${a}.starts_at AS "startsAt", ${a}.ends_at AS "endsAt",
  ${a}.session_kind AS "sessionKind", ${a}.is_edt AS "isEdt", ${a}.usage_status AS "usageStatus", ${a}.created_at AS "createdAt"`;
const LOCKED_COLUMNS = coreColumns('bookings');

export async function lockBooking(db: Queryable, id: string): Promise<LockedBooking | null> {
  return queryOne<LockedBooking>(db, `SELECT ${LOCKED_COLUMNS} FROM bookings WHERE id = $1 FOR UPDATE`, [id]);
}

export async function getBookingCore(db: Queryable, id: string): Promise<LockedBooking | null> {
  return queryOne<LockedBooking>(db, `SELECT ${LOCKED_COLUMNS} FROM bookings WHERE id = $1`, [id]);
}

export interface ConflictRow extends LockedBooking {
  requesterName: string;
}

/** Bookings that make the slot unavailable (confirmed or awaiting arbitration). */
export async function findBlockingConflicts(
  db: Queryable,
  roomId: string,
  startsAt: Date | string,
  endsAt: Date | string,
  excludeIds: string[] = [],
): Promise<ConflictRow[]> {
  return query<ConflictRow>(
    db,
    `SELECT ${coreColumns('bk')}, u.first_name || ' ' || u.last_name AS "requesterName"
       FROM bookings bk JOIN users u ON u.id = bk.requester_id
      WHERE bk.room_id = $1 AND bk.status IN ('confirmed', 'pending_arbitration')
        AND bk.period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
        AND NOT (bk.id = ANY($4::uuid[]))
      ORDER BY bk.starts_at`,
    [roomId, startsAt, endsAt, excludeIds],
  );
}

export interface ActiveBlock {
  id: string;
  ticketId: string | null;
  reason: string;
  startsAt: Date;
  endsAt: Date;
}

export async function findActiveBlocks(db: Queryable, roomId: string, startsAt: Date | string, endsAt: Date | string): Promise<ActiveBlock[]> {
  return query<ActiveBlock>(
    db,
    `SELECT id, ticket_id AS "ticketId", reason, starts_at AS "startsAt", ends_at AS "endsAt"
       FROM room_blocks
      WHERE room_id = $1 AND released_at IS NULL AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
    [roomId, startsAt, endsAt],
  );
}

export interface NewBooking {
  roomId: string;
  requesterId: string;
  departmentId: string | null;
  title: string;
  reason: string | null;
  bookingType: BookingType;
  priority: number;
  status: BookingStatus;
  headcount: number;
  requiredEquipment: string[];
  startsAt: string;
  endsAt: string;
  source: BookingSource;
  apiClientId: string | null;
  externalRef: string | null;
  decidedById?: string | null;
  sessionKind?: SessionKind | null;
  isEdt?: boolean;
  calendarDerogationId?: string | null;
}

export async function insertBooking(db: Queryable, b: NewBooking): Promise<{ id: string }> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO bookings (room_id, requester_id, department_id, title, reason, booking_type, priority, status, headcount,
                           required_equipment, starts_at, ends_at, source, api_client_id, external_ref,
                           decided_by_id, decided_at, session_kind, is_edt, calendar_derogation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, CASE WHEN $16::uuid IS NULL THEN NULL ELSE now() END,
             $17, $18, $19)
     RETURNING id`,
    [
      b.roomId,
      b.requesterId,
      b.departmentId,
      b.title,
      b.reason,
      b.bookingType,
      b.priority,
      b.status,
      b.headcount,
      b.requiredEquipment,
      b.startsAt,
      b.endsAt,
      b.source,
      b.apiClientId,
      b.externalRef,
      b.decidedById ?? null,
      b.sessionKind ?? null,
      b.isEdt ?? false,
      b.calendarDerogationId ?? null,
    ],
  );
  return row!;
}

export async function findByExternalRef(db: Queryable, apiClientId: string, externalRef: string): Promise<{ id: string } | null> {
  return queryOne(db, 'SELECT id FROM bookings WHERE api_client_id = $1 AND external_ref = $2', [apiClientId, externalRef]);
}

export async function setStatus(
  db: Queryable,
  id: string,
  status: BookingStatus,
  extra: { decidedById?: string | null; decisionNote?: string | null; cancelledById?: string | null; cancellationReason?: string | null } = {},
): Promise<void> {
  const decided = extra.decidedById !== undefined;
  const cancelled = status === 'cancelled';
  await db.query(
    `UPDATE bookings SET status = $2,
        decided_by_id = CASE WHEN $3 THEN $4::uuid ELSE decided_by_id END,
        decided_at = CASE WHEN $3 THEN now() ELSE decided_at END,
        decision_note = CASE WHEN $3 THEN $5 ELSE decision_note END,
        cancelled_by_id = CASE WHEN $6 THEN $7::uuid ELSE cancelled_by_id END,
        cancelled_at = CASE WHEN $6 THEN now() ELSE cancelled_at END,
        cancellation_reason = CASE WHEN $6 THEN $8 ELSE cancellation_reason END
      WHERE id = $1`,
    [
      id,
      status,
      decided,
      extra.decidedById ?? null,
      extra.decisionNote ?? null,
      cancelled,
      extra.cancelledById ?? null,
      extra.cancellationReason ?? null,
    ],
  );
}

/** Moves a booking to another room; a confirmed booking becomes « déplacée » (moved_at, moved_from_room_id). */
export async function moveToRoom(db: Queryable, id: string, roomId: string, status: BookingStatus): Promise<void> {
  await db.query(
    `UPDATE bookings SET moved_from_room_id = room_id, moved_at = now(), room_id = $2, status = $3,
            flagged_ticket_id = NULL, flagged_at = NULL
      WHERE id = $1`,
    [id, roomId, status],
  );
}

/** RG-11: usage declared by the holder (non-EDT bookings). */
export async function declareUsage(db: Queryable, id: string, used: boolean, userId: string): Promise<void> {
  await db.query(
    `UPDATE bookings SET usage_status = $2, usage_declared_at = now(), usage_declared_by_id = $3 WHERE id = $1`,
    [id, used ? 'used' : 'not_used', userId],
  );
}

export async function insertEvent(
  db: Queryable,
  e: { bookingId: string; actorId: string | null; fromStatus: BookingStatus | null; toStatus: BookingStatus; note?: string | null },
): Promise<void> {
  await db.query(
    `INSERT INTO booking_events (booking_id, actor_id, from_status, to_status, note) VALUES ($1, $2, $3, $4, $5)`,
    [e.bookingId, e.actorId, e.fromStatus, e.toStatus, e.note ?? null],
  );
}

export async function listEvents(db: Queryable, bookingId: string): Promise<BookingEvent[]> {
  return query<BookingEvent>(
    db,
    `SELECT e.id, e.from_status AS "fromStatus", e.to_status AS "toStatus", e.note,
            CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS "actorName",
            e.created_at AS "createdAt"
       FROM booking_events e LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.booking_id = $1 ORDER BY e.created_at, e.id`,
    [bookingId],
  );
}

// ---------------------------------------------------------------------------
// Arbitrations
// ---------------------------------------------------------------------------
export interface ArbitrationRow {
  id: string;
  roomId: string;
  incomingBookingId: string;
  status: ArbitrationStatus;
  decision: ArbitrationDecision | null;
  reason: string;
  resolvedById: string | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
  createdAt: Date;
  conflictIds: string[];
}

const ARBITRATION_COLUMNS = `a.id, a.room_id AS "roomId", a.incoming_booking_id AS "incomingBookingId", a.status, a.decision,
  a.reason, a.resolved_by_id AS "resolvedById", a.resolved_at AS "resolvedAt", a.resolution_note AS "resolutionNote",
  a.created_at AS "createdAt",
  COALESCE((SELECT array_agg(ac.booking_id) FROM arbitration_conflicts ac WHERE ac.arbitration_id = a.id), '{}') AS "conflictIds"`;

export async function insertArbitration(
  db: Queryable,
  input: { roomId: string; incomingBookingId: string; reason: string; conflictIds: string[] },
): Promise<{ id: string; createdAt: Date }> {
  const row = await queryOne<{ id: string; createdAt: Date }>(
    db,
    `INSERT INTO arbitrations (room_id, incoming_booking_id, reason) VALUES ($1, $2, $3) RETURNING id, created_at AS "createdAt"`,
    [input.roomId, input.incomingBookingId, input.reason],
  );
  await db.query(
    `INSERT INTO arbitration_conflicts (arbitration_id, booking_id) SELECT $1, unnest($2::uuid[])`,
    [row!.id, input.conflictIds],
  );
  return row!;
}

export async function findArbitration(db: Queryable, id: string, forUpdate = false): Promise<ArbitrationRow | null> {
  return queryOne<ArbitrationRow>(
    db,
    `SELECT ${ARBITRATION_COLUMNS} FROM arbitrations a WHERE a.id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`,
    [id],
  );
}

export async function findPendingArbitrationForBooking(db: Queryable, bookingId: string, forUpdate = false): Promise<ArbitrationRow | null> {
  return queryOne<ArbitrationRow>(
    db,
    `SELECT ${ARBITRATION_COLUMNS} FROM arbitrations a
      WHERE a.incoming_booking_id = $1 AND a.status = 'pending' ${forUpdate ? 'FOR UPDATE' : ''}`,
    [bookingId],
  );
}

/** Pending arbitrations in which the booking is one of the challenged (existing) bookings. */
export async function findPendingArbitrationsChallenging(db: Queryable, bookingId: string): Promise<ArbitrationRow[]> {
  return query<ArbitrationRow>(
    db,
    `SELECT ${ARBITRATION_COLUMNS} FROM arbitrations a
      WHERE a.status = 'pending'
        AND EXISTS (SELECT 1 FROM arbitration_conflicts ac WHERE ac.arbitration_id = a.id AND ac.booking_id = $1)
      FOR UPDATE`,
    [bookingId],
  );
}

export async function listArbitrations(db: Queryable, status: ArbitrationStatus | 'all'): Promise<ArbitrationRow[]> {
  return query<ArbitrationRow>(
    db,
    `SELECT ${ARBITRATION_COLUMNS} FROM arbitrations a
      ${status === 'all' ? '' : 'WHERE a.status = $1'}
      ORDER BY a.created_at DESC LIMIT 200`,
    status === 'all' ? [] : [status],
  );
}

export async function closeArbitration(
  db: Queryable,
  id: string,
  input: { status: ArbitrationStatus; decision: ArbitrationDecision | null; resolvedById: string | null; note: string | null },
): Promise<void> {
  await db.query(
    `UPDATE arbitrations SET status = $2, decision = $3, resolved_by_id = $4, resolved_at = now(), resolution_note = $5
      WHERE id = $1`,
    [id, input.status, input.decision, input.resolvedById, input.note],
  );
}
