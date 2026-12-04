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
  type PaginationMeta,
  type PriorityRule,
} from '@r13/shared';
import { pool, withTransaction, type Queryable, type Tx } from '../../config/database';
import { cacheInvalidate, CACHE_KEYS } from '../../config/redis';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { canArbitrate, canManageRoom, isManagerRole, roomScopeSql, type RoomScopeInfo } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import { formatMinutes, slotLabel } from '../../shared/utils/format';
import * as roomsRepo from '../rooms/rooms.repository';
import * as usersRepo from '../users/users.repository';
import { getRule } from '../priorities/priorities.service';
import { notify } from '../notifications/notifications.service';
import * as repo from './bookings.repository';
import { buildAlternatives, findAlternativeRooms, type AlternativeRequest } from './bookings.alternatives';
import { emitArbitration, emitBookingChange, eventForStatus } from './bookings.events';
import type { ArbitrationListStatus, BookingContext, CreateBookingInput } from './bookings.types';

/** Requests starting slightly in the past (clock skew, slow forms) are tolerated. */
const PAST_TOLERANCE_MS = 5 * 60 * 1000;

function conflictSummary(c: repo.ConflictRow) {
  return {
    id: c.id,
    title: c.title,
    bookingType: c.bookingType,
    priority: c.priority,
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

function permissionsFor(user: RequestUser, booking: Booking, room: RoomScopeInfo, arbitrable: boolean) {
  const isOwner = booking.requester.id === user.id;
  const manager = canManageRoom(user, room);
  const notEnded = new Date(booking.endsAt).getTime() > Date.now();
  const active = ACTIVE_BOOKING_STATUSES.includes(booking.status);
  return {
    canCancel: active && notEnded && (isOwner || manager),
    canApprove: booking.status === 'requested' && notEnded && manager,
    canArbitrate: booking.status === 'pending_arbitration' && arbitrable,
    canRelocate: (booking.status === 'confirmed' || booking.status === 'requested') && notEnded && (isOwner || manager),
  };
}

// ---------------------------------------------------------------------------
// Arbitration opening (shared by creation and approval)
// ---------------------------------------------------------------------------
async function openArbitration(
  tx: Tx,
  input: {
    bookingId: string;
    title: string;
    requesterId: string;
    requesterDepartmentId: string | null;
    room: roomsRepo.LockedRoom;
    rule: PriorityRule;
    conflicts: repo.ConflictRow[];
    startsAt: Date;
    endsAt: Date;
  },
): Promise<{ arbitrationId: string; notifiedUserIds: string[] }> {
  const { room, rule, conflicts } = input;
  const reason =
    `Demande « ${rule.label} » (priorité ${rule.priority}) en conflit avec ` +
    conflicts.map((c) => `« ${c.title} » (priorité ${c.priority})`).join(', ') +
    `. Aucune réservation existante n'est modifiée sans décision d'un arbitre.`;
  const arb = await repo.insertArbitration(tx.client, {
    roomId: room.id,
    incomingBookingId: input.bookingId,
    reason,
    conflictIds: conflicts.map((c) => c.id),
  });
  const departments = [input.requesterDepartmentId, ...conflicts.map((c) => c.departmentId)];
  const intraDepartment = departments.every((d) => d && d === departments[0]) ? departments[0] : null;
  const arbitrators = (await usersRepo.findArbitratorIds(tx.client, room.id, intraDepartment)).filter(
    (id) => id !== input.requesterId,
  );
  const slot = slotLabel(input.startsAt, input.endsAt);
  await notify(tx, arbitrators, {
    type: 'arbitration_required',
    title: `Arbitrage requis — ${room.code}`,
    body: `« ${input.title} » (${rule.label}) chevauche ${conflicts.length} réservation(s) de priorité inférieure le ${slot}.`,
    link: `/bookings/arbitration?focus=${arb.id}`,
    data: { arbitrationId: arb.id, bookingId: input.bookingId, roomId: room.id },
  });
  for (const c of conflicts) {
    if (c.requesterId === input.requesterId) continue;
    await notify(tx, [c.requesterId], {
      type: 'arbitration_opened',
      title: 'Votre réservation fait l’objet d’un arbitrage',
      body: `Une demande prioritaire (${rule.label}) chevauche « ${c.title} » en ${room.code} le ${slotLabel(c.startsAt, c.endsAt)}. Votre réservation reste confirmée jusqu’à la décision.`,
      link: `/bookings/${c.id}`,
      data: { arbitrationId: arb.id, bookingId: c.id, incomingBookingId: input.bookingId },
    });
  }
  await notify(tx, [input.requesterId], {
    type: 'arbitration_opened',
    title: 'Demande transmise en arbitrage',
    body: `Le créneau ${slot} en ${room.code} est occupé par une réservation de priorité inférieure. Un arbitre doit statuer.`,
    link: `/bookings/${input.bookingId}`,
    data: { arbitrationId: arb.id, bookingId: input.bookingId },
  });
  return { arbitrationId: arb.id, notifiedUserIds: [...arbitrators, ...conflicts.map((c) => c.requesterId)] };
}

// ---------------------------------------------------------------------------
// Creation
// ---------------------------------------------------------------------------
export async function createBooking(user: RequestUser, input: CreateBookingInput, ctx: BookingContext): Promise<BookingCreateResult> {
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (startsAt.getTime() < Date.now() - PAST_TOLERANCE_MS) {
    throw AppError.unprocessable(ERROR_CODES.BOOKING_IN_PAST, 'Impossible de réserver un créneau passé');
  }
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
        if (!outcome) throw AppError.conflict(`Référence ${input.externalRef} déjà utilisée (réservation ${booking.status})`);
        return { booking, outcome, warnings: ['IDEMPOTENT_REPLAY'], arbitration: null };
      }
    }
  }

  const created = await withTransaction(async (tx) => {
    // Row lock on the room: concurrent requests for the same room are serialized here.
    const room = await roomsRepo.getRoomScope(tx.client, input.roomId, true);
    if (!room) throw AppError.notFound('Salle');
    const rule = await getRule(tx.client, input.bookingType);
    if (!rule.allowedRoles.includes(user.role)) {
      throw new AppError(
        403,
        ERROR_CODES.BOOKING_TYPE_NOT_ALLOWED,
        `Votre profil ne permet pas de demander une réservation de type « ${rule.label} »`,
      );
    }
    const durationMin = Math.round((endsAt.getTime() - startsAt.getTime()) / 60000);
    if (durationMin > rule.maxDurationMinutes) {
      throw AppError.unprocessable(
        ERROR_CODES.DURATION_EXCEEDED,
        `Durée maximale pour « ${rule.label} » : ${formatMinutes(rule.maxDurationMinutes)}`,
        { maxDurationMinutes: rule.maxDurationMinutes },
      );
    }
    if (rule.minNoticeMinutes > 0 && startsAt.getTime() - Date.now() < rule.minNoticeMinutes * 60000) {
      throw AppError.unprocessable(
        ERROR_CODES.INSUFFICIENT_NOTICE,
        `« ${rule.label} » doit être demandé au moins ${formatMinutes(rule.minNoticeMinutes)} à l'avance`,
        { minNoticeMinutes: rule.minNoticeMinutes },
      );
    }

    const altRequest: AlternativeRequest = {
      roomId: room.id,
      startsAt,
      endsAt,
      headcount: input.headcount,
      requiredEquipment: input.requiredEquipment,
      roomType: room.type,
      buildingId: room.buildingId,
    };
    const alternatives = () => buildAlternatives(tx.client, altRequest);

    if (room.status !== 'available') {
      throw AppError.conflict(
        `La salle ${room.code} est ${room.status === 'maintenance' ? 'en maintenance' : 'inactive'}`,
        { alternatives: await alternatives() },
        ERROR_CODES.ROOM_UNAVAILABLE,
      );
    }
    if (input.headcount > room.maxCapacity) {
      throw AppError.unprocessable(
        ERROR_CODES.CAPACITY_EXCEEDED,
        `Effectif (${input.headcount}) supérieur à la capacité maximale de ${room.code} (${room.maxCapacity})`,
        { capacity: room.capacity, maxCapacity: room.maxCapacity, alternatives: await alternatives() },
      );
    }
    const roomEquipment = await roomsRepo.getRoomEquipmentCodes(tx.client, room.id);
    const missing = input.requiredEquipment.filter((code) => !roomEquipment.includes(code));
    if (missing.length) {
      throw AppError.unprocessable(ERROR_CODES.EQUIPMENT_MISSING, `Équipement manquant dans ${room.code}`, {
        missing,
        alternatives: await alternatives(),
      });
    }
    const blocks = await repo.findActiveBlocks(tx.client, room.id, startsAt, endsAt);
    if (blocks.length) {
      throw AppError.conflict(
        `La salle ${room.code} est bloquée pour maintenance sur ce créneau`,
        { blocks: blocks.map((b) => ({ startsAt: b.startsAt, endsAt: b.endsAt, reason: b.reason })), alternatives: await alternatives() },
        ERROR_CODES.ROOM_BLOCKED,
      );
    }

    const warnings = input.headcount > room.capacity ? ['OVER_NOMINAL_CAPACITY'] : [];
    const base: repo.NewBooking = {
      roomId: room.id,
      requesterId: user.id,
      departmentId: user.departmentId,
      title: input.title,
      reason: input.reason || null,
      bookingType: input.bookingType,
      priority: rule.priority,
      status: 'requested',
      headcount: input.headcount,
      requiredEquipment: input.requiredEquipment,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      source: ctx.source,
      apiClientId: ctx.apiClient?.id ?? null,
      externalRef: input.externalRef ?? null,
    };

    const conflicts = await repo.findBlockingConflicts(tx.client, room.id, startsAt, endsAt);
    if (!conflicts.length) {
      const canManage = canManageRoom(user, room);
      const status: BookingStatus = rule.requiresApproval && !canManage ? 'requested' : 'confirmed';
      const { id } = await repo.insertBooking(tx.client, {
        ...base,
        status,
        decidedById: status === 'confirmed' && rule.requiresApproval ? user.id : null,
      });
      await repo.insertEvent(tx.client, {
        bookingId: id,
        actorId: user.id,
        fromStatus: null,
        toStatus: status,
        note: status === 'requested' ? 'Demande soumise à validation' : ctx.apiClient ? `Créée via l'API (${ctx.apiClient.code})` : null,
      });
      if (status === 'requested' && !ctx.suppressRequestNotification) {
        let managers = await usersRepo.findRoomManagerIds(tx.client, room.id, ['ats', 'department_head', 'lab_director']);
        if (!managers.length) managers = await usersRepo.findRoomManagerIds(tx.client, room.id);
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

    const highestExistingPriority = Math.min(...conflicts.map((c) => c.priority));
    if (rule.canTriggerArbitration && rule.priority < highestExistingPriority) {
      const { id } = await repo.insertBooking(tx.client, { ...base, status: 'pending_arbitration' });
      await repo.insertEvent(tx.client, {
        bookingId: id,
        actorId: user.id,
        fromStatus: null,
        toStatus: 'pending_arbitration',
        note: 'Conflit avec une réservation de priorité inférieure : arbitrage requis',
      });
      const { arbitrationId } = await openArbitration(tx, {
        bookingId: id,
        title: input.title,
        requesterId: user.id,
        requesterDepartmentId: user.departmentId,
        room,
        rule,
        conflicts,
        startsAt,
        endsAt,
      });
      await ctx.beforeCommit?.(tx, { id, outcome: 'pending_arbitration' });
      tx.afterCommit(invalidateAvailabilityCaches);
      return { id, outcome: 'pending_arbitration' as const, arbitrationId, warnings };
    }

    throw AppError.conflict(
      `${room.code} est déjà réservée sur ce créneau`,
      {
        conflicts: conflicts.map(conflictSummary),
        reason:
          rule.priority < highestExistingPriority
            ? 'Ce type de réservation ne peut pas déclencher d’arbitrage.'
            : 'La réservation existante est de priorité égale ou supérieure.',
        alternatives: await alternatives(),
      },
      ERROR_CODES.BOOKING_CONFLICT,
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
export async function listBookings(user: RequestUser, q: BookingListQuery): Promise<{ rows: Booking[]; meta: PaginationMeta }> {
  const scoped = isManagerRole(user);
  const { rows, total } = await repo.listBookings(pool, q, {
    userId: user.id,
    scopeSql: scoped ? (p) => roomScopeSql(user, p, 'r') : undefined,
  });
  return { rows, meta: paginationMeta(q.page, q.pageSize, total) };
}

export async function listMyBookings(user: RequestUser, q: BookingListQuery): Promise<{ rows: Booking[]; meta: PaginationMeta }> {
  const { rows, total } = await repo.listBookings(pool, q, { userId: user.id, onlyMine: true });
  return { rows, meta: paginationMeta(q.page, q.pageSize, total) };
}

async function assertCanView(user: RequestUser, booking: Booking): Promise<RoomScopeInfo> {
  const room = await roomsRepo.getRoomScope(pool, booking.room.id);
  if (!room) throw AppError.notFound('Salle');
  const visible =
    booking.requester.id === user.id || canManageRoom(user, room) || canArbitrate(user, room, [booking.departmentId]);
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
  return room;
}

export async function getBooking(user: RequestUser, id: string): Promise<Booking> {
  const booking = await loadBooking(pool, id);
  const room = await assertCanView(user, booking);
  let arbitrable = false;
  if (booking.status === 'pending_arbitration' && booking.arbitrationId) {
    const arb = await repo.findArbitration(pool, booking.arbitrationId);
    if (arb) {
      const conflicts = await repo.findBookingsByIds(pool, arb.conflictIds);
      arbitrable = canArbitrate(user, room, [booking.departmentId, ...conflicts.map((c) => c.departmentId)]);
    }
  }
  return {
    ...booking,
    permissions: permissionsFor(user, booking, room, arbitrable),
    history: await repo.listEvents(pool, id),
  };
}

export async function getAlternatives(user: RequestUser, id: string, limit: number): Promise<BookingAlternative[]> {
  const booking = await loadBooking(pool, id);
  const room = await assertCanView(user, booking);
  return buildAlternatives(
    pool,
    {
      roomId: booking.room.id,
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      headcount: booking.headcount,
      requiredEquipment: booking.requiredEquipment,
      roomType: room.type,
      buildingId: room.buildingId,
      excludeBookingId: booking.id,
    },
    { rooms: limit, slots: 3 },
  );
}

export async function searchAlternatives(input: {
  roomId?: string;
  startsAt: string;
  endsAt: string;
  headcount: number;
  requiredEquipment?: string[];
  limit: number;
}): Promise<BookingAlternative[]> {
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
// Approval / refusal
// ---------------------------------------------------------------------------
export async function approveBooking(user: RequestUser, id: string, note: string | undefined, ip: string | null): Promise<Booking> {
  const result = await withTransaction(async (tx) => {
    const { room, booking } = await lockRoomAndBooking(tx, id);
    if (!canManageRoom(user, room)) throw AppError.forbidden('Cette salle ne fait pas partie de votre périmètre');
    if (booking.status !== 'requested') throw AppError.invalidTransition(booking.status, 'confirmed');
    if (booking.endsAt.getTime() < Date.now()) throw AppError.unprocessable(ERROR_CODES.BOOKING_IN_PAST, 'Ce créneau est déjà passé');
    if (room.status !== 'available') throw AppError.conflict(`La salle ${room.code} n'est pas disponible`, undefined, ERROR_CODES.ROOM_UNAVAILABLE);
    const blocks = await repo.findActiveBlocks(tx.client, room.id, booking.startsAt, booking.endsAt);
    if (blocks.length) throw AppError.conflict('Salle bloquée pour maintenance sur ce créneau', undefined, ERROR_CODES.ROOM_BLOCKED);

    const conflicts = await repo.findBlockingConflicts(tx.client, room.id, booking.startsAt, booking.endsAt, [booking.id]);
    if (conflicts.length) {
      const rule = await getRule(tx.client, booking.bookingType);
      if (rule.canTriggerArbitration && booking.priority < Math.min(...conflicts.map((c) => c.priority))) {
        await repo.setStatus(tx.client, booking.id, 'pending_arbitration');
        await repo.insertEvent(tx.client, {
          bookingId: booking.id,
          actorId: user.id,
          fromStatus: 'requested',
          toStatus: 'pending_arbitration',
          note: 'Validée mais en conflit avec une réservation de priorité inférieure : arbitrage requis',
        });
        const requester = await usersRepo.findAuthUserById(tx.client, booking.requesterId);
        const { arbitrationId } = await openArbitration(tx, {
          bookingId: booking.id,
          title: booking.title,
          requesterId: booking.requesterId,
          requesterDepartmentId: requester?.departmentId ?? booking.departmentId,
          room,
          rule,
          conflicts,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
        });
        return { previous: 'requested' as const, arbitrationId };
      }
      throw AppError.conflict(
        'Ce créneau est déjà occupé par une réservation de priorité égale ou supérieure',
        { conflicts: conflicts.map(conflictSummary) },
        ERROR_CODES.BOOKING_CONFLICT,
      );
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
      details: { note: note ?? null },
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
    if (!canManageRoom(user, room)) throw AppError.forbidden('Cette salle ne fait pas partie de votre périmètre');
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
      details: { note },
      ipAddress: ip,
    });
  });
  const booking = await loadBooking(pool, id);
  emitBookingChange('booking:cancelled', booking, 'requested', user.id);
  return getBooking(user, id);
}

// ---------------------------------------------------------------------------
// Cancellation (with automatic resolution of arbitrations that become moot)
// ---------------------------------------------------------------------------
export async function cancelBooking(user: RequestUser, id: string, reason: string | undefined, ip: string | null): Promise<Booking> {
  const changes = await withTransaction(async (tx) => {
    const { room, booking } = await lockRoomAndBooking(tx, id);
    const isOwner = booking.requesterId === user.id;
    const manager = canManageRoom(user, room);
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
        type: 'arbitration_resolved',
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
      await writeAudit(tx.client, {
        actorId: user.id,
        action: 'booking.cancelled_by_manager',
        entityType: 'booking',
        entityId: booking.id,
        details: { reason: reason ?? null },
        ipAddress: ip,
      });
    }
    tx.afterCommit(invalidateAvailabilityCaches);
    return out;
  });
  await emitChanges(changes, user.id);
  return getBooking(user, id);
}

// ---------------------------------------------------------------------------
// Arbitration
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
    if (!canArbitrate(user, room, departments)) {
      throw AppError.forbidden(
        user.role === 'department_head'
          ? 'Conflit inter-départements : arbitrage réservé au doyen ou au rectorat'
          : 'Vous ne pouvez pas arbitrer ce conflit',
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
          const candidates = await findAlternativeRooms(
            tx.client,
            {
              roomId: room.id,
              startsAt: c.startsAt,
              endsAt: c.endsAt,
              headcount: c.headcount,
              requiredEquipment: c.requiredEquipment,
              roomType: room.type,
              buildingId: room.buildingId,
            },
            3,
          );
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
            note: `Relocalisée de ${room.code} vers ${relocatedTo.code} suite à arbitrage`,
          });
          await notify(tx, [c.requesterId], {
            type: 'booking_relocated',
            title: 'Réservation déplacée suite à un arbitrage',
            body: `« ${c.title} » (${slotLabel(c.startsAt, c.endsAt)}) a été déplacée de ${room.code} vers ${relocatedTo.code}. Motif : ${input.note}`,
            link: `/bookings/${c.id}`,
            data: { bookingId: c.id, fromRoomId: room.id, toRoomId: relocatedTo.id, arbitrationId: arb.id },
          });
          (details.relocated as string[]).push(c.id);
          changes.push({
            bookingId: c.id,
            previousStatus: c.status,
            extraRooms: [`room:${room.id}`, `building:${room.buildingId}`],
          });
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
          const alternatives = await buildAlternatives(
            tx.client,
            {
              roomId: room.id,
              startsAt: c.startsAt,
              endsAt: c.endsAt,
              headcount: c.headcount,
              requiredEquipment: c.requiredEquipment,
              roomType: room.type,
              buildingId: room.buildingId,
              excludeBookingId: c.id,
            },
            { rooms: 3, slots: 2 },
          );
          await notify(tx, [c.requesterId], {
            type: 'booking_cancelled',
            title: 'Réservation annulée suite à un arbitrage',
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
        type: 'arbitration_resolved',
        title: 'Arbitrage rendu : réservation confirmée',
        body: `« ${incoming.title} » en ${room.code} le ${slot} est confirmée. ${input.note}`,
        link: `/bookings/${incoming.id}`,
        data: { bookingId: incoming.id, arbitrationId: arb.id, decision },
      });
      changes.push({ bookingId: incoming.id, previousStatus: 'pending_arbitration' });
    } else {
      await repo.setStatus(tx.client, incoming.id, 'refused', { decidedById: user.id, decisionNote: input.note });
      await repo.insertEvent(tx.client, { bookingId: incoming.id, actorId: user.id, fromStatus: 'pending_arbitration', toStatus: 'refused', note: input.note });
      const alternatives = await buildAlternatives(
        tx.client,
        {
          roomId: room.id,
          startsAt: incoming.startsAt,
          endsAt: incoming.endsAt,
          headcount: incoming.headcount,
          requiredEquipment: incoming.requiredEquipment,
          roomType: room.type,
          buildingId: room.buildingId,
          excludeBookingId: incoming.id,
        },
        { rooms: 3, slots: 2 },
      );
      await notify(tx, [incoming.requesterId], {
        type: 'arbitration_resolved',
        title: 'Arbitrage rendu : demande non retenue',
        body: `Les réservations existantes en ${room.code} le ${slot} sont maintenues. ${input.note}`,
        link: `/bookings/${incoming.id}`,
        data: { bookingId: incoming.id, arbitrationId: arb.id, decision, alternatives },
      });
      await notify(
        tx,
        conflicts.map((c) => c.requesterId),
        {
          type: 'arbitration_resolved',
          title: 'Arbitrage rendu : votre réservation est maintenue',
          body: `Votre réservation en ${room.code} le ${slot} est maintenue.`,
          link: `/bookings/${conflicts[0]?.id ?? incoming.id}`,
          data: { arbitrationId: arb.id, decision },
        },
      );
      changes.push({ bookingId: incoming.id, previousStatus: 'pending_arbitration' });
    }

    await repo.closeArbitration(tx.client, arb.id, { status: 'resolved', decision, resolvedById: user.id, note: input.note });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'arbitration.resolved',
      entityType: 'arbitration',
      entityId: arb.id,
      details: { ...details, note: input.note, incomingBookingId: incoming.id, conflictIds: arb.conflictIds },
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
  const allowed = canArbitrate(user, roomScope, [incoming.departmentId, ...conflicts.map((c) => c.departmentId)]);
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
// Relocation (used for maintenance-impacted bookings and manual moves)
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
    const manager = canManageRoom(user, source) || canManageRoom(user, target);
    if (!isOwner && !manager) throw AppError.forbidden('Vous ne pouvez pas déplacer cette réservation');
    if (booking.status !== 'confirmed' && booking.status !== 'requested') throw AppError.invalidTransition(booking.status, booking.status);
    if (booking.endsAt.getTime() < Date.now()) throw AppError.unprocessable(ERROR_CODES.BOOKING_IN_PAST, 'Cette réservation est terminée');
    if (target.status !== 'available') throw AppError.conflict(`La salle ${target.code} n'est pas disponible`, undefined, ERROR_CODES.ROOM_UNAVAILABLE);
    if (booking.headcount > target.maxCapacity) {
      throw AppError.unprocessable(ERROR_CODES.CAPACITY_EXCEEDED, `Capacité insuffisante en ${target.code} (${target.maxCapacity})`);
    }
    const equipment = await roomsRepo.getRoomEquipmentCodes(tx.client, target.id);
    const missing = booking.requiredEquipment.filter((c) => !equipment.includes(c));
    if (missing.length) throw AppError.unprocessable(ERROR_CODES.EQUIPMENT_MISSING, `Équipement manquant en ${target.code}`, { missing });
    if ((await repo.findActiveBlocks(tx.client, target.id, booking.startsAt, booking.endsAt)).length) {
      throw AppError.conflict(`${target.code} est bloquée pour maintenance`, undefined, ERROR_CODES.ROOM_BLOCKED);
    }
    const busy = await repo.findBlockingConflicts(tx.client, target.id, booking.startsAt, booking.endsAt, [booking.id]);
    if (busy.length) throw AppError.conflict(`${target.code} est déjà occupée sur ce créneau`, { conflicts: busy.map(conflictSummary) }, ERROR_CODES.BOOKING_CONFLICT);

    const rule = await getRule(tx.client, booking.bookingType);
    const newStatus: BookingStatus =
      booking.status === 'confirmed' && rule.requiresApproval && !canManageRoom(user, target) ? 'requested' : booking.status;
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
      await writeAudit(tx.client, {
        actorId: user.id,
        action: 'booking.relocated',
        entityType: 'booking',
        entityId: booking.id,
        details: { from: source.code, to: target.code, note: input.note ?? null },
        ipAddress: ip,
      });
    }
    tx.afterCommit(invalidateAvailabilityCaches);
    return { bookingId: booking.id, previousStatus: booking.status, extraRooms: [`room:${source.id}`, `building:${source.buildingId}`] };
  });
  await emitChanges([change], user.id);
  return getBooking(user, id);
}
