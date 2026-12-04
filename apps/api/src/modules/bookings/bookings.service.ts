import {
  ACTIVE_BOOKING_STATUSES,
  ERROR_CODES,
  type Arbitration,
  type ArbitrationDecision,
  type Booking,
  type BookingAlternative,
  type BookingArbitrateInput,
  type BookingCreateResult,
  type BookingListQuery,
  type BookingStatus,
  type BookingType,
  type PaginationMeta,
  type PriorityRule,
} from '@r13/shared';
import { pool, withTransaction, type Queryable, type Tx } from '../../config/database';
import { env } from '../../config/env';
import { cacheInvalidate, CACHE_KEYS } from '../../config/redis';
import { AppError } from '../../shared/errors';
import type { RequestApiClient, RequestUser } from '../../shared/types';
import {
  bookingScopeSql,
  canArbitrate,
  canValidateBooking,
  isInterDepartment,
  isManagerRole,
  type RoomScopeInfo,
} from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import { slotLabel } from '../../shared/utils/format';
import { localParts } from '../../shared/utils/time';
import * as roomsRepo from '../rooms/rooms.repository';
import * as usersRepo from '../users/users.repository';
import { getRule } from '../priorities/priorities.service';
import { listRules } from '../priorities/priorities.repository';
import { notify } from '../notifications/notifications.service';
import { getSettings } from '../settings/settings.service';
import { findDepartment, getDayInfo, type DepartmentRef } from '../university/university.service';
import * as repo from './bookings.repository';
import { buildAlternatives, findAlternativeRooms, type AlternativeRequest } from './bookings.alternatives';
import { checkBookingRules, effectivePriority, ruleError } from './bookings.rules';
import { emitArbitration, emitBookingChange, eventForStatus } from './bookings.events';
import type { ArbitrationListStatus, BookingContext, CreateBookingInput } from './bookings.types';

/** Requests starting slightly in the past (clock skew, slow forms) are tolerated. */
const PAST_TOLERANCE_MS = 5 * 60 * 1000;
const TZ = () => env.APP_TIMEZONE;

function conflictSummary(c: repo.ConflictRow & { effectivePriority?: number }) {
  return {
    id: c.id,
    title: c.title,
    bookingType: c.bookingType,
    priority: c.effectivePriority ?? c.priority,
    status: c.status,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
  };
}

async function loadBooking(db: Queryable, id: string): Promise<Booking> {
  const booking = await repo.findBookingById(db, id);
  if (!booking) throw AppError.notFound('Réservation');
  return booking;
}

async function invalidateAvailabilityCaches() {
  await cacheInvalidate(CACHE_KEYS.roomSearch);
}

const assignedDept = async (db: Queryable, roomId: string, startsAt: Date | string, endsAt: Date | string) =>
  (await roomsRepo.assignmentAt(db, roomId, startsAt, endsAt, TZ())).departmentId;

function permissionsFor(user: RequestUser, booking: Booking, room: RoomScopeInfo, validator: boolean, arbitrable: boolean) {
  const isOwner = booking.requester.id === user.id;
  const notEnded = new Date(booking.endsAt).getTime() > Date.now();
  const started = new Date(booking.startsAt).getTime() <= Date.now();
  const active = ACTIVE_BOOKING_STATUSES.includes(booking.status);
  void room;
  return {
    canCancel: active && notEnded && (isOwner || validator),
    canApprove: booking.status === 'requested' && notEnded && validator,
    canArbitrate: booking.status === 'pending_arbitration' && arbitrable,
    canRelocate: (booking.status === 'confirmed' || booking.status === 'requested') && notEnded && (isOwner || validator),
    canDeclareUsage: booking.status === 'confirmed' && !booking.isEdt && started && (isOwner || validator),
  };
}

/** Alternatives requested on behalf of a booking holder (RE-03: their scope first). */
async function altRequestFor(
  db: Queryable,
  booking: Pick<repo.LockedBooking, 'id' | 'startsAt' | 'endsAt' | 'headcount' | 'requiredEquipment' | 'bookingType' | 'sessionKind' | 'isEdt' | 'departmentId' | 'requesterId'>,
  room: roomsRepo.LockedRoom,
): Promise<AlternativeRequest> {
  const requester = await usersRepo.findAuthUserById(db, booking.requesterId);
  return {
    roomId: room.id,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    headcount: booking.headcount,
    requiredEquipment: booking.requiredEquipment,
    roomType: room.type,
    buildingId: room.buildingId,
    excludeBookingId: booking.id,
    bookingType: booking.bookingType,
    sessionKind: booking.sessionKind,
    requesterDepartmentId: booking.departmentId ?? requester?.departmentId ?? null,
    requesterFacultyId: requester?.facultyId ?? room.facultyId,
    edtDepartmentId: booking.isEdt ? booking.departmentId : null,
    applyDelays: !booking.isEdt,
  };
}

// ---------------------------------------------------------------------------
// EDT department scope (RG-02)
// ---------------------------------------------------------------------------
export async function resolveEdtDepartment(
  db: Queryable,
  client: RequestApiClient,
  ref: { departmentId?: string | null; departmentCode?: string | null },
): Promise<DepartmentRef> {
  if (!ref.departmentId && !ref.departmentCode) {
    throw ruleError(400, ERROR_CODES.VALIDATION_ERROR, 'RG-02', "L'EDT réserve pour un département : departmentId ou departmentCode est requis");
  }
  const dept = await findDepartment(db, { id: ref.departmentId, code: ref.departmentCode });
  if (!dept) throw AppError.notFound('Département');
  if (client.allowedFacultyIds.length && !client.allowedFacultyIds.includes(dept.facultyId)) {
    throw AppError.forbidden(`Le client ${client.code} n'est pas habilité pour la faculté de ce département`);
  }
  return dept;
}

