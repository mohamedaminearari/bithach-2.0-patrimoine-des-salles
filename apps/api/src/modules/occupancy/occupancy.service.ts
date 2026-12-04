import {
  UNDERUTILIZED_THRESHOLD,
  type OccupancyFigures,
  type OccupancyResult,
  type RoomOccupancy,
  type RoomType,
} from '@r13/shared';
import { pool, query, type Queryable } from '../../config/database';
import { env } from '../../config/env';
import { SqlParams } from '../../shared/utils/sql';
import { addDaysToDate, dateRange, localParts, weekdayOf, zonedInstant } from '../../shared/utils/time';
import { getSettings } from '../settings/settings.service';
import { dayInfo, loadOpeningHours, loadPeriods, openIntervalFor } from '../university/university.service';

/**
 * Single occupancy engine (CA-04, RG-11, D-02, D-04, TB-01..04, AP « taux commun avec R2 »).
 *
 * - available hours = opening hours of the room's building (RG-05) on open days of the period,
 *   minus holidays and vacations (RG-04) and maintenance unavailability (RG-14);
 * - reserved hours = confirmed bookings within those hours;
 * - used hours (RG-11) = R2 sessions whose call was opened + non-EDT bookings declared used by
 *   their holder (a QR check-in counts as a declaration). An R2 session without an opened call
 *   counts as NOT used; nothing is ever released automatically;
 * - unknown hours = reserved hours whose use is not known yet (future, or not declared).
 * Dashboards and exports all call this function, so their totals reconcile.
 */
export const OCCUPANCY_DEFINITION =
  "Taux réservé = heures réservées confirmées ÷ heures d'ouverture (hors fériés, vacances et indisponibilités de maintenance). " +
  "Taux réel = heures effectivement utilisées ÷ mêmes heures d'ouverture : séance R2 utilisée si son appel a été ouvert, " +
  'réservation hors EDT utilisée si le réservant l’a déclarée utilisée. Aucune libération automatique (RG-11).';

interface RoomRow {
  id: string;
  code: string;
  name: string;
  type: RoomType;
  buildingId: string;
  buildingCode: string;
  facultyCode: string | null;
  departmentId: string | null;
  departmentName: string | null;
}

interface BookingRow {
  roomId: string;
  startsAt: Date;
  endsAt: Date;
  isEdt: boolean;
  usageStatus: 'unknown' | 'used' | 'not_used';
  callOpened: boolean;
  checkedIn: boolean;
}

