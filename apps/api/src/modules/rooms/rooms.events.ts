import { socketRooms, type RoomUpdatedPayload } from '@r13/shared';
import { emitToRooms } from '../../realtime/socket-events';

export function emitRoomUpdated(payload: RoomUpdatedPayload, departmentId?: string | null): void {
  const rooms = [socketRooms.room(payload.roomId), socketRooms.building(payload.buildingId)];
  if (departmentId) rooms.push(socketRooms.department(departmentId));
  emitToRooms(rooms, 'calendar:room_updated', payload);
}