// ---------------------------------------------------------------------------
// Arbitration opening (shared by creation and approval) — RG-08
// ---------------------------------------------------------------------------
async function openArbitration(
  tx: Tx,
  input: {
    bookingId: string;
    title: string;
    requesterId: string;
    requesterDepartmentId: string | null;
    room: roomsRepo.LockedRoom;
    assignedDepartmentId: string | null;
    rule: PriorityRule;
    priority: number;
    conflicts: (repo.ConflictRow & { effectivePriority: number })[];
    startsAt: Date;
    endsAt: Date;
  },
): Promise<{ arbitrationId: string }> {
  const { room, rule, conflicts } = input;
  const reason =
    `Demande « ${rule.label} » (priorité ${input.priority}) en conflit avec ` +
    conflicts.map((c) => `« ${c.title} » (priorité ${c.effectivePriority})`).join(', ') +
    `. Aucune réservation existante n'est modifiée sans décision de l'arbitre (RG-08).`;
  const arb = await repo.insertArbitration(tx.client, {
    roomId: room.id,
    incomingBookingId: input.bookingId,
    reason,
    conflictIds: conflicts.map((c) => c.id),
  });
  const departments = [input.requesterDepartmentId, ...conflicts.map((c) => c.departmentId)];
  const slot = slotLabel(input.startsAt, input.endsAt);
  const data = { arbitrationId: arb.id, bookingId: input.bookingId, roomId: room.id };
  if (isInterDepartment(departments) && room.facultyId) {
    // M7: « Arbitrage entre deux départements » → chefs de département + faculté (N2).
    const recipients = [
      ...(await usersRepo.findDepartmentHeadIds(tx.client, departments)),
      ...(await usersRepo.findFacultyHeadIds(tx.client, room.facultyId)),
    ];
    await notify(tx, recipients, {
      type: 'arbitration_required',
      title: `Arbitrage entre départements — ${room.code}`,
      body: `« ${input.title} » (${rule.label}) chevauche ${conflicts.length} réservation(s) moins prioritaire(s) d'un autre département le ${slot}. Arbitrage par le doyen / SG.`,
      link: `/bookings/arbitration?focus=${arb.id}`,
      data,
    });
  } else {
    // M7: « Réservation demandée » → gestionnaire de la salle (RG-03), qui arbitre.
    const managers = await usersRepo.findRoomManagerIdsAt(tx.client, room, input.assignedDepartmentId);
    await notify(tx, managers.filter((id) => id !== input.requesterId), {
      type: 'booking_requested',
      title: `Arbitrage requis — ${room.code}`,
      body: `« ${input.title} » (${rule.label}) est prioritaire sur ${conflicts.length} réservation(s) le ${slot} : votre arbitrage est requis.`,
      link: `/bookings/arbitration?focus=${arb.id}`,
      data,
    });
  }
  return { arbitrationId: arb.id };
}

async function withEffectivePriorities(db: Queryable, conflicts: repo.ConflictRow[], examPeriod: boolean) {
  const rules = new Map((await listRules(db)).map((r) => [r.bookingType, r]));
  return conflicts.map((c) => {
    const r = rules.get(c.bookingType);
    return { ...c, effectivePriority: r ? effectivePriority(r, examPeriod) : c.priority };
  });
}

