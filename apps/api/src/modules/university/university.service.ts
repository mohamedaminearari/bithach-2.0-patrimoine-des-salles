import {
  type BuildingOpeningHours,
  type CalendarDerogation,
  type CalendarImportInput,
  type CalendarPeriod,
  type CalendarPeriodKind,
  type DerogationCreateInput,
  type OpeningHoursUpdateInput,
  type RuleSettings,
  type Semester,
  type UniversityCalendar,
} from '@r13/shared';
import { pool, query, queryOne, withTransaction, type Queryable } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { canManageRoom } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { hhmm, localParts, toMinute, weekdayOf } from '../../shared/utils/time';
import { getSettings } from '../settings/settings.service';
import { importCalendar, validateCalendar, type CalendarImportResult } from './calendar.import';

// ---------------------------------------------------------------------------
// University calendar (RG-04)
// ---------------------------------------------------------------------------
const PERIOD_COLUMNS = `id, kind, label, to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(ends_on, 'YYYY-MM-DD') AS "endsOn",
  academic_year AS "academicYear", source`;
const SEMESTER_COLUMNS = `id, code, label, academic_year AS "academicYear",
  to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(ends_on, 'YYYY-MM-DD') AS "endsOn"`;

export async function loadPeriods(db: Queryable, fromDate: string, toDate: string): Promise<CalendarPeriod[]> {
  return query<CalendarPeriod>(
    db,
    `SELECT ${PERIOD_COLUMNS} FROM calendar_periods
      WHERE daterange(starts_on, ends_on, '[]') && daterange($1::date, $2::date, '[]')
      ORDER BY starts_on, kind`,
    [fromDate, toDate],
  );
}

export interface DayInfo {
  date: string;
  weekday: number;
  holiday: string | null;
  vacation: string | null;
  examPeriod: boolean;
  ramadan: boolean;
}

export function dayInfo(periods: CalendarPeriod[], date: string): DayInfo {
  const on = (kind: CalendarPeriodKind) => periods.find((p) => p.kind === kind && p.startsOn <= date && date <= p.endsOn) ?? null;
  return {
    date,
    weekday: weekdayOf(date),
    holiday: on('holiday')?.label ?? null,
    vacation: on('vacation')?.label ?? null,
    examPeriod: !!on('exam_period'),
    ramadan: !!on('ramadan'),
  };
}

export async function getDayInfo(db: Queryable, date: string): Promise<DayInfo> {
  return dayInfo(await loadPeriods(db, date, date), date);
}

export async function listSemesters(db: Queryable = pool): Promise<Semester[]> {
  return query<Semester>(db, `SELECT ${SEMESTER_COLUMNS} FROM semesters ORDER BY starts_on`);
}

export async function semesterForDate(db: Queryable, date: string): Promise<Semester | null> {
  return queryOne<Semester>(db, `SELECT ${SEMESTER_COLUMNS} FROM semesters WHERE $1::date BETWEEN starts_on AND ends_on`, [date]);
}

export async function semesterByCode(db: Queryable, code: string): Promise<Semester | null> {
  return queryOne<Semester>(db, `SELECT ${SEMESTER_COLUMNS} FROM semesters WHERE code = $1`, [code]);
}

export async function semesterById(db: Queryable, id: string): Promise<Semester | null> {
  return queryOne<Semester>(db, `SELECT ${SEMESTER_COLUMNS} FROM semesters WHERE id = $1`, [id]);
}

/** Semester immediately before another one (AT-03 copy). */
export async function previousSemester(db: Queryable, semester: Semester): Promise<Semester | null> {
  return queryOne<Semester>(
    db,
    `SELECT ${SEMESTER_COLUMNS} FROM semesters WHERE ends_on < $1::date ORDER BY ends_on DESC LIMIT 1`,
    [semester.startsOn],
  );
}

export async function getCalendar(from?: string, to?: string): Promise<UniversityCalendar> {
  const semesters = await listSemesters();
  const fromDate = from ?? semesters[0]?.startsOn ?? localParts(new Date(), env.APP_TIMEZONE).date;
  const toDate = to ?? semesters[semesters.length - 1]?.endsOn ?? fromDate;
  return { timezone: env.APP_TIMEZONE, semesters, periods: await loadPeriods(pool, fromDate, toDate) };
}

