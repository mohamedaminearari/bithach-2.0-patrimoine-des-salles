import { createHash } from 'node:crypto';
import {
  ERROR_CODES,
  SERIES_MAX_OCCURRENCES,
  type BookingAlternative,
  type BookingConflictSummary,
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
  type SeriesSubmissionResult,
  type Semester,
  type WorkflowStep,
} from '@r13/shared';
import { pool, withTransaction, type Queryable } from '../../config/database';
import { env } from '../../config/env';
import { fromPg } from '../../middleware/error-handler';
import { AppError } from '../../shared/errors';
import type { RequestApiClient, RequestUser } from '../../shared/types';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import { logger } from '../../shared/utils/logger';
import { hhmm, localParts, zonedInstant } from '../../shared/utils/time';
import { buildAlternatives } from '../bookings/bookings.alternatives';
import { createBooking, resolveEdtDepartment } from '../bookings/bookings.service';
import { ruleError } from '../bookings/bookings.rules';
import { getRule } from '../priorities/priorities.service';
import { getRoomScope } from '../rooms/rooms.repository';
import { findAuthUserById } from '../users/users.repository';
import {
  dayInfo,
  describeHours,
  loadOpeningHours,
  loadPeriods,
  openIntervalFor,
  ramadanAdjustment,
  semesterByCode,
  semesterForDate,
} from '../university/university.service';
import * as repo from './availability.series.repository';

/**
 * W4 — weekly semester series sent by R2 (EDT).
 *
 * 1. R2 sends a weekly course series for a semester in a room assigned to the department;
 * 2. R13 books every free occurrence (one transaction per occurrence through the regular booking
 *    engine: RG-02/04/05/06/07/08/14), skips holidays and vacations, follows the department's
 *    Ramadan timetable, and returns the conflicting occurrences with the rule in cause and
 *    alternatives — the free occurrences are never rolled back because of a conflict;
 * 3. the department head resolves each remaining conflict **in R2**, which resubmits the corrected
 *    occurrence(s) with `POST …/occurrences/:index/resolve` (another room and/or slot).
 *
 * Priority (RG-08 / W4 « priorité maximale »): regular courses have the highest rank outside exam
 * periods, so an occurrence colliding with a lower-priority booking (meeting, defense…) opens an
 * arbitration instead of failing; during exam periods exams outrank courses (RG-08), so such an
 * occurrence is returned as a conflict.
 *
 * Replaying the same request (same `seriesRef`, same definition) never creates duplicates.
 */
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
    adjustment: row.adjustment,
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
    department: row.department,
    semester: row.semester,
    sessionKind: row.sessionKind,
    course: row.course ?? {},
    createdAt: iso(row.createdAt),
  };
}

function seriesTimeline(row: repo.SeriesRow, occurrences: SeriesOccurrence[]): WorkflowStep[] {
  const unresolved = occurrences.filter((o) => o.status === 'unresolved');
  const conflictsEver = occurrences.filter((o) => o.attempts > 1 || o.lastError || o.resolution).length;
  const resolvedAt = occurrences.map((o) => o.resolution?.resolvedAt).filter(Boolean).sort().pop() ?? null;
  const booked = occurrences.filter((o) => o.booking && ACTIVE_STATUSES.has(o.booking.status)).length;
  return [
    { key: 'sent', label: 'Série envoyée (R2)', state: 'done', at: iso(row.createdAt), detail: `${row.department?.code ?? ''} — ${row.title}` },
    {
      key: 'booked',
      label: 'Réservation par R13 (fériés et vacances sautés)',
      state: 'done',
      at: iso(row.createdAt),
      detail: `${booked} occurrence(s) réservée(s), ${row.skipped.length} date(s) sautée(s)`,
    },
    {
      key: 'conflicts',
      label: 'Conflits renvoyés au chef de département',
      state: unresolved.length ? 'current' : 'done',
      at: iso(row.createdAt),
      detail: unresolved.length ? `${unresolved.length} occurrence(s) à résoudre dans R2` : conflictsEver ? 'Aucun conflit restant' : 'Aucun conflit',
    },
    {
      key: 'resolved',
      label: 'Occurrences corrigées renvoyées — calendrier à jour',
      state: unresolved.length ? 'upcoming' : 'done',
      at: unresolved.length ? null : (resolvedAt ?? iso(row.createdAt)),
    },
  ];
}