// ---------------------------------------------------------------------------
// Creation (W2 / AP-03)
// ---------------------------------------------------------------------------
export async function createBooking(user: RequestUser, input: CreateBookingInput, ctx: BookingContext): Promise<BookingCreateResult> {
  if (user.role === 'student') {
    throw ruleError(403, ERROR_CODES.STUDENT_CANNOT_BOOK, 'RG-09', 'Les étudiants ne réservent pas de salle');
  }
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (startsAt.getTime() < Date.now() - PAST_TOLERANCE_MS) {
    throw AppError.unprocessable(ERROR_CODES.BOOKING_IN_PAST, 'Impossible de réserver un créneau passé');
  }
  const isEdt = ctx.apiClient?.channel === 'edt';
  const isR6 = ctx.apiClient?.channel === 'events';
  if (ctx.apiClient) {
    const allowed = ctx.apiClient.allowedBookingTypes;
    if (allowed.length && !allowed.includes(input.bookingType)) {
      throw new AppError(403, ERROR_CODES.BOOKING_TYPE_NOT_ALLOWED, `Le client ${ctx.apiClient.code} ne peut pas créer ce type de réservation`);
    }
    if (input.externalRef) {
      const existing = await repo.findByExternalRef(pool, ctx.apiClient.id, input.externalRef);
      if (existing) {
        const booking = await loadBooking(pool, existing.id);
        const outcome = (['confirmed', 'requested', 'pending_arbitration'] as const).find((s) => s === booking.status);
        if (!outcome) {
          throw AppError.conflict(`Référence ${input.externalRef} déjà utilisée (réservation ${booking.status})`, { bookingId: booking.id }, ERROR_CODES.IDEMPOTENCY_CONFLICT);
        }
        return { booking, outcome, warnings: ['IDEMPOTENT_REPLAY'], arbitration: null };
      }
    }
  }
  let edtDepartmentId: string | null = ctx.edtDepartmentId ?? null;
  if (isEdt && !edtDepartmentId) {
    edtDepartmentId = (await resolveEdtDepartment(pool, ctx.apiClient!, { departmentId: input.departmentId, departmentCode: input.departmentCode })).id;
  }
  const settings = await getSettings();

  const created = await withTransaction(async (tx) => {
    // Row lock on the room: concurrent requests for the same room are serialized here.
    const room = await roomsRepo.getRoomScope(tx.client, input.roomId, true);
    if (!room) throw AppError.notFound('Salle');
    const rule = await getRule(tx.client, input.bookingType);
    if (!ctx.apiClient && !rule.allowedRoles.includes(user.role)) {
      throw ruleError(403, ERROR_CODES.BOOKING_TYPE_NOT_ALLOWED, 'RG-09', `Votre profil ne permet pas de demander une réservation de type « ${rule.label} »`);
    }
    const altRequest: AlternativeRequest = {
      roomId: room.id,
      startsAt,
      endsAt,
      headcount: input.headcount,
      requiredEquipment: input.requiredEquipment,
      roomType: room.type,
      buildingId: room.buildingId,
      bookingType: input.bookingType,
      sessionKind: input.sessionKind ?? null,
      requesterDepartmentId: isEdt ? edtDepartmentId : user.departmentId,
      requesterFacultyId: user.facultyId ?? room.facultyId,
      edtDepartmentId: isEdt ? edtDepartmentId : null,
      applyDelays: !isEdt && !isR6,
    };
    const alternatives = () => buildAlternatives(tx.client, altRequest);

    const checked = await checkBookingRules(
      tx.client,
      {
        user,
        room,
        rule,
        bookingType: input.bookingType,
        sessionKind: input.sessionKind ?? null,
        headcount: input.headcount,
        requiredEquipment: input.requiredEquipment,
        startsAt,
        endsAt,
        isEdt,
        isR6,
        edtDepartmentId,
        settings,
        now: new Date(),
      },
      alternatives,
    );
    const priority = effectivePriority(rule, checked.examPeriod);
    const warnings = input.headcount > room.capacity && input.bookingType !== 'exam' ? ['OVER_NOMINAL_CAPACITY'] : [];
    if (checked.derogationId) warnings.push('CALENDAR_DEROGATION');
    const departmentId = isEdt ? edtDepartmentId : user.departmentId;
    const base: repo.NewBooking = {
      roomId: room.id,
      requesterId: user.id,
      departmentId,
      title: input.title,
      reason: input.reason || null,
      bookingType: input.bookingType,
      priority,
      status: 'requested',
      headcount: input.headcount,
      requiredEquipment: input.requiredEquipment,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      source: ctx.source,
      apiClientId: ctx.apiClient?.id ?? null,
      externalRef: input.externalRef ?? null,
      sessionKind: input.sessionKind ?? null,
      isEdt,
      calendarDerogationId: checked.derogationId,
    };

    const conflicts = await withEffectivePriorities(
      tx.client,
      await repo.findBlockingConflicts(tx.client, room.id, startsAt, endsAt),
      checked.examPeriod,
    );
    if (!conflicts.length) {
      // RG-09: every non-EDT booking is validated by the room manager (RG-03), unless the
      // requester is themselves entitled to validate it.
      const selfValidated = canValidateBooking(user, room, checked.assignedDepartmentId);
      const status: BookingStatus = isEdt || !rule.requiresApproval || selfValidated ? 'confirmed' : 'requested';
      const { id } = await repo.insertBooking(tx.client, {
        ...base,
        status,
        decidedById: status === 'confirmed' && !isEdt && rule.requiresApproval ? user.id : null,
      });
      await repo.insertEvent(tx.client, {
        bookingId: id,
        actorId: user.id,
        fromStatus: null,
        toStatus: status,
        note:
          status === 'requested'
            ? 'Demande soumise à la validation du gestionnaire de la salle (RG-09)'
            : ctx.apiClient
              ? `Créée via l'API (${ctx.apiClient.code})${isEdt ? ' — séance EDT' : ''}`
              : selfValidated && rule.requiresApproval
                ? 'Confirmée : le demandeur est gestionnaire de la salle'
                : null,
      });
      if (status === 'requested' && !ctx.suppressRequestNotification) {
        const managers = await usersRepo.findRoomManagerIdsAt(tx.client, room, checked.assignedDepartmentId);
        await notify(
          tx,
          managers.filter((m) => m !== user.id),
          {
            type: 'booking_requested',
            title: `Demande de réservation — ${room.code}`,
            body: `${user.firstName} ${user.lastName} demande ${room.code} (${rule.label}) le ${slotLabel(startsAt, endsAt)}.`,
            link: `/bookings/${id}`,
            data: { bookingId: id, roomId: room.id },
          },
        );
      }
      await ctx.beforeCommit?.(tx, { id, outcome: status as BookingCreateResult['outcome'] });
      tx.afterCommit(invalidateAvailabilityCaches);
      return { id, outcome: status as BookingCreateResult['outcome'], arbitrationId: null as string | null, warnings };
    }

    const highestExistingPriority = Math.min(...conflicts.map((c) => c.effectivePriority));
    if (rule.canTriggerArbitration && priority < highestExistingPriority) {
      const { id } = await repo.insertBooking(tx.client, { ...base, status: 'pending_arbitration' });
      await repo.insertEvent(tx.client, {
        bookingId: id,
        actorId: user.id,
        fromStatus: null,
        toStatus: 'pending_arbitration',
        note: 'Créneau pris par une réservation moins prioritaire : arbitrage requis (RG-08)',
      });
      const { arbitrationId } = await openArbitration(tx, {
        bookingId: id,
        title: input.title,
        requesterId: user.id,
        requesterDepartmentId: departmentId,
        room,
        assignedDepartmentId: checked.assignedDepartmentId,
        rule,
        priority,
        conflicts,
        startsAt,
        endsAt,
      });
      await ctx.beforeCommit?.(tx, { id, outcome: 'pending_arbitration' });
      tx.afterCommit(invalidateAvailabilityCaches);
      return { id, outcome: 'pending_arbitration' as const, arbitrationId, warnings };
    }

    throw ruleError(
      409,
      ERROR_CODES.BOOKING_CONFLICT,
      priority < highestExistingPriority ? 'RG-08' : 'RG-06',
      `Chevauchement : ${room.code} est déjà réservée sur ce créneau`,
      {
        conflicts: conflicts.map(conflictSummary),
        reason:
          priority < highestExistingPriority
            ? 'Ce type de réservation ne peut pas déclencher d’arbitrage.'
            : 'La réservation existante est de priorité égale ou supérieure.',
        alternatives: await alternatives(),
      },
    );
  });

  const booking = await loadBooking(pool, created.id);
  emitBookingChange('booking:created', booking, null, user.id);
  let arbitration: BookingCreateResult['arbitration'] = null;
  if (created.arbitrationId) {
    const arb = await repo.findArbitration(pool, created.arbitrationId);
    if (arb) {
      arbitration = { id: arb.id, status: arb.status, decision: arb.decision, reason: arb.reason, createdAt: arb.createdAt.toISOString() };
      emitArbitration('booking:arbitration_required', { arbitrationId: arb.id, booking, decision: null, userIds: [] });
    }
  }
  return { booking, outcome: created.outcome, warnings: created.warnings, arbitration };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------
export async function listBookings(user: RequestUser, q: BookingListQuery & { scope?: 'all' | 'manage' }): Promise<{ rows: Booking[]; meta: PaginationMeta }> {
  const scoped = isManagerRole(user);
  const { rows, total } = await repo.listBookings(pool, q, {
    userId: user.id,
    scopeSql: scoped ? (p) => bookingScopeSql(user, p, 'r', 'bk') : undefined,
    scopeOnly: scoped && q.scope === 'manage',
  });
  return { rows, meta: paginationMeta(q.page, q.pageSize, total) };
}

export async function listMyBookings(user: RequestUser, q: BookingListQuery): Promise<{ rows: Booking[]; meta: PaginationMeta }> {
  const { rows, total } = await repo.listBookings(pool, q, { userId: user.id, onlyMine: true });
  return { rows, meta: paginationMeta(q.page, q.pageSize, total) };
}

async function assertCanView(user: RequestUser, booking: Booking): Promise<{ room: roomsRepo.LockedRoom; validator: boolean; assigned: string | null }> {
  const room = await roomsRepo.getRoomScope(pool, booking.room.id);
  if (!room) throw AppError.notFound('Salle');
  const assigned = await assignedDept(pool, room.id, booking.startsAt, booking.endsAt);
  const validator = canValidateBooking(user, room, assigned);
  const visible =
    booking.requester.id === user.id || validator || canArbitrate(user, room, [booking.departmentId], assigned) ||
    (user.role === 'department_head' && !!user.departmentId && booking.departmentId === user.departmentId);
  if (!visible) {
    // Owners of a booking challenged by this request may consult it.
    const challenged = booking.arbitrationId
      ? await pool.query(
          `SELECT 1 FROM arbitration_conflicts ac JOIN bookings bk ON bk.id = ac.booking_id
            WHERE ac.arbitration_id = $1 AND bk.requester_id = $2`,
          [booking.arbitrationId, user.id],
        )
      : null;
    if (!challenged?.rowCount) throw AppError.forbidden('Vous ne pouvez pas consulter cette réservation');
  }
  return { room, validator, assigned };
}

export async function getBooking(user: RequestUser, id: string): Promise<Booking> {
  const booking = await loadBooking(pool, id);
  const { room, validator, assigned } = await assertCanView(user, booking);
  let arbitrable = false;
  if (booking.status === 'pending_arbitration' && booking.arbitrationId) {
    const arb = await repo.findArbitration(pool, booking.arbitrationId);
    if (arb) {
      const conflicts = await repo.findBookingsByIds(pool, arb.conflictIds);
      arbitrable = canArbitrate(user, room, [booking.departmentId, ...conflicts.map((c) => c.departmentId)], assigned);
    }
  }
  return {
    ...booking,
    permissions: permissionsFor(user, booking, room, validator, arbitrable),
    history: await repo.listEvents(pool, id),
  };
}

export async function getAlternatives(user: RequestUser, id: string, limit: number): Promise<BookingAlternative[]> {
  const booking = await loadBooking(pool, id);
  const { room } = await assertCanView(user, booking);
  const core = await repo.getBookingCore(pool, id);
  if (!core) throw AppError.notFound('Réservation');
  return buildAlternatives(pool, await altRequestFor(pool, core, room), { rooms: limit, slots: 3 });
}

export async function searchAlternatives(
  user: RequestUser,
  input: {
    roomId?: string;
    startsAt: string;
    endsAt: string;
    headcount: number;
    requiredEquipment?: string[];
    limit: number;
    bookingType?: BookingType;
  },
): Promise<BookingAlternative[]> {
  const room = input.roomId ? await roomsRepo.getRoomScope(pool, input.roomId) : null;
  return buildAlternatives(
    pool,
    {
      roomId: room?.id ?? null,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      headcount: input.headcount,
      requiredEquipment: input.requiredEquipment ?? [],
      roomType: room?.type ?? null,
      buildingId: room?.buildingId ?? null,
      bookingType: input.bookingType ?? null,
      requesterDepartmentId: user.departmentId,
      requesterFacultyId: user.facultyId,
      applyDelays: true,
    },
    { rooms: input.limit, slots: room ? 3 : 0 },
  );
}

// ---------------------------------------------------------------------------
// Workflow helpers
// ---------------------------------------------------------------------------
/** Locks the room first, then the booking (consistent lock ordering avoids deadlocks). */
async function lockRoomAndBooking(tx: Tx, bookingId: string) {
  const core = await repo.getBookingCore(tx.client, bookingId);
  if (!core) throw AppError.notFound('Réservation');
  const room = await roomsRepo.getRoomScope(tx.client, core.roomId, true);
  const booking = await repo.lockBooking(tx.client, bookingId);
  if (!room || !booking) throw AppError.notFound('Réservation');
  if (booking.roomId !== room.id) throw AppError.conflict('La réservation a été modifiée entre-temps, réessayez');
  return { room, booking };
}

interface Change {
  bookingId: string;
  previousStatus: BookingStatus | null;
  extraRooms?: string[];
}

async function emitChanges(changes: Change[], actorId: string): Promise<void> {
  for (const change of changes) {
    const booking = await repo.findBookingById(pool, change.bookingId);
    if (booking) emitBookingChange(eventForStatus(booking.status), booking, change.previousStatus, actorId, change.extraRooms);
  }
}

// ---------------------------------------------------------------------------
// Validation by the room manager (RG-03 / RE-05)
// ---------------------------------------------------------------------------
export async function approveBooking(user: RequestUser, id: string, note: string | undefined, ip: string | null): Promise<Booking> {
  const result = await withTransaction(async (tx) => {
    const { room, booking } = await lockRoomAndBooking(tx, id);
    const assigned = await assignedDept(tx.client, room.id, booking.startsAt, booking.endsAt);
    if (!canValidateBooking(user, room, assigned)) {
      throw AppError.forbidden('Seul le gestionnaire de la salle (RG-03), le doyen / SG ou le rectorat valide cette réservation');
    }
    if (booking.status !== 'requested') throw AppError.invalidTransition(booking.status, 'confirmed');
    if (booking.endsAt.getTime() < Date.now()) throw AppError.unprocessable(ERROR_CODES.BOOKING_IN_PAST, 'Ce créneau est déjà passé');
    if (room.status !== 'available') throw AppError.conflict(`La salle ${room.code} n'est pas disponible`, { rule: 'RG-14' }, ERROR_CODES.ROOM_UNAVAILABLE);
    const blocks = await repo.findActiveBlocks(tx.client, room.id, booking.startsAt, booking.endsAt);
    if (blocks.length) throw AppError.conflict('Salle indisponible (maintenance) sur ce créneau', { rule: 'RG-14' }, ERROR_CODES.ROOM_BLOCKED);

    const day = await getDayInfo(tx.client, localParts(booking.startsAt, TZ()).date);
    const conflicts = await withEffectivePriorities(
      tx.client,
      await repo.findBlockingConflicts(tx.client, room.id, booking.startsAt, booking.endsAt, [booking.id]),
      day.examPeriod,
    );
    if (conflicts.length) {
      const rule = await getRule(tx.client, booking.bookingType);
      const priority = effectivePriority(rule, day.examPeriod);
      if (rule.canTriggerArbitration && priority < Math.min(...conflicts.map((c) => c.effectivePriority))) {
        await repo.setStatus(tx.client, booking.id, 'pending_arbitration');
        await repo.insertEvent(tx.client, {
          bookingId: booking.id,
          actorId: user.id,
          fromStatus: 'requested',
          toStatus: 'pending_arbitration',
          note: 'Validée mais en conflit avec une réservation moins prioritaire : arbitrage requis (RG-08)',
        });
        const { arbitrationId } = await openArbitration(tx, {
          bookingId: booking.id,
          title: booking.title,
          requesterId: booking.requesterId,
          requesterDepartmentId: booking.departmentId,
          room,
          assignedDepartmentId: assigned,
          rule,
          priority,
          conflicts,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
        });
        return { previous: 'requested' as const, arbitrationId };
      }
      throw ruleError(409, ERROR_CODES.BOOKING_CONFLICT, 'RG-06', 'Ce créneau est déjà occupé par une réservation de priorité égale ou supérieure', {
        conflicts: conflicts.map(conflictSummary),
      });
    }

    await repo.setStatus(tx.client, booking.id, 'confirmed', { decidedById: user.id, decisionNote: note ?? null });
    await repo.insertEvent(tx.client, { bookingId: booking.id, actorId: user.id, fromStatus: 'requested', toStatus: 'confirmed', note });
    await notify(tx, [booking.requesterId], {
      type: 'booking_confirmed',
      title: 'Réservation validée',
      body: `« ${booking.title} » en ${room.code} le ${slotLabel(booking.startsAt, booking.endsAt)} est confirmée.`,
      link: `/bookings/${booking.id}`,
      data: { bookingId: booking.id },
    });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'booking.approved',
      entityType: 'booking',
      entityId: booking.id,
      details: { roomCode: room.code },
      reason: note ?? null,
      before: { status: 'requested' },
      after: { status: 'confirmed' },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateAvailabilityCaches);
    return { previous: 'requested' as const, arbitrationId: null as string | null };
  });
  const booking = await loadBooking(pool, id);
  emitBookingChange(eventForStatus(booking.status), booking, result.previous, user.id);
  if (result.arbitrationId) {
    emitArbitration('booking:arbitration_required', { arbitrationId: result.arbitrationId, booking, decision: null, userIds: [] });
  }
  return getBooking(user, id);
}