export async function importCalendarFile(user: RequestUser, input: CalendarImportInput, ip: string | null): Promise<CalendarImportResult> {
  const errors = validateCalendar(input);
  if (errors.length) throw AppError.badRequest('Fichier calendrier invalide', errors.map((message) => ({ path: 'periods', message })));
  return withTransaction(async (tx) => {
    const result = await importCalendar(tx.client, input, 'import');
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'calendar.imported',
      entityType: 'calendar',
      after: { academicYear: input.academicYear, ...result },
      reason: 'Import du calendrier universitaire du rectorat',
      ipAddress: ip,
    });
    return result;
  });
}

// ---------------------------------------------------------------------------
// N2 derogations for closed dates
// ---------------------------------------------------------------------------
export async function findDerogation(db: Queryable, room: { id: string; facultyId: string | null }, date: string): Promise<{ id: string } | null> {
  return queryOne<{ id: string }>(
    db,
    `SELECT id FROM calendar_derogations
      WHERE on_date = $1::date AND (room_id = $2 OR (room_id IS NULL AND faculty_id IS NOT DISTINCT FROM $3::uuid))
      ORDER BY room_id NULLS LAST LIMIT 1`,
    [date, room.id, room.facultyId],
  );
}

export async function listDerogations(from: string, to: string): Promise<CalendarDerogation[]> {
  return query<CalendarDerogation>(
    pool,
    `SELECT d.id, to_char(d.on_date, 'YYYY-MM-DD') AS "onDate", d.faculty_id AS "facultyId", d.room_id AS "roomId", r.code AS "roomCode",
            d.reason, CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS "grantedBy", d.created_at AS "createdAt"
       FROM calendar_derogations d LEFT JOIN rooms r ON r.id = d.room_id LEFT JOIN users u ON u.id = d.granted_by_id
      WHERE d.on_date BETWEEN $1::date AND $2::date ORDER BY d.on_date`,
    [from, to],
  );
}

