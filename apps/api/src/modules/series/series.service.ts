import { createHash, randomBytes } from 'node:crypto';
import {
  ERROR_CODES,
  SEMESTER_SERIES_MAX_OCCURRENCES,
  SERIES_PREVIEW_STATUSES,
  type BookingConflictSummary,
  type EquipmentCode,
  type OccurrenceRebookInput,
  type PriorityRule,
  type SemesterSeries,
  type SemesterSeriesInput,
  type SemesterSeriesListItem,
  type SemesterSeriesListQuery,
  type SemesterSeriesOccurrence,
  type SeriesBulkResult,
  type SeriesCancelInput,
  type SeriesPreviewOccurrence,
  type SeriesPreviewResult,
  type SeriesPreviewStatus,
  type SeriesRelocateInput,
  type SeriesSkippedDate,
} from '@r13/shared';
import { pool, withTransaction } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { bookingScopeSql, canValidateBooking, isManagerRole } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { formatMinutes } from '../../shared/utils/format';
import * as seriesRepo from '../availability/availability.series.repository';
import { toOccurrence, toOccurrenceError } from '../availability/availability.series.service';
import { approveBooking, cancelBooking, createBooking, refuseBooking, relocateBooking } from '../bookings/bookings.service';
import { notify } from '../notifications/notifications.service';
import { getRule } from '../priorities/priorities.service';
import { assignmentAt, getRoomEquipmentCodes, getRoomScope, type LockedRoom } from '../rooms/rooms.repository';
import { findRoomManagerIdsAt } from '../users/users.repository';
import { getSettings } from '../settings/settings.service';
import { dayInfo, describeHours, loadOpeningHours, loadPeriods, openIntervalFor } from '../university/university.service';
import { typeCompatible } from '../bookings/bookings.rules';
import * as repo from './series.repository';

const ACTIVE = new Set(['confirmed', 'requested', 'pending_arbitration']);
const iso = (d: Date | string) => new Date(d).toISOString();
const overlaps = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) => aStart < bEnd && bStart < aEnd;
const todayLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: env.APP_TIMEZONE }).format(new Date());

// ---------------------------------------------------------------------------
// Analysis (shared by preview and submission)
// ---------------------------------------------------------------------------
interface Analysis {
  room: LockedRoom;
  rule: PriorityRule;
  preview: SeriesPreviewResult;
  dates: repo.ExpandedDate[];
}

const conflictSummary = (c: Awaited<ReturnType<typeof repo.findBlockingInWindow>>[number]): BookingConflictSummary => ({
  id: c.id,
  title: c.title,
  bookingType: c.bookingType,
  priority: c.priority,
  status: c.status,
  startsAt: iso(c.startsAt),
  endsAt: iso(c.endsAt),
});

/**
 * Read-only dry run: expands the semester and predicts the outcome of each date with the same
 * rules as the booking engine (role, duration, notice, capacity, equipment, room status,
 * maintenance blocks, conflicts and priority arbitration). The final submission still books
 * every date through `createBooking`, under the room lock, so the prediction can never be
 * used to bypass a rule.
 */