export async function refuseBooking(user: RequestUser, id: string, note: string, ip: string | null): Promise<Booking> {
  await withTransaction(async (tx) => {
    const { room, booking } = await lockRoomAndBooking(tx, id);
    const assigned = await assignedDept(tx.client, room.id, booking.startsAt, booking.endsAt);
    if (!canValidateBooking(user, room, assigned)) {
      throw AppError.forbidden('Seul le gestionnaire de la salle (RG-03), le doyen / SG ou le rectorat statue sur cette demande');
    }
    if (booking.status !== 'requested') throw AppError.invalidTransition(booking.status, 'refused');
    await repo.setStatus(tx.client, booking.id, 'refused', { decidedById: user.id, decisionNote: note });
    await repo.insertEvent(tx.client, { bookingId: booking.id, actorId: user.id, fromStatus: 'requested', toStatus: 'refused', note });
    await notify(tx, [booking.requesterId], {
      type: 'booking_refused',
      title: 'Demande de réservation refusée',
      body: `« ${booking.title} » en ${room.code} : ${note}`,
      link: `/bookings/${booking.id}`,
      data: { bookingId: booking.id },
    });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'booking.refused',
      entityType: 'booking',
      entityId: booking.id,
      reason: note,
      before: { status: 'requested' },
      after: { status: 'refused' },
      ipAddress: ip,
    });
  });
  const booking = await loadBooking(pool, id);
  emitBookingChange('booking:cancelled', booking, 'requested', user.id);
  return getBooking(user, id);
}