/** RG-04: N2 grants an exception for their faculty, N3 for central rooms (or any). */
export async function createDerogation(user: RequestUser, input: DerogationCreateInput, ip: string | null): Promise<CalendarDerogation> {
  let facultyId: string | null = input.facultyId ?? null;
  if (input.roomId) {
    const room = await queryOne<{ facultyId: string | null }>(
      pool,
      `SELECT b.faculty_id AS "facultyId" FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE r.id = $1`,
      [input.roomId],
    );
    if (!room) throw AppError.notFound('Salle');
    facultyId = room.facultyId;
  } else if (!facultyId) {
    facultyId = user.facultyId;
  }
  const allowed = user.role === 'rectorate' || (user.role === 'faculty_head' && !!user.facultyId && facultyId === user.facultyId);
  if (!allowed) throw AppError.forbidden('Seul le doyen / SG de la faculté (N2) ou le rectorat accorde une dérogation');
  const day = await getDayInfo(pool, input.onDate);
  if (!day.holiday && !day.vacation) {
    throw AppError.badRequest('Cette date n’est ni un jour férié ni une période de vacances : aucune dérogation nécessaire');
  }
  const id = await withTransaction(async (tx) => {
    const row = await queryOne<{ id: string }>(
      tx.client,
      `INSERT INTO calendar_derogations (faculty_id, room_id, on_date, reason, granted_by_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [facultyId, input.roomId ?? null, input.onDate, input.reason, user.id],
    );
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'calendar.derogation_granted',
      entityType: 'calendar_derogation',
      entityId: row!.id,
      reason: input.reason,
      after: { onDate: input.onDate, roomId: input.roomId ?? null, facultyId, closedBecause: day.holiday ?? day.vacation },
      ipAddress: ip,
    });
    return row!.id;
  });
  const [created] = (await listDerogations(input.onDate, input.onDate)).filter((d) => d.id === id);
  return created;
}

// ---------------------------------------------------------------------------
// Opening hours (RG-05)
// ---------------------------------------------------------------------------
export interface OpenInterval {
  open: number;
  close: number;
}

export type HoursMap = Map<string, { custom: boolean; days: Map<number, OpenInterval> }>;

export function defaultDays(settings: RuleSettings): Map<number, OpenInterval> {
  const d = settings.openingHoursDefault;
  return new Map(d.weekdays.map((w) => [w, { open: toMinute(d.open), close: toMinute(d.close) }]));
}

export async function loadOpeningHours(db: Queryable, buildingIds: string[], settings?: RuleSettings): Promise<HoursMap> {
  const s = settings ?? (await getSettings(db));
  const rows = buildingIds.length
    ? await query<{ buildingId: string; weekday: number; open: number; close: number }>(
        db,
        `SELECT building_id AS "buildingId", weekday, open_minute AS open, close_minute AS close
           FROM building_opening_hours WHERE building_id = ANY($1::uuid[])`,
        [buildingIds],
      )
    : [];
  const map: HoursMap = new Map();
  for (const id of buildingIds) {
    const own = rows.filter((r) => r.buildingId === id);
    map.set(id, own.length ? { custom: true, days: new Map(own.map((r) => [r.weekday, { open: r.open, close: r.close }])) } : { custom: false, days: defaultDays(s) });
  }
  return map;
}

export function openIntervalFor(hours: HoursMap, buildingId: string, weekday: number): OpenInterval | null {
  return hours.get(buildingId)?.days.get(weekday) ?? null;
}

export function describeHours(days: Map<number, OpenInterval>): string {
  const groups = new Map<string, number[]>();
  for (const [w, i] of [...days.entries()].sort((a, b) => a[0] - b[0])) {
    const key = `${hhmm(i.open)}–${hhmm(i.close)}`;
    groups.set(key, [...(groups.get(key) ?? []), w]);
  }
  const names = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  return [...groups.entries()]
    .map(([range, ws]) => `${ws.length > 2 && ws[ws.length - 1] - ws[0] === ws.length - 1 ? `${names[ws[0]]}–${names[ws[ws.length - 1]]}` : ws.map((w) => names[w]).join(', ')} ${range}`)
    .join(' ; ');
}

export async function getOpeningHours(buildingId: string): Promise<BuildingOpeningHours> {
  const exists = await queryOne(pool, 'SELECT 1 FROM buildings WHERE id = $1', [buildingId]);
  if (!exists) throw AppError.notFound('Bâtiment');
  const map = await loadOpeningHours(pool, [buildingId]);
  const entry = map.get(buildingId)!;
  return {
    buildingId,
    usesDefault: !entry.custom,
    days: [0, 1, 2, 3, 4, 5, 6].map((w) => {
      const i = entry.days.get(w);
      return { weekday: w, open: i ? hhmm(i.open) : null, close: i ? hhmm(i.close) : null };
    }),
  };
}

export async function setOpeningHours(user: RequestUser, buildingId: string, input: OpeningHoursUpdateInput, ip: string | null): Promise<BuildingOpeningHours> {
  const building = await queryOne<{ id: string; facultyId: string | null }>(pool, 'SELECT id, faculty_id AS "facultyId" FROM buildings WHERE id = $1', [buildingId]);
  if (!building) throw AppError.notFound('Bâtiment');
  const editable = canManageRoom(user, { id: '', buildingId, departmentId: null, responsibleUserId: null, type: 'tutorial_room', facultyId: building.facultyId });
  if (!editable) throw AppError.forbidden('Horaires modifiables par le gestionnaire de salles, le doyen / SG de la faculté ou le rectorat');
  const before = await getOpeningHours(buildingId);
  await withTransaction(async (tx) => {
    await tx.client.query('DELETE FROM building_opening_hours WHERE building_id = $1', [buildingId]);
    for (const d of input.days) {
      await tx.client.query(
        'INSERT INTO building_opening_hours (building_id, weekday, open_minute, close_minute) VALUES ($1, $2, $3, $4)',
        [buildingId, d.weekday, toMinute(d.open), toMinute(d.close)],
      );
    }
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'building.opening_hours_updated',
      entityType: 'building',
      entityId: buildingId,
      before: before.days,
      after: input.days.length ? input.days : 'default',
      ipAddress: ip,
    });
  });
  return getOpeningHours(buildingId);
}

// ---------------------------------------------------------------------------
// Department timetable grids (normal / Ramadan)
// ---------------------------------------------------------------------------
export interface GridSlot {
  index: number;
  start: number;
  end: number;
}

export async function timetableSlots(db: Queryable, departmentId: string, grid: 'normal' | 'ramadan'): Promise<GridSlot[]> {
  return query<GridSlot>(
    db,
    `SELECT slot_index AS index, start_minute AS start, end_minute AS "end" FROM department_timetable_slots
      WHERE department_id = $1 AND grid = $2 ORDER BY slot_index`,
    [departmentId, grid],
  );
}

export async function getGrids(departmentId: string) {
  const [normal, ramadan] = await Promise.all([timetableSlots(pool, departmentId, 'normal'), timetableSlots(pool, departmentId, 'ramadan')]);
  const fmt = (slots: GridSlot[]) => slots.map((s) => ({ index: s.index, start: hhmm(s.start), end: hhmm(s.end) }));
  return { departmentId, normal: fmt(normal), ramadan: fmt(ramadan) };
}

export async function setGrid(
  user: RequestUser,
  departmentId: string,
  input: { grid: 'normal' | 'ramadan'; slots: { start: string; end: string }[] },
  ip: string | null,
) {
  const dept = await queryOne<{ facultyId: string }>(pool, 'SELECT faculty_id AS "facultyId" FROM departments WHERE id = $1', [departmentId]);
  if (!dept) throw AppError.notFound('Département');
  const allowed =
    user.role === 'rectorate' ||
    (user.role === 'faculty_head' && user.facultyId === dept.facultyId) ||
    (user.role === 'department_head' && user.departmentId === departmentId);
  if (!allowed) throw AppError.forbidden('Grille modifiable par le chef du département, le doyen / SG ou le rectorat');
  await withTransaction(async (tx) => {
    const before = await timetableSlots(tx.client, departmentId, input.grid);
    await tx.client.query('DELETE FROM department_timetable_slots WHERE department_id = $1 AND grid = $2', [departmentId, input.grid]);
    let index = 1;
    for (const s of [...input.slots].sort((a, b) => a.start.localeCompare(b.start))) {
      await tx.client.query(
        'INSERT INTO department_timetable_slots (department_id, grid, slot_index, start_minute, end_minute) VALUES ($1, $2, $3, $4, $5)',
        [departmentId, input.grid, index++, toMinute(s.start), toMinute(s.end)],
      );
    }
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'department.timetable_grid_updated',
      entityType: 'department',
      entityId: departmentId,
      before: before.map((s) => ({ start: hhmm(s.start), end: hhmm(s.end) })),
      after: { grid: input.grid, slots: input.slots },
      ipAddress: ip,
    });
  });
  return getGrids(departmentId);
}

/**
 * RG-04 Ramadan: an EDT session planned on slot n of the department's normal grid follows
 * slot n of its Ramadan grid. Returns null when no adjustment is needed, or an error code.
 */
export async function ramadanAdjustment(
  db: Queryable,
  departmentId: string,
  startMinute: number,
  endMinute: number,
): Promise<{ start: number; end: number; label: string } | { error: string } | null> {
  const [normal, ramadan] = await Promise.all([timetableSlots(db, departmentId, 'normal'), timetableSlots(db, departmentId, 'ramadan')]);
  if (!ramadan.length) return null; // no Ramadan grid: the normal slot applies
  if (ramadan.some((s) => s.start === startMinute && s.end === endMinute)) return null; // already on the Ramadan grid
  const slot = normal.find((s) => s.start === startMinute && s.end === endMinute);
  const target = slot ? ramadan.find((r) => r.index === slot.index) : undefined;
  if (!target) {
    return { error: `Créneau ${hhmm(startMinute)}–${hhmm(endMinute)} absent de la grille Ramadan du département` };
  }
  return { start: target.start, end: target.end, label: `Grille Ramadan : créneau ${slot!.index} ${hhmm(target.start)}–${hhmm(target.end)}` };
}

// ---------------------------------------------------------------------------
// Departments (EDT scope)
// ---------------------------------------------------------------------------
export interface DepartmentRef {
  id: string;
  code: string;
  name: string;
  facultyId: string;
}

export async function findDepartment(db: Queryable, ref: { id?: string | null; code?: string | null }): Promise<DepartmentRef | null> {
  if (!ref.id && !ref.code) return null;
  return queryOne<DepartmentRef>(
    db,
    `SELECT id, code, name, faculty_id AS "facultyId" FROM departments WHERE ${ref.id ? 'id = $1' : 'code = $1'}`,
    [ref.id ?? ref.code],
  );
}
