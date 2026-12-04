import {
  type AccessibleRoomsResult,
  type AvailabilityCheckInput,
  type AvailabilityCheckResult,
  type AvailabilityQuery,
  type AvailabilityStatus,
  type AvailableRoom,
  type Booking,
  type BookingCreateResult,
  type ExternalBookingCreateInput,
  type ExternalRoomsQuery,
  type R2CallEventsInput,
  type R2CallEventsResult,
  type UnavailabilityReason,
} from '@r13/shared';
import { pool, query, queryOne } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestApiClient, RequestUser } from '../../shared/types';
import { hhmm, localParts } from '../../shared/utils/time';
import { searchRooms } from '../rooms/rooms.repository';
import { cancelBookingTx, createBooking } from '../bookings/bookings.service';
import { findBookingById, findByExternalRef } from '../bookings/bookings.repository';
import { emitBookingChange, eventForStatus } from '../bookings/bookings.events';
import { getSettings } from '../settings/settings.service';
import { dayInfo, findDepartment, loadOpeningHours, loadPeriods, openIntervalFor, semesterByCode, semesterForDate, describeHours } from '../university/university.service';
import * as repo from './availability.repository';

const overlaps = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) => aStart < bEnd && bStart < aEnd;

/** Rooms free on a slot, matching capacity/equipment/type/building filters. */
export async function listAvailableRooms(q: AvailabilityQuery): Promise<AvailableRoom[]> {
  const { rows } = await searchRooms(pool, {
    page: 1,
    pageSize: q.limit,
    buildingId: q.buildingId,
    type: q.roomId ? undefined : q.type,
    minCapacity: q.minCapacity,
    equipment: q.equipment,
    availableFrom: q.startsAt,
    availableTo: q.endsAt,
    onlyAvailable: true,
    sort: 'capacity',
    order: 'asc',
    q: undefined,
    departmentId: undefined,
    status: undefined,
  });
  // A building closed on the slot or a closed calendar day (RG-04 / RG-05) is not « free ».
  const checks = await checkAvailability({ roomIds: rows.map((r) => r.id).slice(0, 50), slots: [{ startsAt: q.startsAt, endsAt: q.endsAt }] });
  const free = new Set(checks.filter((c) => c.available).map((c) => c.roomId));
  return rows
    .filter((r) => (!q.roomId || r.id === q.roomId) && free.has(r.id))
    .map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      type: r.type,
      capacity: r.capacity,
      maxCapacity: r.maxCapacity,
      examCapacity: r.examCapacity,
      floor: r.floor,
      status: r.status,
      buildingId: r.buildingId,
      buildingCode: r.buildingCode,
      buildingName: r.buildingName,
      equipment: r.equipment.map((e) => e.code),
    }));
}

/**
 * AP-02 — every (room × slot) combination gets a verdict: free, booked (occupée), maintenance,
 * closed (fermée) or holiday / vacation (jour férié), with the business rule in cause.
 */
