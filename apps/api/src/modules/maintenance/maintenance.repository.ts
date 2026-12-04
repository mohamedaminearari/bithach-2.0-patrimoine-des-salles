import type {
  BookingType,
  SessionKind,
  MaintenanceUrgency,
  Attachment,
  Intervention,
  MaintenanceListQuery,
  MaintenanceStatus,
  MaintenanceTicketCreateInput,
  MaintenanceTicketEvent,
  MaintenanceTicket,
  MaintenanceTicketSummary,
} from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import { likePattern, SqlParams, whereClause } from '../../shared/utils/sql';
import { roomSummaryJson } from '../rooms/rooms.repository';

const userJson = (alias: string) =>
  `CASE WHEN ${alias}.id IS NULL THEN NULL ELSE json_build_object('id', ${alias}.id, 'firstName', ${alias}.first_name, 'lastName', ${alias}.last_name, 'role', ${alias}.role) END`;

const SUMMARY_COLUMNS = `
  t.id, t.ticket_number AS "ticketNumber", t.title, t.category, t.urgency, t.status,
  t.progress_percent AS "progressPercent", ${roomSummaryJson('r', 'b')} AS room,
  ${userJson('ru')} AS reporter, ${userJson('au')} AS "assignedTo",
  (SELECT count(*) FROM attachments a WHERE a.ticket_id = t.id)::int AS "attachmentCount",
  (SELECT min(i.scheduled_start) FROM interventions i WHERE i.ticket_id = t.id AND i.status IN ('scheduled', 'in_progress')) AS "nextInterventionStart",
  t.due_at AS "dueAt", (t.status IN ('reported', 'qualified', 'planned', 'in_progress') AND app_now() > t.due_at) AS overdue,
  t.escalation_level AS "escalationLevel", t.is_recurrent AS "isRecurrent", t.is_blocking AS "isBlocking",
  t.final_cost AS "finalCost",
  t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;

const DETAIL_COLUMNS = `${SUMMARY_COLUMNS},
  t.description, e.code AS "equipmentCode", t.provider_name AS "providerName", t.provider_contact AS "providerContact",
  CASE WHEN ia.id IS NULL THEN NULL ELSE json_build_object('id', ia.id, 'inventoryNumber', ia.inventory_number, 'designation', ia.designation) END AS "inventoryAsset",
  t.quote_amount AS "quoteAmount", t.quote_reference AS "quoteReference", t.quote_approved AS "quoteApproved",
  t.resolution_notes AS "resolutionNotes", t.cancellation_reason AS "cancellationReason",
  t.qualified_at AS "qualifiedAt", t.planned_at AS "plannedAt", t.started_at AS "startedAt",
  t.completed_at AS "completedAt", t.accepted_at AS "acceptedAt", ${userJson('acc')} AS "acceptedBy"`;

const FROM = `
  FROM maintenance_tickets t
  JOIN rooms r ON r.id = t.room_id
  JOIN buildings b ON b.id = r.building_id
  JOIN users ru ON ru.id = t.reporter_id
  LEFT JOIN users au ON au.id = t.assigned_to_id
  LEFT JOIN users acc ON acc.id = t.accepted_by_id
  LEFT JOIN equipment e ON e.id = t.equipment_id
  LEFT JOIN inventory_assets ia ON ia.id = t.inventory_asset_id`;

const URGENCY_ORDER = `array_position(ARRAY['urgent','important','normal']::text[], t.urgency::text)`;
const OPEN = `t.status IN ('reported', 'qualified', 'planned', 'in_progress')`;
const STATUS_ORDER = `array_position(ARRAY['reported','qualified','planned','in_progress','completed','accepted','cancelled']::text[], t.status::text)`;

export async function listTickets(
  db: Queryable,
  q: MaintenanceListQuery,
  visibility: { userId: string; scopeSql?: (p: SqlParams) => string },
): Promise<{ rows: MaintenanceTicketSummary[]; total: number }> {
  const p = new SqlParams();
  const me = p.add(visibility.userId);
  const conds: string[] = [];
  if (q.mine || !visibility.scopeSql) conds.push(`t.reporter_id = ${me}`);
  else conds.push(`(t.reporter_id = ${me} OR t.assigned_to_id = ${me} OR ${visibility.scopeSql(p)})`);
  if (q.status?.length) conds.push(`t.status = ANY(${p.add(q.status)}::maintenance_status[])`);
  if (q.urgency?.length) conds.push(`t.urgency = ANY(${p.add(q.urgency)}::maintenance_urgency[])`);
  if (q.overdue) conds.push(`(${OPEN} AND app_now() > t.due_at)`);
  if (q.recurrent) conds.push('t.is_recurrent');
  if (q.roomId) conds.push(`t.room_id = ${p.add(q.roomId)}`);
  if (q.buildingId) conds.push(`r.building_id = ${p.add(q.buildingId)}`);
  if (q.q) {
    const like = p.add(likePattern(q.q));
    conds.push(`(t.title ILIKE ${like} OR t.ticket_number ILIKE ${like} OR r.code ILIKE ${like})`);
  }
  const where = whereClause(conds);
  const total = await queryOne<{ count: number }>(db, `SELECT count(*) AS count ${FROM} ${where}`, p.values);
  const dir = q.order === 'asc' ? 'ASC' : 'DESC';
  const sort = {
    createdAt: `t.created_at ${dir}`,
    updatedAt: `t.updated_at ${dir}`,
    urgency: `${URGENCY_ORDER} ${dir === 'DESC' ? 'ASC' : 'DESC'}, t.created_at DESC`,
    status: `${STATUS_ORDER} ${dir}, t.created_at DESC`,
    // TB-02: overdue tickets first, then by deadline.
    dueAt: `(${OPEN} AND app_now() > t.due_at) DESC, t.due_at ${dir === 'DESC' ? 'ASC' : 'DESC'}`,
  }[q.sort];
  const limit = p.add(q.pageSize);
  const offset = p.add((q.page - 1) * q.pageSize);
  const rows = await query<MaintenanceTicketSummary>(
    db,
    `SELECT ${SUMMARY_COLUMNS} ${FROM} ${where} ORDER BY ${sort} LIMIT ${limit} OFFSET ${offset}`,
    p.values,
  );
  return { rows, total: total?.count ?? 0 };
}

export type TicketDetailRow = Omit<
  MaintenanceTicket,
  'interventions' | 'attachments' | 'events' | 'affectedBookings' | 'canManage' | 'canSupervise' | 'canWork'
>;

export async function findTicket(db: Queryable, id: string): Promise<TicketDetailRow | null> {
  return queryOne<TicketDetailRow>(db, `SELECT ${DETAIL_COLUMNS} ${FROM} WHERE t.id = $1`, [id]);
}

export async function listRoomHistory(db: Queryable, roomId: string): Promise<MaintenanceTicketSummary[]> {
  return query<MaintenanceTicketSummary>(
    db,
    `SELECT ${SUMMARY_COLUMNS} ${FROM} WHERE t.room_id = $1 ORDER BY t.created_at DESC LIMIT 100`,
    [roomId],
  );
}

export interface TicketCore {
  id: string;
  ticketNumber: string;
  roomId: string;
  reporterId: string;
  assignedToId: string | null;
  title: string;
  status: MaintenanceStatus;
  progressPercent: number;
  urgency: MaintenanceUrgency;
  dueAt: Date;
  createdAt: Date;
  escalationLevel: number;
  isBlocking: boolean;
  isRecurrent: boolean;
  finalCost: number | null;
}

const CORE = `id, ticket_number AS "ticketNumber", room_id AS "roomId", reporter_id AS "reporterId",
  assigned_to_id AS "assignedToId", title, status, progress_percent AS "progressPercent", urgency, due_at AS "dueAt",
  created_at AS "createdAt", escalation_level AS "escalationLevel", is_blocking AS "isBlocking",
  is_recurrent AS "isRecurrent", final_cost AS "finalCost"`;

export async function getTicketCore(db: Queryable, id: string, forUpdate = false): Promise<TicketCore | null> {
  return queryOne<TicketCore>(db, `SELECT ${CORE} FROM maintenance_tickets WHERE id = $1 ${forUpdate ? 'FOR UPDATE' : ''}`, [id]);
}

export async function insertTicket(
  db: Queryable,
  input: MaintenanceTicketCreateInput & { reporterId: string },
): Promise<TicketCore> {
  const row = await queryOne<TicketCore>(
    db,
    `INSERT INTO maintenance_tickets (room_id, reporter_id, title, description, urgency, category, equipment_id, inventory_asset_id)
     VALUES ($1, $2, $3, $4, $5, $6, (SELECT id FROM equipment WHERE code = $7), $8)
     RETURNING ${CORE}`,
    [input.roomId, input.reporterId, input.title, input.description, input.urgency, input.category, input.equipmentCode ?? null, input.inventoryAssetId ?? null],
  );
  return row!;
}

const UPDATABLE: Record<string, string> = {
  title: 'title',
  description: 'description',
  urgency: 'urgency',
  category: 'category',
  assignedToId: 'assigned_to_id',
  providerName: 'provider_name',
  providerContact: 'provider_contact',
  quoteAmount: 'quote_amount',
  quoteReference: 'quote_reference',
  quoteApproved: 'quote_approved',
  progressPercent: 'progress_percent',
  resolutionNotes: 'resolution_notes',
  cancellationReason: 'cancellation_reason',
  isBlocking: 'is_blocking',
  finalCost: 'final_cost',
};

const STATUS_TIMESTAMP: Partial<Record<MaintenanceStatus, string>> = {
  qualified: 'qualified_at',
  planned: 'planned_at',
  in_progress: 'started_at',
  completed: 'completed_at',
  accepted: 'accepted_at',
  cancelled: 'cancelled_at',
};

export async function updateTicket(
  db: Queryable,
  id: string,
  fields: Record<string, unknown>,
  status?: MaintenanceStatus,
  extra: { acceptedById?: string } = {},
): Promise<void> {
  const p = new SqlParams();
  const idPh = p.add(id);
  const sets = Object.entries(fields)
    .filter(([k, v]) => v !== undefined && UPDATABLE[k])
    .map(([k, v]) => `${UPDATABLE[k]} = ${p.add(v)}`);
  if (status) {
    sets.push(`status = ${p.add(status)}`);
    const ts = STATUS_TIMESTAMP[status];
    if (ts) sets.push(`${ts} = now()`);
  }
  if (extra.acceptedById) sets.push(`accepted_by_id = ${p.add(extra.acceptedById)}`);
  if (!sets.length) return;
  await db.query(`UPDATE maintenance_tickets SET ${sets.join(', ')} WHERE id = ${idPh}`, p.values);
}

export async function insertTicketEvent(
  db: Queryable,
  e: {
    ticketId: string;
    actorId: string | null;
    eventType: string;
    fromStatus?: MaintenanceStatus | null;
    toStatus?: MaintenanceStatus | null;
    message?: string | null;
    data?: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO maintenance_ticket_events (ticket_id, actor_id, event_type, from_status, to_status, message, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [e.ticketId, e.actorId, e.eventType, e.fromStatus ?? null, e.toStatus ?? null, e.message ?? null, JSON.stringify(e.data ?? {})],
  );
}

export async function listTicketEvents(db: Queryable, ticketId: string): Promise<MaintenanceTicketEvent[]> {
  return query<MaintenanceTicketEvent>(
    db,
    `SELECT ev.id, ev.event_type AS "eventType", ev.from_status AS "fromStatus", ev.to_status AS "toStatus",
            ev.message, ev.data, ${userJson('u')} AS actor, ev.created_at AS "createdAt"
       FROM maintenance_ticket_events ev LEFT JOIN users u ON u.id = ev.actor_id
      WHERE ev.ticket_id = $1 ORDER BY ev.created_at, ev.id`,
    [ticketId],
  );
}

// ---------------------------------------------------------------------------
// Interventions & room blocks
// ---------------------------------------------------------------------------
const INTERVENTION_COLUMNS = `id, status, scheduled_start AS "scheduledStart", scheduled_end AS "scheduledEnd",
  actual_start AS "actualStart", actual_end AS "actualEnd", provider_name AS "providerName",
  technician_name AS "technicianName", notes, blocks_room AS "blocksRoom", created_at AS "createdAt"`;

export async function listInterventions(db: Queryable, ticketId: string): Promise<Intervention[]> {
  return query<Intervention>(
    db,
    `SELECT ${INTERVENTION_COLUMNS} FROM interventions WHERE ticket_id = $1 ORDER BY scheduled_start DESC`,
    [ticketId],
  );
}

export async function insertIntervention(
  db: Queryable,
  input: {
    ticketId: string;
    scheduledStart: string;
    scheduledEnd: string;
    providerName?: string | null;
    technicianName?: string | null;
    notes?: string | null;
    blocksRoom: boolean;
    createdById: string;
  },
): Promise<{ id: string }> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO interventions (ticket_id, scheduled_start, scheduled_end, provider_name, technician_name, notes, blocks_room, created_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      input.ticketId,
      input.scheduledStart,
      input.scheduledEnd,
      input.providerName ?? null,
      input.technicianName ?? null,
      input.notes ?? null,
      input.blocksRoom,
      input.createdById,
    ],
  );
  return row!;
}

export async function findOpenIntervention(db: Queryable, ticketId: string): Promise<(Intervention & { id: string }) | null> {
  return queryOne(
    db,
    `SELECT ${INTERVENTION_COLUMNS} FROM interventions
      WHERE ticket_id = $1 AND status IN ('scheduled', 'in_progress')
      ORDER BY scheduled_start DESC LIMIT 1`,
    [ticketId],
  );
}

export async function setInterventionStatus(
  db: Queryable,
  id: string,
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled',
): Promise<void> {
  await db.query(
    `UPDATE interventions SET status = $2::intervention_status,
        actual_start = CASE WHEN $2::intervention_status = 'in_progress' THEN COALESCE(actual_start, now()) ELSE actual_start END,
        actual_end = CASE WHEN $2::intervention_status = 'completed' THEN now() ELSE actual_end END
      WHERE id = $1`,
    [id, status],
  );
}

export async function cancelOpenInterventions(db: Queryable, ticketId: string): Promise<void> {
  await db.query(`UPDATE interventions SET status = 'cancelled' WHERE ticket_id = $1 AND status IN ('scheduled', 'in_progress')`, [
    ticketId,
  ]);
}

export async function insertBlock(
  db: Queryable,
  input: { roomId: string; ticketId: string; interventionId: string; reason: string; startsAt: string; endsAt: string; createdById: string },
): Promise<{ id: string }> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO room_blocks (room_id, ticket_id, intervention_id, reason, starts_at, ends_at, created_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [input.roomId, input.ticketId, input.interventionId, input.reason, input.startsAt, input.endsAt, input.createdById],
  );
  return row!;
}

/** Releases every active block of a ticket (effective end becomes now when released early). */
export async function releaseTicketBlocks(db: Queryable, ticketId: string): Promise<number> {
  const res = await db.query(`UPDATE room_blocks SET released_at = now() WHERE ticket_id = $1 AND released_at IS NULL`, [ticketId]);
  return res.rowCount ?? 0;
}

/** Flags active bookings of the room that overlap the blocked period. Returns their ids. */
export async function flagAffectedBookings(
  db: Queryable,
  input: { roomId: string; ticketId: string; startsAt: string; endsAt: string },
): Promise<{
  id: string; requesterId: string; title: string; startsAt: Date; endsAt: Date; headcount: number; requiredEquipment: string[];
  departmentId: string | null; isEdt: boolean; bookingType: BookingType; sessionKind: SessionKind | null;
}[]> {
  return query(
    db,
    `UPDATE bookings SET flagged_ticket_id = $2, flagged_at = now()
      WHERE room_id = $1 AND status IN ('requested', 'confirmed', 'pending_arbitration')
        AND period && tstzrange($3::timestamptz, $4::timestamptz, '[)')
      RETURNING id, requester_id AS "requesterId", title, starts_at AS "startsAt", ends_at AS "endsAt", headcount,
                required_equipment AS "requiredEquipment", department_id AS "departmentId", is_edt AS "isEdt",
                booking_type AS "bookingType", session_kind AS "sessionKind"`,
    [input.roomId, input.ticketId, input.startsAt, input.endsAt],
  );
}

export async function unflagBookings(db: Queryable, ticketId: string): Promise<{ id: string; requesterId: string; title: string }[]> {
  return query(
    db,
    `UPDATE bookings SET flagged_ticket_id = NULL, flagged_at = NULL
      WHERE flagged_ticket_id = $1 AND status IN ('requested', 'confirmed', 'pending_arbitration') AND ends_at > now()
      RETURNING id, requester_id AS "requesterId", title`,
    [ticketId],
  );
}

export async function listFlaggedBookingIds(db: Queryable, ticketId: string): Promise<string[]> {
  const rows = await query<{ id: string }>(
    db,
    `SELECT id FROM bookings WHERE flagged_ticket_id = $1 AND status IN ('requested', 'confirmed', 'pending_arbitration')
      ORDER BY starts_at`,
    [ticketId],
  );
  return rows.map((r) => r.id);
}

/** Does another ticket still keep the room under maintenance? */
export async function hasOtherActiveWork(db: Queryable, roomId: string, exceptTicketId: string): Promise<boolean> {
  const row = await queryOne(
    db,
    `SELECT 1 FROM maintenance_tickets t
      WHERE t.room_id = $1 AND t.id <> $2 AND t.status IN ('in_progress', 'completed')
        AND EXISTS (SELECT 1 FROM interventions i WHERE i.ticket_id = t.id AND i.blocks_room)
      LIMIT 1`,
    [roomId, exceptTicketId],
  );
  return !!row;
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------
export interface AttachmentRow extends Attachment {
  ticketId: string;
  objectKey: string;
  storageDriver: 's3' | 'local';
}

const ATTACHMENT_COLUMNS = `a.id, a.ticket_id AS "ticketId", a.object_key AS "objectKey", a.storage_driver AS "storageDriver",
  a.original_name AS "originalName", a.mime_type AS "mimeType", a.size_bytes AS "sizeBytes", a.created_at AS "createdAt",
  ${userJson('u')} AS "uploadedBy"`;

export async function insertAttachment(
  db: Queryable,
  input: { ticketId: string; storageDriver: 's3' | 'local'; bucket: string | null; objectKey: string; originalName: string; mimeType: string; sizeBytes: number; uploadedById: string },
): Promise<void> {
  await db.query(
    `INSERT INTO attachments (ticket_id, storage_driver, bucket, object_key, original_name, mime_type, size_bytes, uploaded_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [input.ticketId, input.storageDriver, input.bucket, input.objectKey, input.originalName, input.mimeType, input.sizeBytes, input.uploadedById],
  );
}

