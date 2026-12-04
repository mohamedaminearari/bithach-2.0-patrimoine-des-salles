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
import { pool, queryOne, withTransaction, type Queryable, type Tx } from '../../config/database';
import { env } from '../../config/env';
import { cacheInvalidate, CACHE_KEYS } from '../../config/redis';
import { openLocalObject, storageFor, verifyLocalSignature } from '../../config/storage';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import {
  canSuperviseMaintenance,
  canViewMaintenanceOf,
  canWorkOnTicket,
  roomScopeSql,
  type RoomScopeInfo,
} from '../../shared/utils/access';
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
import { queueEmail } from '../notifications/email.service';
import { getSettings } from '../settings/settings.service';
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

async function departmentsToday(db: Queryable, roomId: string): Promise<string[]> {
  const row = await queryOne<{ ids: string[] }>(db, `SELECT room_departments_on($1, (now() AT TIME ZONE $2)::date) AS ids`, [roomId, env.APP_TIMEZONE]);
  return row?.ids ?? [];
}

interface TicketAccess {
  view: boolean;
  /** MA-02: qualify, plan, accept, cancel (maintenance manager, N2, N3). */
  supervise: boolean;
  /** MA-03: start, progress, complete (agent assigned / in their buildings, or a supervisor). */
  work: boolean;
}

async function ticketAccess(
  user: RequestUser,
  ticket: { reporterId: string; assignedToId: string | null },
  room: RoomScopeInfo,
): Promise<TicketAccess> {
  const supervise = canSuperviseMaintenance(user, room);
  const work = supervise || canWorkOnTicket(user, ticket, room);
  const view =
    work ||
    ticket.reporterId === user.id ||
    ticket.assignedToId === user.id ||
    canViewMaintenanceOf(user, room, user.role === 'department_head' ? await departmentsToday(pool, room.id) : []);
  return { view, supervise, work };
}

async function canViewTicket(user: RequestUser, ticket: { reporterId: string; assignedToId: string | null }, room: RoomScopeInfo) {
  return (await ticketAccess(user, ticket, room)).view;
}

/** M7 « Panne déclarée » / « Intervention planifiée, clôturée »: room manager (RG-03) of the room today. */
const roomManagersToday = (db: Queryable, roomId: string) => usersRepo.findRoomManagerIdsToday(db, roomId, env.APP_TIMEZONE);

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

function assertSupervisor(user: RequestUser, room: RoomScopeInfo) {
  if (!canSuperviseMaintenance(user, room)) {
    throw AppError.forbidden('Qualification, planification et réception réservées au responsable maintenance (ou au doyen / SG, au rectorat)');
  }
}