export async function checkAvailability(input: AvailabilityCheckInput): Promise<AvailabilityCheckResult[]> {
  const tz = env.APP_TIMEZONE;
  const roomIds = Array.from(new Set(input.roomIds));
  const slots = input.slots.map((s) => ({ startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) }));
  if (!roomIds.length || !slots.length) return [];
  const from = new Date(Math.min(...slots.map((s) => s.startsAt.getTime())));
  const to = new Date(Math.max(...slots.map((s) => s.endsAt.getTime())));
  const [rooms, busy, periods, settings] = await Promise.all([
    repo.findRoomStates(pool, roomIds),
    repo.findBusyIntervals(pool, roomIds, from, to),
    loadPeriods(pool, localParts(from, tz).date, localParts(to, tz).date),
    getSettings(),
  ]);
  const roomMap = new Map(rooms.map((r) => [r.id, r]));
  const hours = await loadOpeningHours(pool, [...new Set(rooms.map((r) => r.buildingId))], settings);

  const results: AvailabilityCheckResult[] = [];
  for (const roomId of roomIds) {
    const room = roomMap.get(roomId);
    for (const slot of slots) {
      const reasons = new Set<UnavailabilityReason>();
      let status: AvailabilityStatus = 'free';
      let rule: string | null = null;
      let message: string | null = null;
      const set = (s: AvailabilityStatus, r: string, m: string) => {
        if (status === 'free') {
          status = s;
          rule = r;
          message = m;
        }
      };
      const conflicts = busy.filter((b) => b.roomId === roomId && overlaps(slot.startsAt, slot.endsAt, b.startsAt, b.endsAt));
      const start = localParts(slot.startsAt, tz);
      const end = localParts(slot.endsAt, tz);
      const day = dayInfo(periods, start.date);
      if (!room) {
        reasons.add('ROOM_NOT_FOUND');
        status = 'unknown';
        message = 'Salle inconnue';
      } else {
        if (day.holiday) {
          reasons.add('HOLIDAY');
          set('holiday', 'RG-04', `Jour férié : ${day.holiday}`);
        } else if (day.vacation) {
          reasons.add('VACATION');
          set('vacation', 'RG-04', `Vacances universitaires : ${day.vacation}`);
        }
        const interval = openIntervalFor(hours, room.buildingId, start.weekday);
        if (!interval || start.date !== end.date || start.minute < interval.open || end.minute > interval.close) {
          reasons.add('CLOSED');
          set('closed', 'RG-05', interval ? `Bâtiment ouvert de ${hhmm(interval.open)} à ${hhmm(interval.close)}` : `Bâtiment fermé ce jour (${describeHours(hours.get(room.buildingId)!.days)})`);
        }
        if (room.status === 'maintenance') {
          reasons.add('ROOM_UNDER_MAINTENANCE');
          set('maintenance', 'RG-14', 'Salle en maintenance');
        } else if (room.status === 'inactive') {
          reasons.add('ROOM_INACTIVE');
          set('closed', 'RG-06', 'Salle inactive');
        }
        for (const c of conflicts) {
          if (c.kind === 'maintenance') {
            reasons.add('MAINTENANCE_BLOCK');
            set('maintenance', 'RG-14', 'Intervention de maintenance bloquante');
          } else {
            reasons.add(c.status === 'pending_arbitration' ? 'PENDING_ARBITRATION' : 'BOOKED');
            set('booked', 'RG-06', c.status === 'pending_arbitration' ? 'Créneau en arbitrage' : 'Créneau déjà réservé');
          }
        }
      }
      results.push({
        roomId,
        roomCode: room?.code ?? null,
        startsAt: slot.startsAt.toISOString(),
        endsAt: slot.endsAt.toISOString(),
        available: reasons.size === 0,
        status,
        rule,
        message,
        reasons: [...reasons],
        conflicts: conflicts.map((c) => ({
          startsAt: c.startsAt.toISOString(),
          endsAt: c.endsAt.toISOString(),
          kind: c.kind,
          bookingType: c.bookingType,
          status: c.status,
        })),
      });
    }
  }
  return results;
}

/**
 * Bookings created by external modules go through exactly the same engine as the web UI
 * (rules, conflicts, arbitration, notifications, real-time events). The `Idempotency-Key`
 * header is accepted as the request key when `externalRef` is not provided.
 */
export async function createExternalBooking(
  user: RequestUser,
  apiClient: RequestApiClient | undefined,
  input: ExternalBookingCreateInput,
  ip: string | null,
  idempotencyKey?: string,
): Promise<BookingCreateResult> {
  if (!apiClient) throw AppError.unauthenticated('Clé API requise');
  if (idempotencyKey && input.externalRef && idempotencyKey !== input.externalRef) {
    throw AppError.badRequest('Idempotency-Key et externalRef diffèrent');
  }
  return createBooking(user, { ...input, externalRef: input.externalRef ?? idempotencyKey }, { source: 'api', apiClient, ip });
}

