import type { BookingStatus, BookingType, MaintenanceStatus, RoomStatus } from './constants';
import type { ArbitrationDecision } from './constants';
import type { CalendarEvent, ISODateString, Notification } from './types';

/** Logical Socket.IO rooms. Clients never join these directly: the server validates every subscription. */
export const socketRooms = {
  building: (id: string) => `building:${id}`,
  room: (id: string) => `room:${id}`,
  department: (id: string) => `department:${id}`,
  user: (id: string) => `user:${id}`,
  booking: (id: string) => `booking:${id}`,
} as const;

export type CalendarSubscriptionScope = 'room' | 'building' | 'department';

export interface CalendarSubscriptionPayload {
  scope: CalendarSubscriptionScope;
  id: string;
}

export interface SocketAck {
  ok: boolean;
  error?: { code: string; message: string };
}

// ---------------------------------------------------------------------------
// Server -> client payloads (never contain private data such as e-mails or reasons)
// ---------------------------------------------------------------------------
export interface BookingSocketPayload {
  event: CalendarEvent;
  previousStatus: BookingStatus | null;
  /** Identifier of the user that triggered the change (used to avoid self-toasts). */
  actorId: string | null;
}

export interface ArbitrationSocketPayload {
  arbitrationId: string;
  bookingId: string;
  roomId: string;
  buildingId: string;
  bookingType: BookingType;
  startsAt: ISODateString;
  endsAt: ISODateString;
  decision: ArbitrationDecision | null;
}

export interface RoomUpdatedPayload {
  roomId: string;
  buildingId: string;
  status: RoomStatus;
  reason: 'room_edited' | 'maintenance_started' | 'maintenance_released' | 'status_changed';
}

export interface RoomBlockedPayload {
  roomId: string;
  buildingId: string;
  blockId: string;
  ticketId: string;
  ticketNumber: string;
  startsAt: ISODateString;
  endsAt: ISODateString;
  affectedBookingIds: string[];
}

export interface RoomReleasedPayload {
  roomId: string;
  buildingId: string;
  ticketId: string;
  ticketNumber: string;
}

export interface TicketUpdatedPayload {
  ticketId: string;
  ticketNumber: string;
  roomId: string;
  buildingId: string;
  status: MaintenanceStatus;
  progressPercent: number;
}

export interface ServerToClientEvents {
  'booking:created': (payload: BookingSocketPayload) => void;
  'booking:confirmed': (payload: BookingSocketPayload) => void;
  'booking:updated': (payload: BookingSocketPayload) => void;
  'booking:cancelled': (payload: BookingSocketPayload) => void;
  'booking:arbitration_required': (payload: ArbitrationSocketPayload) => void;
  'booking:arbitration_resolved': (payload: ArbitrationSocketPayload) => void;
  'calendar:room_updated': (payload: RoomUpdatedPayload) => void;
  'maintenance:room_blocked': (payload: RoomBlockedPayload) => void;
  'maintenance:room_released': (payload: RoomReleasedPayload) => void;
  'maintenance:ticket_updated': (payload: TicketUpdatedPayload) => void;
  'notification:new': (payload: Notification) => void;
}

export interface ClientToServerEvents {
  'calendar:subscribe': (payload: CalendarSubscriptionPayload, ack?: (res: SocketAck) => void) => void;
  'calendar:unsubscribe': (payload: CalendarSubscriptionPayload, ack?: (res: SocketAck) => void) => void;
  'booking:watch': (payload: { bookingId: string }, ack?: (res: SocketAck) => void) => void;
  'booking:unwatch': (payload: { bookingId: string }, ack?: (res: SocketAck) => void) => void;
  'notification:mark_read': (payload: { notificationId: string }, ack?: (res: SocketAck) => void) => void;
}

export type ServerToClientEventName = keyof ServerToClientEvents;

export const BOOKING_SOCKET_EVENTS = [
  'booking:created',
  'booking:confirmed',
  'booking:updated',
  'booking:cancelled',
] as const satisfies readonly ServerToClientEventName[];
