import type {
  BookingStatus,
  BookingType,
  RoomSummary,
  RoomType,
  SeriesOccurrenceError,
  SeriesOccurrenceStatus,
  SeriesSkippedDate,
  SeriesSummary,
  SessionKind,
} from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import { SqlParams, whereClause } from '../../shared/utils/sql';
import { roomSummaryJson } from '../rooms/rooms.repository';

/**
 * Occurrence status, derived from the linked booking (no booking and no recorded error yet = never
 * attempted or being booked right now) so it stays correct after arbitration,
 * refusal, cancellation or relocation (expects aliases `o` = occurrence, `bk` = booking).
 */
export const STATUS_SQL = `(CASE
  WHEN o.booking_id IS NULL AND o.last_error IS NULL THEN 'not_processed'
  WHEN bk.status IN ('confirmed', 'requested', 'pending_arbitration') THEN bk.status::text
  WHEN o.ends_at <= now() THEN 'expired'
  ELSE 'unresolved'
END)`;

export const SUMMARY_SQL = `(SELECT json_build_object(
    'total', count(*),
    'notProcessed', count(*) FILTER (WHERE x.st = 'not_processed'),
    'confirmed', count(*) FILTER (WHERE x.st = 'confirmed'),
    'requested', count(*) FILTER (WHERE x.st = 'requested'),
    'pendingArbitration', count(*) FILTER (WHERE x.st = 'pending_arbitration'),
    'unresolved', count(*) FILTER (WHERE x.st = 'unresolved'),
    'expired', count(*) FILTER (WHERE x.st = 'expired'))
   FROM (SELECT ${STATUS_SQL} AS st
           FROM booking_series_occurrences o LEFT JOIN bookings bk ON bk.id = o.booking_id
          WHERE o.series_id = s.id) x)`;

// ---------------------------------------------------------------------------
// Expansion
// ---------------------------------------------------------------------------
export interface ExpandedOccurrence {
  index: number;
  localDate: string;
  startsAt: Date;
  endsAt: Date;
  /** Local day of week (0 = Sunday) and minutes since local midnight of the start day. */
  dow: number;
  startMinute: number;
  endMinute: number;
}

/**
 * Weekly dates from the first slot up to `until` (inclusive), keeping the local wall-clock time
 * in `timezone` (correct across DST changes). Returns at most `limit + 1` rows so callers can
 * detect series that are too long.
 */
export async function expandWeekly(
  db: Queryable,
  input: { firstStartsAt: string; firstEndsAt: string; until: string; intervalWeeks: number; timezone: string; limit: number },
): Promise<ExpandedOccurrence[]> {
  return query<ExpandedOccurrence>(
    db,
    `WITH p AS (
       SELECT $1::timestamptz AS s, $2::timestamptz AS e, $3::text AS tz, $4::date AS until, $5::int AS iv
     ),
     g AS (
       SELECT n, p.tz, p.until,
              (p.s AT TIME ZONE p.tz) + make_interval(days => 7 * p.iv * n) AS ls,
              (p.e AT TIME ZONE p.tz) + make_interval(days => 7 * p.iv * n) AS le
         FROM p, generate_series(0, $6::int) AS n
     )
     SELECT n + 1 AS "index",
            to_char(ls, 'YYYY-MM-DD') AS "localDate",
            ls AT TIME ZONE tz AS "startsAt",
            le AT TIME ZONE tz AS "endsAt",
            extract(dow FROM ls)::int AS dow,
            (extract(hour FROM ls) * 60 + extract(minute FROM ls))::int AS "startMinute",
            ((le::date - ls::date) * 1440 + extract(hour FROM le) * 60 + extract(minute FROM le))::int AS "endMinute"
       FROM g
      WHERE ls::date <= until
      ORDER BY n`,
    [input.firstStartsAt, input.firstEndsAt, input.timezone, input.until, input.intervalWeeks, input.limit],
  );
}

// ---------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------
export interface NewSeries {
  apiClientId: string;
  seriesRef: string;
  definitionHash: string;
  requesterId: string;
  roomId: string;
  title: string;
  reason: string | null;
  bookingType: BookingType;
  headcount: number;
  requiredEquipment: string[];
  firstStartsAt: string;
  firstEndsAt: string;
  until: string;
  intervalWeeks: number;
  excludeDates: string[];
  skipped: SeriesSkippedDate[];
  departmentId: string | null;
  semesterId: string | null;
  sessionKind: SessionKind | null;
  course: Record<string, unknown>;
}

