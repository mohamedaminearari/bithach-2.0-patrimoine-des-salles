import type { Equipment, Room, RoomCreateInput, RoomEquipmentItem, RoomSearchQuery, RoomStatus, RoomSummary, RoomType, RoomUpdateInput } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import type { RoomScopeInfo } from '../../shared/utils/access';
import { likePattern, SqlParams, whereClause } from '../../shared/utils/sql';

export const ROOM_SUMMARY_COLUMNS = `
  r.id, r.code, r.name, r.type, r.capacity, r.max_capacity AS "maxCapacity", r.floor, r.status,
  r.building_id AS "buildingId", b.code AS "buildingCode", b.name AS "buildingName"`;

/** JSON object for a RoomSummary (used inside json_build_object in other modules). */
export const roomSummaryJson = (r = 'r', b = 'b') => `json_build_object(
  'id', ${r}.id, 'code', ${r}.code, 'name', ${r}.name, 'type', ${r}.type, 'capacity', ${r}.capacity,
  'maxCapacity', ${r}.max_capacity, 'floor', ${r}.floor, 'status', ${r}.status,
  'buildingId', ${b}.id, 'buildingCode', ${b}.code, 'buildingName', ${b}.name)`;

const EQUIPMENT_JSON = `COALESCE((
  SELECT json_agg(json_build_object('code', e.code, 'label', e.label, 'quantity', re.quantity) ORDER BY e.code)
    FROM room_equipment re JOIN equipment e ON e.id = re.equipment_id
   WHERE re.room_id = r.id), '[]'::json)`;

const ROOM_DETAIL_COLUMNS = `${ROOM_SUMMARY_COLUMNS},
  r.department_id AS "departmentId", d.name AS "departmentName", r.responsible_user_id AS "responsibleUserId",
  r.description, r.area_m2 AS "areaM2", ${EQUIPMENT_JSON} AS equipment, b.faculty_id AS "facultyId",
  r.created_at AS "createdAt", r.updated_at AS "updatedAt"`;

const ROOM_FROM = `FROM rooms r JOIN buildings b ON b.id = r.building_id LEFT JOIN departments d ON d.id = r.department_id`;

/** SQL predicate: the room is free (no blocking booking, no active maintenance block) on [from, to). */
export function roomFreeSql(p: SqlParams, from: string | Date, to: string | Date, roomAlias = 'r', excludeBookingId?: string): string {
  const range = `tstzrange(${p.add(from)}::timestamptz, ${p.add(to)}::timestamptz, '[)')`;
  const exclude = excludeBookingId ? ` AND bk.id <> ${p.add(excludeBookingId)}` : '';
  return `(NOT EXISTS (SELECT 1 FROM bookings bk WHERE bk.room_id = ${roomAlias}.id
              AND bk.status IN ('confirmed', 'pending_arbitration') AND bk.period && ${range}${exclude})
       AND NOT EXISTS (SELECT 1 FROM room_blocks rb WHERE rb.room_id = ${roomAlias}.id
              AND rb.released_at IS NULL AND rb.period && ${range}))`;
}

/** SQL predicate: the room owns every equipment code in the list. */
export function hasEquipmentSql(p: SqlParams, codes: string[], roomAlias = 'r'): string {
  return `(SELECT count(DISTINCT e.code) FROM room_equipment re JOIN equipment e ON e.id = re.equipment_id
            WHERE re.room_id = ${roomAlias}.id AND e.code = ANY(${p.add(codes)}::text[])) = ${p.add(codes.length)}`;
}

const SORTS: Record<RoomSearchQuery['sort'], string> = {
  code: 'r.code',
  name: 'r.name',
  capacity: 'r.capacity',
  building: 'b.code',
  type: 'r.type',
};

export async function searchRooms(
  db: Queryable,
  q: RoomSearchQuery,
): Promise<{ rows: Room[]; total: number }> {
  const p = new SqlParams();
  const conds: string[] = [];
  if (q.q) {
    const like = p.add(likePattern(q.q));
    conds.push(`(r.code ILIKE ${like} OR r.name ILIKE ${like} OR b.name ILIKE ${like})`);
  }
  if (q.buildingId) conds.push(`r.building_id = ${p.add(q.buildingId)}`);
  if (q.departmentId) conds.push(`r.department_id = ${p.add(q.departmentId)}`);
  if (q.type?.length) conds.push(`r.type = ANY(${p.add(q.type)}::room_type[])`);
  if (q.status?.length) conds.push(`r.status = ANY(${p.add(q.status)}::room_status[])`);
  if (q.minCapacity) conds.push(`r.capacity >= ${p.add(q.minCapacity)}`);
  if (q.equipment?.length) conds.push(hasEquipmentSql(p, q.equipment));

  const hasWindow = !!(q.availableFrom && q.availableTo);
  const freeSql = () => `(r.status = 'available' AND ${roomFreeSql(p, q.availableFrom!, q.availableTo!)})`;
  let availabilityColumn = 'NULL::boolean AS "isAvailable"';
  if (hasWindow && q.onlyAvailable) {
    const free = freeSql();
    conds.push(free);
    availabilityColumn = `${free} AS "isAvailable"`;
  }

  const where = whereClause(conds);
  const totalRow = await queryOne<{ count: number }>(db, `SELECT count(*) AS count ${ROOM_FROM} ${where}`, [...p.values]);
  // Parameters only used by the SELECT list are added after the COUNT query.
  if (hasWindow && !q.onlyAvailable) availabilityColumn = `${freeSql()} AS "isAvailable"`;
  const order = q.order === 'desc' ? 'DESC' : 'ASC';
  const limit = p.add(q.pageSize);
  const offset = p.add((q.page - 1) * q.pageSize);
  const rows = await query<Room>(
    db,
    `SELECT ${ROOM_DETAIL_COLUMNS}, ${availabilityColumn}
       ${ROOM_FROM} ${where}
      ORDER BY ${SORTS[q.sort]} ${order}, r.code
      LIMIT ${limit} OFFSET ${offset}`,
    p.values,
  );
  return { rows, total: totalRow?.count ?? 0 };
}

