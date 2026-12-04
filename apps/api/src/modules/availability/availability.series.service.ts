import { createHash } from 'node:crypto';
import {
  ERROR_CODES,
  SERIES_MAX_OCCURRENCES,
  type BookingSeries,
  type BookingSeriesCreateInput,
  type BookingSeriesCreateResult,
  type BookingSeriesListItem,
  type BookingSeriesListQuery,
  type BookingStatus,
  type EquipmentCode,
  type PaginationMeta,
  type SeriesConflictsResult,
  type SeriesOccurrence,
  type SeriesOccurrenceError,
  type SeriesOccurrenceResolveInput,
  type SeriesSkippedDate,
} from '@r13/shared';
import { pool, withTransaction, type Queryable } from '../../config/database';
import { env } from '../../config/env';
import { fromPg } from '../../middleware/error-handler';
import { AppError } from '../../shared/errors';
import type { RequestApiClient, RequestUser } from '../../shared/types';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import { logger } from '../../shared/utils/logger';
import { buildAlternatives } from '../bookings/bookings.alternatives';
import { createBooking } from '../bookings/bookings.service';
import { getRule } from '../priorities/priorities.service';
import { getRoomScope } from '../rooms/rooms.repository';
import { findAuthUserById } from '../users/users.repository';
import * as repo from './availability.series.repository';

/** Scope letting an API client (N1) read and resolve the series of every client. */
export const SERIES_RESOLVE_SCOPE = 'series:resolve';

const ACTIVE_STATUSES: ReadonlySet<BookingStatus> = new Set(['confirmed', 'requested', 'pending_arbitration']);
const iso = (d: Date | string) => new Date(d).toISOString();

function requireClient(client: RequestApiClient | undefined): RequestApiClient {
  if (!client) throw AppError.unauthenticated('Clé API requise');
  return client;
}

const canResolveAny = (client: RequestApiClient) => client.scopes.includes(SERIES_RESOLVE_SCOPE);

function assertCanAccess(client: RequestApiClient, series: repo.SeriesRow) {
  if (series.apiClientId !== client.id && !canResolveAny(client)) {
    throw AppError.forbidden('Cette série appartient à un autre module');
  }
}

/** Errors raised while booking one occurrence are recorded on the occurrence instead of failing the batch. */
export function toOccurrenceError(err: unknown): SeriesOccurrenceError {
  const appError = err instanceof AppError ? err : fromPg(err as Error);
  if (appError) return { code: appError.code, message: appError.message, ...(appError.details ? { details: appError.details } : {}) };
  logger.error({ err }, 'unexpected error while booking a series occurrence');
  return { code: ERROR_CODES.INTERNAL_ERROR, message: 'Erreur interne lors de la réservation de cette occurrence' };
}

// ---------------------------------------------------------------------------
// Projections
// ---------------------------------------------------------------------------
export function toOccurrence(row: repo.OccurrenceRow, seriesRoomId: string): SeriesOccurrence {
  const booking =
    row.bookingId && row.bookingStatus && row.bookingRoom && row.bookingStartsAt && row.bookingEndsAt
      ? {
          id: row.bookingId,
          status: row.bookingStatus,
          startsAt: iso(row.bookingStartsAt),
          endsAt: iso(row.bookingEndsAt),
          externalRef: row.bookingExternalRef,
          room: row.bookingRoom,
          arbitrationId: row.arbitrationId,
        }
      : null;
  let lastError: SeriesOccurrenceError | null = null;
  if (row.status === 'unresolved' || row.status === 'expired') {
    if (row.lastError) lastError = row.lastError;
    else if (row.bookingStatus === 'refused') lastError = { code: 'BOOKING_REFUSED', message: row.decisionNote ?? 'Réservation refusée' };
    else if (row.bookingStatus === 'cancelled') {
      lastError = { code: 'BOOKING_CANCELLED', message: row.cancellationReason ?? 'Réservation annulée' };
    }
  }
  return {
    index: row.index,
    localDate: row.localDate,
    startsAt: iso(row.startsAt),
    endsAt: iso(row.endsAt),
    status: row.status,
    booking,
    attempts: row.attempts,
    lastError,
    resolution: row.resolvedAt
      ? {
          clientCode: row.resolvedByCode,
          resolvedAt: iso(row.resolvedAt),
          relocated: !!booking && booking.room.id !== seriesRoomId,
          rescheduled: !!booking && booking.startsAt !== iso(row.startsAt),
        }
      : null,
  };
}

