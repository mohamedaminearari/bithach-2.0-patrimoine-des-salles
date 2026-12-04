import type { BookingType, RoomStatus, RoomType } from '@r13/shared';
import { query, withTransaction, type Queryable } from '../../config/database';
import { SqlParams } from '../../shared/utils/sql';

/**
 * Occupancy measured on hourly cells: for every room in scope, every open day of the month
 * and every opening hour, the cell is intersected with
 *   - active maintenance blocks (room_blocks, ended early when released) → unavailable time,
 *   - confirmed bookings → booked time (minus any blocked part).
 * available = cell − blocked; booked = (bookings ∩ cell) − blocked.
 * Confirmed bookings never overlap (exclusion constraint) and blocks are merged with
 * `range_agg`, so nothing is counted twice.
 */
export interface OccupancyFilters {
  monthStart: string; // YYYY-MM-01
  timezone: string;
  /** Default opening hours (RG-05), minutes since local midnight. */
  openMinute: number;
  closeMinute: number;
  closedWeekdays: number[];
  /** Holidays and vacations of the month (RG-04): no available hours. */
  closedDates: string[];
  roomId?: string;
  buildingId?: string;
  campusId?: string;
  scopeSql: (p: SqlParams) => string;
}

export interface CellAggregate {
  g: number;
  roomId: string | null;
  day: string | null;
  dow: number | null;
  hour: number | null;
  availableHours: number;
  blockedHours: number;
  bookedHours: number;
}

function roomFilter(f: OccupancyFilters, p: SqlParams): string {
  const conds = [f.scopeSql(p)];
  if (f.roomId) conds.push(`r.id = ${p.add(f.roomId)}`);
  if (f.buildingId) conds.push(`r.building_id = ${p.add(f.buildingId)}`);
  if (f.campusId) conds.push(`b.campus_id = ${p.add(f.campusId)}`);
  return conds.join(' AND ');
}

/** Grouping-set keys (bitmask of grouped-out columns room/day/dow/hour): 7 = per room, 9 = per day, 12 = weekday×hour, 14 = per hour, 13 = per weekday, 15 = total. */
export async function aggregateCells(f: OccupancyFilters, sets: ('room' | 'day' | 'heatmap' | 'hour' | 'weekday' | 'total')[]) {
  const p = new SqlParams();
  const m0 = p.add(f.monthStart);
  const tz = p.add(f.timezone);
  const om = p.add(f.openMinute);
  const cm = p.add(f.closeMinute);
  const closed = p.add(f.closedWeekdays);
  const closedDates = p.add(f.closedDates);
  const where = roomFilter(f, p);
  const groupingSets = sets
    .map((s) => ({ room: '(room_id)', day: '(day, dow)', heatmap: '(dow, hour)', hour: '(hour)', weekday: '(dow)', total: '()' })[s])
    .join(', ');
  // A column absent from every grouping set cannot be selected: it is replaced by NULL.
  const cols = {
    room: sets.includes('room') ? 'room_id' : 'NULL::uuid',
    day: sets.includes('day') ? 'day' : 'NULL::date',
    dow: sets.some((s) => s === 'day' || s === 'heatmap' || s === 'weekday') ? 'dow' : 'NULL::int',
    hour: sets.some((s) => s === 'heatmap' || s === 'hour') ? 'hour' : 'NULL::int',
  };

  // The planner over-estimates generate_series() rows, which triggers JIT compilation (~1 s) for a
  // query that runs in milliseconds: JIT is disabled for this read-only statement.
  return withTransaction(async (tx) => {
    await tx.client.query('SET LOCAL jit = off');
    return query<CellAggregate>(
      tx.client,
      `WITH params AS (
         SELECT ${m0}::date AS m0, (${m0}::date + interval '1 month')::date AS m1, ${tz}::text AS tz, ${om}::int AS om, ${cm}::int AS cm
       ),
       scoped_rooms AS (
         SELECT r.id FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE ${where}
       ),
       days AS (
         SELECT g::date AS day, extract(dow FROM g)::int AS dow
           FROM params, generate_series(params.m0, params.m1 - 1, interval '1 day') AS g
          WHERE NOT (extract(dow FROM g)::int = ANY(${closed}::int[])) AND NOT (g::date = ANY(${closedDates}::date[]))
       ),
       slots AS (
         SELECT sr.id AS room_id, d.day, d.dow, h AS hour,
                tstzrange((d.day + make_interval(mins => GREATEST(h * 60, p.om))) AT TIME ZONE p.tz,
                          (d.day + make_interval(mins => LEAST(h * 60 + 60, p.cm))) AT TIME ZONE p.tz, '[)') AS win
           FROM scoped_rooms sr CROSS JOIN days d CROSS JOIN params p CROSS JOIN generate_series(p.om / 60, (p.cm - 1) / 60) AS h
       ),
       -- One multirange per room for the whole month (bookings never overlap; blocks are merged),
       -- then intersected with each hourly cell.
       room_ranges AS MATERIALIZED (
         SELECT sr.id AS room_id,
                COALESCE((SELECT range_agg(tstzrange(rb.starts_at,
                                                     GREATEST(rb.starts_at, LEAST(rb.ends_at, COALESCE(rb.released_at, rb.ends_at))),
                                                     '[)'))
                            FROM room_blocks rb, params p
                           WHERE rb.room_id = sr.id
                             AND rb.period && tstzrange(p.m0 AT TIME ZONE p.tz, p.m1 AT TIME ZONE p.tz, '[)')), '{}'::tstzmultirange) AS blocked,
                COALESCE((SELECT range_agg(bk.period)
                            FROM bookings bk, params p
                           WHERE bk.room_id = sr.id AND bk.status = 'confirmed'
                             AND bk.period && tstzrange(p.m0 AT TIME ZONE p.tz, p.m1 AT TIME ZONE p.tz, '[)')), '{}'::tstzmultirange) AS booked
           FROM scoped_rooms sr
       ),
       cells AS (
         SELECT s.room_id, s.day, s.dow, s.hour, s.win,
                rr.blocked * tstzmultirange(s.win) AS blocked,
                rr.booked * tstzmultirange(s.win) AS booked
           FROM slots s JOIN room_ranges rr ON rr.room_id = s.room_id
       ),
       measured AS (
         SELECT room_id, day, dow, hour,
                tstzmultirange_seconds(tstzmultirange(win) - blocked) / 3600.0 AS available_h,
                tstzmultirange_seconds(blocked) / 3600.0 AS blocked_h,
                tstzmultirange_seconds(booked - blocked) / 3600.0 AS booked_h
           FROM cells
       )
       -- Grouping key from NULL-ness (the grouped columns are never NULL in measured rows); GROUPING()
       -- cannot be used because a call may not group by every column.
       SELECT ((${cols.room} IS NULL)::int * 8 + (${cols.day} IS NULL)::int * 4 + (${cols.dow} IS NULL)::int * 2 + (${cols.hour} IS NULL)::int) AS g,
              ${cols.room} AS "roomId", to_char(${cols.day}, 'YYYY-MM-DD') AS day, ${cols.dow} AS dow, ${cols.hour} AS hour,
              COALESCE(sum(available_h), 0)::float AS "availableHours",
              COALESCE(sum(blocked_h), 0)::float AS "blockedHours",
              COALESCE(sum(booked_h), 0)::float AS "bookedHours"
         FROM measured
        GROUP BY GROUPING SETS (${groupingSets})`,
      p.values,
    );
  });
}