async function analyse(user: RequestUser, input: SemesterSeriesInput): Promise<Analysis> {
  const room = await getRoomScope(pool, input.roomId);
  if (!room) throw AppError.notFound('Salle');
  const rule = await getRule(pool, input.bookingType);

  const errors: SeriesPreviewResult['errors'] = [];
  const warnings: string[] = [];
  if (!rule.allowedRoles.includes(user.role)) {
    errors.push({ code: ERROR_CODES.BOOKING_TYPE_NOT_ALLOWED, message: `Votre profil ne permet pas de demander une réservation « ${rule.label} »` });
  }
  const [sh, sm] = input.startTime.split(':').map(Number);
  const [eh, em] = input.endTime.split(':').map(Number);
  const durationMin = eh * 60 + em - (sh * 60 + sm);
  if (durationMin > rule.maxDurationMinutes) {
    errors.push({ code: ERROR_CODES.DURATION_EXCEEDED, message: `Durée maximale pour « ${rule.label} » : ${formatMinutes(rule.maxDurationMinutes)}` });
  }
  const settings = await getSettings();
  const hours = await loadOpeningHours(pool, [room.buildingId], settings);
  const closedDays = input.weekdays.filter((w) => {
    const i = openIntervalFor(hours, room.buildingId, w);
    return !i || sh * 60 + sm < i.open || eh * 60 + em > i.close;
  });
  if (closedDays.length) {
    errors.push({
      code: ERROR_CODES.OUTSIDE_OPENING_HOURS,
      message: `Horaires d'ouverture (RG-05) : ${room.buildingCode} ouvert ${describeHours(hours.get(room.buildingId)!.days)}`,
    });
  }
  if (input.bookingType === 'exam' && input.headcount > room.examCapacity) {
    errors.push({ code: ERROR_CODES.CAPACITY_EXCEEDED, message: `Capacité en examen dépassée (RG-07) : ${room.examCapacity} places d'examen en ${room.code}` });
  } else if (input.headcount > room.maxCapacity) {
    errors.push({ code: ERROR_CODES.CAPACITY_EXCEEDED, message: `Effectif supérieur à la capacité maximale de ${room.code} (${room.maxCapacity})` });
  } else if (input.headcount > room.capacity) warnings.push('OVER_NOMINAL_CAPACITY');
  const equipment = await getRoomEquipmentCodes(pool, room.id);
  const missing = input.requiredEquipment.filter((c) => !equipment.includes(c));
  if (missing.length) errors.push({ code: ERROR_CODES.EQUIPMENT_MISSING, message: `Équipement manquant dans ${room.code} : ${missing.join(', ')}` });
  if (!typeCompatible(room, input.sessionKind ?? null, equipment, settings)) {
    errors.push({ code: ERROR_CODES.ROOM_TYPE_INCOMPATIBLE, message: `Type de salle incompatible avec l'usage (RG-06)` });
  }
  if (room.status !== 'available') {
    errors.push({
      code: ERROR_CODES.ROOM_UNAVAILABLE,
      message: `La salle ${room.code} est ${room.status === 'maintenance' ? 'en maintenance' : 'inactive'}`,
    });
  }

  const dates = await repo.expandSemester(pool, {
    startsOn: input.startsOn,
    endsOn: input.endsOn,
    weekdays: [...new Set(input.weekdays)],
    startTime: input.startTime,
    endTime: input.endTime,
    timezone: env.APP_TIMEZONE,
    limit: SEMESTER_SERIES_MAX_OCCURRENCES,
  });
  if (!dates.length) throw AppError.badRequest('Aucun des jours choisis ne tombe dans la période indiquée');
  if (dates.length > SEMESTER_SERIES_MAX_OCCURRENCES) {
    throw AppError.unprocessable(ERROR_CODES.SERIES_TOO_LONG, `Une série semestrielle compte au plus ${SEMESTER_SERIES_MAX_OCCURRENCES} dates`, {
      maxOccurrences: SEMESTER_SERIES_MAX_OCCURRENCES,
    });
  }

  const from = dates[0].startsAt;
  const to = dates[dates.length - 1].endsAt;
  const [conflicts, blocks] = await Promise.all([
    repo.findBlockingInWindow(pool, room.id, from, to),
    repo.findBlocksInWindow(pool, room.id, from, to),
  ]);
  const firstAssignment = await assignmentAt(pool, room.id, dates[0].startsAt, dates[0].endsAt, env.APP_TIMEZONE);
  const requiresApproval = rule.requiresApproval && !canValidateBooking(user, room, firstAssignment.departmentId);
  const excluded = new Set(input.excludeDates);
  const now = Date.now();
  const periods = await loadPeriods(pool, dates[0].localDate, dates[dates.length - 1].localDate);
  const noticeMs = Math.max(settings.bookingMinNoticeHours * 3600_000, rule.minNoticeMinutes * 60_000);
  const horizonMs = settings.bookingMaxAdvanceDays * 86400_000;

  const occurrences: SeriesPreviewOccurrence[] = dates.map((d) => {
    const base = { index: d.index, localDate: d.localDate, weekday: d.weekday, startsAt: iso(d.startsAt), endsAt: iso(d.endsAt) };
    const result = (status: SeriesPreviewStatus, message: string | null, extra: Partial<SeriesPreviewOccurrence> = {}) => ({
      ...base,
      status,
      message,
      conflicts: [],
      blocks: [],
      ...extra,
    });
    const day = dayInfo(periods, d.localDate);
    if (day.holiday) return result('closed', `Jour férié : ${day.holiday} (RG-04)`);
    if (day.vacation) return result('closed', `Vacances : ${day.vacation} (RG-04)`);
    if (excluded.has(d.localDate)) return result('excluded', 'Date exclue (congé, examen…)');
    if (!openIntervalFor(hours, room.buildingId, d.weekday)) return result('closed', 'Bâtiment fermé ce jour-là (RG-05)');
    if (d.startsAt.getTime() <= now) return result('past', 'Date déjà passée');
    if (d.startsAt.getTime() - now < noticeMs) {
      return result('past', `Préavis minimal de ${formatMinutes(noticeMs / 60000)} non respecté (RG-10)`);
    }
    if (d.startsAt.getTime() - now > horizonMs) {
      return result('conflict', `Au-delà de ${settings.bookingMaxAdvanceDays} jours : réservation hors EDT impossible (RG-10)`);
    }
    const hitBlocks = blocks.filter((b) => overlaps(d.startsAt, d.endsAt, b.startsAt, b.endsAt));
    if (hitBlocks.length) {
      return result('blocked', 'Salle bloquée pour maintenance', {
        blocks: hitBlocks.map((b) => ({ startsAt: iso(b.startsAt), endsAt: iso(b.endsAt), reason: b.reason })),
      });
    }
    const hit = conflicts.filter((c) => overlaps(d.startsAt, d.endsAt, c.startsAt, c.endsAt));
    if (hit.length) {
      const highest = Math.min(...hit.map((c) => c.priority));
      const arbitration = rule.canTriggerArbitration && rule.priority < highest;
      return result(
        arbitration ? 'arbitration' : 'conflict',
        arbitration ? 'Conflit avec une réservation moins prioritaire : un arbitre devra statuer' : 'Créneau déjà réservé (priorité égale ou supérieure)',
        { conflicts: hit.map(conflictSummary) },
      );
    }
    return result(requiresApproval ? 'requires_approval' : 'available', requiresApproval ? 'Soumise à validation du gestionnaire' : null);
  });

  const totals = Object.fromEntries(SERIES_PREVIEW_STATUSES.map((s) => [s, 0])) as SeriesPreviewResult['totals'];
  for (const o of occurrences) totals[o.status] += 1;
  totals.total = occurrences.length;
  totals.bookable = errors.length ? 0 : totals.available + totals.requires_approval + totals.arbitration;

  const roomSummary = await repo.findRoomSummary(pool, room.id);
  return {
    room,
    rule,
    dates,
    preview: {
      room: roomSummary,
      rule: {
        bookingType: rule.bookingType,
        label: rule.label,
        priority: rule.priority,
        requiresApproval: rule.requiresApproval,
        canTriggerArbitration: rule.canTriggerArbitration,
      },
      requiresApproval,
      errors,
      warnings,
      occurrences,
      totals,
    },
  };
}

