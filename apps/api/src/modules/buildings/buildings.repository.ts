import type { Building, Department, Faculty } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';

const BUILDING_SELECT = `
  SELECT b.id, b.code, b.name, b.address, b.description, b.floors, b.faculty_id AS "facultyId",
         count(r.id)::int AS "roomCount",
         count(r.id) FILTER (WHERE r.status = 'available')::int AS "availableRoomCount",
         count(r.id) FILTER (WHERE r.status = 'maintenance')::int AS "maintenanceRoomCount",
         COALESCE(sum(r.capacity), 0)::int AS "totalCapacity"
    FROM buildings b
    LEFT JOIN rooms r ON r.building_id = b.id`;

export async function listBuildings(db: Queryable): Promise<Building[]> {
  return query<Building>(db, `${BUILDING_SELECT} GROUP BY b.id ORDER BY b.code`);
}

export async function findBuildingById(db: Queryable, id: string): Promise<Building | null> {
  return queryOne<Building>(db, `${BUILDING_SELECT} WHERE b.id = $1 GROUP BY b.id`, [id]);
}

export async function findBuildingFaculty(db: Queryable, id: string): Promise<{ id: string; facultyId: string | null } | null> {
  return queryOne(db, 'SELECT id, faculty_id AS "facultyId" FROM buildings WHERE id = $1', [id]);
}

export async function listDepartments(db: Queryable): Promise<Department[]> {
  return query<Department>(
    db,
    'SELECT id, code, name, faculty_id AS "facultyId" FROM departments ORDER BY name',
  );
}

export async function findDepartment(db: Queryable, id: string): Promise<Department | null> {
  return queryOne<Department>(
    db,
    'SELECT id, code, name, faculty_id AS "facultyId" FROM departments WHERE id = $1',
    [id],
  );
}

export async function listFaculties(db: Queryable): Promise<Faculty[]> {
  return query<Faculty>(db, 'SELECT id, code, name FROM faculties ORDER BY name');
}
