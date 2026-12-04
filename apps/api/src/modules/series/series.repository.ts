import type { BookingStatus, BookingType, RoomSummary, SeriesSkippedDate, SeriesSummary, SessionKind } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import { SqlParams } from '../../shared/utils/sql';
import { roomSummaryJson } from '../rooms/rooms.repository';
import { OCCURRENCE_SELECT, SUMMARY_SQL, type OccurrenceRow } from '../availability/availability.series.repository';

/**
 * Semester series created from the web UI. They live in the same tables as the R2 series
 * (`booking_series`, `booking_series_occurrences`) with `source = 'web'` and no API client.
 */

export interface ExpandedDate {
  index: number;
  localDate: string;
  weekday: number;
  startsAt: Date;
  endsAt: Date;
}

/**
 * Every selected weekday between two local dates, at a local wall-clock time (correct across DST).
 * Returns at most `limit + 1` rows so callers can detect series that are too long.
 */
export async function expandSemester(
  db: Queryable,
  input: { startsOn: string; endsOn: string; weekdays: number[]; startTime: string; endTime: string; timezone: string; limit: number },
): Promise<ExpandedDate[]> {
  return query<ExpandedDate>(
    db,
    `SELECT (row_number() OVER (ORDER BY d))::int AS "index",
            to_char(d, 'YYYY-MM-DD') AS "localDate",
            extract(dow FROM d)::int AS weekday,
            ((d + $3::time) AT TIME ZONE $5) AS "startsAt",
            ((d + $4::time) AT TIME ZONE $5) AS "endsAt"
       FROM generate_series($1::date, $2::date, interval '1 day') AS g(ts),
            LATERAL (SELECT ts::date AS d) x
      WHERE extract(dow FROM d)::int = ANY($6::int[])
      ORDER BY d
      LIMIT $7`,
    [input.startsOn, input.endsOn, input.startTime, input.endTime, input.timezone, input.weekdays, input.limit + 1],
  );
}

export async function findRoomSummary(db: Queryable, roomId: string): Promise<RoomSummary> {
  const row = await queryOne<{ room: RoomSummary }>(
    db,
    `SELECT ${roomSummaryJson('r', 'b')} AS room FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE r.id = $1`,
    [roomId],
  );
  if (!row) throw new Error(`room ${roomId} not found`);
  return row.room;
}

/** Bookings that block a slot (confirmed or awaiting arbitration) over the whole series window. */
export async function findBlockingInWindow(db: Queryable, roomId: string, from: Date, to: Date) {
  return query<{
    id: string;
    title: string;
    bookingType: BookingType;
    priority: number;
    status: BookingStatus;
    startsAt: Date;
    endsAt: Date;
  }>(
    db,
    `SELECT id, title, booking_type AS "bookingType", priority, status, starts_at AS "startsAt", ends_at AS "endsAt"
       FROM bookings
      WHERE room_id = $1 AND status IN ('confirmed', 'pending_arbitration')
        AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
      ORDER BY starts_at`,
    [roomId, from, to],
  );
}

export async function findBlocksInWindow(db: Queryable, roomId: string, from: Date, to: Date) {
  return query<{ startsAt: Date; endsAt: Date; reason: string }>(
    db,
    `SELECT starts_at AS "startsAt", ends_at AS "endsAt", reason
       FROM room_blocks
      WHERE room_id = $1 AND released_at IS NULL AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
      ORDER BY starts_at`,
    [roomId, from, to],
  );
}

export interface NewWebSeries {
  seriesRef: string;
  definitionHash: string;
  requesterId: string;
  roomId: string;
  title: string;
  reason: string | null;
  bookingType: BookingType;
  headcount: number;
  requiredEquipment: string[];
  firstStartsAt: Date;
  firstEndsAt: Date;
  startsOn: string;
  endsOn: string;
  weekdays: number[];
  excludeDates: string[];
  skipped: SeriesSkippedDate[];
  sessionKind?: SessionKind | null;
}