// ---------------------------------------------------------------------------
// Cancellation (RE-06: the slot is released immediately)
// ---------------------------------------------------------------------------
export async function cancelBooking(user: RequestUser, id: string, reason: string | undefined, ip: string | null): Promise<Booking> {
  const changes = await cancelBookingTx(user, id, reason, ip);
  await emitChanges(changes, user.id);
  return getBooking(user, id);
}

/** Cancellation shared by the web and the external API (R2/R6 cancel their own bookings). */
export async function cancelBookingTx(
  user: RequestUser,
  id: string,
  reason: string | undefined,
  ip: string | null,
  options: { apiClientId?: string } = {},
): Promise<Change[]> {
  return withTransaction(async (tx) => {
    const { room, booking } = await lockRoomAndBooking(tx, id);
    const isOwner = booking.requesterId === user.id;
    const assigned = await assignedDept(tx.client, room.id, booking.startsAt, booking.endsAt);
    const manager = !options.apiClientId && canValidateBooking(user, room, assigned);
    if (!isOwner && !manager) throw AppError.forbidden('Vous ne pouvez pas annuler cette réservation');
    if (!ACTIVE_BOOKING_STATUSES.includes(booking.status)) throw AppError.invalidTransition(booking.status, 'cancelled');
    if (booking.endsAt.getTime() < Date.now()) throw AppError.unprocessable(ERROR_CODES.BOOKING_IN_PAST, 'Cette réservation est terminée');

    const out: Change[] = [{ bookingId: booking.id, previousStatus: booking.status }];
    await repo.setStatus(tx.client, booking.id, 'cancelled', {
      cancelledById: user.id,
      cancellationReason: reason ?? (isOwner ? 'Annulée par le demandeur' : 'Annulée par le gestionnaire'),
    });
    await repo.insertEvent(tx.client, { bookingId: booking.id, actorId: user.id, fromStatus: booking.status, toStatus: 'cancelled', note: reason });

    if (booking.status === 'pending_arbitration') {
      const own = await repo.findPendingArbitrationForBooking(tx.client, booking.id, true);
      if (own) await repo.closeArbitration(tx.client, own.id, { status: 'cancelled', decision: null, resolvedById: user.id, note: 'Demande annulée' });
    }

    // A challenged booking disappeared: if no conflict remains, the prioritary request is confirmed automatically.
    const challenged = await repo.findPendingArbitrationsChallenging(tx.client, booking.id);
    for (const arb of challenged) {
      const incoming = await repo.lockBooking(tx.client, arb.incomingBookingId);
      if (!incoming || incoming.status !== 'pending_arbitration') continue;
      const remaining = await repo.findBlockingConflicts(tx.client, room.id, incoming.startsAt, incoming.endsAt, [incoming.id]);
      if (remaining.length) continue;
      await repo.setStatus(tx.client, incoming.id, 'confirmed', { decidedById: null, decisionNote: 'Créneau libéré : confirmée automatiquement' });
      await repo.insertEvent(tx.client, {
        bookingId: incoming.id,
        actorId: null,
        fromStatus: 'pending_arbitration',
        toStatus: 'confirmed',
        note: 'Les réservations en conflit ont été annulées : arbitrage sans objet',
      });
      await repo.closeArbitration(tx.client, arb.id, {
        status: 'resolved',
        decision: 'favor_incoming',
        resolvedById: null,
        note: 'Résolu automatiquement : créneau libéré',
      });
      await notify(tx, [incoming.requesterId], {
        type: 'booking_confirmed',
        title: 'Réservation confirmée',
        body: `Le créneau de « ${incoming.title} » en ${room.code} s'est libéré : votre réservation est confirmée.`,
        link: `/bookings/${incoming.id}`,
        data: { bookingId: incoming.id, arbitrationId: arb.id },
      });
      out.push({ bookingId: incoming.id, previousStatus: 'pending_arbitration' });
    }

    if (!isOwner) {
      await notify(tx, [booking.requesterId], {
        type: 'booking_cancelled',
        title: 'Réservation annulée',
        body: `« ${booking.title} » en ${room.code} le ${slotLabel(booking.startsAt, booking.endsAt)} a été annulée${reason ? ` : ${reason}` : ''}.`,
        link: `/bookings/${booking.id}`,
        data: { bookingId: booking.id },
      });
    }
    await writeAudit(tx.client, {
      actorId: user.id,
      action: isOwner ? 'booking.cancelled' : 'booking.cancelled_by_manager',
      entityType: 'booking',
      entityId: booking.id,
      reason: reason ?? null,
      before: { status: booking.status },
      after: { status: 'cancelled' },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateAvailabilityCaches);
    return out;
  });
}

// ---------------------------------------------------------------------------
// Arbitration (RG-08 / RE-04)
// ---------------------------------------------------------------------------
export async function arbitrate(user: RequestUser, bookingId: string, input: BookingArbitrateInput, ip: string | null): Promise<Arbitration> {
  const arbitrationRef =
    (await repo.findPendingArbitrationForBooking(pool, bookingId)) ??
    (await repo.findPendingArbitrationsChallenging(pool, bookingId))[0] ??
    null;
  if (!arbitrationRef) throw AppError.notFound('Arbitrage en attente');

  const outcome = await withTransaction(async (tx) => {
    const room = await roomsRepo.getRoomScope(tx.client, arbitrationRef.roomId, true);
    const arb = await repo.findArbitration(tx.client, arbitrationRef.id, true);
    if (!room || !arb) throw AppError.notFound('Arbitrage');
    if (arb.status !== 'pending') throw AppError.conflict('Cet arbitrage a déjà été rendu');
    const incoming = await repo.lockBooking(tx.client, arb.incomingBookingId);
    if (!incoming || incoming.status !== 'pending_arbitration') throw AppError.conflict('La demande prioritaire n’est plus en attente');
    const conflicts: repo.LockedBooking[] = [];
    for (const cid of [...arb.conflictIds].sort()) {
      const c = await repo.lockBooking(tx.client, cid);
      if (c) conflicts.push(c);
    }
    const departments = [incoming.departmentId, ...conflicts.map((c) => c.departmentId)];
    const assigned = await assignedDept(tx.client, room.id, incoming.startsAt, incoming.endsAt);
    if (!canArbitrate(user, room, departments, assigned)) {
      throw AppError.forbidden(
        isInterDepartment(departments)
          ? 'Conflit entre deux départements : arbitrage réservé au doyen / SG (N2) ou au rectorat (RG-08)'
          : 'Vous ne pouvez pas arbitrer ce conflit (gestionnaire de la salle, RG-03)',
      );
    }

    const changes: Change[] = [];
    const decision: ArbitrationDecision = input.decision;
    const slot = slotLabel(incoming.startsAt, incoming.endsAt);
    const details: Record<string, unknown> = { decision, relocated: [] as string[], cancelled: [] as string[] };

    if (decision === 'favor_incoming') {
      for (const c of conflicts) {
        if (c.status !== 'confirmed' && c.status !== 'pending_arbitration') continue;
        let relocatedTo: roomsRepo.LockedRoom | null = null;
        if (input.relocateDisplaced && c.status === 'confirmed') {
          const candidates = await findAlternativeRooms(tx.client, await altRequestFor(tx.client, c, room), 3);
          for (const candidate of candidates) {
            const target = await roomsRepo.getRoomScope(tx.client, candidate.id, true);
            if (!target || target.status !== 'available') continue;
            const busy = await repo.findBlockingConflicts(tx.client, target.id, c.startsAt, c.endsAt, [c.id]);
            const blocked = await repo.findActiveBlocks(tx.client, target.id, c.startsAt, c.endsAt);
            if (busy.length || blocked.length) continue;
            await repo.moveToRoom(tx.client, c.id, target.id, 'confirmed');
            relocatedTo = target;
            break;
          }
        }
        if (relocatedTo) {
          await repo.insertEvent(tx.client, {
            bookingId: c.id,
            actorId: user.id,
            fromStatus: c.status,
            toStatus: 'confirmed',
            note: `Déplacée de ${room.code} vers ${relocatedTo.code} suite à arbitrage`,
          });
          await notify(tx, [c.requesterId], {
            type: 'booking_relocated',
            title: 'Réservation déplacée suite à un arbitrage',
            body: `« ${c.title} » (${slotLabel(c.startsAt, c.endsAt)}) a été déplacée de ${room.code} vers ${relocatedTo.code}. Motif : ${input.note}`,
            link: `/bookings/${c.id}`,
            data: { bookingId: c.id, fromRoomId: room.id, toRoomId: relocatedTo.id, arbitrationId: arb.id },
          });
          (details.relocated as string[]).push(c.id);
          changes.push({ bookingId: c.id, previousStatus: c.status, extraRooms: [`room:${room.id}`, `building:${room.buildingId}`] });
        } else {
          await repo.setStatus(tx.client, c.id, 'cancelled', {
            cancelledById: user.id,
            cancellationReason: `Arbitrage en faveur de « ${incoming.title} » : ${input.note}`,
          });
          await repo.insertEvent(tx.client, {
            bookingId: c.id,
            actorId: user.id,
            fromStatus: c.status,
            toStatus: 'cancelled',
            note: `Arbitrage : priorité accordée à « ${incoming.title} »`,
          });
          const alternatives = await buildAlternatives(tx.client, await altRequestFor(tx.client, c, room), { rooms: 3, slots: 2 });
          await notify(tx, [c.requesterId], {
            type: 'booking_cancelled',
            title: 'Réservation déplacée par arbitrage : choisissez une alternative',
            body: `« ${c.title} » en ${room.code} (${slotLabel(c.startsAt, c.endsAt)}) cède la place à une réservation prioritaire. Motif : ${input.note}`,
            link: `/bookings/${c.id}`,
            data: { bookingId: c.id, arbitrationId: arb.id, alternatives },
          });
          (details.cancelled as string[]).push(c.id);
          changes.push({ bookingId: c.id, previousStatus: c.status });
          if (c.status === 'pending_arbitration') {
            const own = await repo.findPendingArbitrationForBooking(tx.client, c.id, true);
            if (own) await repo.closeArbitration(tx.client, own.id, { status: 'cancelled', decision: null, resolvedById: user.id, note: 'Supplantée par un autre arbitrage' });
          }
        }
      }
      const remaining = await repo.findBlockingConflicts(tx.client, room.id, incoming.startsAt, incoming.endsAt, [incoming.id]);
      if (remaining.some((r) => r.status === 'confirmed')) {
        throw AppError.conflict(
          'De nouvelles réservations occupent ce créneau : relancez l’arbitrage',
          { conflicts: remaining.map(conflictSummary) },
          ERROR_CODES.BOOKING_CONFLICT,
        );
      }
      await repo.setStatus(tx.client, incoming.id, 'confirmed', { decidedById: user.id, decisionNote: input.note });
      await repo.insertEvent(tx.client, { bookingId: incoming.id, actorId: user.id, fromStatus: 'pending_arbitration', toStatus: 'confirmed', note: input.note });
      await notify(tx, [incoming.requesterId], {
        type: 'booking_confirmed',
        title: 'Arbitrage rendu : réservation confirmée',
        body: `« ${incoming.title} » en ${room.code} le ${slot} est confirmée. ${input.note}`,
        link: `/bookings/${incoming.id}`,
        data: { bookingId: incoming.id, arbitrationId: arb.id, decision },
      });
      changes.push({ bookingId: incoming.id, previousStatus: 'pending_arbitration' });
    } else {
      await repo.setStatus(tx.client, incoming.id, 'refused', { decidedById: user.id, decisionNote: input.note });
      await repo.insertEvent(tx.client, { bookingId: incoming.id, actorId: user.id, fromStatus: 'pending_arbitration', toStatus: 'refused', note: input.note });
      const alternatives = await buildAlternatives(tx.client, await altRequestFor(tx.client, incoming, room), { rooms: 3, slots: 2 });
      await notify(tx, [incoming.requesterId], {
        type: 'booking_refused',
        title: 'Arbitrage rendu : demande non retenue',
        body: `Les réservations existantes en ${room.code} le ${slot} sont maintenues. ${input.note}`,
        link: `/bookings/${incoming.id}`,
        data: { bookingId: incoming.id, arbitrationId: arb.id, decision, alternatives },
      });
      changes.push({ bookingId: incoming.id, previousStatus: 'pending_arbitration' });
    }

    await repo.closeArbitration(tx.client, arb.id, { status: 'resolved', decision, resolvedById: user.id, note: input.note });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'arbitration.resolved',
      entityType: 'arbitration',
      entityId: arb.id,
      details: { ...details, incomingBookingId: incoming.id, conflictIds: arb.conflictIds, interDepartment: isInterDepartment(departments) },
      reason: input.note,
      before: { incoming: 'pending_arbitration', conflicts: conflicts.map((c) => ({ id: c.id, status: c.status, roomId: c.roomId })) },
      after: { decision },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateAvailabilityCaches);
    return { arbitrationId: arb.id, changes, decision, userIds: [incoming.requesterId, ...conflicts.map((c) => c.requesterId)] };
  });

  await emitChanges(outcome.changes, user.id);
  const incomingBooking = await loadBooking(pool, arbitrationRef.incomingBookingId);
  emitArbitration('booking:arbitration_resolved', {
    arbitrationId: outcome.arbitrationId,
    booking: incomingBooking,
    decision: outcome.decision,
    userIds: outcome.userIds,
  });
  return getArbitration(user, outcome.arbitrationId);
}