interface BlockRow {
  roomId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface OccupancyScope {
  /** SQL predicate on rooms (alias `r`), e.g. the user's scope. */
  roomSql?: (p: SqlParams) => string;
  roomId?: string;
  buildingId?: string;
  facultyId?: string | null;
  /** Rooms assigned to this department on the first day of the period. */
  departmentId?: string;
  /** Central rooms only. */
  centralOnly?: boolean;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const overlapMs = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

export function emptyFigures(): OccupancyFigures {
  return { availableHours: 0, reservedHours: 0, usedHours: 0, unknownHours: 0, reservedRate: 0, actualRate: 0, bookingCount: 0 };
}

export function sumFigures(list: OccupancyFigures[]): OccupancyFigures {
  const t = emptyFigures();
  for (const f of list) {
    t.availableHours += f.availableHours;
    t.reservedHours += f.reservedHours;
    t.usedHours += f.usedHours;
    t.unknownHours += f.unknownHours;
    t.bookingCount += f.bookingCount;
  }
  return finalize(t);
}

function finalize(f: OccupancyFigures): OccupancyFigures {
  return {
    availableHours: round(f.availableHours),
    reservedHours: round(f.reservedHours),
    usedHours: round(f.usedHours),
    unknownHours: round(f.unknownHours),
    reservedRate: f.availableHours > 0 ? round(Math.min(1, f.reservedHours / f.availableHours), 4) : 0,
    actualRate: f.availableHours > 0 ? round(Math.min(1, f.usedHours / f.availableHours), 4) : 0,
    bookingCount: f.bookingCount,
  };
}

export async function computeOccupancy(
  from: Date,
  to: Date,
  scope: OccupancyScope = {},
  db: Queryable = pool,
): Promise<OccupancyResult> {
  const tz = env.APP_TIMEZONE;
  const settings = await getSettings(db);
  const p = new SqlParams();
  const conds = [`r.status <> 'inactive'`];
  const fromDate = localParts(from, tz).date;
  const lastDate = localParts(new Date(to.getTime() - 1), tz).date;
  if (scope.roomSql) conds.push(scope.roomSql(p));
  if (scope.roomId) conds.push(`r.id = ${p.add(scope.roomId)}`);
  if (scope.buildingId) conds.push(`r.building_id = ${p.add(scope.buildingId)}`);
  if (scope.facultyId) conds.push(`b.faculty_id = ${p.add(scope.facultyId)}`);
  if (scope.centralOnly) conds.push('b.faculty_id IS NULL');
  const dayPh = p.add(fromDate);
  if (scope.departmentId) conds.push(`${p.add(scope.departmentId)}::uuid = ANY(room_departments_on(r.id, ${dayPh}::date))`);
  const rooms = await query<RoomRow>(
    db,
    `SELECT r.id, r.code, r.name, r.type, r.building_id AS "buildingId", b.code AS "buildingCode", f.code AS "facultyCode",
            x.dept AS "departmentId", d.name AS "departmentName"
       FROM rooms r
       JOIN buildings b ON b.id = r.building_id
       LEFT JOIN faculties f ON f.id = b.faculty_id
       LEFT JOIN LATERAL (SELECT CASE WHEN cardinality(ds) = 1 THEN ds[1] END AS dept
                            FROM (SELECT room_departments_on(r.id, ${dayPh}::date) AS ds) z) x ON true
       LEFT JOIN departments d ON d.id = x.dept
      WHERE ${conds.join(' AND ')}
      ORDER BY b.code, r.code`,
    p.values,
  );
  const roomIds = rooms.map((r) => r.id);
  const [periods, hours, bookings, blocks] = await Promise.all([
    loadPeriods(db, fromDate, lastDate),
    loadOpeningHours(db, [...new Set(rooms.map((r) => r.buildingId))], settings),
    roomIds.length
      ? query<BookingRow>(
          db,
          `SELECT bk.room_id AS "roomId", bk.starts_at AS "startsAt", bk.ends_at AS "endsAt", bk.is_edt AS "isEdt",
                  bk.usage_status AS "usageStatus",
                  EXISTS (SELECT 1 FROM r2_call_events ce WHERE ce.booking_id = bk.id) AS "callOpened",
                  EXISTS (SELECT 1 FROM booking_checkins c WHERE c.booking_id = bk.id) AS "checkedIn"
             FROM bookings bk
            WHERE bk.room_id = ANY($1::uuid[]) AND bk.status = 'confirmed'
              AND bk.period && tstzrange($2::timestamptz, $3::timestamptz, '[)')`,
          [roomIds, from, to],
        )
      : Promise.resolve([]),
    roomIds.length
      ? query<BlockRow>(
          db,
          `SELECT room_id AS "roomId", starts_at AS "startsAt", LEAST(ends_at, COALESCE(released_at, ends_at)) AS "endsAt"
             FROM room_blocks
            WHERE room_id = ANY($1::uuid[]) AND tstzrange(starts_at, LEAST(ends_at, COALESCE(released_at, ends_at)), '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')
              AND LEAST(ends_at, COALESCE(released_at, ends_at)) > starts_at`,
          [roomIds, from, to],
        )
      : Promise.resolve([]),
  ]);

  const now = Date.now();
  const f0 = from.getTime();
  const f1 = to.getTime();
  const days = dateRange(fromDate, lastDate).filter((d) => {
    const info = dayInfo(periods, d);
    return !info.holiday && !info.vacation;
  });
  const peak = new Map<number, number>();
  const roomResults: RoomOccupancy[] = [];

  for (const room of rooms) {
    // Open intervals of the room over the period.
    const intervals: [number, number][] = [];
    for (const d of days) {
      const interval = openIntervalFor(hours, room.buildingId, weekdayOf(d));
      if (!interval) continue;
      const a = Math.max(zonedInstant(d, interval.open, tz).getTime(), f0);
      const b = Math.min(zonedInstant(d, interval.close, tz).getTime(), f1);
      if (b > a) intervals.push([a, b]);
    }
    const openMs = intervals.reduce((s, [a, b]) => s + (b - a), 0);
    const blockedMs = blocks
      .filter((bl) => bl.roomId === room.id)
      .reduce((s, bl) => s + intervals.reduce((t, [a, b]) => t + overlapMs(a, b, new Date(bl.startsAt).getTime(), new Date(bl.endsAt).getTime()), 0), 0);
    const figures = emptyFigures();
    figures.availableHours = Math.max(0, openMs - blockedMs) / 3600_000;
    for (const bk of bookings.filter((b) => b.roomId === room.id)) {
      const s = new Date(bk.startsAt).getTime();
      const e = new Date(bk.endsAt).getTime();
      const ms = intervals.reduce((t, [a, b]) => t + overlapMs(a, b, s, e), 0);
      if (ms <= 0) continue;
      const h = ms / 3600_000;
      figures.reservedHours += h;
      figures.bookingCount += 1;
      const started = s <= now;
      const used = bk.isEdt ? bk.callOpened : bk.usageStatus === 'used' || (bk.usageStatus === 'unknown' && bk.checkedIn);
      const known = bk.isEdt ? started : bk.usageStatus !== 'unknown' || bk.checkedIn;
      if (used) figures.usedHours += h;
      else if (!known) figures.unknownHours += h;
      // Peak hours (local hour of each reserved half-hour).
      for (let t = Math.max(s, f0); t < Math.min(e, f1); t += 30 * 60_000) {
        const hour = Math.floor(localParts(new Date(t), tz).minute / 60);
        peak.set(hour, (peak.get(hour) ?? 0) + Math.min(30 * 60_000, Math.min(e, f1) - t) / 3600_000);
      }
    }
    const fin = finalize(figures);
    roomResults.push({
      ...fin,
      roomId: room.id,
      roomCode: room.code,
      roomName: room.name,
      roomType: room.type,
      buildingCode: room.buildingCode,
      facultyCode: room.facultyCode,
      departmentId: room.departmentId,
      departmentName: room.departmentName,
      underused: fin.availableHours > 0 && fin.reservedRate < UNDERUTILIZED_THRESHOLD,
    });
  }

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    definition: OCCUPANCY_DEFINITION,
    totals: sumFigures(roomResults),
    rooms: roomResults,
    peakHours: [...peak.entries()].map(([hour, h]) => ({ hour, reservedHours: round(h) })).sort((a, b) => b.reservedHours - a.reservedHours),
    underusedThreshold: UNDERUTILIZED_THRESHOLD,
  };
}

/** Start/end of a local month (YYYY-MM) as instants. */
export function monthRange(month: string): { from: Date; to: Date } {
  const tz = env.APP_TIMEZONE;
  const first = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from: zonedInstant(first, 0, tz), to: zonedInstant(next, 0, tz) };
}

/** Sunday-based local week containing `date` (YYYY-MM-DD). */
export function weekRange(date?: string): { from: Date; to: Date; firstDay: string } {
  const tz = env.APP_TIMEZONE;
  const d = date ?? localParts(new Date(), tz).date;
  const firstDay = addDaysToDate(d, -weekdayOf(d));
  return { from: zonedInstant(firstDay, 0, tz), to: zonedInstant(addDaysToDate(firstDay, 7), 0, tz), firstDay };
}