/** AP-03 — an external module cancels one of its own bookings (by id or by its request key). Replays are idempotent. */
export async function cancelExternalBooking(
  user: RequestUser,
  apiClient: RequestApiClient | undefined,
  ref: string,
  reason: string | undefined,
  ip: string | null,
): Promise<{ booking: Booking; replayed: boolean }> {
  if (!apiClient) throw AppError.unauthenticated('Clé API requise');
  const byRef = await findByExternalRef(pool, apiClient.id, ref);
  const id = byRef?.id ?? (/^[0-9a-f-]{36}$/i.test(ref) ? ref : null);
  const owned = id
    ? await queryOne<{ id: string; status: string }>(pool, 'SELECT id, status FROM bookings WHERE id = $1 AND api_client_id = $2', [id, apiClient.id])
    : null;
  if (!owned) throw AppError.notFound('Réservation de ce module');
  if (owned.status === 'cancelled') return { booking: (await findBookingById(pool, owned.id))!, replayed: true };
  const changes = await cancelBookingTx(user, owned.id, reason ?? `Annulée par ${apiClient.code}`, ip, { apiClientId: apiClient.id });
  for (const c of changes) {
    const b = await findBookingById(pool, c.bookingId);
    if (b) emitBookingChange(eventForStatus(b.status), b, c.previousStatus, user.id);
  }
  return { booking: (await findBookingById(pool, owned.id))!, replayed: false };
}

/**
 * AP-01 — rooms accessible to an entity for a semester: rooms assigned to a department (whole
 * room or shared weekly slots), every room of a faculty, or the central rooms of the rectorate.
 */
export async function accessibleRooms(apiClient: RequestApiClient | undefined, q: ExternalRoomsQuery): Promise<AccessibleRoomsResult> {
  const tz = env.APP_TIMEZONE;
  const semester = q.semesterCode ? await semesterByCode(pool, q.semesterCode) : await semesterForDate(pool, localParts(new Date(), tz).date);
  if (!semester) throw AppError.notFound('Semestre');
  let entity: AccessibleRoomsResult['entity'];
  let facultyId: string | null = null;
  let departmentId: string | null = null;
  if (q.central) {
    entity = { kind: 'central', id: null, code: null, name: 'Salles centrales du rectorat' };
  } else if (q.facultyId) {
    const f = await queryOne<{ id: string; code: string; name: string }>(pool, 'SELECT id, code, name FROM faculties WHERE id = $1', [q.facultyId]);
    if (!f) throw AppError.notFound('Faculté');
    facultyId = f.id;
    entity = { kind: 'faculty', ...f };
  } else {
    const d = await findDepartment(pool, { id: q.departmentId, code: q.departmentCode });
    if (!d) throw AppError.notFound('Département');
    facultyId = d.facultyId;
    departmentId = d.id;
    entity = { kind: 'department', id: d.id, code: d.code, name: d.name };
  }
  if (apiClient?.allowedFacultyIds.length && facultyId && !apiClient.allowedFacultyIds.includes(facultyId)) {
    throw AppError.forbidden(`Le client ${apiClient.code} n'est pas habilité pour cette faculté`);
  }
  const plan = facultyId
    ? await queryOne<{ id: string; status: 'draft' | 'published' }>(pool, 'SELECT id, status FROM room_assignment_plans WHERE faculty_id = $1 AND semester_id = $2', [facultyId, semester.id])
    : null;
  const rows = await query<AccessibleRoomsResult['rooms'][number] & { assignmentId: string | null }>(
    pool,
    `SELECT r.id, r.code, r.name, r.type, r.capacity, r.max_capacity AS "maxCapacity", effective_exam_capacity(r.exam_capacity, r.capacity) AS "examCapacity",
            r.floor, r.status, r.building_id AS "buildingId", b.code AS "buildingCode", b.name AS "buildingName",
            COALESCE((SELECT array_agg(e.code ORDER BY e.code) FROM room_equipment re JOIN equipment e ON e.id = re.equipment_id WHERE re.room_id = r.id), '{}') AS equipment,
            CASE WHEN b.faculty_id IS NULL THEN 'rectorate' ELSE 'faculty' END AS owner, f.code AS "facultyCode",
            CASE WHEN b.faculty_id IS NULL THEN 'central' ELSE COALESCE(a.mode::text, 'faculty') END AS mode, a.id AS "assignmentId"
       FROM rooms r JOIN buildings b ON b.id = r.building_id LEFT JOIN faculties f ON f.id = b.faculty_id
       LEFT JOIN room_assignments a ON a.room_id = r.id AND a.plan_id = $1 AND $4::boolean
      WHERE r.status <> 'inactive'
        AND CASE
              WHEN $5::boolean THEN b.faculty_id IS NULL
              WHEN $3::uuid IS NOT NULL THEN b.faculty_id = $2::uuid
                AND (a.department_id = $3::uuid
                     OR EXISTS (SELECT 1 FROM room_assignment_slots sl WHERE sl.assignment_id = a.id AND sl.department_id = $3::uuid))
              ELSE b.faculty_id = $2::uuid
            END
      ORDER BY b.code, r.code`,
    [plan?.id ?? null, facultyId, departmentId, plan?.status === 'published', !!q.central],
  );
  const slots = await query<{ assignmentId: string; weekday: number; start: number; end: number; departmentCode: string; departmentId: string }>(
    pool,
    `SELECT sl.assignment_id AS "assignmentId", sl.weekday, sl.start_minute AS start, sl.end_minute AS "end", d.code AS "departmentCode", d.id AS "departmentId"
       FROM room_assignment_slots sl JOIN departments d ON d.id = sl.department_id
      WHERE sl.assignment_id = ANY($1::uuid[]) ORDER BY sl.weekday, sl.start_minute`,
    [rows.map((r) => r.assignmentId).filter(Boolean)],
  );
  return {
    semester,
    entity,
    planStatus: plan?.status ?? null,
    rooms: rows.map(({ assignmentId, ...r }) => ({
      ...r,
      slots: slots
        .filter((s) => s.assignmentId === assignmentId && (!departmentId || s.departmentId === departmentId))
        .map((s) => ({ weekday: s.weekday, start: hhmm(s.start), end: hhmm(s.end), departmentCode: s.departmentCode })),
    })),
  };
}

