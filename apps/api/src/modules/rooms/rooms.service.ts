import type {
  Equipment,
  PaginationMeta,
  Room,
  RoomCreateInput,
  RoomEquipmentItem,
  RoomEquipmentUpdateInput,
  RoomSearchQuery,
  RoomUpdateInput,
} from '@r13/shared';
import { pool, withTransaction } from '../../config/database';
import { env } from '../../config/env';
import { CACHE_KEYS, cached, cacheInvalidate } from '../../config/redis';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { canCreateRoomIn, canManageRoom } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import { findBuildingFaculty } from '../buildings/buildings.repository';
import * as repo from './rooms.repository';
import { emitRoomUpdated } from './rooms.events';

export async function searchRooms(user: RequestUser, q: RoomSearchQuery): Promise<{ rows: Room[]; meta: PaginationMeta }> {
  const { rows, total } = await repo.searchRooms(pool, q);
  return {
    rows: rows.map((r) => ({ ...r, canManage: canManageRoom(user, r as Room & { facultyId: string | null }) })),
    meta: paginationMeta(q.page, q.pageSize, total),
  };
}

export async function getRoom(user: RequestUser, id: string): Promise<Room> {
  const room = await repo.findRoomById(pool, id);
  if (!room) throw AppError.notFound('Salle');
  const [scope, assignment] = await Promise.all([
    repo.getRoomScope(pool, id),
    // RG-03: semester assignment in force today (central rooms of the rectorate have none).
    repo.currentAssignment(pool, id, env.APP_TIMEZONE),
  ]);
  return { ...room, currentAssignment: assignment, canManage: scope ? canManageRoom(user, scope) : false };
}

async function invalidateRoomCaches() {
  await cacheInvalidate(CACHE_KEYS.buildings, CACHE_KEYS.roomSearch);
}

export async function createRoom(user: RequestUser, input: RoomCreateInput, ip: string | null): Promise<Room> {
  const building = await findBuildingFaculty(pool, input.buildingId);
  if (!building) throw AppError.badRequest('Bâtiment inconnu', [{ path: 'buildingId', message: 'Bâtiment inconnu' }]);
  if (!canCreateRoomIn(user, input.buildingId, building.facultyId)) {
    throw AppError.forbidden('Vous ne pouvez pas créer de salle dans ce périmètre');
  }
  const id = await withTransaction(async (tx) => {
    const { id } = await repo.insertRoom(tx.client, input);
    await repo.replaceRoomEquipment(tx.client, id, input.equipment);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'room.created',
      entityType: 'room',
      entityId: id,
      details: { code: input.code, buildingId: input.buildingId },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateRoomCaches);
    return id;
  });
  return getRoom(user, id);
}

export async function updateRoom(user: RequestUser, id: string, input: RoomUpdateInput, ip: string | null): Promise<Room> {
  await withTransaction(async (tx) => {
    const scope = await repo.getRoomScope(tx.client, id, true);
    if (!scope) throw AppError.notFound('Salle');
    if (!canManageRoom(user, scope)) throw AppError.forbidden('Cette salle ne fait pas partie de votre périmètre');
    if (input.buildingId && input.buildingId !== scope.buildingId) {
      const target = await findBuildingFaculty(tx.client, input.buildingId);
      if (!target || !canCreateRoomIn(user, input.buildingId, target.facultyId)) {
        throw AppError.forbidden('Déplacement vers ce bâtiment non autorisé');
      }
    }
    const capacity = input.capacity ?? scope.capacity;
    const maxCapacity = input.maxCapacity ?? scope.maxCapacity;
    if (maxCapacity < capacity) {
      throw AppError.badRequest('La capacité maximale doit être supérieure ou égale à la capacité', [
        { path: 'maxCapacity', message: 'Incohérent avec la capacité' },
      ]);
    }
    await repo.updateRoom(tx.client, id, input);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'room.updated',
      entityType: 'room',
      entityId: id,
      details: { changes: input },
      ipAddress: ip,
    });
    tx.afterCommit(async () => {
      await invalidateRoomCaches();
      emitRoomUpdated(
        {
          roomId: id,
          buildingId: input.buildingId ?? scope.buildingId,
          status: input.status ?? scope.status,
          reason: input.status && input.status !== scope.status ? 'status_changed' : 'room_edited',
        },
        input.departmentId ?? scope.departmentId,
      );
    });
  });
  return getRoom(user, id);
}

export async function getEquipment(id: string): Promise<RoomEquipmentItem[]> {
  const scope = await repo.getRoomScope(pool, id);
  if (!scope) throw AppError.notFound('Salle');
  return repo.getRoomEquipment(pool, id);
}

export async function replaceEquipment(
  user: RequestUser,
  id: string,
  input: RoomEquipmentUpdateInput,
  ip: string | null,
): Promise<RoomEquipmentItem[]> {
  const codes = input.equipment.map((e) => e.code);
  if (new Set(codes).size !== codes.length) throw AppError.badRequest('Équipement en double');
  await withTransaction(async (tx) => {
    const scope = await repo.getRoomScope(tx.client, id, true);
    if (!scope) throw AppError.notFound('Salle');
    if (!canManageRoom(user, scope)) throw AppError.forbidden('Cette salle ne fait pas partie de votre périmètre');
    await repo.replaceRoomEquipment(tx.client, id, input.equipment);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'room.equipment_updated',
      entityType: 'room',
      entityId: id,
      details: { equipment: input.equipment },
      ipAddress: ip,
    });
    tx.afterCommit(invalidateRoomCaches);
  });
  return repo.getRoomEquipment(pool, id);
}

export function listEquipment(): Promise<Equipment[]> {
  return cached(CACHE_KEYS.equipment, 3600, () => repo.listEquipment(pool));
}
