import type { BookingAlternative, BookingType, RoomSummary, RoomType, RuleSettings, SessionKind } from '@r13/shared';
import { query, type Queryable } from '../../config/database';
import { env } from '../../config/env';
import { SLOT_STEP_MINUTES } from '../../shared/constants';
import { SqlParams } from '../../shared/utils/sql';
import { addDaysToDate, localParts, weekdayOf, zonedInstant } from '../../shared/utils/time';
import { hasEquipmentSql, roomFreeSql, ROOM_SUMMARY_COLUMNS } from '../rooms/rooms.repository';
import { getSettings } from '../settings/settings.service';
import { dayInfo, loadOpeningHours, loadPeriods, openIntervalFor } from '../university/university.service';
import { typeCompatible } from './bookings.rules';

export interface AlternativeRequest {
  roomId?: string | null;
  startsAt: Date | string;
  endsAt: Date | string;
  headcount: number;
  requiredEquipment: string[];
  roomType?: RoomType | null;
  buildingId?: string | null;
  excludeRoomIds?: string[];
  /** Booking being moved: ignored when checking overlaps. */
  excludeBookingId?: string;
  /** RG-07: exams use the exam capacity. */
  bookingType?: BookingType | null;
  /** RG-06: usage of the session. */
  sessionKind?: SessionKind | null;
  /** RE-03: rooms accessible to the requester come first (department attributaire, then faculty). */
  requesterDepartmentId?: string | null;
  requesterFacultyId?: string | null;
  /** EDT (R2): only rooms / slots assigned to this department are valid (RG-02). */
  edtDepartmentId?: string | null;
  /** RG-10 delays apply to time alternatives (non-EDT / non-R6). */
  applyDelays?: boolean;
}

interface Candidate extends RoomSummary {
  facultyId: string | null;
  assignedDepartmentId: string | null;
  equipmentCodes: string[];
}

/**
 * Rooms free on the same slot that satisfy every blocking rule: status, capacity (exam
 * capacity for exams), equipment, room type for the usage, opening hours of their building,
 * no maintenance block, and — for the EDT — assignment to the department. Rooms accessible to
 * the requester come first (RE-03): assigned to their department, then kept by their faculty,
 * then same building, same type and closest capacity.
 */
