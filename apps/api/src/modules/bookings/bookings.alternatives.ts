import type { BookingAlternative, RoomSummary, RoomType } from '@r13/shared';
import { query, type Queryable } from '../../config/database';
import { env } from '../../config/env';
import { SLOT_STEP_MINUTES } from '../../shared/constants';
import { SqlParams } from '../../shared/utils/sql';
import { hasEquipmentSql, roomFreeSql, ROOM_SUMMARY_COLUMNS } from '../rooms/rooms.repository';

export interface AlternativeRequest {
  roomId?: string | null;
  startsAt: Date | string;
  endsAt: Date | string;
  headcount: number;
  requiredEquipment: string[];
  roomType?: RoomType | null;
  buildingId?: string | null;
  excludeRoomIds?: string[];
  /** Booking being moved: ignored when checking overlaps. */
  excludeBookingId?: string;
}

/**
 * Compatible rooms on the same slot: available status, enough seats, required equipment,
 * no blocking booking and no maintenance block. Same room type first, then same building,
 * then the closest capacity (avoids wasting a 300-seat amphitheatre on 20 people).
 */
export async function findAlternativeRooms(db: Queryable, req: AlternativeRequest, limit = 5): Promise<RoomSummary[]> {
  const p = new SqlParams();
  const conds = [`r.status = 'available'`, `r.capacity >= ${p.add(req.headcount)}`];
  const exclude = [...(req.excludeRoomIds ?? []), ...(req.roomId ? [req.roomId] : [])];
  if (exclude.length) conds.push(`NOT (r.id = ANY(${p.add(exclude)}::uuid[]))`);
  if (req.requiredEquipment.length) conds.push(hasEquipmentSql(p, req.requiredEquipment));
  // Sports facilities are only proposed for sports bookings and vice versa.
  if (req.roomType === 'sports_facility') conds.push(`r.type = 'sports_facility'`);
  else conds.push(`r.type <> 'sports_facility'`);
  conds.push(roomFreeSql(p, req.startsAt, req.endsAt, 'r', req.excludeBookingId));
  const sameBuilding = req.buildingId ? `(r.building_id = ${p.add(req.buildingId)})` : 'false';
  const sameType = req.roomType ? `(r.type = ${p.add(req.roomType)}::room_type)` : 'false';
  const headcount = p.add(req.headcount);
  return query<RoomSummary>(
    db,
    `SELECT ${ROOM_SUMMARY_COLUMNS}
       FROM rooms r JOIN buildings b ON b.id = r.building_id
      WHERE ${conds.join(' AND ')}
      ORDER BY ${sameType} DESC, ${sameBuilding} DESC, (r.capacity - ${headcount}) ASC, r.code
      LIMIT ${p.add(limit)}`,
    p.values,
  );
}

/**
 * Free slots of the same duration in the same room, within opening hours (APP_TIMEZONE),
 * over the next 7 days, closest to the requested start first.
 */
export async function findAlternativeSlots(
  db: Queryable,
  req: AlternativeRequest & { roomId: string },
  limit = 3,
): Promise<{ startsAt: Date; endsAt: Date }[]> {
  const durationMin = Math.round((new Date(req.endsAt).getTime() - new Date(req.startsAt).getTime()) / 60000);
  const openMin = env.OPENING_HOUR * 60;
  const lastStartMin = env.CLOSING_HOUR * 60 - durationMin;
  if (durationMin <= 0 || lastStartMin < openMin) return [];
  return query<{ startsAt: Date; endsAt: Date }>(
    db,
    `WITH params AS (
       SELECT $1::timestamptz AS s, $2::text AS tz, make_interval(mins => $3::int) AS dur
     ),
     days AS (
       SELECT d::timestamp AS day
         FROM params, generate_series(date_trunc('day', s AT TIME ZONE tz), date_trunc('day', s AT TIME ZONE tz) + interval '7 days', interval '1 day') d
        WHERE NOT (extract(dow FROM d)::int = ANY($7::int[]))
     ),
     candidates AS (
       SELECT ((day + make_interval(mins => m)) AT TIME ZONE params.tz) AS cs, params.dur, params.s
         FROM days, params, generate_series($4::int, $5::int, $8::int) AS m
     )
     SELECT c.cs AS "startsAt", c.cs + c.dur AS "endsAt"
       FROM candidates c
      WHERE c.cs > now() AND c.cs <> c.s
        AND NOT EXISTS (SELECT 1 FROM bookings bk WHERE bk.room_id = $6 AND bk.status IN ('confirmed', 'pending_arbitration')
                          AND bk.period && tstzrange(c.cs, c.cs + c.dur, '[)') AND bk.id IS DISTINCT FROM $9::uuid)
        AND NOT EXISTS (SELECT 1 FROM room_blocks rb WHERE rb.room_id = $6 AND rb.released_at IS NULL
                          AND rb.period && tstzrange(c.cs, c.cs + c.dur, '[)'))
      ORDER BY abs(extract(epoch FROM c.cs - c.s)), c.cs
      LIMIT $10`,
    [
      req.startsAt,
      env.APP_TIMEZONE,
      durationMin,
      openMin,
      lastStartMin,
      req.roomId,
      env.CLOSED_WEEKDAYS,
      SLOT_STEP_MINUTES,
      req.excludeBookingId ?? null,
      limit,
    ],
  );
}

const fmtCapacity = (room: RoomSummary, headcount: number) =>
  room.capacity - headcount <= 5 ? `${room.capacity} places, ajustée à l'effectif` : `${room.capacity} places`;

/** Combined suggestions shown to users on conflicts and to impacted users during maintenance. */
export async function buildAlternatives(
  db: Queryable,
  req: AlternativeRequest,
  limits: { rooms?: number; slots?: number } = {},
): Promise<BookingAlternative[]> {
  const rooms = await findAlternativeRooms(db, req, limits.rooms ?? 5);
  const alternatives: BookingAlternative[] = rooms.map((room) => ({
    kind: 'other_room',
    room,
    startsAt: new Date(req.startsAt).toISOString(),
    endsAt: new Date(req.endsAt).toISOString(),
    reason:
      req.buildingId && room.buildingId === req.buildingId
        ? `Même créneau, même bâtiment — ${fmtCapacity(room, req.headcount)}`
        : `Même créneau, ${room.buildingName} — ${fmtCapacity(room, req.headcount)}`,
  }));
  if (req.roomId && (limits.slots ?? 3) > 0) {
    const roomRow = await query<RoomSummary>(
      db,
      `SELECT ${ROOM_SUMMARY_COLUMNS} FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE r.id = $1 AND r.status = 'available'`,
      [req.roomId],
    );
    if (roomRow[0]) {
      const slots = await findAlternativeSlots(db, { ...req, roomId: req.roomId }, limits.slots ?? 3);
      for (const slot of slots) {
        alternatives.push({
          kind: 'other_time',
          room: roomRow[0],
          startsAt: new Date(slot.startsAt).toISOString(),
          endsAt: new Date(slot.endsAt).toISOString(),
          reason: 'Même salle, autre créneau libre',
        });
      }
    }
  }
  return alternatives;
}
