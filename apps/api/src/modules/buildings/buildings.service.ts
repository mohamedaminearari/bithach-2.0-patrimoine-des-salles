import type { Building, Department, Faculty } from '@r13/shared';
import { pool } from '../../config/database';
import { CACHE_KEYS, cached } from '../../config/redis';
import { AppError } from '../../shared/errors';
import * as repo from './buildings.repository';

export function listBuildings(): Promise<Building[]> {
  // Counters change with room status: short TTL, explicitly invalidated on room changes.
  return cached(CACHE_KEYS.buildings, 60, () => repo.listBuildings(pool));
}

export async function getBuilding(id: string): Promise<Building> {
  const building = await repo.findBuildingById(pool, id);
  if (!building) throw AppError.notFound('Bâtiment');
  return building;
}

export function listDepartments(): Promise<Department[]> {
  return cached(CACHE_KEYS.departments, 3600, () => repo.listDepartments(pool));
}

export function listFaculties(): Promise<Faculty[]> {
  return repo.listFaculties(pool);
}