function assertWorker(user: RequestUser, ticket: { assignedToId: string | null }, room: RoomScopeInfo) {
  if (!canSuperviseMaintenance(user, room) && !canWorkOnTicket(user, ticket, room)) {
    throw AppError.forbidden("Intervention réservée à l'agent de maintenance assigné ou au responsable maintenance");
  }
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
  if (input.inventoryAssetId) {
    const asset = await queryOne<{ roomId: string }>(pool, 'SELECT room_id AS "roomId" FROM inventory_assets WHERE id = $1', [input.inventoryAssetId]);
    if (!asset) throw AppError.badRequest("Bien d'inventaire inconnu", [{ path: 'inventoryAssetId', message: 'Inconnu' }]);
    if (asset.roomId !== room.id) {
      throw AppError.badRequest("Ce bien d'inventaire n'est pas situé dans ce local", [{ path: 'inventoryAssetId', message: 'Autre local' }]);
    }
  }
  const settings = await getSettings();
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
      // M7 « Panne déclarée » → gestionnaire de la salle + maintenance (responsable).
      const maintenance = await usersRepo.findMaintenanceManagerIds(tx.client, room.facultyId);
      const recipients = [...(await roomManagersToday(tx.client, room.id)), ...maintenance];
      await notify(
        tx,
        recipients.filter((m) => m !== user.id),
        {
          type: 'maintenance_reported',
          title: `${input.urgency === 'urgent' ? 'Urgent — ' : ''}Panne déclarée ${ticket.ticketNumber}`,
          body: `${room.code} : ${input.title} — échéance ${ticket.dueAt.toLocaleString('fr-FR', { timeZone: env.APP_TIMEZONE })} (RG-12).`,
          link: `/maintenance/${ticket.id}`,
          data: { ticketId: ticket.id, roomId: room.id, urgency: input.urgency, dueAt: ticket.dueAt },
        },
      );
      // RG-13 / MA-05: third breakdown of the room within 30 days → « panne récurrente ».
      const count = await repo.countRecentBreakdowns(tx.client, room.id, settings.recurrence.windowDays);
      if (count >= settings.recurrence.count) {
        await tx.client.query('UPDATE maintenance_tickets SET is_recurrent = true WHERE id = $1', [ticket.id]);
        await repo.insertTicketEvent(tx.client, {
          ticketId: ticket.id,
          actorId: null,
          eventType: 'recurrence',
          message: `Panne récurrente : ${count} pannes en ${settings.recurrence.windowDays} jours sur ${room.code} (RG-13)`,
          data: { count, windowDays: settings.recurrence.windowDays },
        });
        const alerted = [...maintenance, ...(await usersRepo.findFacultyHeadIds(tx.client, room.facultyId))];
        const title = `Panne récurrente — ${room.code}`;
        const body = `${count} pannes déclarées en ${settings.recurrence.windowDays} jours sur ${room.code} (dernière : ${ticket.ticketNumber} « ${input.title} »).`;
        await notify(tx, alerted, {
          type: 'maintenance_recurrent',
          title,
          body,
          link: `/maintenance/${ticket.id}`,
          data: { ticketId: ticket.id, roomId: room.id, count },
        });
        await queueEmail(tx, alerted, {
          eventType: 'maintenance_recurrent',
          subject: `[R13] ${title}`,
          body: `${body}\n\nTicket : ${env.PUBLIC_WEB_URL}/maintenance/${ticket.id}`,
          dedupeKey: `recurrent:${ticket.id}`,
        });
        await writeAudit(tx.client, {
          actorId: null,
          actorLabel: 'R13',
          action: 'maintenance.recurrence_alert',
          entityType: 'maintenance_ticket',
          entityId: ticket.id,
          details: { roomId: room.id, count, windowDays: settings.recurrence.windowDays },
        });
      }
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
      if (!room || !(await canViewTicket(user, ticket, room))) throw AppError.forbidden();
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
  const scoped = ['maintenance_manager', 'ats', 'room_manager', 'department_head', 'faculty_head', 'rectorate'].includes(user.role);
  const { rows, total } = await repo.listTickets(pool, q, {
    userId: user.id,
    scopeSql: scoped ? (p) => roomScopeSql(user, p, 'r') : undefined,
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
                bookingType: booking.bookingType,
                sessionKind: booking.sessionKind,
                requesterDepartmentId: booking.departmentId,
                requesterFacultyId: room.facultyId,
                edtDepartmentId: booking.isEdt ? booking.departmentId : null,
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
  const access = await ticketAccess(user, core, room);
  if (!access.view) throw AppError.forbidden('Vous ne pouvez pas consulter ce ticket');
  const manager = access.supervise;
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
    canManage: access.supervise || access.work,
    canSupervise: access.supervise,
    canWork: access.work,
  };
}

export async function roomHistory(user: RequestUser, roomId: string): Promise<MaintenanceTicketSummary[]> {
  const room = await roomsRepo.getRoomScope(pool, roomId);
  if (!room) throw AppError.notFound('Salle');
  // MA-07: visible on the room sheet (history and cumulative cost) — read access for everyone authenticated.
  void user;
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
    const supervisor = canSuperviseMaintenance(user, room);
    const worker = supervisor || canWorkOnTicket(user, ticket, room);
    const manager = supervisor;
    const isReporter = ticket.reporterId === user.id;
    if (!supervisor) {
      const workerFields = ['progressPercent', 'progressNote', 'comment'];
      const reporterFields = ['title', 'description', 'comment'];
      const keys = Object.keys(input);
      const allowedAsWorker = worker && keys.every((k) => workerFields.includes(k));
      const allowedAsReporter = isReporter && keys.every((k) => reporterFields.includes(k));
      if (!allowedAsWorker && !allowedAsReporter) {
        throw AppError.forbidden(
          worker
            ? "L'agent met à jour l'avancement ; la qualification relève du responsable maintenance"
            : 'Modification réservée au responsable maintenance',
        );
      }
      if (allowedAsReporter && !allowedAsWorker && (input.title || input.description) && ticket.status !== 'reported') {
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
    const before = await repo.getTicketCore(tx.client, id);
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
      if (newStatus === 'cancelled') {
        // M7 « Intervention … clôturée » → déclarant + gestionnaire de la salle.
        await notify(tx, [ticket.reporterId, ...(await roomManagersToday(tx.client, room.id))].filter((r) => r !== user.id), {
          type: 'maintenance_closed',
          title: `${ticket.ticketNumber} — clôturé sans intervention`,
          body: `Le signalement « ${ticket.title} » (${room.code}) est clôturé${input.cancellationReason ? ` : ${input.cancellationReason}` : ''}.`,
          link: `/maintenance/${id}`,
          data: { ticketId: id, status: newStatus },
        });
      }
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
    if (manager || worker) {
      // RG-16: every ticket status change is timestamped with its author and reason.
      await writeAudit(tx.client, {
        actorId: user.id,
        action: newStatus ? `maintenance.status_${newStatus}` : 'maintenance.updated',
        entityType: 'maintenance_ticket',
        entityId: id,
        details: { changes: fields, status: newStatus ?? null },
        reason: input.cancellationReason ?? progressNote ?? comment ?? null,
        before: before ? { status: before.status, urgency: before.urgency, isBlocking: before.isBlocking, progressPercent: before.progressPercent, dueAt: before.dueAt } : null,
        after: { status: newStatus ?? ticket.status, ...fields },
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
    assertSupervisor(user, room);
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
            bookingType: b.bookingType,
            sessionKind: b.sessionKind,
            requesterDepartmentId: b.departmentId,
            requesterFacultyId: room.facultyId,
            edtDepartmentId: b.isEdt ? b.departmentId : null,
          },
          { rooms: 3, slots: 0 },
        );
        // M7 « Salle indisponible, réservation ou séance touchée » → demandeur + chef de département
        // (séances EDT incluses, RG-14).
        const heads = await usersRepo.findDepartmentHeadIds(tx.client, [b.departmentId]);
        await notify(tx, [b.requesterId, ...heads], {
          type: 'booking_affected_by_maintenance',
          title: `Salle ${room.code} indisponible`,
          body: `Une intervention de maintenance (${ticket.ticketNumber}) est planifiée pendant « ${b.title} » (${slotLabel(b.startsAt, b.endsAt)}). ${
            alternatives.length ? `${alternatives.length} salle(s) de remplacement disponible(s).` : 'Aucune salle équivalente libre : contactez la scolarité.'
          }`,
          link: `/bookings/${b.id}`,
          data: { bookingId: b.id, ticketId: id, alternatives, isEdt: b.isEdt },
        });
      }
    }

    await repo.updateTicket(
      tx.client,
      id,
      {
        assignedToId: input.assignedToId ?? ticket.assignedToId ?? undefined,
        providerName: input.providerName,
        isBlocking: input.blockRoom,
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
    // M7 « Intervention planifiée » → déclarant + gestionnaire de la salle.
    await notify(tx, [ticket.reporterId, ...(await roomManagersToday(tx.client, room.id))].filter((r) => r !== user.id), {
      type: 'maintenance_planned',
      title: `${ticket.ticketNumber} — intervention planifiée`,
      body: `« ${ticket.title} » (${room.code}) : intervention prévue le ${slotLabel(input.scheduledStart, input.scheduledEnd)}${
        input.blockRoom ? ' — salle indisponible pendant l’intervention' : ''
      }.`,
      link: `/maintenance/${id}`,
      data: { ticketId: id, status: 'planned' },
    });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance.planned',
      entityType: 'maintenance_ticket',
      entityId: id,
      details: { interventionId: intervention.id, blockId, affectedBookings: affected.length, ...input },
      before: { status: ticket.status },
      after: { status: 'planned', isBlocking: input.blockRoom },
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
    assertWorker(user, ticket, room);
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
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance.started',
      entityType: 'maintenance_ticket',
      entityId: id,
      reason: note ?? null,
      before: { status: ticket.status },
      after: { status: 'in_progress', roomStatus: roomStatusChanged ? 'maintenance' : room.status },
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
    assertWorker(user, ticket, room);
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
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance.completed',
      entityType: 'maintenance_ticket',
      entityId: id,
      reason: resolutionNotes,
      before: { status: ticket.status },
      after: { status: 'completed', progressPercent: 100 },
      ipAddress: ip,
    });
    return { room };
  });
  await emitTicket(id, result.room);
  return getTicket(user, id);
}