function toListItem(row: repo.SeriesRow): BookingSeriesListItem {
  return {
    id: row.id,
    seriesRef: row.seriesRef,
    client: row.client,
    title: row.title,
    reason: row.reason,
    bookingType: row.bookingType,
    headcount: row.headcount,
    requiredEquipment: row.requiredEquipment as EquipmentCode[],
    room: row.room,
    firstStartsAt: iso(row.firstStartsAt),
    firstEndsAt: iso(row.firstEndsAt),
    until: row.until,
    intervalWeeks: row.intervalWeeks,
    excludeDates: row.excludeDates,
    skipped: row.skipped,
    summary: row.summary,
    createdAt: iso(row.createdAt),
  };
}

async function loadSeries(id: string): Promise<BookingSeries> {
  const row = await repo.findSeriesById(pool, id);
  if (!row) throw AppError.notFound('Série');
  const occurrences = await repo.findOccurrences(pool, id);
  return { ...toListItem(row), occurrences: occurrences.map((o) => toOccurrence(o, row.room.id)) };
}

async function loadAccessibleSeries(client: RequestApiClient, id: string): Promise<repo.SeriesRow> {
  const row = await repo.findSeriesById(pool, id);
  if (!row) throw AppError.notFound('Série');
  assertCanAccess(client, row);
  return row;
}