async function hydrateArbitration(
  user: RequestUser,
  row: repo.ArbitrationRow,
): Promise<{ arbitration: Arbitration; allowed: boolean } | null> {
  const [incoming, conflicts, room, roomScope] = await Promise.all([
    repo.findBookingById(pool, row.incomingBookingId),
    repo.findBookingsByIds(pool, row.conflictIds),
    roomsRepo.findRoomSummary(pool, row.roomId),
    roomsRepo.getRoomScope(pool, row.roomId),
  ]);
  if (!incoming || !room || !roomScope) return null;
  const assigned = await assignedDept(pool, roomScope.id, incoming.startsAt, incoming.endsAt);
  const allowed = canArbitrate(user, roomScope, [incoming.departmentId, ...conflicts.map((c) => c.departmentId)], assigned);
  const resolvedBy = row.resolvedById ? await usersRepo.findAuthUserById(pool, row.resolvedById) : null;
  return {
    allowed,
    arbitration: {
      id: row.id,
      status: row.status,
      decision: row.decision,
      reason: row.reason,
      createdAt: row.createdAt.toISOString(),
      room,
      incoming,
      conflicts,
      resolvedBy: resolvedBy
        ? { id: resolvedBy.id, firstName: resolvedBy.firstName, lastName: resolvedBy.lastName, role: resolvedBy.role }
        : null,
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      resolutionNote: row.resolutionNote,
      canResolve: row.status === 'pending' && allowed,
    },
  };
}