/** Inserts the series; returns null when the (client, seriesRef) pair already exists. */
export async function insertSeries(db: Queryable, s: NewSeries): Promise<string | null> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO booking_series (api_client_id, series_ref, definition_hash, requester_id, room_id, title, reason,
                                 booking_type, headcount, required_equipment, first_starts_at, first_ends_at,
                                 until_date, interval_weeks, exclude_dates, skipped, department_id, semester_id, session_kind, course)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::booking_type, $9, $10::text[], $11, $12, $13::date, $14, $15::date[], $16::jsonb,
             $17, $18, $19::session_kind, $20::jsonb)
     ON CONFLICT (api_client_id, series_ref) DO NOTHING
     RETURNING id`,
    [
      s.apiClientId, s.seriesRef, s.definitionHash, s.requesterId, s.roomId, s.title, s.reason, s.bookingType,
      s.headcount, s.requiredEquipment, s.firstStartsAt, s.firstEndsAt, s.until, s.intervalWeeks, s.excludeDates,
      JSON.stringify(s.skipped),
      s.departmentId,
      s.semesterId,
      s.sessionKind,
      JSON.stringify(s.course),
    ],
  );
  return row?.id ?? null;
}

export async function findSeriesRef(db: Queryable, apiClientId: string, seriesRef: string) {
  return queryOne<{ id: string; definitionHash: string }>(
    db,
    `SELECT id, definition_hash AS "definitionHash" FROM booking_series WHERE api_client_id = $1 AND series_ref = $2`,
    [apiClientId, seriesRef],
  );
}

export async function insertOccurrences(
  db: Queryable,
  seriesId: string,
  occurrences: { index: number; localDate: string; startsAt: Date; endsAt: Date; adjustment?: string | null }[],
): Promise<void> {
  if (!occurrences.length) return;
  await query(
    db,
    `INSERT INTO booking_series_occurrences (series_id, occurrence_index, local_date, starts_at, ends_at, adjustment)
     SELECT $1, t.i, t.d::date, t.s, t.e, t.a
       FROM unnest($2::int[], $3::text[], $4::timestamptz[], $5::timestamptz[], $6::text[]) AS t(i, d, s, e, a)`,
    [
      seriesId,
      occurrences.map((o) => o.index),
      occurrences.map((o) => o.localDate),
      occurrences.map((o) => o.startsAt),
      occurrences.map((o) => o.endsAt),
      occurrences.map((o) => o.adjustment ?? null),
    ],
  );
}

export interface SeriesRow {
  id: string;
  seriesRef: string;
  apiClientId: string;
  requesterId: string;
  client: { code: string; name: string };
  title: string;
  reason: string | null;
  bookingType: BookingType;
  headcount: number;
  requiredEquipment: string[];
  room: RoomSummary;
  roomType: RoomType;
  buildingId: string;
  firstStartsAt: Date;
  firstEndsAt: Date;
  until: string;
  intervalWeeks: number;
  excludeDates: string[];
  skipped: SeriesSkippedDate[];
  summary: SeriesSummary;
  department: { id: string; code: string; name: string } | null;
  semester: { id: string; code: string; label: string } | null;
  sessionKind: SessionKind | null;
  course: Record<string, unknown>;
  createdAt: Date;
}

const SERIES_SELECT = `
  SELECT s.id, s.series_ref AS "seriesRef", s.api_client_id AS "apiClientId", s.requester_id AS "requesterId",
         json_build_object('code', c.code, 'name', c.name) AS client,
         s.title, s.reason, s.booking_type AS "bookingType", s.headcount, s.required_equipment AS "requiredEquipment",
         ${roomSummaryJson('r', 'b')} AS room, r.type AS "roomType", r.building_id AS "buildingId",
         s.first_starts_at AS "firstStartsAt", s.first_ends_at AS "firstEndsAt",
         to_char(s.until_date, 'YYYY-MM-DD') AS until, s.interval_weeks AS "intervalWeeks",
         ARRAY(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(s.exclude_dates) AS d ORDER BY d) AS "excludeDates",
         s.skipped, ${SUMMARY_SQL} AS summary, s.created_at AS "createdAt",
         CASE WHEN dp.id IS NULL THEN NULL ELSE json_build_object('id', dp.id, 'code', dp.code, 'name', dp.name) END AS department,
         CASE WHEN sm.id IS NULL THEN NULL ELSE json_build_object('id', sm.id, 'code', sm.code, 'label', sm.label) END AS semester,
         s.session_kind AS "sessionKind", s.course
    FROM booking_series s
    JOIN api_clients c ON c.id = s.api_client_id
    JOIN rooms r ON r.id = s.room_id
    JOIN buildings b ON b.id = r.building_id
    LEFT JOIN departments dp ON dp.id = s.department_id
    LEFT JOIN semesters sm ON sm.id = s.semester_id`;

export async function findSeriesById(db: Queryable, id: string): Promise<SeriesRow | null> {
  return queryOne<SeriesRow>(db, `${SERIES_SELECT} WHERE s.id = $1`, [id]);
}

export async function listSeries(
  db: Queryable,
  filters: { apiClientId: string | null; seriesRef?: string; hasUnresolved?: boolean; page: number; pageSize: number },
): Promise<{ rows: SeriesRow[]; total: number }> {
  const p = new SqlParams();
  // Series created from the web UI (no API client) are not part of the R2/N1 integration.
  const conds: string[] = ['s.api_client_id IS NOT NULL'];
  if (filters.apiClientId) conds.push(`s.api_client_id = ${p.add(filters.apiClientId)}`);
  if (filters.seriesRef) conds.push(`s.series_ref = ${p.add(filters.seriesRef)}`);
  if (filters.hasUnresolved) {
    conds.push(`EXISTS (SELECT 1 FROM booking_series_occurrences o LEFT JOIN bookings bk ON bk.id = o.booking_id
                         WHERE o.series_id = s.id AND ${STATUS_SQL} = 'unresolved')`);
  }
  const where = whereClause(conds);
  const totalRow = await queryOne<{ count: string }>(db, `SELECT count(*) AS count FROM booking_series s ${where}`, [...p.values]);
  const limit = p.add(filters.pageSize);
  const offset = p.add((filters.page - 1) * filters.pageSize);
  const rows = await query<SeriesRow>(db, `${SERIES_SELECT} ${where} ORDER BY s.created_at DESC, s.id LIMIT ${limit} OFFSET ${offset}`, p.values);
  return { rows, total: Number(totalRow?.count ?? 0) };
}

// ---------------------------------------------------------------------------
// Occurrences
// ---------------------------------------------------------------------------
export interface OccurrenceRow {
  id: string;
  index: number;
  localDate: string;
  startsAt: Date;
  endsAt: Date;
  attempts: number;
  lastError: SeriesOccurrenceError | null;
  resolvedAt: Date | null;
  resolvedByCode: string | null;
  status: SeriesOccurrenceStatus;
  bookingId: string | null;
  bookingStatus: BookingStatus | null;
  bookingStartsAt: Date | null;
  bookingEndsAt: Date | null;
  bookingExternalRef: string | null;
  bookingRoom: RoomSummary | null;
  decisionNote: string | null;
  cancellationReason: string | null;
  arbitrationId: string | null;
  adjustment: string | null;
}

export const OCCURRENCE_SELECT = `
  SELECT o.id, o.occurrence_index AS "index", to_char(o.local_date, 'YYYY-MM-DD') AS "localDate",
         o.starts_at AS "startsAt", o.ends_at AS "endsAt", o.attempts, o.last_error AS "lastError",
         o.resolved_at AS "resolvedAt", rc.code AS "resolvedByCode", ${STATUS_SQL} AS status,
         bk.id AS "bookingId", bk.status AS "bookingStatus", bk.starts_at AS "bookingStartsAt", bk.ends_at AS "bookingEndsAt",
         bk.external_ref AS "bookingExternalRef", bk.decision_note AS "decisionNote",
         bk.cancellation_reason AS "cancellationReason",
         CASE WHEN bk.id IS NULL THEN NULL ELSE ${roomSummaryJson('br', 'bb')} END AS "bookingRoom",
         (SELECT a.id FROM arbitrations a WHERE a.incoming_booking_id = bk.id AND a.status = 'pending' LIMIT 1) AS "arbitrationId",
         o.adjustment
    FROM booking_series_occurrences o
    LEFT JOIN bookings bk ON bk.id = o.booking_id
    LEFT JOIN rooms br ON br.id = bk.room_id
    LEFT JOIN buildings bb ON bb.id = br.building_id
    LEFT JOIN api_clients rc ON rc.id = o.resolved_by_client_id`;

export async function findOccurrences(db: Queryable, seriesId: string, status?: SeriesOccurrenceStatus): Promise<OccurrenceRow[]> {
  return query<OccurrenceRow>(
    db,
    `${OCCURRENCE_SELECT} WHERE o.series_id = $1 AND ($2::text IS NULL OR ${STATUS_SQL} = $2) ORDER BY o.occurrence_index`,
    [seriesId, status ?? null],
  );
}

export async function findOccurrence(db: Queryable, seriesId: string, index: number): Promise<OccurrenceRow | null> {
  return queryOne<OccurrenceRow>(db, `${OCCURRENCE_SELECT} WHERE o.series_id = $1 AND o.occurrence_index = $2`, [seriesId, index]);
}

/**
 * Occurrences without outcome: never attempted, or claimed by a submission that did not finish
 * (claim older than 5 minutes, e.g. the API restarted mid-way).
 */
const CLAIMABLE_SQL = `booking_id IS NULL AND last_error IS NULL
  AND (attempts = 0 OR updated_at < now() - interval '5 minutes')`;

export async function findUnprocessed(db: Queryable, seriesId: string) {
  return query<{ id: string; index: number; startsAt: Date; endsAt: Date }>(
    db,
    `SELECT id, occurrence_index AS "index", starts_at AS "startsAt", ends_at AS "endsAt"
       FROM booking_series_occurrences
      WHERE series_id = $1 AND ${CLAIMABLE_SQL}
      ORDER BY occurrence_index`,
    [seriesId],
  );
}

/** Atomically claims an occurrence, so concurrent submissions book it only once. */
export async function claimOccurrence(db: Queryable, occurrenceId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE booking_series_occurrences SET attempts = attempts + 1 WHERE id = $1 AND ${CLAIMABLE_SQL}`,
    [occurrenceId],
  );
  return !!rowCount;
}

