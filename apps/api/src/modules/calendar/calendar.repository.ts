import type { BookingStatus, BookingType, CalendarQuery, RoomSummary, UserRole } from '@r13/shared';
import { query, type Queryable } from '../../config/database';
import { SqlParams, whereClause } from '../../shared/utils/sql';
import { ROOM_SUMMARY_COLUMNS } from '../rooms/rooms.repository';

export interface CalendarRow {
  id: string;
  kind: 'booking' | 'maintenance';
  roomId: string;
  roomCode: string;
  buildingId: string;
  departmentId: string | null;
  title: string;
  startsAt: Date;
  endsAt: Date;
  bookingType: BookingType | null;
  status: BookingStatus | null;
  flagged: boolean;
  ticketId: string | null;
  ticketNumber: string | null;
  organizerName: string | null;
  organizerRole: UserRole | null;
  requesterId: string | null;
  assignedDepartmentId?: string | null;
  isEdt?: boolean;
  used?: boolean | null;
}

type Filters = Omit<CalendarQuery, 'includeMaintenance'> & { timezone: string };

/** CA-01: rooms assigned to the department (whole room or shared slot) during the window. */
const assignedToDept = (p: SqlParams, f: Filters, d: string) =>
  `(${d}::uuid = ANY(room_departments_on(r.id, (${p.add(f.from)}::timestamptz AT TIME ZONE ${p.add(f.timezone)})::date))
    OR ${d}::uuid = ANY(room_departments_on(r.id, (${p.add(f.to)}::timestamptz AT TIME ZONE ${p.add(f.timezone)})::date)))`;

function roomConditions(p: SqlParams, f: Filters): string[] {
  const conds: string[] = [];
  if (f.buildingId) conds.push(`r.building_id = ${p.add(f.buildingId)}`);
  if (f.roomId) conds.push(`r.id = ${p.add(f.roomId)}`);
  if (f.roomType?.length) conds.push(`r.type = ANY(${p.add(f.roomType)}::room_type[])`);
  return conds;
}

export async function listBookingEvents(db: Queryable, f: Filters): Promise<CalendarRow[]> {
  const p = new SqlParams();
  const conds = [
    `bk.period && tstzrange(${p.add(f.from)}::timestamptz, ${p.add(f.to)}::timestamptz, '[)')`,
    `bk.status = ANY(${p.add(f.status?.length ? f.status : ['confirmed', 'requested', 'pending_arbitration'])}::booking_status[])`,
    ...roomConditions(p, f),
  ];
  if (f.departmentId) {
    const d = p.add(f.departmentId);
    conds.push(`((SELECT ra.department_id FROM room_assignment_at(bk.room_id, bk.starts_at, bk.ends_at, ${p.add(f.timezone)}) ra) = ${d}::uuid OR bk.department_id = ${d}::uuid)`);
  }
  const tz = p.add(f.timezone);
  if (f.bookingType?.length) conds.push(`bk.booking_type = ANY(${p.add(f.bookingType)}::booking_type[])`);
  return query<CalendarRow>(
    db,
    `SELECT bk.id, 'booking' AS kind, bk.room_id AS "roomId", r.code AS "roomCode", r.building_id AS "buildingId",
            bk.department_id AS "departmentId", bk.title, bk.starts_at AS "startsAt", bk.ends_at AS "endsAt",
            bk.booking_type AS "bookingType", bk.status, (bk.flagged_ticket_id IS NOT NULL) AS flagged,
            NULL::uuid AS "ticketId", NULL::text AS "ticketNumber",
            u.first_name || ' ' || u.last_name AS "organizerName", u.role AS "organizerRole", bk.requester_id AS "requesterId",
            (SELECT ra.department_id FROM room_assignment_at(bk.room_id, bk.starts_at, bk.ends_at, ${tz}) ra) AS "assignedDepartmentId",
            bk.is_edt AS "isEdt",
            CASE WHEN bk.status <> 'confirmed' THEN NULL
                 WHEN bk.is_edt THEN CASE WHEN EXISTS (SELECT 1 FROM r2_call_events ce WHERE ce.booking_id = bk.id) THEN true
                                          WHEN bk.starts_at <= now() THEN false ELSE NULL END
                 WHEN bk.usage_status = 'used' OR EXISTS (SELECT 1 FROM booking_checkins ci WHERE ci.booking_id = bk.id) THEN true
                 WHEN bk.usage_status = 'not_used' THEN false ELSE NULL END AS used
       FROM bookings bk
       JOIN rooms r ON r.id = bk.room_id
       JOIN users u ON u.id = bk.requester_id
      ${whereClause(conds)}
      ORDER BY bk.starts_at, r.code
      LIMIT 3000`,
    p.values,
  );
}