export async function findAlternativeRooms(db: Queryable, req: AlternativeRequest, limit = 5, settings?: RuleSettings): Promise<(RoomSummary & { inRequesterScope: boolean })[]> {
  const s = settings ?? (await getSettings(db));
  const tz = env.APP_TIMEZONE;
  const start = localParts(req.startsAt, tz);
  const end = localParts(req.endsAt, tz);
  const periods = await loadPeriods(db, start.date, start.date);
  const day = dayInfo(periods, start.date);
  if (day.holiday || day.vacation || start.date !== end.date) return [];

  const p = new SqlParams();
  const exam = req.bookingType === 'exam';
  const conds = [`r.status = 'available'`];
  conds.push(exam ? `effective_exam_capacity(r.exam_capacity, r.capacity) >= ${p.add(req.headcount)}` : `r.capacity >= ${p.add(req.headcount)}`);
  const exclude = [...(req.excludeRoomIds ?? []), ...(req.roomId ? [req.roomId] : [])];
  if (exclude.length) conds.push(`NOT (r.id = ANY(${p.add(exclude)}::uuid[]))`);
  if (req.requiredEquipment.length) conds.push(hasEquipmentSql(p, req.requiredEquipment));
  if (req.roomType === 'sports_facility') conds.push(`r.type = 'sports_facility'`);
  else conds.push(`r.type <> 'sports_facility'`);
  conds.push(roomFreeSql(p, req.startsAt, req.endsAt, 'r', req.excludeBookingId));
  if (req.edtDepartmentId) conds.push('b.faculty_id IS NOT NULL');
  const range = `${p.add(req.startsAt)}::timestamptz, ${p.add(req.endsAt)}::timestamptz, ${p.add(tz)}`;
  const candidates = await query<Candidate>(
    db,
    `SELECT ${ROOM_SUMMARY_COLUMNS}, b.faculty_id AS "facultyId",
            (SELECT ra.department_id FROM room_assignment_at(r.id, ${range}) ra) AS "assignedDepartmentId",
            COALESCE((SELECT array_agg(e.code) FROM room_equipment re JOIN equipment e ON e.id = re.equipment_id WHERE re.room_id = r.id), '{}') AS "equipmentCodes"
       FROM rooms r JOIN buildings b ON b.id = r.building_id
      WHERE ${conds.join(' AND ')}
      ORDER BY r.capacity, r.code
      LIMIT 200`,
    p.values,
  );
  const hours = await loadOpeningHours(db, [...new Set(candidates.map((c) => c.buildingId))], s);
  const valid = candidates.filter((c) => {
    const interval = openIntervalFor(hours, c.buildingId, start.weekday);
    if (!interval || start.minute < interval.open || end.minute > interval.close) return false;
    if (!typeCompatible(c, req.sessionKind, c.equipmentCodes, s)) return false;
    if (req.edtDepartmentId && c.assignedDepartmentId !== req.edtDepartmentId) return false;
    return true;
  });
  const scopeRank = (c: Candidate) => {
    if (req.requesterDepartmentId && c.assignedDepartmentId === req.requesterDepartmentId) return 0;
    if (req.requesterFacultyId && c.facultyId === req.requesterFacultyId && !c.assignedDepartmentId) return 1;
    if (req.requesterFacultyId && c.facultyId === req.requesterFacultyId) return 2;
    return 3;
  };
  const capacityOf = (c: Candidate) => (exam ? c.examCapacity : c.capacity);
  valid.sort(
    (a, b) =>
      scopeRank(a) - scopeRank(b) ||
      Number(b.buildingId === req.buildingId) - Number(a.buildingId === req.buildingId) ||
      Number(b.type === req.roomType) - Number(a.type === req.roomType) ||
      capacityOf(a) - req.headcount - (capacityOf(b) - req.headcount) ||
      a.code.localeCompare(b.code),
  );
  return valid.slice(0, limit).map(({ facultyId, assignedDepartmentId, equipmentCodes, ...room }) => {
    void equipmentCodes;
    return {
      ...room,
      inRequesterScope:
        (!!req.requesterDepartmentId && assignedDepartmentId === req.requesterDepartmentId) ||
        (!!req.requesterFacultyId && facultyId === req.requesterFacultyId && !assignedDepartmentId),
    };
  });
}

/**
 * Free slots of the same duration in the same room: open days of the building (RG-05),
 * no holiday / vacation (RG-04), within RG-10 delays when applicable, no overlap nor
 * maintenance block, and inside the department's assignment for the EDT. Closest first.
 */