export async function incrementAttempts(db: Queryable, occurrenceId: string): Promise<number> {
  const row = await queryOne<{ attempts: number }>(
    db,
    `UPDATE booking_series_occurrences SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts`,
    [occurrenceId],
  );
  return row?.attempts ?? 0;
}

/** Locks the occurrence (inside the booking transaction) and returns the state of its current booking. */
export async function lockOccurrence(db: Queryable, occurrenceId: string) {
  return queryOne<{ bookingId: string | null; bookingStatus: BookingStatus | null }>(
    db,
    `SELECT o.booking_id AS "bookingId", bk.status AS "bookingStatus"
       FROM booking_series_occurrences o LEFT JOIN bookings bk ON bk.id = o.booking_id
      WHERE o.id = $1
        FOR UPDATE OF o`,
    [occurrenceId],
  );
}

export async function linkBooking(
  db: Queryable,
  occurrenceId: string,
  bookingId: string,
  resolver: { apiClientId: string } | null,
): Promise<void> {
  await query(
    db,
    `UPDATE booking_series_occurrences
        SET booking_id = $2, last_error = NULL,
            resolved_by_client_id = COALESCE($3, resolved_by_client_id),
            resolved_at = CASE WHEN $3::uuid IS NULL THEN resolved_at ELSE now() END
      WHERE id = $1`,
    [occurrenceId, bookingId, resolver?.apiClientId ?? null],
  );
}

export async function recordError(db: Queryable, occurrenceId: string, error: SeriesOccurrenceError): Promise<void> {
  await query(db, `UPDATE booking_series_occurrences SET last_error = $2::jsonb WHERE id = $1`, [
    occurrenceId,
    JSON.stringify(error),
  ]);
}