export async function listMaintenanceEvents(db: Queryable, f: Filters): Promise<CalendarRow[]> {
  const p = new SqlParams();
  const effectiveEnd = `LEAST(rb.ends_at, COALESCE(rb.released_at, rb.ends_at))`;
  const conds = [
    `${effectiveEnd} > rb.starts_at`,
    `tstzrange(rb.starts_at, ${effectiveEnd}, '[)') && tstzrange(${p.add(f.from)}::timestamptz, ${p.add(f.to)}::timestamptz, '[)')`,
    ...roomConditions(p, f),
  ];
  if (f.departmentId) conds.push(assignedToDept(p, f, p.add(f.departmentId)));
  return query<CalendarRow>(
    db,
    `SELECT rb.id, 'maintenance' AS kind, rb.room_id AS "roomId", r.code AS "roomCode", r.building_id AS "buildingId",
            r.department_id AS "departmentId", COALESCE(mt.title, rb.reason) AS title,
            rb.starts_at AS "startsAt", ${effectiveEnd} AS "endsAt",
            NULL::booking_type AS "bookingType", NULL::booking_status AS status, false AS flagged,
            rb.ticket_id AS "ticketId", mt.ticket_number AS "ticketNumber",
            NULL::text AS "organizerName", NULL::user_role AS "organizerRole", NULL::uuid AS "requesterId"
       FROM room_blocks rb
       JOIN rooms r ON r.id = rb.room_id
       LEFT JOIN maintenance_tickets mt ON mt.id = rb.ticket_id
      ${whereClause(conds)}
      ORDER BY rb.starts_at`,
    p.values,
  );
}

export async function listCalendarRooms(db: Queryable, f: Filters): Promise<RoomSummary[]> {
  const p = new SqlParams();
  const conds = roomConditions(p, f);
  if (f.departmentId) conds.push(assignedToDept(p, f, p.add(f.departmentId)));
  return query<RoomSummary>(
    db,
    `SELECT ${ROOM_SUMMARY_COLUMNS} FROM rooms r JOIN buildings b ON b.id = r.building_id
      ${whereClause(conds)} ORDER BY b.code, r.code LIMIT 80`,
    p.values,
  );
}

// ---------------------------------------------------------------------------
// Occupancy report
// ---------------------------------------------------------------------------
export interface OccupancyRow {
  roomId: string;
  roomCode: string;
  roomName: string;
  roomType: RoomSummary['type'];
  buildingName: string;
  capacity: number;
  bookedMinutes: number;
  bookingCount: number;
  averageHeadcount: number | null;
  fillRate: number | null;
}

export async function occupancyByRoom(
  db: Queryable,
  input: { from: string; to: string; buildingId?: string; scopeSql: (p: SqlParams) => string },
): Promise<OccupancyRow[]> {
  const p = new SqlParams();
  const from = p.add(input.from);
  const to = p.add(input.to);
  const conds = [input.scopeSql(p)];
  if (input.buildingId) conds.push(`r.building_id = ${p.add(input.buildingId)}`);
  return query<OccupancyRow>(
    db,
    `SELECT r.id AS "roomId", r.code AS "roomCode", r.name AS "roomName", r.type AS "roomType", b.name AS "buildingName",
            r.capacity,
            COALESCE(sum(extract(epoch FROM (LEAST(bk.ends_at, ${to}::timestamptz) - GREATEST(bk.starts_at, ${from}::timestamptz))) / 60), 0)::int AS "bookedMinutes",
            count(bk.id)::int AS "bookingCount",
            round(avg(bk.headcount), 1)::float AS "averageHeadcount",
            round(avg(bk.headcount::numeric / r.capacity), 3)::float AS "fillRate"
       FROM rooms r
       JOIN buildings b ON b.id = r.building_id
       LEFT JOIN bookings bk ON bk.room_id = r.id AND bk.status = 'confirmed'
            AND bk.period && tstzrange(${from}::timestamptz, ${to}::timestamptz, '[)')
      ${whereClause(conds)}
      GROUP BY r.id, b.name
      ORDER BY "bookedMinutes" DESC, r.code`,
    p.values,
  );
}

export async function occupancyByType(
  db: Queryable,
  input: { from: string; to: string; buildingId?: string; scopeSql: (p: SqlParams) => string },
): Promise<{ bookingType: BookingType; count: number; minutes: number }[]> {
  const p = new SqlParams();
  const from = p.add(input.from);
  const to = p.add(input.to);
  const conds = [
    `bk.status = 'confirmed'`,
    `bk.period && tstzrange(${from}::timestamptz, ${to}::timestamptz, '[)')`,
    input.scopeSql(p),
  ];
  if (input.buildingId) conds.push(`r.building_id = ${p.add(input.buildingId)}`);
  return query(
    db,
    `SELECT bk.booking_type AS "bookingType", count(*)::int AS count,
            COALESCE(sum(extract(epoch FROM (LEAST(bk.ends_at, ${to}::timestamptz) - GREATEST(bk.starts_at, ${from}::timestamptz))) / 60), 0)::int AS minutes
       FROM bookings bk JOIN rooms r ON r.id = bk.room_id
      ${whereClause(conds)}
      GROUP BY bk.booking_type ORDER BY minutes DESC`,
    p.values,
  );
}