/** RG-11 — R2 reports the opening of the call of its sessions (one per session, replays ignored). */
export async function recordCallEvents(apiClient: RequestApiClient | undefined, input: R2CallEventsInput): Promise<R2CallEventsResult> {
  if (!apiClient) throw AppError.unauthenticated('Clé API requise');
  if (apiClient.channel !== 'edt') throw AppError.forbidden("Seul l'emploi du temps (R2) transmet les ouvertures d'appel");
  const result: R2CallEventsResult = { recorded: 0, duplicates: 0, unknown: [] };
  for (const e of input.events) {
    const booking = e.bookingId
      ? await queryOne<{ id: string; isEdt: boolean; clientId: string | null; status: string }>(
          pool,
          'SELECT id, is_edt AS "isEdt", api_client_id AS "clientId", status FROM bookings WHERE id = $1',
          [e.bookingId],
        )
      : await queryOne<{ id: string; isEdt: boolean; clientId: string | null; status: string }>(
          pool,
          'SELECT id, is_edt AS "isEdt", api_client_id AS "clientId", status FROM bookings WHERE api_client_id = $1 AND external_ref = $2',
          [apiClient.id, e.externalRef],
        );
    if (!booking || booking.clientId !== apiClient.id || !booking.isEdt) {
      result.unknown.push({ externalRef: e.externalRef ?? null, bookingId: e.bookingId ?? null, reason: 'Séance EDT inconnue pour ce module' });
      continue;
    }
    const res = await pool.query(
      `INSERT INTO r2_call_events (booking_id, api_client_id, external_ref, opened_at, source) VALUES ($1, $2, $3, $4, 'api')
       ON CONFLICT (booking_id) DO NOTHING`,
      [booking.id, apiClient.id, e.externalRef ?? null, e.openedAt],
    );
    if (res.rowCount) result.recorded += 1;
    else result.duplicates += 1;
  }
  return result;
}

