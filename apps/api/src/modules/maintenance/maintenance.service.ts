import {
  ERROR_CODES,
  MAINTENANCE_TRANSITIONS,
  type AffectedBooking,
  type MaintenanceListQuery,
  type MaintenancePlanInput,
  type MaintenanceStatus,
  type MaintenanceTicket,
  type MaintenanceTicketCreateInput,
  type MaintenanceTicketSummary,
  type MaintenanceTicketUpdateInput,
  type PaginationMeta,
  type SignedUrl,
} from '@r13/shared';
import { pool, withTransaction, type Tx } from '../../config/database';
import { cacheInvalidate, CACHE_KEYS } from '../../config/redis';
import { openLocalObject, storageFor, verifyLocalSignature } from '../../config/storage';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { canManageRoom, isManagerRole, roomScopeSql, type RoomScopeInfo } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import * as roomsRepo from '../rooms/rooms.repository';
import * as usersRepo from '../users/users.repository';
import * as bookingsRepo from '../bookings/bookings.repository';
import { buildAlternatives } from '../bookings/bookings.alternatives';
import { emitBookingChange } from '../bookings/bookings.events';
import { slotLabel } from '../../shared/utils/format';
import { emitRoomUpdated } from '../rooms/rooms.events';
import { notify } from '../notifications/notifications.service';
import * as repo from './maintenance.repository';
import { removeUploaded, storeAttachments, validateFiles } from './maintenance.attachments';
import { emitRoomBlocked, emitRoomReleased, emitTicketUpdated } from './maintenance.events';

const STATUS_LABELS: Record<MaintenanceStatus, string> = {
  reported: 'Signalé',
  qualified: 'Qualifié',
  planned: 'Planifié',
  in_progress: 'En cours',
  completed: 'Terminé',
  accepted: 'Réceptionné',
  cancelled: 'Annulé',
};

function assertTransition(from: MaintenanceStatus, to: MaintenanceStatus) {
  if (!MAINTENANCE_TRANSITIONS[from].includes(to)) throw AppError.invalidTransition(from, to);
}

function canViewTicket(user: RequestUser, ticket: { reporterId: string; assignedToId: string | null }, room: RoomScopeInfo) {
  return ticket.reporterId === user.id || ticket.assignedToId === user.id || canManageRoom(user, room);
}

async function invalidateRoomCaches() {
  await cacheInvalidate(CACHE_KEYS.buildings, CACHE_KEYS.roomSearch);
}

/** Locks the room then the ticket (same lock order as bookings: room first). */
async function lockRoomAndTicket(tx: Tx, ticketId: string) {
  const core = await repo.getTicketCore(tx.client, ticketId);
  if (!core) throw AppError.notFound('Ticket');
  const room = await roomsRepo.getRoomScope(tx.client, core.roomId, true);
  const ticket = await repo.getTicketCore(tx.client, ticketId, true);
  if (!room || !ticket) throw AppError.notFound('Ticket');
  return { room, ticket };
}

function assertManager(user: RequestUser, room: RoomScopeInfo) {
  if (!canManageRoom(user, room)) throw AppError.forbidden('Cette salle ne fait pas partie de votre périmètre de maintenance');
}

async function emitTicket(ticketId: string, room: { id: string; buildingId: string }) {
  const t = await repo.getTicketCore(pool, ticketId);
  if (!t) return;
  emitTicketUpdated(
    {
      ticketId: t.id,
      ticketNumber: t.ticketNumber,
      roomId: room.id,
      buildingId: room.buildingId,
      status: t.status,
      progressPercent: t.progressPercent,
    },
    [t.reporterId, t.assignedToId],
  );
}