export async function findRoomById(db: Queryable, id: string): Promise<Room | null> {
  return queryOne<Room>(db, `SELECT ${ROOM_DETAIL_COLUMNS} ${ROOM_FROM} WHERE r.id = $1`, [id]);
}

export async function findRoomSummary(db: Queryable, id: string): Promise<RoomSummary | null> {
  return queryOne<RoomSummary>(db, `SELECT ${ROOM_SUMMARY_COLUMNS} ${ROOM_FROM} WHERE r.id = $1`, [id]);
}

export interface LockedRoom extends RoomScopeInfo {
  code: string;
  name: string;
  status: RoomStatus;
  capacity: number;
  maxCapacity: number;
  type: RoomType;
}

/**
 * Loads a room with its scope information. With `forUpdate`, the room row is locked
 * (SELECT … FOR UPDATE) so that every booking/maintenance transaction on the same room
 * is serialized — the foundation of double-booking prevention together with the
 * `bookings_no_overlap` exclusion constraint.
 */
export async function getRoomScope(db: Queryable, id: string, forUpdate = false): Promise<LockedRoom | null> {
  return queryOne<LockedRoom>(
    db,
    `SELECT r.id, r.code, r.name, r.status, r.type, r.capacity, r.max_capacity AS "maxCapacity",
            r.building_id AS "buildingId", r.department_id AS "departmentId",
            r.responsible_user_id AS "responsibleUserId", b.faculty_id AS "facultyId"
       FROM rooms r JOIN buildings b ON b.id = r.building_id
      WHERE r.id = $1 ${forUpdate ? 'FOR UPDATE OF r' : ''}`,
    [id],
  );
}

export async function getRoomEquipmentCodes(db: Queryable, roomId: string): Promise<string[]> {
  const rows = await query<{ code: string }>(
    db,
    `SELECT e.code FROM room_equipment re JOIN equipment e ON e.id = re.equipment_id WHERE re.room_id = $1`,
    [roomId],
  );
  return rows.map((r) => r.code);
}

export async function getRoomEquipment(db: Queryable, roomId: string): Promise<RoomEquipmentItem[]> {
  return query<RoomEquipmentItem>(
    db,
    `SELECT e.code, e.label, re.quantity FROM room_equipment re JOIN equipment e ON e.id = re.equipment_id
      WHERE re.room_id = $1 ORDER BY e.code`,
    [roomId],
  );
}

export async function insertRoom(db: Queryable, input: RoomCreateInput): Promise<{ id: string }> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO rooms (building_id, department_id, responsible_user_id, code, name, type, floor, capacity, max_capacity, status, description, area_m2)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [
      input.buildingId,
      input.departmentId ?? null,
      input.responsibleUserId ?? null,
      input.code,
      input.name,
      input.type,
      input.floor,
      input.capacity,
      input.maxCapacity,
      input.status,
      input.description ?? null,
      input.areaM2 ?? null,
    ],
  );
  return row!;
}

const UPDATABLE: Record<keyof RoomUpdateInput, string> = {
  buildingId: 'building_id',
  departmentId: 'department_id',
  responsibleUserId: 'responsible_user_id',
  code: 'code',
  name: 'name',
  type: 'type',
  floor: 'floor',
  capacity: 'capacity',
  maxCapacity: 'max_capacity',
  status: 'status',
  description: 'description',
  areaM2: 'area_m2',
};

export async function updateRoom(db: Queryable, id: string, input: RoomUpdateInput): Promise<void> {
  const p = new SqlParams();
  const idPh = p.add(id);
  const sets = (Object.keys(input) as (keyof RoomUpdateInput)[])
    .filter((k) => input[k] !== undefined && UPDATABLE[k])
    .map((k) => `${UPDATABLE[k]} = ${p.add(input[k] ?? null)}`);
  if (!sets.length) return;
  await db.query(`UPDATE rooms SET ${sets.join(', ')} WHERE id = ${idPh}`, p.values);
}

export async function setRoomStatus(db: Queryable, id: string, status: RoomStatus): Promise<void> {
  await db.query('UPDATE rooms SET status = $2 WHERE id = $1', [id, status]);
}

export async function replaceRoomEquipment(
  db: Queryable,
  roomId: string,
  items: { code: string; quantity: number }[],
): Promise<void> {
  await db.query('DELETE FROM room_equipment WHERE room_id = $1', [roomId]);
  if (!items.length) return;
  await db.query(
    `INSERT INTO room_equipment (room_id, equipment_id, quantity)
     SELECT $1, e.id, x.quantity
       FROM unnest($2::text[], $3::int[]) AS x(code, quantity)
       JOIN equipment e ON e.code = x.code`,
    [roomId, items.map((i) => i.code), items.map((i) => i.quantity)],
  );
}

export async function listEquipment(db: Queryable): Promise<Equipment[]> {
  return query<Equipment>(db, 'SELECT id, code, label FROM equipment ORDER BY label');
}