/** Work acceptance: releases the room (blocks + status) and clears the impact flags. */
export async function acceptWork(
  user: RequestUser,
  id: string,
  note: string | undefined,
  ip: string | null,
  finalCost?: number | null,
): Promise<MaintenanceTicket> {
  const result = await withTransaction(async (tx) => {
    const { room, ticket } = await lockRoomAndTicket(tx, id);
    assertSupervisor(user, room);
    assertTransition(ticket.status, 'accepted');
    await repo.updateTicket(tx.client, id, finalCost !== undefined ? { finalCost } : {}, 'accepted', { acceptedById: user.id });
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
    // M7 « Intervention … clôturée » → déclarant + gestionnaire de la salle.
    await notify(tx, [ticket.reporterId, ...(await roomManagersToday(tx.client, room.id))].filter((r) => r !== user.id), {
      type: 'maintenance_closed',
      title: `${ticket.ticketNumber} — intervention clôturée`,
      body: `« ${ticket.title} » (${room.code}) : travaux réceptionnés${roomStatusChanged ? `, ${room.code} est de nouveau disponible` : ''}.`,
      link: `/maintenance/${id}`,
      data: { ticketId: id, status: 'accepted' },
    });
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance.accepted',
      entityType: 'maintenance_ticket',
      entityId: id,
      details: { releasedBlocks: released, unflaggedBookings: unflagged.length },
      reason: note ?? null,
      before: { status: ticket.status, finalCost: ticket.finalCost },
      after: { status: 'accepted', finalCost: finalCost ?? ticket.finalCost, roomAvailable: roomStatusChanged },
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
  if (!ticket || !room || !(await canViewTicket(user, ticket, room))) throw AppError.forbidden();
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

// ---------------------------------------------------------------------------
// RG-13 / MA-04: automatic escalation at the application clock
//   deadline exceeded → maintenance manager ; deadline doubled → faculty SG (N2)
// ---------------------------------------------------------------------------
export async function runEscalations(): Promise<number> {
  const candidates = await repo.findEscalations(pool);
  let escalated = 0;
  for (const c of candidates) {
    const done = await withTransaction(async (tx) => {
      const ticket = await repo.getTicketCore(tx.client, c.id, true);
      if (!ticket || !['reported', 'qualified', 'planned', 'in_progress'].includes(ticket.status)) return false;
      if (ticket.escalationLevel >= c.targetLevel) return false; // already handled by another instance
      await repo.setEscalationLevel(tx.client, c.id, c.targetLevel);
      const maintenance = await usersRepo.findMaintenanceManagerIds(tx.client, c.facultyId);
      const level2 = c.targetLevel >= 2;
      const recipients = level2 ? [...maintenance, ...(await usersRepo.findFacultyHeadIds(tx.client, c.facultyId))] : maintenance;
      const due = c.dueAt.toLocaleString('fr-FR', { timeZone: env.APP_TIMEZONE });
      const title = level2 ? `Délai doublé — ${c.ticketNumber} (${c.roomCode})` : `Délai dépassé — ${c.ticketNumber} (${c.roomCode})`;
      const body = level2
        ? `Le ticket « ${c.title} » (${c.urgency}) a dépassé le double de son délai d'intervention (échéance ${due}). Escalade au secrétaire général de la faculté (RG-13).`
        : `Le ticket « ${c.title} » (${c.urgency}) a dépassé son délai d'intervention (échéance ${due}). Escalade au responsable maintenance (RG-13).`;
      await repo.insertTicketEvent(tx.client, {
        ticketId: c.id,
        actorId: null,
        eventType: 'escalation',
        message: level2 ? 'Escalade niveau 2 : délai doublé, SG de la faculté alerté' : 'Escalade niveau 1 : délai dépassé, responsable maintenance alerté',
        data: { level: c.targetLevel, dueAt: c.dueAt },
      });
      await notify(tx, recipients, {
        type: 'maintenance_escalated',
        title,
        body,
        link: `/maintenance/${c.id}`,
        data: { ticketId: c.id, level: c.targetLevel, dedupeKey: `escalation:${c.id}:${c.targetLevel}` },
      });
      await queueEmail(tx, recipients, {
        eventType: 'maintenance_escalated',
        subject: `[R13] ${title}`,
        body: `${body}\n\nTicket : ${env.PUBLIC_WEB_URL}/maintenance/${c.id}`,
        dedupeKey: `escalation:${c.id}:${c.targetLevel}`,
      });
      await writeAudit(tx.client, {
        actorId: null,
        actorLabel: 'R13 (escalade automatique)',
        action: 'maintenance.escalated',
        entityType: 'maintenance_ticket',
        entityId: c.id,
        before: { escalationLevel: ticket.escalationLevel },
        after: { escalationLevel: c.targetLevel },
        reason: level2 ? 'Délai doublé' : 'Délai dépassé',
      });
      return true;
    });
    if (done) escalated += 1;
  }
  return escalated;
}
