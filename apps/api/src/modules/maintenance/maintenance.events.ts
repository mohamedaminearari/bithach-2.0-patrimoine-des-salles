import {
  socketRooms,
  type RoomBlockedPayload,
  type RoomReleasedPayload,
  type TicketUpdatedPayload,
} from '@r13/shared';
import { emitToRooms } from '../../realtime/socket-events';

const roomChannels = (roomId: string, buildingId: string, departmentId?: string | null) => {
  const rooms = [socketRooms.room(roomId), socketRooms.building(buildingId)];
  if (departmentId) rooms.push(socketRooms.department(departmentId));
  return rooms;
};

export function emitRoomBlocked(payload: RoomBlockedPayload, departmentId?: string | null): void {
  emitToRooms(roomChannels(payload.roomId, payload.buildingId, departmentId), 'maintenance:room_blocked', payload);
}

export function emitRoomReleased(payload: RoomReleasedPayload, departmentId?: string | null): void {
  emitToRooms(roomChannels(payload.roomId, payload.buildingId, departmentId), 'maintenance:room_released', payload);
}

/** Ticket updates go to the room/building channels and to the people involved. */
export function emitTicketUpdated(payload: TicketUpdatedPayload, userIds: (string | null)[]): void {
  emitToRooms(
    [
      ...roomChannels(payload.roomId, payload.buildingId),
      ...userIds.filter((u): u is string => !!u).map(socketRooms.user),
    ],
    'maintenance:ticket_updated',
    payload,
  );
}
