import {
  socketRooms,
  type ArbitrationDecision,
  type Booking,
  type BookingStatus,
  type CalendarEvent,
  type ServerToClientEvents,
} from '@r13/shared';
import { emitToRooms, occupancyRooms } from '../../realtime/socket-events';

/** Public, non-sensitive projection of a booking (no reason, no e-mail, no requester identity). */
export function toCalendarEvent(b: Booking): CalendarEvent {
  return {
    id: b.id,
    kind: 'booking',
    roomId: b.room.id,
    roomCode: b.room.code,
    buildingId: b.room.buildingId,
    departmentId: b.departmentId,
    title: b.title,
    startsAt: new Date(b.startsAt).toISOString(),
    endsAt: new Date(b.endsAt).toISOString(),
    bookingType: b.bookingType,
    status: b.status,
    flagged: !!b.flaggedTicketId,
    ticketId: null,
    ticketNumber: null,
    organizerName: null,
    isMine: false,
  };
}

type BookingEventName = 'booking:created' | 'booking:confirmed' | 'booking:updated' | 'booking:cancelled';

export function emitBookingChange(
  event: BookingEventName,
  booking: Booking,
  previousStatus: BookingStatus | null,
  actorId: string | null,
  extraRoomIds: string[] = [],
): void {
  const rooms = [
    ...occupancyRooms({
      roomId: booking.room.id,
      buildingId: booking.room.buildingId,
      departmentId: booking.departmentId,
      bookingId: booking.id,
    }),
    socketRooms.user(booking.requester.id),
    ...extraRoomIds,
  ];
  emitToRooms(rooms, event, { event: toCalendarEvent(booking), previousStatus, actorId });
}

/** Picks the most specific event name for a status transition. */
export function eventForStatus(status: BookingStatus): BookingEventName {
  if (status === 'confirmed') return 'booking:confirmed';
  if (status === 'cancelled' || status === 'refused') return 'booking:cancelled';
  return 'booking:updated';
}

export function emitArbitration(
  event: Extract<keyof ServerToClientEvents, 'booking:arbitration_required' | 'booking:arbitration_resolved'>,
  input: { arbitrationId: string; booking: Booking; decision: ArbitrationDecision | null; userIds: string[] },
): void {
  const { booking } = input;
  const rooms = [
    ...occupancyRooms({ roomId: booking.room.id, buildingId: booking.room.buildingId, departmentId: booking.departmentId, bookingId: booking.id }),
    ...input.userIds.map(socketRooms.user),
  ];
  emitToRooms(rooms, event, {
    arbitrationId: input.arbitrationId,
    bookingId: booking.id,
    roomId: booking.room.id,
    buildingId: booking.room.buildingId,
    bookingType: booking.bookingType,
    startsAt: new Date(booking.startsAt).toISOString(),
    endsAt: new Date(booking.endsAt).toISOString(),
    decision: input.decision,
  });
}