export async function insertWebSeries(db: Queryable, s: NewWebSeries): Promise<string> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO booking_series (api_client_id, source, series_ref, definition_hash, requester_id, room_id, title, reason,
                                 booking_type, headcount, required_equipment, first_starts_at, first_ends_at,
                                 until_date, interval_weeks, exclude_dates, skipped, weekdays, starts_on, session_kind)
     VALUES (NULL, 'web', $1, $2, $3, $4, $5, $6, $7::booking_type, $8, $9::text[], $10, $11, $12::date, 1,
             $13::date[], $14::jsonb, $15::smallint[], $16::date, $17::session_kind)
     RETURNING id`,
    [
      s.seriesRef, s.definitionHash, s.requesterId, s.roomId, s.title, s.reason, s.bookingType, s.headcount,
      s.requiredEquipment, s.firstStartsAt, s.firstEndsAt, s.endsOn, s.excludeDates, JSON.stringify(s.skipped),
      s.weekdays, s.startsOn, s.sessionKind ?? null,
    ],
  );
  return row!.id;
}

export interface WebSeriesRow {
  id: string;
  seriesRef: string;
  requesterId: string;
  requester: { id: string; firstName: string; lastName: string };
  title: string;
  reason: string | null;
  bookingType: BookingType;
  headcount: number;
  requiredEquipment: string[];
  room: RoomSummary;
  roomId: string;
  weekdays: number[];
  startsOn: string;
  endsOn: string;
  startTime: string;
  endTime: string;
  excludeDates: string[];
  skipped: SeriesSkippedDate[];
  summary: SeriesSummary;
  checkedIn: number;
  cancelledAt: Date | null;
  createdAt: Date;
  sessionKind: SessionKind | null;
  firstStartsAt: Date;
  firstEndsAt: Date;
}

const WEB_SERIES_SELECT = (tz: string) => `
  SELECT s.id, s.series_ref AS "seriesRef", s.requester_id AS "requesterId",
         json_build_object('id', u.id, 'firstName', u.first_name, 'lastName', u.last_name) AS requester,
         s.title, s.reason, s.booking_type AS "bookingType", s.headcount, s.required_equipment AS "requiredEquipment",
         ${roomSummaryJson('r', 'b')} AS room, s.room_id AS "roomId",
         ARRAY(SELECT w::int FROM unnest(s.weekdays) AS w ORDER BY w) AS weekdays,
         to_char(s.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(s.until_date, 'YYYY-MM-DD') AS "endsOn",
         to_char(s.first_starts_at AT TIME ZONE ${tz}, 'HH24:MI') AS "startTime",
         to_char(s.first_ends_at AT TIME ZONE ${tz}, 'HH24:MI') AS "endTime",
         ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(s.exclude_dates) AS d ORDER BY d) AS "excludeDates",
         s.skipped, ${SUMMARY_SQL} AS summary,
         (SELECT count(*)::int FROM booking_series_occurrences o JOIN booking_checkins ci ON ci.booking_id = o.booking_id
           WHERE o.series_id = s.id) AS "checkedIn",
         s.cancelled_at AS "cancelledAt", s.created_at AS "createdAt", s.session_kind AS "sessionKind",
         s.first_starts_at AS "firstStartsAt", s.first_ends_at AS "firstEndsAt"
    FROM booking_series s
    JOIN users u ON u.id = s.requester_id
    JOIN rooms r ON r.id = s.room_id
    JOIN buildings b ON b.id = r.building_id`;

export async function findWebSeries(db: Queryable, id: string, timezone: string): Promise<WebSeriesRow | null> {
  const p = new SqlParams();
  const tz = p.add(timezone);
  return queryOne<WebSeriesRow>(db, `${WEB_SERIES_SELECT(tz)} WHERE s.source = 'web' AND s.id = ${p.add(id)}`, p.values);
}

export async function listWebSeries(
  db: Queryable,
  filters: { timezone: string; requesterId?: string; scopeSql?: (p: SqlParams) => string; includeCancelled: boolean },
): Promise<WebSeriesRow[]> {
  const p = new SqlParams();
  const tz = p.add(filters.timezone);
  const conds = [`s.source = 'web'`];
  if (filters.requesterId) conds.push(`s.requester_id = ${p.add(filters.requesterId)}`);
  if (filters.scopeSql) conds.push(filters.scopeSql(p));
  if (!filters.includeCancelled) conds.push('s.cancelled_at IS NULL');
  return query<WebSeriesRow>(db, `${WEB_SERIES_SELECT(tz)} WHERE ${conds.join(' AND ')} ORDER BY s.created_at DESC LIMIT 200`, p.values);
}

export type WebOccurrenceRow = OccurrenceRow & { checkedInAt: Date | null };

export async function findWebOccurrences(db: Queryable, seriesId: string): Promise<WebOccurrenceRow[]> {
  return query<WebOccurrenceRow>(
    db,
    `SELECT x.*, ci.checked_in_at AS "checkedInAt"
       FROM (${OCCURRENCE_SELECT} WHERE o.series_id = $1) x
       LEFT JOIN booking_checkins ci ON ci.booking_id = x."bookingId"
      ORDER BY x."index"`,
    [seriesId],
  );
}

export async function findOccurrenceId(db: Queryable, seriesId: string, index: number) {
  return queryOne<{ id: string; startsAt: Date; endsAt: Date }>(
    db,
    `SELECT id, starts_at AS "startsAt", ends_at AS "endsAt" FROM booking_series_occurrences WHERE series_id = $1 AND occurrence_index = $2`,
    [seriesId, index],
  );
}

export async function markCancelled(db: Queryable, seriesId: string): Promise<void> {
  await query(db, `UPDATE booking_series SET cancelled_at = now() WHERE id = $1 AND cancelled_at IS NULL`, [seriesId]);
}