export async function previewSeries(user: RequestUser, input: SemesterSeriesInput): Promise<SeriesPreviewResult> {
  return (await analyse(user, input)).preview;
}

// ---------------------------------------------------------------------------
// Submission
// ---------------------------------------------------------------------------
function definitionHash(userId: string, input: SemesterSeriesInput): string {
  const canonical = { userId, ...input, weekdays: [...new Set(input.weekdays)].sort(), excludeDates: [...new Set(input.excludeDates)].sort() };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Books every pending occurrence through the regular engine, one transaction each. */
async function processOccurrences(user: RequestUser, seriesId: string, ip: string | null) {
  const row = await repo.findWebSeries(pool, seriesId, env.APP_TIMEZONE);
  if (!row) return;
  for (const occurrence of await seriesRepo.findUnprocessed(pool, seriesId)) {
    if (!(await seriesRepo.claimOccurrence(pool, occurrence.id))) continue;
    try {
      await createBooking(
        user,
        {
          roomId: row.roomId,
          title: row.title,
          reason: row.reason ?? '',
          bookingType: row.bookingType,
          headcount: row.headcount,
          requiredEquipment: row.requiredEquipment as EquipmentCode[],
          sessionKind: row.sessionKind ?? undefined,
          startsAt: iso(occurrence.startsAt),
          endsAt: iso(occurrence.endsAt),
        },
        {
          source: 'web',
          ip,
          suppressRequestNotification: true,
          beforeCommit: async (tx, created) => {
            const state = await seriesRepo.lockOccurrence(tx.client, occurrence.id);
            if (state?.bookingStatus && ACTIVE.has(state.bookingStatus)) {
              throw AppError.conflict(`L'occurrence ${occurrence.index} vient d'être réservée par une autre demande`);
            }
            await seriesRepo.linkBooking(tx.client, occurrence.id, created.id, null);
          },
        },
      );
    } catch (err) {
      await seriesRepo.recordError(pool, occurrence.id, toOccurrenceError(err));
    }
  }
}

export async function createSemesterSeries(user: RequestUser, input: SemesterSeriesInput, ip: string | null): Promise<SemesterSeries> {
  const { room, preview, dates } = await analyse(user, input);
  if (preview.errors.length) {
    const first = preview.errors[0];
    throw AppError.unprocessable(first.code as Parameters<typeof AppError.unprocessable>[0], first.message, { errors: preview.errors });
  }
  const statusByIndex = new Map(preview.occurrences.map((o) => [o.index, o.status]));
  const skipped: SeriesSkippedDate[] = [];
  const messageByIndex = new Map(preview.occurrences.map((o) => [o.index, o.message ?? '']));
  const toBook = dates.filter((d) => {
    const status = statusByIndex.get(d.index);
    const message = messageByIndex.get(d.index) ?? '';
    if (status === 'excluded') skipped.push({ localDate: d.localDate, reason: 'EXCLUDED' });
    else if (status === 'closed' && message.startsWith('Jour férié')) skipped.push({ localDate: d.localDate, reason: 'HOLIDAY', label: message });
    else if (status === 'closed' && message.startsWith('Vacances')) skipped.push({ localDate: d.localDate, reason: 'VACATION', label: message });
    else if (status === 'closed') skipped.push({ localDate: d.localDate, reason: 'CLOSED' });
    else if (status === 'past') skipped.push({ localDate: d.localDate, reason: 'PAST' });
    else return true;
    return false;
  });
  if (!toBook.length) throw AppError.badRequest('Aucune date à réserver : toutes sont passées, exclues ou fermées', { skipped });

  const seriesId = await withTransaction(async (tx) => {
    const id = await repo.insertWebSeries(tx.client, {
      seriesRef: `WEB-${randomBytes(5).toString('hex').toUpperCase()}`,
      definitionHash: definitionHash(user.id, input),
      requesterId: user.id,
      roomId: room.id,
      title: input.title,
      reason: input.reason || null,
      bookingType: input.bookingType,
      headcount: input.headcount,
      requiredEquipment: input.requiredEquipment,
      firstStartsAt: toBook[0].startsAt,
      firstEndsAt: toBook[0].endsAt,
      startsOn: input.startsOn,
      endsOn: input.endsOn,
      weekdays: [...new Set(input.weekdays)].sort(),
      excludeDates: [...new Set(input.excludeDates)],
      skipped,
      sessionKind: input.sessionKind ?? null,
    });
    await seriesRepo.insertOccurrences(tx.client, id, toBook);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'booking_series.created',
      entityType: 'booking_series',
      entityId: id,
      details: { source: 'web', roomId: room.id, occurrences: toBook.length, skipped: skipped.length },
      ipAddress: ip,
    });
    return id;
  });

  await processOccurrences(user, seriesId, ip);
  const series = await getSeries(user, seriesId);
  if (series.summary.requested > 0) await notifyApprovalNeeded(user, series);
  return series;
}

