import {
  CHECKIN_OPENS_BEFORE_MINUTES,
  ERROR_CODES,
  type BookingConfirmation,
  type CheckinRefusalReason,
  type CheckinVerification,
  type QrConfirmation,
  type SeriesQrConfirmation,
} from '@r13/shared';
import { pool, withTransaction, type Queryable } from '../../config/database';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { canValidateBooking } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { getBooking } from '../bookings/bookings.service';
import { assignmentAt, getRoomScope } from '../rooms/rooms.repository';
import { env } from '../../config/env';
import * as repo from './checkin.repository';
import { decodeToken, encodeToken } from './qr-token';

const iso = (d: Date) => d.toISOString();
const opensAt = (startsAt: Date) => new Date(startsAt.getTime() - CHECKIN_OPENS_BEFORE_MINUTES * 60_000);

const REASON_MESSAGES: Record<CheckinRefusalReason, string> = {
  TOKEN_INVALID: 'QR code invalide ou falsifié.',
  TOKEN_REVOKED: 'Ce QR code a été révoqué. Demandez la confirmation à jour.',
  BOOKING_NOT_CONFIRMED: "La réservation n'est pas (ou plus) confirmée.",
  TOO_EARLY: `L'enregistrement ouvre ${CHECKIN_OPENS_BEFORE_MINUTES} minutes avant le début.`,
  ENDED: 'La séance est terminée.',
  ALREADY_CHECKED_IN: 'La présence a déjà été enregistrée pour cette séance.',
  NO_CURRENT_OCCURRENCE: 'Aucune séance de la série ne se déroule en ce moment.',
};

function toQr(token: repo.TokenRow): QrConfirmation {
  const value = encodeToken(token.id);
  return { tokenId: token.id, token: value, issuedAt: iso(token.issuedAt), checkInPath: `/check-in/${encodeURIComponent(value)}` };
}

/** Manual check-in / QR management by the validator of the room (RG-03, at the time of the booking when known). */
async function roomRights(user: RequestUser, roomId: string, at?: { startsAt: Date | string; endsAt: Date | string }) {
  const room = await getRoomScope(pool, roomId);
  if (!room) throw AppError.notFound('Salle');
  const now = new Date();
  const assigned = await assignmentAt(pool, room.id, at?.startsAt ?? now, at?.endsAt ?? new Date(now.getTime() + 60_000), env.APP_TIMEZONE);
  return canValidateBooking(user, room, assigned.departmentId);
}

/** Booking window check shared by verification and check-in. */
function windowReason(b: repo.CheckinBookingRow, now = Date.now()): CheckinRefusalReason | null {
  if (b.status !== 'confirmed') return 'BOOKING_NOT_CONFIRMED';
  if (now < opensAt(b.startsAt).getTime()) return 'TOO_EARLY';
  if (now >= b.endsAt.getTime()) return 'ENDED';
  return null;
}

// ---------------------------------------------------------------------------
// Confirmation pages
// ---------------------------------------------------------------------------
export async function getBookingConfirmation(user: RequestUser, bookingId: string): Promise<BookingConfirmation> {
  const booking = await getBooking(user, bookingId); // existing visibility rules
  const isOwner = booking.requester.id === user.id;
  const manager = await roomRights(user, booking.room.id);
  const series = await repo.findSeriesOfBooking(pool, bookingId);
  const checkin = await repo.findCheckin(pool, bookingId);
  const ended = new Date(booking.endsAt).getTime() <= Date.now();

  let qr: QrConfirmation | null = null;
  let qrUnavailableReason: string | null = null;
  if (!isOwner && !manager) qrUnavailableReason = 'Seuls le demandeur et les gestionnaires de la salle voient le QR code.';
  else if (booking.status !== 'confirmed') {
    qrUnavailableReason =
      booking.status === 'requested'
        ? 'Le QR code sera disponible dès la validation de la demande.'
        : booking.status === 'pending_arbitration'
          ? "Le QR code sera disponible après la décision d'arbitrage."
          : 'Réservation annulée ou refusée : aucun QR code valide.';
  } else if (ended) qrUnavailableReason = 'Séance terminée.';
  else qr = toQr(await repo.issueToken(pool, { bookingId }, user.id));

  const nowOk = booking.status === 'confirmed' && !ended && Date.now() >= opensAt(new Date(booking.startsAt)).getTime();
  return {
    booking,
    series,
    qr,
    qrUnavailableReason,
    checkin,
    canRevoke: !!qr && (isOwner || manager),
    canCheckIn: manager && !checkin && nowOk,
  };
}

