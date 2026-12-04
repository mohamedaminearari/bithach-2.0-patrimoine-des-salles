import type {
  InventoryAsset,
  InventoryCreateInput,
  InventoryListQuery,
  InventoryMoveInput,
  InventoryMovement,
  InventoryUpdateInput,
  PaginationMeta,
} from '@r13/shared';
import { pool, query, queryOne, withTransaction, type Queryable } from '../../config/database';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { canManageRoom } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import { likePattern, SqlParams, whereClause } from '../../shared/utils/sql';
import { getRoomScope } from '../rooms/rooms.repository';

/**
 * RG-15 / SA-03 — furniture inventory. Each asset has an inventory number shared with R7 MGx
 * and a room; every move is traced (movement history + audit log, RG-16). Read access for every
 * profile (matrix « Référentiel et inventaire » ◎), write access for the faculty room manager,
 * N2 and N3 within their scope.
 */
const COLUMNS = `a.id, a.inventory_number AS "inventoryNumber", a.designation, a.category, a.condition,
  to_char(a.entry_date, 'YYYY-MM-DD') AS "entryDate", a.unit_value AS "unitValue", a.notes,
  json_build_object('id', r.id, 'code', r.code, 'name', r.name, 'buildingId', b.id, 'buildingCode', b.code) AS room,
  (SELECT count(*)::int FROM inventory_movements m WHERE m.asset_id = a.id AND m.from_room_id IS NOT NULL) AS "movementCount",
  (SELECT max(m.moved_at) FROM inventory_movements m WHERE m.asset_id = a.id AND m.from_room_id IS NOT NULL) AS "lastMovedAt",
  a.updated_at AS "updatedAt"`;
const FROM = `FROM inventory_assets a JOIN rooms r ON r.id = a.room_id JOIN buildings b ON b.id = r.building_id`;

export async function listAssets(q: InventoryListQuery): Promise<{ rows: InventoryAsset[]; meta: PaginationMeta }> {
  const p = new SqlParams();
  const conds: string[] = [];
  if (q.roomId) conds.push(`a.room_id = ${p.add(q.roomId)}`);
  if (q.buildingId) conds.push(`r.building_id = ${p.add(q.buildingId)}`);
  if (q.condition) conds.push(`a.condition = ${p.add(q.condition)}::asset_condition`);
  if (q.q) {
    const like = p.add(likePattern(q.q));
    conds.push(`(a.inventory_number ILIKE ${like} OR a.designation ILIKE ${like} OR r.code ILIKE ${like})`);
  }
  const where = whereClause(conds);
  const total = await queryOne<{ n: number }>(pool, `SELECT count(*)::int AS n ${FROM} ${where}`, p.values);
  const limit = p.add(q.pageSize);
  const offset = p.add((q.page - 1) * q.pageSize);
  const rows = await query<InventoryAsset>(pool, `SELECT ${COLUMNS} ${FROM} ${where} ORDER BY b.code, r.code, a.inventory_number LIMIT ${limit} OFFSET ${offset}`, p.values);
  return { rows, meta: paginationMeta(q.page, q.pageSize, total?.n ?? 0) };
}

export async function listMovements(db: Queryable, assetId: string): Promise<InventoryMovement[]> {
  return query<InventoryMovement>(
    db,
    `SELECT m.id,
            CASE WHEN fr.id IS NULL THEN NULL ELSE json_build_object('id', fr.id, 'code', fr.code) END AS "fromRoom",
            json_build_object('id', tr.id, 'code', tr.code) AS "toRoom",
            m.moved_at AS "movedAt", CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS "movedBy", m.reason
       FROM inventory_movements m
       LEFT JOIN rooms fr ON fr.id = m.from_room_id
       JOIN rooms tr ON tr.id = m.to_room_id
       LEFT JOIN users u ON u.id = m.moved_by_id
      WHERE m.asset_id = $1 ORDER BY m.moved_at, m.id`,
    [assetId],
  );
}

export async function getAsset(user: RequestUser, id: string): Promise<InventoryAsset> {
  const asset = await queryOne<InventoryAsset>(pool, `SELECT ${COLUMNS} ${FROM} WHERE a.id = $1`, [id]);
  if (!asset) throw AppError.notFound("Bien d'inventaire");
  const room = await getRoomScope(pool, asset.room.id);
  return { ...asset, history: await listMovements(pool, id), canManage: !!room && canManageRoom(user, room) };
}

async function assertEditor(db: Queryable, user: RequestUser, roomId: string, label = 'ce local') {
  const room = await getRoomScope(db, roomId);
  if (!room) throw AppError.notFound('Salle');
  if (!canManageRoom(user, room)) {
    throw AppError.forbidden(`Inventaire de ${label} modifiable par le gestionnaire de salles, le doyen / SG de la faculté ou le rectorat`);
  }
  return room;
}