export async function findAlternativeSlots(
  db: Queryable,
  req: AlternativeRequest & { roomId: string; buildingId: string },
  limit = 3,
  settings?: RuleSettings,
): Promise<{ startsAt: Date; endsAt: Date }[]> {
  const s = settings ?? (await getSettings(db));
  const tz = env.APP_TIMEZONE;
  const requested = new Date(req.startsAt);
  const durationMin = Math.round((new Date(req.endsAt).getTime() - requested.getTime()) / 60000);
  if (durationMin <= 0) return [];
  const now = Date.now();
  const earliest = req.applyDelays ? now + s.bookingMinNoticeHours * 3600_000 : now;
  const latest = req.applyDelays ? now + s.bookingMaxAdvanceDays * 86400_000 : Number.POSITIVE_INFINITY;
  const startDate = localParts(requested, tz).date;
  const fromDate = addDaysToDate(startDate, -7);
  const toDate = addDaysToDate(startDate, 14);
  const [periods, hours, busy] = await Promise.all([
    loadPeriods(db, fromDate, toDate),
    loadOpeningHours(db, [req.buildingId], s),
    query<{ startsAt: Date; endsAt: Date }>(
      db,
      `SELECT starts_at AS "startsAt", ends_at AS "endsAt" FROM bookings
        WHERE room_id = $1 AND status IN ('confirmed', 'pending_arbitration') AND id IS DISTINCT FROM $4::uuid
          AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
       UNION ALL
       SELECT starts_at, ends_at FROM room_blocks
        WHERE room_id = $1 AND released_at IS NULL AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
      [req.roomId, zonedInstant(fromDate, 0, tz), zonedInstant(addDaysToDate(toDate, 1), 0, tz), req.excludeBookingId ?? null],
    ),
  ]);
  const candidates: { startsAt: Date; endsAt: Date }[] = [];
  for (let date = fromDate; date <= toDate; date = addDaysToDate(date, 1)) {
    const info = dayInfo(periods, date);
    if (info.holiday || info.vacation) continue;
    const interval = openIntervalFor(hours, req.buildingId, weekdayOf(date));
    if (!interval) continue;
    for (let m = interval.open; m + durationMin <= interval.close; m += SLOT_STEP_MINUTES) {
      const startsAt = zonedInstant(date, m, tz);
      const endsAt = new Date(startsAt.getTime() + durationMin * 60000);
      const t = startsAt.getTime();
      if (t === requested.getTime() || t < earliest || t > latest) continue;
      if (busy.some((b) => new Date(b.startsAt).getTime() < endsAt.getTime() && t < new Date(b.endsAt).getTime())) continue;
      candidates.push({ startsAt, endsAt });
    }
  }
  candidates.sort((a, b) => Math.abs(a.startsAt.getTime() - requested.getTime()) - Math.abs(b.startsAt.getTime() - requested.getTime()));
  if (!req.edtDepartmentId) return candidates.slice(0, limit);
  // EDT: keep the slots assigned to the department (shared amphitheatres are assigned by weekly slot).
  const head = candidates.slice(0, 60);
  if (!head.length) return [];
  const rows = await query<{ i: number; dept: string | null }>(
    db,
    `SELECT t.i, (SELECT ra.department_id FROM room_assignment_at($1, t.s, t.e, $4) ra) AS dept
       FROM unnest($2::timestamptz[], $3::timestamptz[]) WITH ORDINALITY AS t(s, e, i)`,
    [req.roomId, head.map((c) => c.startsAt), head.map((c) => c.endsAt), tz],
  );
  const ok = new Set(rows.filter((r) => r.dept === req.edtDepartmentId).map((r) => Number(r.i) - 1));
  return head.filter((_, i) => ok.has(i)).slice(0, limit);
}

const fmtCapacity = (room: RoomSummary, headcount: number, exam: boolean) => {
  const cap = exam ? room.examCapacity : room.capacity;
  const unit = exam ? "places d'examen" : 'places';
  return cap - headcount <= 5 ? `${cap} ${unit}, ajustée à l'effectif` : `${cap} ${unit}`;
};

/**
 * RE-03 suggestions (at least three when they exist): compatible rooms on the same slot,
 * then other free slots of the same room. Shown on refusals, arbitration losses, maintenance.
 */
export async function buildAlternatives(
  db: Queryable,
  req: AlternativeRequest,
  limits: { rooms?: number; slots?: number } = {},
): Promise<BookingAlternative[]> {
  const settings = await getSettings(db);
  const exam = req.bookingType === 'exam';
  const rooms = await findAlternativeRooms(db, req, limits.rooms ?? 5, settings);
  const alternatives: BookingAlternative[] = rooms.map(({ inRequesterScope, ...room }) => ({
    kind: 'other_room',
    room,
    startsAt: new Date(req.startsAt).toISOString(),
    endsAt: new Date(req.endsAt).toISOString(),
    inRequesterScope,
    reason: `${inRequesterScope ? 'Salle de votre périmètre — ' : ''}${
      req.buildingId && room.buildingId === req.buildingId ? 'même créneau, même bâtiment' : `même créneau, ${room.buildingName}`
    } — ${fmtCapacity(room, req.headcount, exam)}`,
  }));
  const wantedSlots = Math.max(limits.slots ?? 3, 3 - alternatives.length);
  if (req.roomId && (limits.slots ?? 3) > 0) {
    const roomRow = await query<RoomSummary>(
      db,
      `SELECT ${ROOM_SUMMARY_COLUMNS} FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE r.id = $1 AND r.status = 'available'`,
      [req.roomId],
    );
    if (roomRow[0]) {
      const slots = await findAlternativeSlots(db, { ...req, roomId: req.roomId, buildingId: roomRow[0].buildingId }, wantedSlots, settings);
      for (const slot of slots) {
        alternatives.push({
          kind: 'other_time',
          room: roomRow[0],
          startsAt: new Date(slot.startsAt).toISOString(),
          endsAt: new Date(slot.endsAt).toISOString(),
          inRequesterScope: true,
          reason: 'Même salle, autre créneau libre',
        });
      }
    }
  }
  return alternatives;
}