export async function revokeBookingQr(user: RequestUser, bookingId: string, reason: string | undefined, ip: string | null) {
  const booking = await getBooking(user, bookingId);
  const manager = await roomRights(user, booking.room.id);
  if (booking.requester.id !== user.id && !manager) throw AppError.forbidden();
  await withTransaction(async (tx) => {
    await repo.revokeActiveToken(tx.client, { bookingId }, user.id, reason ?? null);
    await writeAudit(tx.client, { actorId: user.id, action: 'booking.qr_revoked', entityType: 'booking', entityId: bookingId, details: { reason: reason ?? null }, ipAddress: ip });
  });
  // A fresh token is issued on the next read (if the booking is still confirmed).
  return getBookingConfirmation(user, bookingId);
}

async function seriesAccess(user: RequestUser, seriesId: string) {
  const series = await repo.findSeriesHeader(pool, seriesId);
  if (!series) throw AppError.notFound('Série');
  const manager = await roomRights(user, series.roomId);
  if (series.requesterId !== user.id && !manager) throw AppError.forbidden('Cette série ne vous concerne pas');
  return series;
}

export async function getSeriesQr(user: RequestUser, seriesId: string): Promise<SeriesQrConfirmation> {
  const series = await seriesAccess(user, seriesId);
  const { rows } = await pool.query(
    `SELECT 1 FROM booking_series_occurrences o JOIN bookings bk ON bk.id = o.booking_id
      WHERE o.series_id = $1 AND bk.status = 'confirmed' AND bk.ends_at > now() LIMIT 1`,
    [seriesId],
  );
  const header = { id: series.id, title: series.title, room: series.room };
  if (!rows.length) {
    return { series: header, qr: null, qrUnavailableReason: 'Aucune séance confirmée à venir dans cette série.', canRevoke: false };
  }
  return { series: header, qr: toQr(await repo.issueToken(pool, { seriesId }, user.id)), qrUnavailableReason: null, canRevoke: true };
}

export async function revokeSeriesQr(user: RequestUser, seriesId: string, reason: string | undefined, ip: string | null) {
  await seriesAccess(user, seriesId);
  await withTransaction(async (tx) => {
    await repo.revokeActiveToken(tx.client, { seriesId }, user.id, reason ?? null);
    await writeAudit(tx.client, { actorId: user.id, action: 'booking_series.qr_revoked', entityType: 'booking_series', entityId: seriesId, details: { reason: reason ?? null }, ipAddress: ip });
  });
  return getSeriesQr(user, seriesId);
}

// ---------------------------------------------------------------------------
// Scan & check-in
// ---------------------------------------------------------------------------
interface Resolved {
  verification: CheckinVerification;
  tokenId: string | null;
  booking: repo.CheckinBookingRow | null;
}

const refusal = (reason: CheckinRefusalReason, partial: Partial<CheckinVerification> = {}): CheckinVerification => ({
  valid: false,
  reason,
  message: REASON_MESSAGES[reason],
  scope: null,
  booking: null,
  series: null,
  window: null,
  checkin: null,
  canCheckIn: false,
  ...partial,
});

