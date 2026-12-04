import type { Socket } from 'socket.io';
import { z } from 'zod';
import {
  socketRooms,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SocketAck,
} from '@r13/shared';
import { pool, queryOne } from '../config/database';
import { logger } from '../shared/utils/logger';
import { canValidateBooking, canWatchDepartment, canArbitrate } from '../shared/utils/access';
import { assignmentAt, getRoomScope } from '../modules/rooms/rooms.repository';
import { env } from '../config/env';
import { findDepartment } from '../modules/buildings/buildings.repository';
import type { SocketData } from './socket-events';

type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const subscriptionSchema = z.object({
  scope: z.enum(['room', 'building', 'department']),
  id: z.uuid(),
});
const bookingWatchSchema = z.object({ bookingId: z.uuid() });
const markReadSchema = z.object({ notificationId: z.uuid() });

/** Hard cap to protect the server against clients joining unbounded channels. */
const MAX_SUBSCRIPTIONS = 60;

const fail = (code: string, message: string): SocketAck => ({ ok: false, error: { code, message } });

async function resolveChannel(socket: TypedSocket, raw: unknown): Promise<{ channel: string } | SocketAck> {
  const parsed = subscriptionSchema.safeParse(raw);
  if (!parsed.success) return fail('VALIDATION_ERROR', 'Abonnement invalide');
  const { scope, id } = parsed.data;
  const user = socket.data.user;

  if (scope === 'room') {
    const room = await getRoomScope(pool, id);
    if (!room) return fail('NOT_FOUND', 'Salle introuvable');
    // Occupancy of any room is visible to every authenticated member of the university.
    return { channel: socketRooms.room(id) };
  }
  if (scope === 'building') {
    const exists = await queryOne(pool, 'SELECT 1 FROM buildings WHERE id = $1', [id]);
    if (!exists) return fail('NOT_FOUND', 'Bâtiment introuvable');
    return { channel: socketRooms.building(id) };
  }
  const department = await findDepartment(pool, id);
  if (!department) return fail('NOT_FOUND', 'Département introuvable');
  if (!canWatchDepartment(user, id, department.facultyId)) return fail('FORBIDDEN', 'Accès refusé à ce département');
  return { channel: socketRooms.department(id) };
}

export function registerSocketHandlers(socket: TypedSocket): void {
  const user = socket.data.user;
  void socket.join(socketRooms.user(user.id));

  const safe =
    <P>(handler: (payload: P) => Promise<SocketAck>) =>
    async (payload: P, ack?: (res: SocketAck) => void) => {
      let res: SocketAck;
      try {
        res = await handler(payload);
      } catch (err) {
        logger.error({ err }, 'Socket handler failed');
        res = fail('INTERNAL_ERROR', 'Erreur interne');
      }
      if (typeof ack === 'function') ack(res);
    };

  socket.on(
    'calendar:subscribe',
    safe(async (payload) => {
      if (socket.rooms.size > MAX_SUBSCRIPTIONS) return fail('RATE_LIMITED', "Trop d'abonnements actifs");
      const result = await resolveChannel(socket, payload);
      if ('ok' in result) return result;
      await socket.join(result.channel);
      return { ok: true };
    }),
  );

  socket.on(
    'calendar:unsubscribe',
    safe(async (payload) => {
      const parsed = subscriptionSchema.safeParse(payload);
      if (!parsed.success) return fail('VALIDATION_ERROR', 'Abonnement invalide');
      const channel = socketRooms[parsed.data.scope](parsed.data.id);
      await socket.leave(channel);
      return { ok: true };
    }),
  );

  socket.on(
    'booking:watch',
    safe(async (payload) => {
      const parsed = bookingWatchSchema.safeParse(payload);
      if (!parsed.success) return fail('VALIDATION_ERROR', 'Réservation invalide');
      const booking = await queryOne<{ roomId: string; requesterId: string; departmentId: string | null; startsAt: Date; endsAt: Date }>(
        pool,
        `SELECT room_id AS "roomId", requester_id AS "requesterId", department_id AS "departmentId", starts_at AS "startsAt", ends_at AS "endsAt"
           FROM bookings WHERE id = $1`,
        [parsed.data.bookingId],
      );
      if (!booking) return fail('NOT_FOUND', 'Réservation introuvable');
      const room = await getRoomScope(pool, booking.roomId);
      const assigned = room ? (await assignmentAt(pool, room.id, booking.startsAt, booking.endsAt, env.APP_TIMEZONE)).departmentId : null;
      const allowed =
        booking.requesterId === user.id ||
        (room && (canValidateBooking(user, room, assigned) || canArbitrate(user, room, [booking.departmentId], assigned)));
      if (!allowed) return fail('FORBIDDEN', 'Accès refusé à cette réservation');
      await socket.join(socketRooms.booking(parsed.data.bookingId));
      return { ok: true };
    }),
  );

  socket.on(
    'booking:unwatch',
    safe(async (payload) => {
      const parsed = bookingWatchSchema.safeParse(payload);
      if (!parsed.success) return fail('VALIDATION_ERROR', 'Réservation invalide');
      await socket.leave(socketRooms.booking(parsed.data.bookingId));
      return { ok: true };
    }),
  );

  socket.on(
    'notification:mark_read',
    safe(async (payload) => {
      const parsed = markReadSchema.safeParse(payload);
      if (!parsed.success) return fail('VALIDATION_ERROR', 'Notification invalide');
      const result = await pool.query(
        'UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2',
        [parsed.data.notificationId, user.id],
      );
      return result.rowCount ? { ok: true } : fail('NOT_FOUND', 'Notification introuvable');
    }),
  );
}