async function emitBookingIds(ids: string[], actorId: string) {
  for (const id of ids) {
    const booking = await bookingsRepo.findBookingById(pool, id);
    if (booking) emitBookingChange('booking:updated', booking, booking.status, actorId);
  }
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------
export async function reportFault(
  user: RequestUser,
  input: MaintenanceTicketCreateInput,
  files: Express.Multer.File[],
  _ip: string | null,
): Promise<MaintenanceTicket> {
  validateFiles(files);
  const room = await roomsRepo.getRoomScope(pool, input.roomId);
  if (!room) throw AppError.badRequest('Salle inconnue', [{ path: 'roomId', message: 'Salle inconnue' }]);
  const uploaded: string[] = [];
  try {
    const ticketId = await withTransaction(async (tx) => {
      const ticket = await repo.insertTicket(tx.client, { ...input, reporterId: user.id });
      await repo.insertTicketEvent(tx.client, {
        ticketId: ticket.id,
        actorId: user.id,
        eventType: 'status_change',
        toStatus: 'reported',
        message: 'Signalement créé',
        data: { attachments: files.length },
      });
      if (files.length) await storeAttachments(tx.client, ticket.id, files, user.id, uploaded);
      const roles = input.urgency === 'critical' ? undefined : (['ats', 'lab_director', 'department_head'] as const);
      let managers = await usersRepo.findRoomManagerIds(tx.client, room.id, roles ? [...roles] : undefined);
      if (!managers.length) managers = await usersRepo.findRoomManagerIds(tx.client, room.id);
      await notify(
        tx,
        managers.filter((m) => m !== user.id),
        {
          type: 'maintenance_reported',
          title: `${input.urgency === 'critical' ? 'Urgence — ' : ''}Nouveau signalement ${ticket.ticketNumber}`,
          body: `${room.code} : ${input.title}`,
          link: `/maintenance/${ticket.id}`,
          data: { ticketId: ticket.id, roomId: room.id, urgency: input.urgency },
        },
      );
      return ticket.id;
    });
    void emitTicket(ticketId, room);
    return getTicket(user, ticketId);
  } catch (err) {
    await removeUploaded(uploaded);
    throw err;
  }
}

export async function addAttachments(
  user: RequestUser,
  ticketId: string,
  files: Express.Multer.File[],
): Promise<MaintenanceTicket> {
  if (!files.length) throw AppError.badRequest('Aucun fichier reçu');
  validateFiles(files);
  const uploaded: string[] = [];
  try {
    await withTransaction(async (tx) => {
      const ticket = await repo.getTicketCore(tx.client, ticketId, true);
      if (!ticket) throw AppError.notFound('Ticket');
      const room = await roomsRepo.getRoomScope(tx.client, ticket.roomId);
      if (!room || !canViewTicket(user, ticket, room)) throw AppError.forbidden();
      if (ticket.status === 'accepted' || ticket.status === 'cancelled') {
        throw AppError.conflict('Ticket clôturé : ajout de pièces jointes impossible');
      }
      await storeAttachments(tx.client, ticket.id, files, user.id, uploaded);
      await repo.insertTicketEvent(tx.client, {
        ticketId: ticket.id,
        actorId: user.id,
        eventType: 'attachment',
        message: `${files.length} pièce(s) jointe(s) ajoutée(s)`,
      });
    });
  } catch (err) {
    await removeUploaded(uploaded);
    throw err;
  }
  return getTicket(user, ticketId);
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------
export async function listTickets(
  user: RequestUser,
  q: MaintenanceListQuery,
): Promise<{ rows: MaintenanceTicketSummary[]; meta: PaginationMeta }> {
  const { rows, total } = await repo.listTickets(pool, q, {
    userId: user.id,
    scopeSql: isManagerRole(user) ? (p) => roomScopeSql(user, p, 'r') : undefined,
  });
  return { rows, meta: paginationMeta(q.page, q.pageSize, total) };
}

async function affectedBookings(ticketId: string, room: RoomScopeInfo): Promise<AffectedBooking[]> {
  const ids = await repo.listFlaggedBookingIds(pool, ticketId);
  const bookings = await bookingsRepo.findBookingsByIds(pool, ids);
  return Promise.all(
    bookings.map(async (booking) => ({
      booking,
      alternatives:
        new Date(booking.endsAt).getTime() > Date.now()
          ? await buildAlternatives(
              pool,
              {
                roomId: room.id,
                startsAt: booking.startsAt,
                endsAt: booking.endsAt,
                headcount: booking.headcount,
                requiredEquipment: booking.requiredEquipment,
                roomType: room.type,
                buildingId: room.buildingId,
                excludeRoomIds: [booking.room.id],
              },
              { rooms: 3, slots: 0 },
            )
          : [],
    })),
  );
}

export async function getTicket(user: RequestUser, id: string): Promise<MaintenanceTicket> {
  const ticket = await repo.findTicket(pool, id);
  if (!ticket) throw AppError.notFound('Ticket');
  const room = await roomsRepo.getRoomScope(pool, ticket.room.id);
  if (!room) throw AppError.notFound('Salle');
  const core = { reporterId: ticket.reporter.id, assignedToId: ticket.assignedTo?.id ?? null };
  if (!canViewTicket(user, core, room)) throw AppError.forbidden('Vous ne pouvez pas consulter ce ticket');
  const manager = canManageRoom(user, room);
  const [interventions, attachments, events, affected] = await Promise.all([
    repo.listInterventions(pool, id),
    repo.listAttachments(pool, id),
    repo.listTicketEvents(pool, id),
    manager || ticket.reporter.id === user.id ? affectedBookings(id, room) : Promise.resolve([]),
  ]);
  return {
    ...ticket,
    // Quotes are internal management data.
    ...(manager ? {} : { quoteAmount: null, quoteReference: null, quoteApproved: null, providerContact: null }),
    interventions,
    attachments,
    events,
    affectedBookings: affected,
    canManage: manager,
  };
}

export async function roomHistory(user: RequestUser, roomId: string): Promise<MaintenanceTicketSummary[]> {
  const room = await roomsRepo.getRoomScope(pool, roomId);
  if (!room) throw AppError.notFound('Salle');
  if (!canManageRoom(user, room)) throw AppError.forbidden('Historique réservé aux gestionnaires de la salle');
  return repo.listRoomHistory(pool, roomId);
}

// ---------------------------------------------------------------------------
// Updates (qualification, assignment, quote, progress, cancellation, comments)
// ---------------------------------------------------------------------------
export async function updateTicket(
  user: RequestUser,
  id: string,
  input: MaintenanceTicketUpdateInput,
  ip: string | null,
): Promise<MaintenanceTicket> {
  const effects = await withTransaction(async (tx) => {
    const { room, ticket } = await lockRoomAndTicket(tx, id);
    const manager = canManageRoom(user, room);
    const isReporter = ticket.reporterId === user.id;
    if (!manager) {
      const reporterFields = ['title', 'description', 'comment'];
      const onlyReporterFields = Object.keys(input).every((k) => reporterFields.includes(k));
      if (!isReporter || !onlyReporterFields) throw AppError.forbidden('Modification réservée aux gestionnaires de maintenance');
      if ((input.title || input.description) && ticket.status !== 'reported') {
        throw AppError.conflict('Le signalement a déjà été pris en charge et ne peut plus être modifié');
      }
    }

    const out = { releasedBlocks: 0, unflagged: [] as string[], roomStatusChanged: false };
    const { status, progressNote, comment, ...fields } = input;
    if (fields.progressPercent !== undefined && ticket.status !== 'in_progress') {
      throw AppError.conflict("L'avancement ne peut être mis à jour que pendant l'intervention");
    }
    if (fields.assignedToId) {
      const assignee = await usersRepo.findAuthUserById(tx.client, fields.assignedToId);
      if (!assignee || !assignee.isActive) throw AppError.badRequest('Agent inconnu');
    }

    let newStatus: MaintenanceStatus | undefined;
    if (status && status !== ticket.status) {
      assertTransition(ticket.status, status);
      newStatus = status;
    }
    await repo.updateTicket(tx.client, id, fields, newStatus);

    if (newStatus) {
      await repo.insertTicketEvent(tx.client, {
        ticketId: id,
        actorId: user.id,
        eventType: 'status_change',
        fromStatus: ticket.status,
        toStatus: newStatus,
        message:
          newStatus === 'cancelled'
            ? `Ticket annulé${input.cancellationReason ? ` : ${input.cancellationReason}` : ''}`
            : newStatus === 'in_progress'
              ? 'Travaux non conformes : reprise demandée'
              : `Statut : ${STATUS_LABELS[newStatus]}`,
      });
      if (newStatus === 'cancelled') {
        await repo.cancelOpenInterventions(tx.client, id);
        out.releasedBlocks = await repo.releaseTicketBlocks(tx.client, id);
        out.unflagged = (await repo.unflagBookings(tx.client, id)).map((b) => b.id);
        if (room.status === 'maintenance' && !(await repo.hasOtherActiveWork(tx.client, room.id, id))) {
          await roomsRepo.setRoomStatus(tx.client, room.id, 'available');
          out.roomStatusChanged = true;
        }
      }
      if (newStatus === 'in_progress') {
        await repo.updateTicket(tx.client, id, { progressPercent: 75 });
      }
      await notify(tx, [ticket.reporterId].filter((r) => r !== user.id), {
        type: 'maintenance_updated',
        title: `${ticket.ticketNumber} — ${STATUS_LABELS[newStatus]}`,
        body: `Votre signalement « ${ticket.title} » (${room.code}) est désormais : ${STATUS_LABELS[newStatus].toLowerCase()}.`,
        link: `/maintenance/${id}`,
        data: { ticketId: id, status: newStatus },
      });
    }
    if (fields.progressPercent !== undefined) {
      await repo.insertTicketEvent(tx.client, {
        ticketId: id,
        actorId: user.id,
        eventType: 'progress',
        message: progressNote || `Avancement : ${fields.progressPercent} %`,
        data: { progressPercent: fields.progressPercent },
      });
    }
    if (fields.assignedToId !== undefined && fields.assignedToId !== ticket.assignedToId) {
      await repo.insertTicketEvent(tx.client, {
        ticketId: id,
        actorId: user.id,
        eventType: 'assignment',
        message: fields.assignedToId ? 'Ticket assigné' : 'Assignation retirée',
        data: { assignedToId: fields.assignedToId },
      });
      if (fields.assignedToId && fields.assignedToId !== user.id) {
        await notify(tx, [fields.assignedToId], {
          type: 'maintenance_updated',
          title: `Ticket ${ticket.ticketNumber} assigné`,
          body: `${room.code} : ${ticket.title}`,
          link: `/maintenance/${id}`,
          data: { ticketId: id },
        });
      }
    }
    if (fields.quoteAmount !== undefined || fields.quoteReference !== undefined || fields.quoteApproved !== undefined) {
      await repo.insertTicketEvent(tx.client, {
        ticketId: id,
        actorId: user.id,
        eventType: 'quote',
        message:
          fields.quoteApproved === true ? 'Devis validé' : fields.quoteApproved === false ? 'Devis refusé' : 'Devis mis à jour',
        data: { quoteAmount: fields.quoteAmount, quoteReference: fields.quoteReference, quoteApproved: fields.quoteApproved },
      });
    }
    if (fields.providerName !== undefined) {
      await repo.insertTicketEvent(tx.client, {
        ticketId: id,
        actorId: user.id,
        eventType: 'provider',
        message: fields.providerName ? `Prestataire : ${fields.providerName}` : 'Prestataire retiré',
      });
    }
    if (comment) {
      await repo.insertTicketEvent(tx.client, { ticketId: id, actorId: user.id, eventType: 'comment', message: comment });
    }
    if (manager) {
      await writeAudit(tx.client, {
        actorId: user.id,
        action: 'maintenance.updated',
        entityType: 'maintenance_ticket',
        entityId: id,
        details: { changes: fields, status: newStatus ?? null },
        ipAddress: ip,
      });
    }
    if (out.roomStatusChanged || out.releasedBlocks) tx.afterCommit(invalidateRoomCaches);
    return { ...out, room, ticketNumber: ticket.ticketNumber };
  });

  await emitTicket(id, effects.room);
  if (effects.releasedBlocks) {
    emitRoomReleased(
      { roomId: effects.room.id, buildingId: effects.room.buildingId, ticketId: id, ticketNumber: effects.ticketNumber },
      effects.room.departmentId,
    );
  }
  if (effects.roomStatusChanged) {
    emitRoomUpdated(
      { roomId: effects.room.id, buildingId: effects.room.buildingId, status: 'available', reason: 'maintenance_released' },
      effects.room.departmentId,
    );
  }
  await emitBookingIds(effects.unflagged, user.id);
  return getTicket(user, id);
}

// ---------------------------------------------------------------------------
// Planning an intervention: blocks the room and flags impacted bookings
// ---------------------------------------------------------------------------
export async function planIntervention(
  user: RequestUser,
  id: string,
  input: MaintenancePlanInput,
  ip: string | null,
): Promise<MaintenanceTicket> {
  if (new Date(input.scheduledEnd).getTime() <= Date.now()) {
    throw AppError.badRequest("La fin de l'intervention doit être dans le futur", [
      { path: 'scheduledEnd', message: 'Date passée' },
    ]);
  }
  const result = await withTransaction(async (tx) => {
    const { room, ticket } = await lockRoomAndTicket(tx, id);
    assertManager(user, room);
    assertTransition(ticket.status, 'planned');

    // Re-planning: cancel the previous intervention and its block before creating the new one.
    const previouslyFlagged: string[] = [];
    if (ticket.status === 'planned') {
      await repo.cancelOpenInterventions(tx.client, id);
      await repo.releaseTicketBlocks(tx.client, id);
      previouslyFlagged.push(...(await repo.unflagBookings(tx.client, id)).map((b) => b.id));
    }

    const intervention = await repo.insertIntervention(tx.client, {
      ticketId: id,
      scheduledStart: input.scheduledStart,
      scheduledEnd: input.scheduledEnd,
      providerName: input.providerName,
      technicianName: input.technicianName,
      notes: input.notes,
      blocksRoom: input.blockRoom,
      createdById: user.id,
    });

    let blockId: string | null = null;
    let affected: Awaited<ReturnType<typeof repo.flagAffectedBookings>> = [];
    if (input.blockRoom) {
      ({ id: blockId } = await repo.insertBlock(tx.client, {
        roomId: room.id,
        ticketId: id,
        interventionId: intervention.id,
        reason: `Intervention ${ticket.ticketNumber} : ${ticket.title}`,
        startsAt: input.scheduledStart,
        endsAt: input.scheduledEnd,
        createdById: user.id,
      }));
      affected = await repo.flagAffectedBookings(tx.client, {
        roomId: room.id,
        ticketId: id,
        startsAt: input.scheduledStart,
        endsAt: input.scheduledEnd,
      });
      for (const b of affected) {
        const alternatives = await buildAlternatives(
          tx.client,
          {
            roomId: room.id,
            startsAt: b.startsAt,
            endsAt: b.endsAt,
            headcount: b.headcount,
            requiredEquipment: b.requiredEquipment,
            roomType: room.type,
            buildingId: room.buildingId,
            excludeBookingId: b.id,
          },
          { rooms: 3, slots: 0 },
        );
        await notify(tx, [b.requesterId], {
          type: 'booking_affected_by_maintenance',
          title: `Salle ${room.code} indisponible`,
          body: `Une intervention de maintenance (${ticket.ticketNumber}) est planifiée pendant « ${b.title} » (${slotLabel(b.startsAt, b.endsAt)}). ${
            alternatives.length ? `${alternatives.length} salle(s) de remplacement disponible(s).` : 'Aucune salle équivalente libre : contactez la scolarité.'
          }`,
          link: `/bookings/${b.id}`,
          data: { bookingId: b.id, ticketId: id, alternatives },
        });
      }
    }

    await repo.updateTicket(
      tx.client,
      id,
      {
        assignedToId: input.assignedToId ?? ticket.assignedToId ?? (user.role === 'ats' ? user.id : undefined),
        providerName: input.providerName,
      },
      'planned',
    );
    await repo.insertTicketEvent(tx.client, {
      ticketId: id,
      actorId: user.id,
      eventType: 'status_change',
      fromStatus: ticket.status,
      toStatus: 'planned',
      message: `Intervention planifiée : ${slotLabel(input.scheduledStart, input.scheduledEnd)}${
        input.blockRoom ? ` — salle bloquée, ${affected.length} réservation(s) impactée(s)` : ''
      }`,
      data: {
        interventionId: intervention.id,
        scheduledStart: input.scheduledStart,
        scheduledEnd: input.scheduledEnd,
        affectedBookingIds: affected.map((b) => b.id),
      },
    });
    await notify(tx, [ticket.reporterId].filter((r) => r !== user.id), {
      type: 'maintenance_updated',
      title: `${ticket.ticketNumber} — intervention planifiée`,
      body: `« ${ticket.title} » (${room.code}) : intervention prévue le ${slotLabel(input.scheduledStart, input.scheduledEnd)}.`,
      link: `/maintenance/${id}`,
      data: { ticketId: id, status: 'planned' },
    });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance.planned',
      entityType: 'maintenance_ticket',
      entityId: id,
      details: { interventionId: intervention.id, blockId, affectedBookings: affected.length, ...input },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateRoomCaches);
    return {
      room,
      ticketNumber: ticket.ticketNumber,
      blockId,
      affectedIds: affected.map((b) => b.id),
      previouslyFlagged,
    };
  });

  if (result.blockId) {
    emitRoomBlocked(
      {
        roomId: result.room.id,
        buildingId: result.room.buildingId,
        blockId: result.blockId,
        ticketId: id,
        ticketNumber: result.ticketNumber,
        startsAt: new Date(input.scheduledStart).toISOString(),
        endsAt: new Date(input.scheduledEnd).toISOString(),
        affectedBookingIds: result.affectedIds,
      },
      result.room.departmentId,
    );
  }
  await emitTicket(id, result.room);
  await emitBookingIds(Array.from(new Set([...result.previouslyFlagged, ...result.affectedIds])), user.id);
  return getTicket(user, id);
}

// ---------------------------------------------------------------------------
// Execution: start → complete → accept
// ---------------------------------------------------------------------------
export async function startWork(user: RequestUser, id: string, note: string | undefined, ip: string | null): Promise<MaintenanceTicket> {
  const result = await withTransaction(async (tx) => {
    const { room, ticket } = await lockRoomAndTicket(tx, id);
    assertManager(user, room);
    assertTransition(ticket.status, 'in_progress');
    const intervention = await repo.findOpenIntervention(tx.client, id);
    if (!intervention) throw AppError.conflict('Aucune intervention planifiée pour ce ticket');
    await repo.setInterventionStatus(tx.client, intervention.id, 'in_progress');
    await repo.updateTicket(tx.client, id, { progressPercent: Math.max(ticket.progressPercent, 10) }, 'in_progress');
    let roomStatusChanged = false;
    if (intervention.blocksRoom && room.status === 'available') {
      await roomsRepo.setRoomStatus(tx.client, room.id, 'maintenance');
      roomStatusChanged = true;
    }
    await repo.insertTicketEvent(tx.client, {
      ticketId: id,
      actorId: user.id,
      eventType: 'status_change',
      fromStatus: ticket.status,
      toStatus: 'in_progress',
      message: note || `Intervention démarrée${roomStatusChanged ? ` — ${room.code} passe en maintenance` : ''}`,
    });
    await notify(tx, [ticket.reporterId].filter((r) => r !== user.id), {
      type: 'maintenance_updated',
      title: `${ticket.ticketNumber} — travaux en cours`,
      body: `L'intervention sur « ${ticket.title} » (${room.code}) a commencé.`,
      link: `/maintenance/${id}`,
      data: { ticketId: id, status: 'in_progress' },
    });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance.started',
      entityType: 'maintenance_ticket',
      entityId: id,
      details: { note: note ?? null },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateRoomCaches);
    return { room, roomStatusChanged };
  });
  if (result.roomStatusChanged) {
    emitRoomUpdated(
      { roomId: result.room.id, buildingId: result.room.buildingId, status: 'maintenance', reason: 'maintenance_started' },
      result.room.departmentId,
    );
  }
  await emitTicket(id, result.room);
  return getTicket(user, id);
}

