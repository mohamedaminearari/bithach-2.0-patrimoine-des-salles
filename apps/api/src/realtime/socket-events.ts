import type { Server } from 'socket.io';
import {
  socketRooms,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@r13/shared';
import type { RequestUser } from '../shared/types';

export interface SocketData {
  user: RequestUser;
}

export type TypedServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

let io: TypedServer | null = null;

export function setIO(server: TypedServer | null): void {
  io = server;
}

export function getIO(): TypedServer | null {
  return io;
}

type EventArgs<E extends keyof ServerToClientEvents> = Parameters<ServerToClientEvents[E]>;

/**
 * Emits an event to a set of logical rooms. Socket.IO de-duplicates sockets present in several rooms.
 * Call only from `tx.afterCommit` callbacks (or outside transactions) so clients never see rolled-back data.
 */
export function emitToRooms<E extends keyof ServerToClientEvents>(rooms: string[], event: E, ...args: EventArgs<E>): void {
  if (!io || rooms.length === 0) return;
  io.to(rooms).emit(event, ...args);
}

export function emitToUsers<E extends keyof ServerToClientEvents>(userIds: string[], event: E, ...args: EventArgs<E>): void {
  emitToRooms(Array.from(new Set(userIds)).map(socketRooms.user), event, ...args);
}

/** Rooms interested in a change of occupancy for a given room. */
export function occupancyRooms(target: { roomId: string; buildingId: string; departmentId?: string | null; bookingId?: string }): string[] {
  const rooms = [socketRooms.room(target.roomId), socketRooms.building(target.buildingId)];
  if (target.departmentId) rooms.push(socketRooms.department(target.departmentId));
  if (target.bookingId) rooms.push(socketRooms.booking(target.bookingId));
  return rooms;
}
