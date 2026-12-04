import type { BookingCheckin, BookingStatus, BookingType, RoomSummary } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import { roomSummaryJson } from '../rooms/rooms.repository';

export interface TokenRow {
  id: string;
  bookingId: string | null;
  seriesId: string | null;
  issuedAt: Date;
  revokedAt: Date | null;
}

const TOKEN_COLUMNS = `id, booking_id AS "bookingId", series_id AS "seriesId", issued_at AS "issuedAt", revoked_at AS "revokedAt"`;

export async function findToken(db: Queryable, id: string): Promise<TokenRow | null> {
  return queryOne<TokenRow>(db, `SELECT ${TOKEN_COLUMNS} FROM booking_qr_tokens WHERE id = $1`, [id]);
}

export async function findActiveToken(db: Queryable, target: { bookingId?: string; seriesId?: string }): Promise<TokenRow | null> {
  return target.bookingId
    ? queryOne<TokenRow>(db, `SELECT ${TOKEN_COLUMNS} FROM booking_qr_tokens WHERE booking_id = $1 AND revoked_at IS NULL`, [target.bookingId])
    : queryOne<TokenRow>(db, `SELECT ${TOKEN_COLUMNS} FROM booking_qr_tokens WHERE series_id = $1 AND revoked_at IS NULL`, [target.seriesId]);
}

/** Issues a token unless an active one exists (partial unique indexes make this race-safe). */
export async function issueToken(db: Queryable, target: { bookingId?: string; seriesId?: string }, issuedById: string): Promise<TokenRow> {
  await query(
    db,
    `INSERT INTO booking_qr_tokens (booking_id, series_id, issued_by_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [target.bookingId ?? null, target.seriesId ?? null, issuedById],
  );
  const row = await findActiveToken(db, target);
  if (!row) throw new Error('QR token could not be issued');
  return row;
}

export async function revokeActiveToken(db: Queryable, target: { bookingId?: string; seriesId?: string }, userId: string, reason: string | null) {
  await query(
    db,
    `UPDATE booking_qr_tokens SET revoked_at = now(), revoked_by_id = $3, revoke_reason = $4
      WHERE revoked_at IS NULL AND (booking_id = $1 OR series_id = $2)`,
    [target.bookingId ?? null, target.seriesId ?? null, userId, reason],
  );
}

export interface CheckinBookingRow {
  id: string;
  title: string;
  bookingType: BookingType;
  status: BookingStatus;
  startsAt: Date;
  endsAt: Date;
  requesterId: string;
  room: RoomSummary;
  roomId: string;
}

const BOOKING_SELECT = `
  SELECT bk.id, bk.title, bk.booking_type AS "bookingType", bk.status, bk.starts_at AS "startsAt", bk.ends_at AS "endsAt",
         bk.requester_id AS "requesterId", ${roomSummaryJson('r', 'b')} AS room, r.id AS "roomId"
    FROM bookings bk JOIN rooms r ON r.id = bk.room_id JOIN buildings b ON b.id = r.building_id`;

export async function findCheckinBooking(db: Queryable, bookingId: string, lock = false): Promise<CheckinBookingRow | null> {
  return queryOne<CheckinBookingRow>(db, `${BOOKING_SELECT} WHERE bk.id = $1 ${lock ? 'FOR UPDATE OF bk' : ''}`, [bookingId]);
}

/**
 * For a series token: the confirmed occurrence whose check-in window contains `now`,
 * otherwise the next upcoming one (so the scanner can tell when to come back).
 */
export async function findSeriesOccurrenceBooking(db: Queryable, seriesId: string, opensBeforeMinutes: number) {
  const current = await queryOne<CheckinBookingRow>(
    db,
    `${BOOKING_SELECT}
      JOIN booking_series_occurrences o ON o.booking_id = bk.id
     WHERE o.series_id = $1 AND bk.status = 'confirmed'
       AND bk.ends_at > now() AND bk.starts_at - make_interval(mins => $2) <= now()
     ORDER BY bk.starts_at LIMIT 1`,
    [seriesId, opensBeforeMinutes],
  );
  if (current) return { current, next: null };
  const next = await queryOne<CheckinBookingRow>(
    db,
    `${BOOKING_SELECT}
      JOIN booking_series_occurrences o ON o.booking_id = bk.id
     WHERE o.series_id = $1 AND bk.status = 'confirmed' AND bk.starts_at > now()
     ORDER BY bk.starts_at LIMIT 1`,
    [seriesId],
  );
  return { current: null, next };
}

export async function findSeriesHeader(db: Queryable, seriesId: string) {
  return queryOne<{ id: string; title: string; requesterId: string; roomId: string; room: RoomSummary }>(
    db,
    `SELECT s.id, s.title, s.requester_id AS "requesterId", s.room_id AS "roomId", ${roomSummaryJson('r', 'b')} AS room
       FROM booking_series s JOIN rooms r ON r.id = s.room_id JOIN buildings b ON b.id = r.building_id
      WHERE s.id = $1 AND s.source = 'web'`,
    [seriesId],
  );
}

export async function findSeriesOfBooking(db: Queryable, bookingId: string) {
  return queryOne<{ id: string; title: string }>(
    db,
    `SELECT s.id, s.title FROM booking_series_occurrences o JOIN booking_series s ON s.id = o.series_id
      WHERE o.booking_id = $1 AND s.source = 'web'`,
    [bookingId],
  );
}

export async function findCheckin(db: Queryable, bookingId: string): Promise<BookingCheckin | null> {
  const row = await queryOne<{ checkedInAt: Date; method: 'qr' | 'manual'; firstName: string | null; lastName: string | null }>(
    db,
    `SELECT c.checked_in_at AS "checkedInAt", c.method, u.first_name AS "firstName", u.last_name AS "lastName"
       FROM booking_checkins c LEFT JOIN users u ON u.id = c.checked_in_by_id
      WHERE c.booking_id = $1`,
    [bookingId],
  );
  if (!row) return null;
  return {
    checkedInAt: row.checkedInAt.toISOString(),
    method: row.method,
    checkedInBy: row.firstName ? { firstName: row.firstName, lastName: row.lastName ?? '' } : null,
  };
}

/** Returns false when the booking was already checked in (unique constraint). */
export async function insertCheckin(
  db: Queryable,
  input: { bookingId: string; tokenId: string | null; userId: string; method: 'qr' | 'manual' },
): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO booking_checkins (booking_id, token_id, checked_in_by_id, method) VALUES ($1, $2, $3, $4)
     ON CONFLICT (booking_id) DO NOTHING RETURNING id`,
    [input.bookingId, input.tokenId, input.userId, input.method],
  );
  return !!row;
}
