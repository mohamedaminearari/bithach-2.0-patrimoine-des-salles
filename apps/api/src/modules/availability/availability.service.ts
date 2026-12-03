import type {
  AvailabilityCheckInput,
  AvailabilityCheckResult,
  AvailabilityQuery,
  AvailableRoom,
  BookingCreateResult,
  ExternalBookingCreateInput,
  UnavailabilityReason,
} from '@r13/shared';
import { pool } from '../../config/database';
import { AppError } from '../../shared/errors';
import type { RequestApiClient, RequestUser } from '../../shared/types';
import { searchRooms } from '../rooms/rooms.repository';
import { createBooking } from '../bookings/bookings.service';
import * as repo from './availability.repository';

const overlaps = (aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) => aStart < bEnd && bStart < aEnd;

/** Rooms free on a slot, matching capacity/equipment/type/building filters. */
export async function listAvailableRooms(q: AvailabilityQuery): Promise<AvailableRoom[]> {
  const { rows } = await searchRooms(pool, {
    page: 1,
    pageSize: q.limit,
    buildingId: q.buildingId,
    type: q.roomId ? undefined : q.type,
    minCapacity: q.minCapacity,
    equipment: q.equipment,
    availableFrom: q.startsAt,
    availableTo: q.endsAt,
    onlyAvailable: true,
    sort: 'capacity',
    order: 'asc',
    q: undefined,
    departmentId: undefined,
    status: undefined,
  });
  return rows
    .filter((r) => !q.roomId || r.id === q.roomId)
    .map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      type: r.type,
      capacity: r.capacity,
      maxCapacity: r.maxCapacity,
      floor: r.floor,
      status: r.status,
      buildingId: r.buildingId,
      buildingCode: r.buildingCode,
      buildingName: r.buildingName,
      equipment: r.equipment.map((e) => e.code),
    }));
}

/** Batch check: every (room × slot) combination gets a structured verdict. */
export async function checkAvailability(input: AvailabilityCheckInput): Promise<AvailabilityCheckResult[]> {
  const roomIds = Array.from(new Set(input.roomIds));
  const slots = input.slots.map((s) => ({ startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) }));
  const from = new Date(Math.min(...slots.map((s) => s.startsAt.getTime())));
  const to = new Date(Math.max(...slots.map((s) => s.endsAt.getTime())));
  const [rooms, busy] = await Promise.all([
    repo.findRoomStates(pool, roomIds),
    repo.findBusyIntervals(pool, roomIds, from, to),
  ]);
  const roomMap = new Map(rooms.map((r) => [r.id, r]));

  const results: AvailabilityCheckResult[] = [];
  for (const roomId of roomIds) {
    const room = roomMap.get(roomId);
    for (const slot of slots) {
      const reasons = new Set<UnavailabilityReason>();
      const conflicts = busy.filter((b) => b.roomId === roomId && overlaps(slot.startsAt, slot.endsAt, b.startsAt, b.endsAt));
      if (!room) reasons.add('ROOM_NOT_FOUND');
      else if (room.status === 'maintenance') reasons.add('ROOM_UNDER_MAINTENANCE');
      else if (room.status === 'inactive') reasons.add('ROOM_INACTIVE');
      for (const c of conflicts) {
        if (c.kind === 'maintenance') reasons.add('MAINTENANCE_BLOCK');
        else reasons.add(c.status === 'pending_arbitration' ? 'PENDING_ARBITRATION' : 'BOOKED');
      }
      results.push({
        roomId,
        roomCode: room?.code ?? null,
        startsAt: slot.startsAt.toISOString(),
        endsAt: slot.endsAt.toISOString(),
        available: reasons.size === 0,
        reasons: [...reasons],
        conflicts: conflicts.map((c) => ({
          startsAt: c.startsAt.toISOString(),
          endsAt: c.endsAt.toISOString(),
          kind: c.kind,
          bookingType: c.bookingType,
          status: c.status,
        })),
      });
    }
  }
  return results;
}

/**
 * Bookings created by external modules go through exactly the same engine as the web UI
 * (role/type rules, capacity, equipment, conflicts, arbitration, notifications, real-time events).
 */
export async function createExternalBooking(
  user: RequestUser,
  apiClient: RequestApiClient | undefined,
  input: ExternalBookingCreateInput,
  ip: string | null,
): Promise<BookingCreateResult> {
  if (!apiClient) throw AppError.unauthenticated('Clé API requise');
  return createBooking(user, input, { source: 'api', apiClient, ip });
}