// ---------------------------------------------------------------------------
// Submission (R2)
// ---------------------------------------------------------------------------
function definitionHash(input: BookingSeriesCreateInput): string {
  const canonical = {
    roomId: input.roomId,
    title: input.title,
    reason: input.reason,
    bookingType: input.bookingType,
    headcount: input.headcount,
    requiredEquipment: [...new Set(input.requiredEquipment)].sort(),
    firstStartsAt: iso(input.firstStartsAt),
    firstEndsAt: iso(input.firstEndsAt),
    until: input.until,
    intervalWeeks: input.intervalWeeks,
    excludeDates: [...new Set(input.excludeDates)].sort(),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/**
 * Expands a weekly series and books every occurrence through the regular booking engine.
 * Each occurrence is its own transaction: available ones are booked (or sent to arbitration),
 * the others are recorded as unresolved with the reason and alternatives (partial success).
 * Re-submitting the same definition under the same `seriesRef` is idempotent.
 */
export async function createSeries(
  user: RequestUser,
  apiClient: RequestApiClient | undefined,
  input: BookingSeriesCreateInput,
  ip: string | null,
): Promise<BookingSeriesCreateResult> {
  const client = requireClient(apiClient);
  if (client.allowedBookingTypes.length && !client.allowedBookingTypes.includes(input.bookingType)) {
    throw new AppError(403, ERROR_CODES.BOOKING_TYPE_NOT_ALLOWED, `Le client ${client.code} ne peut pas créer ce type de réservation`);
  }
  const hash = definitionHash(input);

  // Replays are answered before re-validating dates (earlier occurrences may be in the past by now).
  const existing = await repo.findSeriesRef(pool, client.id, input.seriesRef);
  if (existing) return finishSubmission(user, client, existing, hash, ip);

  const room = await getRoomScope(pool, input.roomId);
  if (!room) throw AppError.notFound('Salle');
  const rule = await getRule(pool, input.bookingType);
  if (!rule.allowedRoles.includes(user.role)) {
    throw new AppError(403, ERROR_CODES.BOOKING_TYPE_NOT_ALLOWED, `Ce compte ne peut pas réserver le type « ${rule.label} »`);
  }
  const durationMin = Math.round((new Date(input.firstEndsAt).getTime() - new Date(input.firstStartsAt).getTime()) / 60000);
  if (durationMin > rule.maxDurationMinutes) {
    throw AppError.unprocessable(ERROR_CODES.DURATION_EXCEEDED, `Durée maximale pour « ${rule.label} » : ${rule.maxDurationMinutes} min`, {
      maxDurationMinutes: rule.maxDurationMinutes,
    });
  }

  const expanded = await repo.expandWeekly(pool, {
    firstStartsAt: input.firstStartsAt,
    firstEndsAt: input.firstEndsAt,
    until: input.until,
    intervalWeeks: input.intervalWeeks,
    timezone: env.APP_TIMEZONE,
    limit: SERIES_MAX_OCCURRENCES,
  });
  if (!expanded.length) {
    throw AppError.badRequest('La date de fin de série précède la première occurrence', [
      { path: 'until', message: 'Doit être postérieure ou égale à la date de la première occurrence' },
    ]);
  }
  if (expanded.length > SERIES_MAX_OCCURRENCES) {
    throw AppError.unprocessable(ERROR_CODES.SERIES_TOO_LONG, `Une série compte au plus ${SERIES_MAX_OCCURRENCES} dates`, {
      maxOccurrences: SERIES_MAX_OCCURRENCES,
    });
  }
  const first = expanded[0];
  if (
    env.CLOSED_WEEKDAYS.includes(first.dow) ||
    first.startMinute < env.OPENING_HOUR * 60 ||
    first.endMinute > env.CLOSING_HOUR * 60
  ) {
    throw AppError.unprocessable(
      ERROR_CODES.OUTSIDE_OPENING_HOURS,
      `Le créneau doit se situer un jour ouvré entre ${env.OPENING_HOUR} h et ${env.CLOSING_HOUR} h (${env.APP_TIMEZONE})`,
      { openingHour: env.OPENING_HOUR, closingHour: env.CLOSING_HOUR, closedWeekdays: env.CLOSED_WEEKDAYS, timezone: env.APP_TIMEZONE },
    );
  }

  const excluded = new Set(input.excludeDates);
  const now = Date.now();
  const skipped: SeriesSkippedDate[] = [];
  const toBook = expanded.filter((o) => {
    if (excluded.has(o.localDate)) skipped.push({ localDate: o.localDate, reason: 'EXCLUDED' });
    else if (o.startsAt.getTime() <= now) skipped.push({ localDate: o.localDate, reason: 'PAST' });
    else return true;
    return false;
  });
  if (!toBook.length) {
    throw AppError.badRequest('Aucune occurrence à réserver : toutes les dates sont passées ou exclues', { skipped });
  }

  const insertedId = await withTransaction(async (tx) => {
    const db = tx.client;
    const id = await repo.insertSeries(db, {
      apiClientId: client.id,
      seriesRef: input.seriesRef,
      definitionHash: hash,
      requesterId: user.id,
      roomId: room.id,
      title: input.title,
      reason: input.reason || null,
      bookingType: input.bookingType,
      headcount: input.headcount,
      requiredEquipment: input.requiredEquipment,
      firstStartsAt: input.firstStartsAt,
      firstEndsAt: input.firstEndsAt,
      until: input.until,
      intervalWeeks: input.intervalWeeks,
      excludeDates: [...excluded],
      skipped,
    });
    if (!id) return null; // concurrent submission of the same seriesRef won the race
    await repo.insertOccurrences(db, id, toBook);
    await writeAudit(db, {
      actorId: user.id,
      actorLabel: client.code,
      action: 'booking_series.created',
      entityType: 'booking_series',
      entityId: id,
      details: { seriesRef: input.seriesRef, roomId: room.id, occurrences: toBook.length, skipped: skipped.length },
      ipAddress: ip,
    });
    return id;
  });

  if (!insertedId) {
    const raced = await repo.findSeriesRef(pool, client.id, input.seriesRef);
    if (!raced) throw AppError.conflict('Série en cours de création, réessayez');
    return finishSubmission(user, client, raced, hash, ip);
  }
  await processPending(user, client, insertedId, input.seriesRef, ip);
  return { ...(await loadSeries(insertedId)), replayed: false };
}

async function finishSubmission(
  user: RequestUser,
  client: RequestApiClient,
  existing: { id: string; definitionHash: string },
  hash: string,
  ip: string | null,
): Promise<BookingSeriesCreateResult> {
  if (existing.definitionHash !== hash) {
    throw AppError.conflict('Cette référence de série est déjà utilisée avec une autre définition', { seriesId: existing.id });
  }
  const series = await repo.findSeriesById(pool, existing.id);
  if (!series) throw AppError.notFound('Série');
  // Occurrences left unprocessed by an interrupted submission are booked now.
  await processPending(user, client, existing.id, series.seriesRef, ip);
  return { ...(await loadSeries(existing.id)), replayed: true };
}

/** Locks the occurrence in the booking transaction: a concurrent booking of the same occurrence rolls back. */
async function assertStillUnbooked(db: Queryable, occurrenceId: string, index: number) {
  const state = await repo.lockOccurrence(db, occurrenceId);
  if (state?.bookingStatus && ACTIVE_STATUSES.has(state.bookingStatus)) {
    throw AppError.conflict(`L'occurrence ${index} vient d'être réservée par une autre demande`);
  }
}

/** Books every never-attempted occurrence, one transaction each (claiming prevents double processing). */
async function processPending(user: RequestUser, client: RequestApiClient, seriesId: string, seriesRef: string, ip: string | null) {
  const series = await repo.findSeriesById(pool, seriesId);
  if (!series) return;
  for (const occurrence of await repo.findUnprocessed(pool, seriesId)) {
    if (!(await repo.claimOccurrence(pool, occurrence.id))) continue;
    try {
      const result = await createBooking(
        user,
        {
          roomId: series.room.id,
          title: series.title,
          reason: series.reason ?? '',
          bookingType: series.bookingType,
          headcount: series.headcount,
          requiredEquipment: series.requiredEquipment as EquipmentCode[],
          startsAt: iso(occurrence.startsAt),
          endsAt: iso(occurrence.endsAt),
          externalRef: `${seriesRef}#${occurrence.index}`,
        },
        {
          source: 'api',
          apiClient: client,
          ip,
          beforeCommit: async (tx, created) => {
            await assertStillUnbooked(tx.client, occurrence.id, occurrence.index);
            await repo.linkBooking(tx.client, occurrence.id, created.id, null);
          },
        },
      );
      // The client had already booked this occurrence through /external/bookings with the same reference.
      if (result.warnings.includes('IDEMPOTENT_REPLAY')) {
        await repo.linkBooking(pool, occurrence.id, result.booking.id, null).catch((err: unknown) => {
          throw AppError.conflict(`La réservation ${result.booking.id} est déjà liée à une autre occurrence`, { cause: String(err) });
        });
      }
    } catch (err) {
      await repo.recordError(pool, occurrence.id, toOccurrenceError(err));
    }
  }
}

// ---------------------------------------------------------------------------
// Queries (R2 owner, N1 resolver)
// ---------------------------------------------------------------------------
export async function listSeries(
  apiClient: RequestApiClient | undefined,
  q: BookingSeriesListQuery,
): Promise<{ rows: BookingSeriesListItem[]; meta: PaginationMeta }> {
  const client = requireClient(apiClient);
  const { rows, total } = await repo.listSeries(pool, {
    apiClientId: canResolveAny(client) ? null : client.id,
    seriesRef: q.seriesRef,
    hasUnresolved: q.hasUnresolved,
    page: q.page,
    pageSize: q.pageSize,
  });
  return { rows: rows.map(toListItem), meta: paginationMeta(q.page, q.pageSize, total) };
}

export async function getSeries(apiClient: RequestApiClient | undefined, id: string): Promise<BookingSeries> {
  await loadAccessibleSeries(requireClient(apiClient), id);
  return loadSeries(id);
}

/** Upcoming occurrences without an active booking, each with fresh alternatives (other rooms, other slots). */
export async function getConflicts(apiClient: RequestApiClient | undefined, id: string, limit: number): Promise<SeriesConflictsResult> {
  const series = await loadAccessibleSeries(requireClient(apiClient), id);
  const occurrences = await repo.findOccurrences(pool, id, 'unresolved');
  const conflicts = [];
  for (const row of occurrences) {
    const alternatives = await buildAlternatives(
      pool,
      {
        roomId: series.room.id,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        headcount: series.headcount,
        requiredEquipment: series.requiredEquipment,
        roomType: series.roomType,
        buildingId: series.buildingId,
      },
      { rooms: limit, slots: 3 },
    );
    conflicts.push({ ...toOccurrence(row, series.room.id), alternatives });
  }
  return { seriesId: series.id, seriesRef: series.seriesRef, count: conflicts.length, conflicts };
}

// ---------------------------------------------------------------------------
// Resolution (N1)
// ---------------------------------------------------------------------------
/**
 * Books an unresolved occurrence in another room and/or slot. The booking belongs to the series
 * owner's account (same requester as the rest of the series) and records the resolving client.
 * The occurrence row is locked inside the booking transaction, so two concurrent resolutions
 * can never both succeed.
 */
export async function resolveOccurrence(
  caller: RequestUser,
  apiClient: RequestApiClient | undefined,
  seriesId: string,
  index: number,
  input: SeriesOccurrenceResolveInput,
  ip: string | null,
): Promise<SeriesOccurrence> {
  const client = requireClient(apiClient);
  const series = await loadAccessibleSeries(client, seriesId);
  const occurrence = await repo.findOccurrence(pool, seriesId, index);
  if (!occurrence) throw AppError.notFound('Occurrence');
  if (occurrence.status === 'not_processed') throw AppError.conflict(`L'occurrence ${index} est en cours de traitement, réessayez`);
  if (occurrence.bookingStatus && ACTIVE_STATUSES.has(occurrence.bookingStatus)) {
    throw AppError.conflict(`L'occurrence ${index} est déjà réservée (${occurrence.bookingStatus})`, {
      booking: toOccurrence(occurrence, series.room.id).booking,
    });
  }

  const owner = await findAuthUserById(pool, series.requesterId);
  if (!owner || !owner.isActive) throw AppError.conflict('Le compte de service propriétaire de la série est inactif');
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { isActive, ...ownerUser } = owner;

  const startsAt = input.startsAt ?? iso(occurrence.startsAt);
  const endsAt = input.endsAt ?? iso(occurrence.endsAt);
  const attempts = await repo.incrementAttempts(pool, occurrence.id);
  try {
    await createBooking(
      ownerUser,
      {
        roomId: input.roomId,
        title: series.title,
        reason: series.reason ?? '',
        bookingType: series.bookingType,
        headcount: series.headcount,
        requiredEquipment: series.requiredEquipment as EquipmentCode[],
        startsAt,
        endsAt,
        externalRef: `${series.seriesRef}#${index}.r${attempts}`,
      },
      {
        source: 'api',
        apiClient: client,
        ip,
        beforeCommit: async (tx, created) => {
          await assertStillUnbooked(tx.client, occurrence.id, index);
          await repo.linkBooking(tx.client, occurrence.id, created.id, { apiClientId: client.id });
          await writeAudit(tx.client, {
            actorId: caller.id,
            actorLabel: client.code,
            action: 'booking_series.occurrence_resolved',
            entityType: 'booking_series',
            entityId: series.id,
            details: {
              seriesRef: series.seriesRef,
              index,
              bookingId: created.id,
              outcome: created.outcome,
              roomId: input.roomId,
              startsAt,
              endsAt,
              note: input.note ?? null,
            },
            ipAddress: ip,
          });
        },
      },
    );
  } catch (err) {
    await repo.recordError(pool, occurrence.id, toOccurrenceError(err));
    throw err;
  }
  const updated = await repo.findOccurrence(pool, seriesId, index);
  if (!updated) throw AppError.notFound('Occurrence');
  return toOccurrence(updated, series.room.id);
}
