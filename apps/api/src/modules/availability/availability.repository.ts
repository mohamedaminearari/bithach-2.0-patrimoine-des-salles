import type { BookingStatus, BookingType, RoomStatus } from '@r13/shared';
import { query, type Queryable } from '../../config/database';

export interface RoomState {
  id: string;
  code: string;
  status: RoomStatus;
  buildingId: string;
}

export interface BusyRow {
  roomId: string;
  kind: 'booking' | 'maintenance';
  startsAt: Date;
  endsAt: Date;
  bookingType: BookingType | null;
  status: BookingStatus | null;
}

export async function findRoomStates(db: Queryable, ids: string[]): Promise<RoomState[]> {
  return query<RoomState>(db, 'SELECT id, code, status, building_id AS "buildingId" FROM rooms WHERE id = ANY($1::uuid[])', [ids]);
}

/** Every blocking booking and active maintenance block of the rooms within [from, to). */
export async function findBusyIntervals(db: Queryable, roomIds: string[], from: Date, to: Date): Promise<BusyRow[]> {
  return query<BusyRow>(
    db,
    `SELECT room_id AS "roomId", 'booking' AS kind, starts_at AS "startsAt", ends_at AS "endsAt",
            booking_type AS "bookingType", status
       FROM bookings
      WHERE room_id = ANY($1::uuid[]) AND status IN ('confirmed', 'pending_arbitration')
        AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
     UNION ALL
     SELECT room_id, 'maintenance', starts_at, ends_at, NULL, NULL
       FROM room_blocks
      WHERE room_id = ANY($1::uuid[]) AND released_at IS NULL
        AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)')
     ORDER BY 3`,
    [roomIds, from, to],
  );
}