export async function listAttachments(db: Queryable, ticketId: string): Promise<Attachment[]> {
  const rows = await query<AttachmentRow>(
    db,
    `SELECT ${ATTACHMENT_COLUMNS} FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by_id
      WHERE a.ticket_id = $1 ORDER BY a.created_at`,
    [ticketId],
  );
  // Never expose storage internals (object keys, drivers) to clients.
  return rows.map(({ id, originalName, mimeType, sizeBytes, createdAt, uploadedBy }) => ({
    id,
    originalName,
    mimeType,
    sizeBytes,
    createdAt,
    uploadedBy,
  }));
}

export async function findAttachment(db: Queryable, id: string): Promise<AttachmentRow | null> {
  return queryOne<AttachmentRow>(
    db,
    `SELECT ${ATTACHMENT_COLUMNS} FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by_id WHERE a.id = $1`,
    [id],
  );
}

// ---------------------------------------------------------------------------
// RG-13: recurrence and escalation
// ---------------------------------------------------------------------------
/** Breakdowns declared on a room within the window (cancelled tickets excluded), including the new one. */
export async function countRecentBreakdowns(db: Queryable, roomId: string, windowDays: number): Promise<number> {
  const row = await queryOne<{ n: number }>(
    db,
    `SELECT count(*)::int AS n FROM maintenance_tickets
      WHERE room_id = $1 AND status <> 'cancelled' AND created_at > app_now() - make_interval(days => $2::int)`,
    [roomId, windowDays],
  );
  return row?.n ?? 0;
}