async function resolveToken(db: Queryable, user: RequestUser, token: string, lock: boolean): Promise<Resolved> {
  const tokenId = decodeToken(token);
  const row = tokenId ? await repo.findToken(db, tokenId) : null;
  if (!row) return { verification: refusal('TOKEN_INVALID'), tokenId: null, booking: null };

  const scope = row.bookingId ? 'booking' : 'series';
  let booking: repo.CheckinBookingRow | null = null;
  let series: CheckinVerification['series'] = null;
  if (row.bookingId) booking = await repo.findCheckinBooking(db, row.bookingId, lock);
  else if (row.seriesId) {
    const header = await repo.findSeriesHeader(db, row.seriesId);
    series = header ? { id: header.id, title: header.title } : null;
    const { current, next } = await repo.findSeriesOccurrenceBooking(db, row.seriesId, CHECKIN_OPENS_BEFORE_MINUTES);
    booking = current ? await repo.findCheckinBooking(db, current.id, lock) : null;
    if (!booking) {
      const window = next ? { opensAt: iso(opensAt(next.startsAt)), closesAt: iso(next.endsAt) } : null;
      const nextBooking = next
        ? { id: next.id, title: next.title, bookingType: next.bookingType, status: next.status, startsAt: iso(next.startsAt), endsAt: iso(next.endsAt), room: next.room }
        : null;
      return {
        verification: refusal(row.revokedAt ? 'TOKEN_REVOKED' : 'NO_CURRENT_OCCURRENCE', { scope, series, booking: nextBooking, window }),
        tokenId: row.id,
        booking: null,
      };
    }
  }
  if (!booking) return { verification: refusal('TOKEN_INVALID', { scope, series }), tokenId: row.id, booking: null };

  const checkin = await repo.findCheckin(db, booking.id);
  const base = {
    scope,
    series,
    booking: {
      id: booking.id,
      title: booking.title,
      bookingType: booking.bookingType,
      status: booking.status,
      startsAt: iso(booking.startsAt),
      endsAt: iso(booking.endsAt),
      room: booking.room,
    },
    window: { opensAt: iso(opensAt(booking.startsAt)), closesAt: iso(booking.endsAt) },
    checkin,
  } satisfies Partial<CheckinVerification>;

  const reason: CheckinRefusalReason | null = row.revokedAt ? 'TOKEN_REVOKED' : windowReason(booking) ?? (checkin ? 'ALREADY_CHECKED_IN' : null);
  if (reason) return { verification: refusal(reason, base), tokenId: row.id, booking };

  const allowed = booking.requesterId === user.id || (await roomRights(user, booking.roomId));
  return {
    verification: { valid: true, reason: null, message: null, canCheckIn: allowed, ...base },
    tokenId: row.id,
    booking,
  };
}

/** Read-only: what the QR code refers to (no requester identity is returned). */
export async function verifyToken(user: RequestUser, token: string): Promise<CheckinVerification> {
  return (await resolveToken(pool, user, token, false)).verification;
}

/** Records the attendance once per booking, in a transaction holding the booking row lock. */
export async function checkInWithToken(user: RequestUser, token: string, ip: string | null): Promise<CheckinVerification> {
  const bookingId = await withTransaction(async (tx) => {
    const { verification, tokenId, booking } = await resolveToken(tx.client, user, token, true);
    if (!verification.valid || !booking) {
      const status = verification.reason === 'TOKEN_INVALID' ? 404 : 409;
      const code = verification.reason === 'ALREADY_CHECKED_IN' ? ERROR_CODES.ALREADY_CHECKED_IN : verification.reason === 'TOKEN_INVALID' ? ERROR_CODES.QR_TOKEN_INVALID : ERROR_CODES.CHECKIN_REFUSED;
      throw new AppError(status, code, verification.message ?? 'Enregistrement refusé', { reason: verification.reason });
    }
    if (!verification.canCheckIn) throw AppError.forbidden('Seuls le demandeur et les gestionnaires de la salle peuvent enregistrer la présence');
    const inserted = await repo.insertCheckin(tx.client, { bookingId: booking.id, tokenId, userId: user.id, method: 'qr' });
    if (!inserted) throw new AppError(409, ERROR_CODES.ALREADY_CHECKED_IN, REASON_MESSAGES.ALREADY_CHECKED_IN);
    await writeAudit(tx.client, { actorId: user.id, action: 'booking.checked_in', entityType: 'booking', entityId: booking.id, details: { method: 'qr', tokenId }, ipAddress: ip });
    return booking.id;
  });
  void bookingId;
  return verifyToken(user, token);
}

/** Manual attendance by a room manager (no QR at hand), same lifecycle rules. */
export async function manualCheckIn(user: RequestUser, bookingId: string, ip: string | null): Promise<BookingConfirmation> {
  await withTransaction(async (tx) => {
    const booking = await repo.findCheckinBooking(tx.client, bookingId, true);
    if (!booking) throw AppError.notFound('Réservation');
    if (!(await roomRights(user, booking.roomId))) throw AppError.forbidden('Réservé aux gestionnaires de la salle');
    const reason = windowReason(booking);
    if (reason) throw new AppError(409, ERROR_CODES.CHECKIN_REFUSED, REASON_MESSAGES[reason], { reason });
    if (!(await repo.insertCheckin(tx.client, { bookingId, tokenId: null, userId: user.id, method: 'manual' }))) {
      throw new AppError(409, ERROR_CODES.ALREADY_CHECKED_IN, REASON_MESSAGES.ALREADY_CHECKED_IN);
    }
    await writeAudit(tx.client, { actorId: user.id, action: 'booking.checked_in', entityType: 'booking', entityId: bookingId, details: { method: 'manual' }, ipAddress: ip });
  });
  return getBookingConfirmation(user, bookingId);
}