async function loadSeries(id: string): Promise<BookingSeries> {
  const row = await repo.findSeriesById(pool, id);
  if (!row) throw AppError.notFound('Série');
  const occurrences = (await repo.findOccurrences(pool, id)).map((o) => toOccurrence(o, row.room.id));
  return { ...toListItem(row), occurrences, timeline: seriesTimeline(row, occurrences) };
}

/** W4 outcome: booked / pending arbitration / skipped / conflicting occurrences (with alternatives). */
async function submissionResult(series: BookingSeries): Promise<SeriesSubmissionResult> {
  const base = (o: SeriesOccurrence) => ({
    index: o.index,
    localDate: o.localDate,
    startsAt: o.startsAt,
    endsAt: o.endsAt,
    adjustment: o.adjustment ?? null,
    bookingId: o.booking?.id ?? null,
  });
  const conflicts: SeriesSubmissionResult['conflicts'] = [];
  for (const o of series.occurrences.filter((x) => x.status === 'unresolved')) {
    const details = (o.lastError?.details ?? {}) as { rule?: string; conflicts?: BookingConflictSummary[]; alternatives?: BookingAlternative[] };
    conflicts.push({
      ...base(o),
      code: o.lastError?.code ?? 'UNRESOLVED',
      rule: details.rule ?? null,
      message: o.lastError?.message ?? 'Occurrence non réservée',
      conflictingBookings: details.conflicts ?? [],
      alternatives: details.alternatives ?? [],
    });
  }
  return {
    booked: series.occurrences.filter((o) => o.status === 'confirmed' || o.status === 'requested').map(base),
    pendingArbitration: series.occurrences.filter((o) => o.status === 'pending_arbitration').map(base),
    skipped: series.skipped,
    conflicts,
  };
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
function definitionHash(input: BookingSeriesCreateInput, departmentId: string | null, until: string): string {
  const canonical = {
    roomId: input.roomId,
    departmentId,
    semesterCode: input.semesterCode ?? null,
    sessionKind: input.sessionKind ?? null,
    course: input.course ?? {},
    title: input.title,
    reason: input.reason,
    bookingType: input.bookingType,
    headcount: input.headcount,
    requiredEquipment: [...new Set(input.requiredEquipment)].sort(),
    firstStartsAt: iso(input.firstStartsAt),
    firstEndsAt: iso(input.firstEndsAt),
    until,
    intervalWeeks: input.intervalWeeks,
    excludeDates: [...new Set(input.excludeDates)].sort(),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

async function resolveSemester(db: Queryable, input: BookingSeriesCreateInput): Promise<Semester | null> {
  if (input.semesterCode) {
    const s = await semesterByCode(db, input.semesterCode);
    if (!s) throw AppError.notFound(`Semestre ${input.semesterCode}`);
    return s;
  }
  return semesterForDate(db, localParts(input.firstStartsAt, env.APP_TIMEZONE).date);
}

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
  const tz = env.APP_TIMEZONE;
  const isEdt = client.channel === 'edt';
  const department = isEdt || input.departmentId || input.departmentCode ? await resolveEdtDepartment(pool, client, input) : null;
  const semester = await resolveSemester(pool, input);
  if (isEdt && !semester) {
    throw AppError.unprocessable(ERROR_CODES.VALIDATION_ERROR, 'Aucun semestre ne couvre la première occurrence de la série');
  }
  const until = input.until ?? semester?.endsOn;
  if (!until) throw AppError.badRequest('Date de fin requise', [{ path: 'until', message: 'Requise hors semestre' }]);
  const hash = definitionHash(input, department?.id ?? null, until);

  // Replays are answered before re-validating dates (earlier occurrences may be in the past by now).
  const existing = await repo.findSeriesRef(pool, client.id, input.seriesRef);
  if (existing) return finishSubmission(user, client, existing, hash, ip);

  const room = await getRoomScope(pool, input.roomId);
  if (!room) throw AppError.notFound('Salle');
  const rule = await getRule(pool, input.bookingType);
  const durationMin = Math.round((new Date(input.firstEndsAt).getTime() - new Date(input.firstStartsAt).getTime()) / 60000);
  if (durationMin > rule.maxDurationMinutes) {
    throw AppError.unprocessable(ERROR_CODES.DURATION_EXCEEDED, `Durée maximale pour « ${rule.label} » : ${rule.maxDurationMinutes} min`, {
      maxDurationMinutes: rule.maxDurationMinutes,
    });
  }
  const firstLocal = localParts(input.firstStartsAt, tz);
  if (semester && (firstLocal.date < semester.startsOn || until > semester.endsOn)) {
    throw AppError.badRequest(`La série doit rester dans le semestre ${semester.code} (${semester.startsOn} → ${semester.endsOn})`, [
      { path: 'until', message: 'Hors semestre' },
    ]);
  }

  const expanded = await repo.expandWeekly(pool, {
    firstStartsAt: input.firstStartsAt,
    firstEndsAt: input.firstEndsAt,
    until,
    intervalWeeks: input.intervalWeeks,
    timezone: tz,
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
  // RG-05: the weekly slot itself must be inside the building's opening hours.
  const first = expanded[0];
  const hours = await loadOpeningHours(pool, [room.buildingId]);
  const interval = openIntervalFor(hours, room.buildingId, first.dow);
  if (!interval || first.startMinute < interval.open || first.endMinute > interval.close) {
    throw ruleError(422, ERROR_CODES.OUTSIDE_OPENING_HOURS, 'RG-05', `Horaires d'ouverture : le créneau hebdomadaire est hors des horaires du bâtiment (${describeHours(hours.get(room.buildingId)!.days)})`, {
      openingHours: describeHours(hours.get(room.buildingId)!.days),
      timezone: tz,
    });
  }

  // RG-04: holidays and vacations are skipped; the Ramadan timetable is applied.
  const periods = await loadPeriods(pool, expanded[0].localDate, expanded[expanded.length - 1].localDate);
  const excluded = new Set(input.excludeDates);
  const now = Date.now();
  const skipped: SeriesSkippedDate[] = [];
  const toBook: (repo.ExpandedOccurrence & { adjustment: string | null })[] = [];
  for (const o of expanded) {
    const day = dayInfo(periods, o.localDate);
    if (day.holiday) skipped.push({ localDate: o.localDate, reason: 'HOLIDAY', label: day.holiday });
    else if (day.vacation) skipped.push({ localDate: o.localDate, reason: 'VACATION', label: day.vacation });
    else if (excluded.has(o.localDate)) skipped.push({ localDate: o.localDate, reason: 'EXCLUDED' });
    else if (o.startsAt.getTime() <= now) skipped.push({ localDate: o.localDate, reason: 'PAST' });
    else {
      let occurrence = { ...o, adjustment: null as string | null };
      if (day.ramadan && department) {
        const adj = await ramadanAdjustment(pool, department.id, o.startMinute, o.endMinute);
        if (adj && !('error' in adj)) {
          occurrence = {
            ...o,
            startsAt: zonedInstant(o.localDate, adj.start, tz),
            endsAt: zonedInstant(o.localDate, adj.end, tz),
            adjustment: `${adj.label} (au lieu de ${hhmm(o.startMinute)}–${hhmm(o.endMinute)})`,
          };
        }
      }
      toBook.push(occurrence);
    }
  }
  if (!toBook.length) {
    throw AppError.badRequest('Aucune occurrence à réserver : toutes les dates sont passées, fériées, en vacances ou exclues', { skipped });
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
      until,
      intervalWeeks: input.intervalWeeks,
      excludeDates: [...excluded],
      skipped,
      departmentId: department?.id ?? null,
      semesterId: semester?.id ?? null,
      sessionKind: input.sessionKind ?? null,
      course: input.course ?? {},
    });
    if (!id) return null; // concurrent submission of the same seriesRef won the race
    await repo.insertOccurrences(db, id, toBook);
    await writeAudit(db, {
      actorId: user.id,
      actorLabel: client.code,
      action: 'booking_series.created',
      entityType: 'booking_series',
      entityId: id,
      details: {
        seriesRef: input.seriesRef,
        roomId: room.id,
        departmentId: department?.id ?? null,
        semester: semester?.code ?? null,
        occurrences: toBook.length,
        skipped: skipped.length,
      },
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
  const series = await loadSeries(insertedId);
  return { ...series, replayed: false, result: await submissionResult(series) };
}

async function finishSubmission(
  user: RequestUser,
  client: RequestApiClient,
  existing: { id: string; definitionHash: string },
  hash: string,
  ip: string | null,
): Promise<BookingSeriesCreateResult> {
  if (existing.definitionHash !== hash) {
    throw AppError.conflict('Cette référence de série est déjà utilisée avec une autre définition', { seriesId: existing.id }, ERROR_CODES.IDEMPOTENCY_CONFLICT);
  }
  const series = await repo.findSeriesById(pool, existing.id);
  if (!series) throw AppError.notFound('Série');
  // Occurrences left unprocessed by an interrupted submission are booked now.
  await processPending(user, client, existing.id, series.seriesRef, ip);
  const loaded = await loadSeries(existing.id);
  return { ...loaded, replayed: true, result: await submissionResult(loaded) };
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
          sessionKind: series.sessionKind ?? undefined,
          startsAt: iso(occurrence.startsAt),
          endsAt: iso(occurrence.endsAt),
          externalRef: `${seriesRef}#${occurrence.index}`,
        },
        {
          source: 'api',
          apiClient: client,
          ip,
          edtDepartmentId: series.department?.id ?? null,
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
        bookingType: series.bookingType,
        sessionKind: series.sessionKind,
        requesterDepartmentId: series.department?.id ?? null,
        edtDepartmentId: series.department?.id ?? null,
      },
      { rooms: limit, slots: 3 },
    );
    conflicts.push({ ...toOccurrence(row, series.room.id), alternatives });
  }
  return { seriesId: series.id, seriesRef: series.seriesRef, count: conflicts.length, conflicts };
}

// ---------------------------------------------------------------------------
// Resolution: the department head decides in R2, R2 resubmits the corrected occurrence
// ---------------------------------------------------------------------------
/**
 * Books an unresolved occurrence in another room and/or slot (same department scope, same rules).
 * Retry-safe: resending a resolution that already succeeded returns the booked occurrence.
 */
export async function resolveOccurrence(
  caller: RequestUser,
  apiClient: RequestApiClient | undefined,
  seriesId: string,
  index: number,
  input: SeriesOccurrenceResolveInput,
  ip: string | null,
): Promise<SeriesOccurrence & { replayed?: boolean }> {
  const client = requireClient(apiClient);
  const series = await loadAccessibleSeries(client, seriesId);
  const occurrence = await repo.findOccurrence(pool, seriesId, index);
  if (!occurrence) throw AppError.notFound('Occurrence');
  if (occurrence.status === 'not_processed') throw AppError.conflict(`L'occurrence ${index} est en cours de traitement, réessayez`);
  const startsAt = input.startsAt ?? iso(occurrence.startsAt);
  const endsAt = input.endsAt ?? iso(occurrence.endsAt);
  if (occurrence.bookingStatus && ACTIVE_STATUSES.has(occurrence.bookingStatus)) {
    const current = toOccurrence(occurrence, series.room.id);
    if (current.booking && current.booking.room.id === input.roomId && current.booking.startsAt === iso(startsAt) && current.booking.endsAt === iso(endsAt)) {
      return { ...current, replayed: true };
    }
    throw AppError.conflict(`L'occurrence ${index} est déjà réservée (${occurrence.bookingStatus})`, { booking: current.booking });
  }

  const owner = await findAuthUserById(pool, series.requesterId);
  if (!owner || !owner.isActive) throw AppError.conflict('Le compte de service propriétaire de la série est inactif');
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { isActive, ...ownerUser } = owner;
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
        sessionKind: series.sessionKind ?? undefined,
        startsAt,
        endsAt,
        externalRef: `${series.seriesRef}#${index}.r${attempts}`,
      },
      {
        source: 'api',
        apiClient: client,
        ip,
        edtDepartmentId: series.department?.id ?? null,
        beforeCommit: async (tx, created) => {
          await assertStillUnbooked(tx.client, occurrence.id, index);
          await repo.linkBooking(tx.client, occurrence.id, created.id, { apiClientId: client.id });
          await writeAudit(tx.client, {
            actorId: caller.id,
            actorLabel: client.code,
            action: 'booking_series.occurrence_resolved',
            entityType: 'booking_series',
            entityId: series.id,
            details: { seriesRef: series.seriesRef, index, bookingId: created.id, outcome: created.outcome },
            reason: input.note ?? 'Résolution par le chef de département (R2)',
            before: { roomId: series.room.id, startsAt: iso(occurrence.startsAt), endsAt: iso(occurrence.endsAt), error: occurrence.lastError?.code ?? null },
            after: { roomId: input.roomId, startsAt, endsAt },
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