export interface EscalationCandidate {
  id: string;
  ticketNumber: string;
  title: string;
  roomId: string;
  roomCode: string;
  facultyId: string | null;
  urgency: MaintenanceUrgency;
  dueAt: Date;
  createdAt: Date;
  escalationLevel: number;
  /** Level the ticket must reach at the application clock (1 = deadline exceeded, 2 = doubled). */
  targetLevel: number;
}

export async function findEscalations(db: Queryable): Promise<EscalationCandidate[]> {
  return query<EscalationCandidate>(
    db,
    `SELECT * FROM (
       SELECT t.id, t.ticket_number AS "ticketNumber", t.title, r.id AS "roomId", r.code AS "roomCode", b.faculty_id AS "facultyId",
              t.urgency, t.due_at AS "dueAt", t.created_at AS "createdAt", t.escalation_level AS "escalationLevel",
              CASE WHEN app_now() > t.created_at + 2 * (t.due_at - t.created_at) THEN 2
                   WHEN app_now() > t.due_at THEN 1 ELSE 0 END AS "targetLevel"
         FROM maintenance_tickets t JOIN rooms r ON r.id = t.room_id JOIN buildings b ON b.id = r.building_id
        WHERE ${OPEN}
     ) x WHERE x."targetLevel" > x."escalationLevel"
     ORDER BY x."dueAt"`,
  );
}

export async function setEscalationLevel(db: Queryable, id: string, level: number): Promise<void> {
  await db.query('UPDATE maintenance_tickets SET escalation_level = $2, escalated_at = app_now() WHERE id = $1', [id, level]);
}

/** MA-07: interventions and cumulative cost of a room (final cost, else approved quote). */
export async function roomCostSummary(db: Queryable, roomId: string): Promise<{ tickets: number; closed: number; totalCost: number }> {
  const row = await queryOne<{ tickets: number; closed: number; totalCost: number }>(
    db,
    `SELECT count(*)::int AS tickets, count(*) FILTER (WHERE status = 'accepted')::int AS closed,
            COALESCE(sum(COALESCE(final_cost, CASE WHEN quote_approved THEN quote_amount END)) FILTER (WHERE status <> 'cancelled'), 0)::float AS "totalCost"
       FROM maintenance_tickets WHERE room_id = $1`,
    [roomId],
  );
  return row ?? { tickets: 0, closed: 0, totalCost: 0 };
}