/** Arbitration queue: only cases within the user's arbitration scope. */
export async function listArbitrations(user: RequestUser, status: ArbitrationListStatus): Promise<Arbitration[]> {
  const rows = await repo.listArbitrations(pool, status);
  const hydrated = await Promise.all(rows.map((r) => hydrateArbitration(user, r)));
  return hydrated.filter((h) => h?.allowed).map((h) => h!.arbitration);
}

export async function getArbitration(user: RequestUser, id: string): Promise<Arbitration> {
  const row = await repo.findArbitration(pool, id);
  if (!row) throw AppError.notFound('Arbitrage');
  const hydrated = await hydrateArbitration(user, row);
  if (!hydrated) throw AppError.notFound('Arbitrage');
  if (!hydrated.allowed) throw AppError.forbidden('Cet arbitrage ne relève pas de votre périmètre');
  return hydrated.arbitration;
}

// ---------------------------------------------------------------------------
// Relocation (maintenance-impacted bookings, manual moves, one-click alternative)
// ---------------------------------------------------------------------------
export async function relocateBooking(
  user: RequestUser,
  id: string,
  input: { roomId: string; note?: string },
  ip: string | null,
): Promise<Booking> {
  const core = await repo.getBookingCore(pool, id);
  if (!core) throw AppError.notFound('Réservation');
  if (core.roomId === input.roomId) throw AppError.badRequest('La réservation est déjà dans cette salle');
  const settings = await getSettings();

  const change = await withTransaction(async (tx) => {
    // Lock both rooms in a deterministic order to avoid deadlocks.
    const [firstId, secondId] = [core.roomId, input.roomId].sort();
    const first = await roomsRepo.getRoomScope(tx.client, firstId, true);
    const second = await roomsRepo.getRoomScope(tx.client, secondId, true);
    const source = first?.id === core.roomId ? first : second;
    const target = first?.id === input.roomId ? first : second;
    if (!source || !target) throw AppError.notFound('Salle');
    const booking = await repo.lockBooking(tx.client, id);
    if (!booking || booking.roomId !== source.id) throw AppError.conflict('La réservation a été modifiée entre-temps, réessayez');

    const isOwner = booking.requesterId === user.id;
    const [srcAssigned, tgtAssigned] = await Promise.all([
      assignedDept(tx.client, source.id, booking.startsAt, booking.endsAt),
      assignedDept(tx.client, target.id, booking.startsAt, booking.endsAt),
    ]);
    const manager = canValidateBooking(user, source, srcAssigned) || canValidateBooking(user, target, tgtAssigned);
    if (!isOwner && !manager) throw AppError.forbidden('Vous ne pouvez pas déplacer cette réservation');
    if (booking.status !== 'confirmed' && booking.status !== 'requested') throw AppError.invalidTransition(booking.status, booking.status);
    if (booking.endsAt.getTime() < Date.now()) throw AppError.unprocessable(ERROR_CODES.BOOKING_IN_PAST, 'Cette réservation est terminée');

    const rule = await getRule(tx.client, booking.bookingType);
    // The target room must satisfy every blocking rule (RG-04/05/06/07/14, RG-02 for the EDT).
    await checkBookingRules(
      tx.client,
      {
        user,
        room: target,
        rule,
        bookingType: booking.bookingType,
        sessionKind: booking.sessionKind,
        headcount: booking.headcount,
        requiredEquipment: booking.requiredEquipment,
        startsAt: booking.startsAt,
        endsAt: booking.endsAt,
        isEdt: booking.isEdt,
        isR6: false,
        edtDepartmentId: booking.isEdt ? booking.departmentId : null,
        settings,
        now: new Date(),
        skipDelays: true,
      },
      async () => [],
    );
    const busy = await repo.findBlockingConflicts(tx.client, target.id, booking.startsAt, booking.endsAt, [booking.id]);
    if (busy.length) {
      throw ruleError(409, ERROR_CODES.BOOKING_CONFLICT, 'RG-06', `Chevauchement : ${target.code} est déjà occupée sur ce créneau`, { conflicts: busy.map(conflictSummary) });
    }

    const newStatus: BookingStatus =
      booking.status === 'confirmed' && !booking.isEdt && rule.requiresApproval && !canValidateBooking(user, target, tgtAssigned) ? 'requested' : booking.status;
    await repo.moveToRoom(tx.client, booking.id, target.id, newStatus);
    await repo.insertEvent(tx.client, {
      bookingId: booking.id,
      actorId: user.id,
      fromStatus: booking.status,
      toStatus: newStatus,
      note: `Déplacée de ${source.code} vers ${target.code}${input.note ? ` — ${input.note}` : ''}`,
    });
    if (!isOwner) {
      await notify(tx, [booking.requesterId], {
        type: 'booking_relocated',
        title: 'Réservation déplacée',
        body: `« ${booking.title} » (${slotLabel(booking.startsAt, booking.endsAt)}) a été déplacée de ${source.code} vers ${target.code}.`,
        link: `/bookings/${booking.id}`,
        data: { bookingId: booking.id, fromRoomId: source.id, toRoomId: target.id },
      });
    }
    if (newStatus === 'requested') {
      const managers = await usersRepo.findRoomManagerIdsAt(tx.client, target, tgtAssigned);
      await notify(tx, managers.filter((m) => m !== user.id), {
        type: 'booking_requested',
        title: `Demande de réservation — ${target.code}`,
        body: `« ${booking.title} » (${slotLabel(booking.startsAt, booking.endsAt)}) est déplacée vers ${target.code} et attend votre validation.`,
        link: `/bookings/${booking.id}`,
        data: { bookingId: booking.id, roomId: target.id },
      });
    }
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'booking.relocated',
      entityType: 'booking',
      entityId: booking.id,
      reason: input.note ?? null,
      before: { roomCode: source.code, status: booking.status },
      after: { roomCode: target.code, status: newStatus },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateAvailabilityCaches);
    return { bookingId: booking.id, previousStatus: booking.status, extraRooms: [`room:${source.id}`, `building:${source.buildingId}`] };
  });
  await emitChanges([change], user.id);
  return getBooking(user, id);
}