export async function completeWork(user: RequestUser, id: string, resolutionNotes: string, ip: string | null): Promise<MaintenanceTicket> {
  const result = await withTransaction(async (tx) => {
    const { room, ticket } = await lockRoomAndTicket(tx, id);
    assertManager(user, room);
    assertTransition(ticket.status, 'completed');
    const intervention = await repo.findOpenIntervention(tx.client, id);
    if (intervention) await repo.setInterventionStatus(tx.client, intervention.id, 'completed');
    await repo.updateTicket(tx.client, id, { progressPercent: 100, resolutionNotes }, 'completed');
    await repo.insertTicketEvent(tx.client, {
      ticketId: id,
      actorId: user.id,
      eventType: 'status_change',
      fromStatus: ticket.status,
      toStatus: 'completed',
      message: `Travaux terminés : ${resolutionNotes}`,
    });
    const managers = await usersRepo.findRoomManagerIds(tx.client, room.id, ['ats', 'lab_director', 'department_head']);
    await notify(tx, [...managers, ticket.reporterId].filter((r) => r !== user.id), {
      type: 'maintenance_updated',
      title: `${ticket.ticketNumber} — travaux terminés`,
      body: `« ${ticket.title} » (${room.code}) : travaux terminés, en attente de réception.`,
      link: `/maintenance/${id}`,
      data: { ticketId: id, status: 'completed' },
    });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance.completed',
      entityType: 'maintenance_ticket',
      entityId: id,
      details: { resolutionNotes },
      ipAddress: ip,
    });
    return { room };
  });
  await emitTicket(id, result.room);
  return getTicket(user, id);
}