export async function createAsset(user: RequestUser, input: InventoryCreateInput, ip: string | null): Promise<InventoryAsset> {
  const id = await withTransaction(async (tx) => {
    const room = await assertEditor(tx.client, user, input.roomId);
    const row = await queryOne<{ id: string }>(
      tx.client,
      `INSERT INTO inventory_assets (inventory_number, designation, category, condition, entry_date, room_id, unit_value, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [input.inventoryNumber, input.designation, input.category, input.condition, input.entryDate, room.id, input.unitValue ?? null, input.notes ?? null],
    );
    await tx.client.query(
      `INSERT INTO inventory_movements (asset_id, from_room_id, to_room_id, moved_at, moved_by_id, reason) VALUES ($1, NULL, $2, now(), $3, $4)`,
      [row!.id, room.id, user.id, "Entrée à l'inventaire"],
    );
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'inventory.created',
      entityType: 'inventory_asset',
      entityId: row!.id,
      after: { inventoryNumber: input.inventoryNumber, roomCode: room.code, condition: input.condition },
      ipAddress: ip,
    });
    return row!.id;
  });
  return getAsset(user, id);
}

export async function updateAsset(user: RequestUser, id: string, input: InventoryUpdateInput, ip: string | null): Promise<InventoryAsset> {
  await withTransaction(async (tx) => {
    const before = await queryOne<Record<string, unknown> & { roomId: string }>(
      tx.client,
      `SELECT room_id AS "roomId", designation, category, condition, unit_value AS "unitValue", notes FROM inventory_assets WHERE id = $1 FOR UPDATE`,
      [id],
    );
    if (!before) throw AppError.notFound("Bien d'inventaire");
    await assertEditor(tx.client, user, before.roomId);
    const { reason, ...fields } = input;
    const columns: Record<string, string> = { designation: 'designation', category: 'category', condition: 'condition', unitValue: 'unit_value', notes: 'notes' };
    const p = new SqlParams();
    const idPh = p.add(id);
    const sets = Object.entries(fields)
      .filter(([k, v]) => v !== undefined && columns[k])
      .map(([k, v]) => `${columns[k]} = ${p.add(v)}${k === 'condition' ? '::asset_condition' : ''}`);
    if (sets.length) await tx.client.query(`UPDATE inventory_assets SET ${sets.join(', ')} WHERE id = ${idPh}`, p.values);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'inventory.updated',
      entityType: 'inventory_asset',
      entityId: id,
      reason: reason ?? null,
      before: Object.fromEntries(Object.keys(fields).map((k) => [k, before[k]])),
      after: fields,
      ipAddress: ip,
    });
  });
  return getAsset(user, id);
}

/** RG-15 / SA-03: moving an asset records a traced movement; the asset appears in its new room with its history. */
export async function moveAsset(user: RequestUser, id: string, input: InventoryMoveInput, ip: string | null): Promise<InventoryAsset> {
  await withTransaction(async (tx) => {
    const asset = await queryOne<{ roomId: string; inventoryNumber: string }>(
      tx.client,
      'SELECT room_id AS "roomId", inventory_number AS "inventoryNumber" FROM inventory_assets WHERE id = $1 FOR UPDATE',
      [id],
    );
    if (!asset) throw AppError.notFound("Bien d'inventaire");
    if (asset.roomId === input.toRoomId) throw AppError.badRequest('Le bien se trouve déjà dans ce local');
    const from = await assertEditor(tx.client, user, asset.roomId, 'le local de départ');
    const to = await assertEditor(tx.client, user, input.toRoomId, "le local d'arrivée");
    await tx.client.query('UPDATE inventory_assets SET room_id = $2 WHERE id = $1', [id, to.id]);
    await tx.client.query(
      `INSERT INTO inventory_movements (asset_id, from_room_id, to_room_id, moved_at, moved_by_id, reason) VALUES ($1, $2, $3, now(), $4, $5)`,
      [id, from.id, to.id, user.id, input.reason],
    );
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'inventory.moved',
      entityType: 'inventory_asset',
      entityId: id,
      details: { inventoryNumber: asset.inventoryNumber },
      reason: input.reason,
      before: { roomId: from.id, roomCode: from.code },
      after: { roomId: to.id, roomCode: to.code },
      ipAddress: ip,
    });
  });
  return getAsset(user, id);
}

/** Movements in and out of a room (room sheet). */
export async function roomMovements(roomId: string) {
  return query(
    pool,
    `SELECT m.id, a.id AS "assetId", a.inventory_number AS "inventoryNumber", a.designation,
            fr.code AS "fromRoomCode", tr.code AS "toRoomCode", m.moved_at AS "movedAt", m.reason,
            CASE WHEN u.id IS NULL THEN NULL ELSE u.first_name || ' ' || u.last_name END AS "movedBy"
       FROM inventory_movements m JOIN inventory_assets a ON a.id = m.asset_id
       LEFT JOIN rooms fr ON fr.id = m.from_room_id JOIN rooms tr ON tr.id = m.to_room_id
       LEFT JOIN users u ON u.id = m.moved_by_id
      WHERE (m.from_room_id = $1 OR m.to_room_id = $1) AND m.from_room_id IS NOT NULL
      ORDER BY m.moved_at DESC LIMIT 100`,
    [roomId],
  );
}