export interface RoomMeta {
  roomId: string;
  roomCode: string;
  roomName: string;
  roomType: RoomType;
  roomStatus: RoomStatus;
  capacity: number;
  buildingId: string;
  buildingCode: string;
  buildingName: string;
  bookingCount: number;
  pastConfirmedBookings: number;
  checkedInBookings: number;
}

/** Rooms in scope with confirmed booking counts and QR/manual check-ins of the month. */
export async function roomMeta(db: Queryable, f: OccupancyFilters): Promise<RoomMeta[]> {
  const p = new SqlParams();
  const m0 = p.add(f.monthStart);
  const tz = p.add(f.timezone);
  const where = roomFilter(f, p);
  return query<RoomMeta>(
    db,
    `WITH mr AS (
       SELECT tstzrange(${m0}::date AT TIME ZONE ${tz}, (${m0}::date + interval '1 month')::date AT TIME ZONE ${tz}, '[)') AS rng
     )
     SELECT r.id AS "roomId", r.code AS "roomCode", r.name AS "roomName", r.type AS "roomType", r.status AS "roomStatus",
            r.capacity, b.id AS "buildingId", b.code AS "buildingCode", b.name AS "buildingName",
            count(bk.id)::int AS "bookingCount",
            count(bk.id) FILTER (WHERE bk.ends_at <= now())::int AS "pastConfirmedBookings",
            count(ci.id) FILTER (WHERE bk.ends_at <= now())::int AS "checkedInBookings"
       FROM rooms r
       JOIN buildings b ON b.id = r.building_id
       CROSS JOIN mr
       LEFT JOIN bookings bk ON bk.room_id = r.id AND bk.status = 'confirmed' AND bk.period && mr.rng
       LEFT JOIN booking_checkins ci ON ci.booking_id = bk.id
      WHERE ${where}
      GROUP BY r.id, b.id
      ORDER BY b.code, r.code`,
    p.values,
  );
}

/** Confirmed hours per booking type, clipped to the month (all hours, not only opening hours). */
export async function byBookingType(db: Queryable, f: OccupancyFilters) {
  const p = new SqlParams();
  const m0 = p.add(f.monthStart);
  const tz = p.add(f.timezone);
  const where = roomFilter(f, p);
  return query<{ bookingType: BookingType; bookedHours: number; count: number }>(
    db,
    `WITH mr AS (
       SELECT tstzrange(${m0}::date AT TIME ZONE ${tz}, (${m0}::date + interval '1 month')::date AT TIME ZONE ${tz}, '[)') AS rng
     )
     SELECT bk.booking_type AS "bookingType", count(*)::int AS count,
            (sum(extract(epoch FROM upper(bk.period * mr.rng) - lower(bk.period * mr.rng))) / 3600.0)::float AS "bookedHours"
       FROM bookings bk JOIN rooms r ON r.id = bk.room_id JOIN buildings b ON b.id = r.building_id CROSS JOIN mr
      WHERE bk.status = 'confirmed' AND bk.period && mr.rng AND ${where}
      GROUP BY bk.booking_type
      ORDER BY "bookedHours" DESC`,
    p.values,
  );
}

export async function roomBookings(db: Queryable, roomId: string, monthStart: string, timezone: string) {
  return query<{ id: string; title: string; bookingType: BookingType; startsAt: Date; endsAt: Date; checkedIn: boolean }>(
    db,
    `SELECT bk.id, bk.title, bk.booking_type AS "bookingType", bk.starts_at AS "startsAt", bk.ends_at AS "endsAt",
            (ci.id IS NOT NULL) AS "checkedIn"
       FROM bookings bk LEFT JOIN booking_checkins ci ON ci.booking_id = bk.id
      WHERE bk.room_id = $1 AND bk.status = 'confirmed'
        AND bk.period && tstzrange($2::date AT TIME ZONE $3, ($2::date + interval '1 month')::date AT TIME ZONE $3, '[)')
      ORDER BY bk.starts_at`,
    [roomId, monthStart, timezone],
  );
}