/** Work acceptance: releases the room (blocks + status) and clears the impact flags. */
export async function acceptWork(user: RequestUser, id: string, note: string | undefined, ip: string | null): Promise<MaintenanceTicket> {
  const result = await withTransaction(async (tx) => {
    const { room, ticket } = await lockRoomAndTicket(tx, id);
    assertManager(user, room);
    assertTransition(ticket.status, 'accepted');
    await repo.updateTicket(tx.client, id, {}, 'accepted', { acceptedById: user.id });
    const released = await repo.releaseTicketBlocks(tx.client, id);
    const unflagged = await repo.unflagBookings(tx.client, id);
    let roomStatusChanged = false;
    if (room.status === 'maintenance' && !(await repo.hasOtherActiveWork(tx.client, room.id, id))) {
      await roomsRepo.setRoomStatus(tx.client, room.id, 'available');
      roomStatusChanged = true;
    }
    await repo.insertTicketEvent(tx.client, {
      ticketId: id,
      actorId: user.id,
      eventType: 'status_change',
      fromStatus: ticket.status,
      toStatus: 'accepted',
      message: `Travaux réceptionnés${note ? ` : ${note}` : ''}${roomStatusChanged ? ` — ${room.code} de nouveau disponible` : ''}`,
    });
    await notify(tx, [ticket.reporterId].filter((r) => r !== user.id), {
      type: 'maintenance_updated',
      title: `${ticket.ticketNumber} — résolu`,
      body: `Votre signalement « ${ticket.title} » (${room.code}) est résolu. Merci !`,
      link: `/maintenance/${id}`,
      data: { ticketId: id, status: 'accepted' },
    });
    for (const b of unflagged) {
      await notify(tx, [b.requesterId], {
        type: 'maintenance_updated',
        title: `Salle ${room.code} de nouveau disponible`,
        body: `Les travaux sont terminés : « ${b.title} » peut se tenir en ${room.code} comme prévu.`,
        link: `/bookings/${b.id}`,
        data: { bookingId: b.id, ticketId: id },
      });
    }
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance.accepted',
      entityType: 'maintenance_ticket',
      entityId: id,
      details: { note: note ?? null, releasedBlocks: released, unflaggedBookings: unflagged.length },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateRoomCaches);
    return { room, ticketNumber: ticket.ticketNumber, released, roomStatusChanged, unflagged: unflagged.map((b) => b.id) };
  });
  if (result.released || result.roomStatusChanged) {
    emitRoomReleased(
      { roomId: result.room.id, buildingId: result.room.buildingId, ticketId: id, ticketNumber: result.ticketNumber },
      result.room.departmentId,
    );
  }
  if (result.roomStatusChanged) {
    emitRoomUpdated(
      { roomId: result.room.id, buildingId: result.room.buildingId, status: 'available', reason: 'maintenance_released' },
      result.room.departmentId,
    );
  }
  await emitTicket(id, result.room);
  await emitBookingIds(result.unflagged, user.id);
  return getTicket(user, id);
}