/** One grouped notification instead of one per occurrence. */
async function notifyApprovalNeeded(user: RequestUser, series: SemesterSeries) {
  const room = await getRoomScope(pool, series.room.id);
  const first = series.occurrences.find((o) => o.booking?.status === 'requested')?.booking;
  const assigned = room && first ? (await assignmentAt(pool, room.id, first.startsAt, first.endsAt, env.APP_TIMEZONE)).departmentId : null;
  const managers = room ? await findRoomManagerIdsAt(pool, room, assigned) : [];
  await withTransaction((tx) =>
    notify(
      tx,
      managers.filter((m) => m !== user.id),
      {
        type: 'booking_requested',
        title: `Série semestrielle à valider — ${series.room.code}`,
        body: `${user.firstName} ${user.lastName} demande ${series.room.code} pour « ${series.title} » : ${series.summary.requested} séance(s) à valider.`,
        link: `/bookings/series/${series.id}`,
        data: { seriesId: series.id, roomId: series.room.id },
      },
    ),
  );
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------
function toListItem(row: repo.WebSeriesRow): SemesterSeriesListItem {
  return {
    id: row.id,
    title: row.title,
    bookingType: row.bookingType,
    headcount: row.headcount,
    room: row.room,
    weekdays: row.weekdays,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    startTime: row.startTime,
    endTime: row.endTime,
    requester: row.requester,
    summary: row.summary,
    checkedIn: row.checkedIn,
    cancelledAt: row.cancelledAt ? iso(row.cancelledAt) : null,
    createdAt: iso(row.createdAt),
  };
}

async function loadAccessible(user: RequestUser, id: string) {
  const row = await repo.findWebSeries(pool, id, env.APP_TIMEZONE);
  if (!row) throw AppError.notFound('Série');
  const room = await getRoomScope(pool, row.roomId);
  if (!room) throw AppError.notFound('Salle');
  const isOwner = row.requesterId === user.id;
  const assigned = (await assignmentAt(pool, room.id, row.firstStartsAt, row.firstEndsAt, env.APP_TIMEZONE)).departmentId;
  const manager = canValidateBooking(user, room, assigned);
  if (!isOwner && !manager) throw AppError.forbidden('Cette série ne vous concerne pas');
  return { row, room, isOwner, manager };
}

export async function getSeries(user: RequestUser, id: string): Promise<SemesterSeries> {
  const { row, isOwner, manager } = await loadAccessible(user, id);
  const occurrenceRows = await repo.findWebOccurrences(pool, id);
  const now = Date.now();
  const occurrences: SemesterSeriesOccurrence[] = occurrenceRows.map((o) => ({
    ...toOccurrence(o, row.roomId),
    checkedInAt: o.checkedInAt ? iso(o.checkedInAt) : null,
  }));
  const upcomingActive = occurrences.filter((o) => o.booking && ACTIVE.has(o.booking.status) && new Date(o.booking.endsAt).getTime() > now);
  return {
    ...toListItem(row),
    reason: row.reason,
    requiredEquipment: row.requiredEquipment as EquipmentCode[],
    excludeDates: row.excludeDates,
    skipped: row.skipped,
    occurrences,
    permissions: {
      canCancel: (isOwner || manager) && upcomingActive.length > 0,
      canApprove: manager && upcomingActive.some((o) => o.booking?.status === 'requested'),
      canRelocate: (isOwner || manager) && upcomingActive.some((o) => o.booking?.status !== 'pending_arbitration'),
      canRebook: isOwner && occurrences.some((o) => o.status === 'unresolved'),
      canViewQr: (isOwner || manager) && occurrences.some((o) => o.booking?.status === 'confirmed'),
    },
  };
}

export async function listSeries(user: RequestUser, q: SemesterSeriesListQuery): Promise<SemesterSeriesListItem[]> {
  if (q.scope === 'manage' && !isManagerRole(user)) throw AppError.forbidden();
  const rows = await repo.listWebSeries(pool, {
    timezone: env.APP_TIMEZONE,
    requesterId: q.scope === 'mine' ? user.id : undefined,
    scopeSql: q.scope === 'manage' ? (p) => `EXISTS (SELECT 1 FROM booking_series_occurrences so JOIN bookings bk ON bk.id = so.booking_id
                                                       WHERE so.series_id = s.id AND ${bookingScopeSql(user, p, 'r', 'bk')})` : undefined,
    includeCancelled: q.includeCancelled,
  });
  return rows.map(toListItem);
}

// ---------------------------------------------------------------------------
// Bulk actions on a series (each occurrence goes through the existing booking service)
// ---------------------------------------------------------------------------
async function bulk(
  user: RequestUser,
  id: string,
  select: (o: SemesterSeriesOccurrence) => boolean,
  action: (bookingId: string) => Promise<unknown>,
): Promise<SeriesBulkResult> {
  const before = await getSeries(user, id);
  const targets = before.occurrences.filter((o) => o.booking && select(o));
  const failed: SeriesBulkResult['failed'] = [];
  for (const o of targets) {
    try {
      await action(o.booking!.id);
    } catch (err) {
      const e = toOccurrenceError(err);
      failed.push({ index: o.index, code: e.code, message: e.message });
    }
  }
  return { series: await getSeries(user, id), processed: targets.length, succeeded: targets.length - failed.length, failed };
}

const upcoming = (o: SemesterSeriesOccurrence) => !!o.booking && new Date(o.booking.endsAt).getTime() > Date.now();

export async function approveSeries(user: RequestUser, id: string, note: string | undefined, ip: string | null) {
  const { manager } = await loadAccessible(user, id);
  if (!manager) throw AppError.forbidden('Seul un gestionnaire de la salle peut valider la série');
  const result = await bulk(user, id, (o) => upcoming(o) && o.booking!.status === 'requested', (bid) => approveBooking(user, bid, note, ip));
  await audit(user, id, 'booking_series.approved', result, ip);
  return result;
}

export async function refuseSeries(user: RequestUser, id: string, note: string, ip: string | null) {
  const { manager } = await loadAccessible(user, id);
  if (!manager) throw AppError.forbidden('Seul un gestionnaire de la salle peut refuser la série');
  const result = await bulk(user, id, (o) => upcoming(o) && o.booking!.status === 'requested', (bid) => refuseBooking(user, bid, note, ip));
  await audit(user, id, 'booking_series.refused', result, ip);
  return result;
}

export async function cancelSeries(user: RequestUser, id: string, input: SeriesCancelInput, ip: string | null) {
  await loadAccessible(user, id);
  const from = input.fromDate ?? todayLocal();
  const result = await bulk(
    user,
    id,
    (o) => upcoming(o) && ACTIVE.has(o.booking!.status) && o.localDate >= from,
    (bid) => cancelBooking(user, bid, input.reason ?? 'Annulation de la série', ip),
  );
  if (!input.fromDate && !result.failed.length) {
    await repo.markCancelled(pool, id);
    result.series = await getSeries(user, id);
  }
  await audit(user, id, 'booking_series.cancelled', result, ip, { fromDate: from });
  return result;
}

export async function relocateSeries(user: RequestUser, id: string, input: SeriesRelocateInput, ip: string | null) {
  await loadAccessible(user, id);
  const from = input.fromDate ?? todayLocal();
  const result = await bulk(
    user,
    id,
    (o) => upcoming(o) && (o.booking!.status === 'confirmed' || o.booking!.status === 'requested') && o.localDate >= from && o.booking!.room.id !== input.roomId,
    (bid) => relocateBooking(user, bid, { roomId: input.roomId, note: input.note }, ip),
  );
  await audit(user, id, 'booking_series.relocated', result, ip, { roomId: input.roomId, fromDate: from });
  return result;
}

/** Books again a date that has no active booking (refused, cancelled or never booked), possibly elsewhere. */
export async function rebookOccurrence(user: RequestUser, id: string, index: number, input: OccurrenceRebookInput, ip: string | null) {
  const { row, isOwner } = await loadAccessible(user, id);
  if (!isOwner) throw AppError.forbidden('Seul le demandeur de la série peut réserver à nouveau une séance');
  const occurrence = await repo.findOccurrenceId(pool, id, index);
  if (!occurrence) throw AppError.notFound('Occurrence');
  const current = await seriesRepo.findOccurrence(pool, id, index);
  if (current?.status !== 'unresolved') {
    throw AppError.conflict(current?.status === 'expired' ? 'Cette séance est passée' : 'Cette séance a déjà une réservation active');
  }
  await createBooking(
    user,
    {
      roomId: input.roomId ?? row.roomId,
      title: row.title,
      reason: row.reason ?? '',
      bookingType: row.bookingType,
      headcount: row.headcount,
      requiredEquipment: row.requiredEquipment as EquipmentCode[],
      startsAt: input.startsAt ?? iso(occurrence.startsAt),
      endsAt: input.endsAt ?? iso(occurrence.endsAt),
    },
    {
      source: 'web',
      ip,
      beforeCommit: async (tx, created) => {
        const state = await seriesRepo.lockOccurrence(tx.client, occurrence.id);
        if (state?.bookingStatus && ACTIVE.has(state.bookingStatus)) throw AppError.conflict('Cette séance vient d’être réservée');
        await seriesRepo.linkBooking(tx.client, occurrence.id, created.id, null);
      },
    },
  );
  return getSeries(user, id);
}

async function audit(user: RequestUser, id: string, action: string, result: SeriesBulkResult, ip: string | null, extra: Record<string, unknown> = {}) {
  await writeAudit(pool, {
    actorId: user.id,
    action,
    entityType: 'booking_series',
    entityId: id,
    details: { processed: result.processed, succeeded: result.succeeded, failed: result.failed.length, ...extra },
    ipAddress: ip,
  });
}