// ---------------------------------------------------------------------------
// RG-11: actual use declared by the holder (non-EDT bookings, after the start)
// ---------------------------------------------------------------------------
export async function declareUsage(user: RequestUser, id: string, used: boolean, ip: string | null): Promise<Booking> {
  await withTransaction(async (tx) => {
    const { room, booking } = await lockRoomAndBooking(tx, id);
    const assigned = await assignedDept(tx.client, room.id, booking.startsAt, booking.endsAt);
    if (booking.requesterId !== user.id && !canValidateBooking(user, room, assigned)) {
      throw AppError.forbidden("Seul le réservant (ou le gestionnaire de la salle) déclare l'utilisation de la salle");
    }
    if (booking.isEdt) {
      throw AppError.unprocessable(ERROR_CODES.INVALID_TRANSITION, "Séance EDT : l'utilisation est mesurée par l'ouverture de l'appel dans R2 (RG-11)");
    }
    if (booking.status !== 'confirmed') throw AppError.invalidTransition(booking.status, 'usage');
    if (booking.startsAt.getTime() > Date.now()) {
      throw AppError.unprocessable(ERROR_CODES.INVALID_TRANSITION, "L'utilisation se déclare après le début du créneau (RG-11)");
    }
    await repo.declareUsage(tx.client, booking.id, used, user.id);
    await repo.insertEvent(tx.client, {
      bookingId: booking.id,
      actorId: user.id,
      fromStatus: booking.status,
      toStatus: booking.status,
      note: used ? 'Utilisation déclarée : salle utilisée' : 'Utilisation déclarée : salle non utilisée',
    });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'booking.usage_declared',
      entityType: 'booking',
      entityId: booking.id,
      before: { usageStatus: booking.usageStatus },
      after: { usageStatus: used ? 'used' : 'not_used' },
      ipAddress: ip,
    });
  });
  return getBooking(user, id);
}