// ---------------------------------------------------------------------------
// Attachments download
// ---------------------------------------------------------------------------
export async function attachmentUrl(user: RequestUser, attachmentId: string): Promise<SignedUrl> {
  const attachment = await repo.findAttachment(pool, attachmentId);
  if (!attachment) throw AppError.notFound('Pièce jointe');
  const ticket = await repo.getTicketCore(pool, attachment.ticketId);
  const room = ticket ? await roomsRepo.getRoomScope(pool, ticket.roomId) : null;
  if (!ticket || !room || !canViewTicket(user, ticket, room)) throw AppError.forbidden();
  try {
    const { url, expiresAt } = await storageFor(attachment.storageDriver).signedDownloadUrl(attachment);
    return { url, expiresAt: expiresAt.toISOString() };
  } catch (err) {
    throw new AppError(502, ERROR_CODES.STORAGE_ERROR, 'Lien de téléchargement indisponible', { cause: (err as Error).message });
  }
}

export async function openSignedLocalDownload(attachmentId: string, expires: number, sig: string) {
  if (!verifyLocalSignature(attachmentId, expires, sig)) throw AppError.forbidden('Lien expiré ou invalide');
  const attachment = await repo.findAttachment(pool, attachmentId);
  if (!attachment || attachment.storageDriver !== 'local') throw AppError.notFound('Pièce jointe');
  const stream = openLocalObject(attachment.objectKey);
  if (!stream) throw AppError.notFound('Fichier');
  return { stream, attachment };
}
