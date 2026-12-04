import type { AdminUser, UserRole } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import type { RequestUser } from '../../shared/types';
import { likePattern, SqlParams, whereClause } from '../../shared/utils/sql';

const AUTH_USER_COLUMNS = `
  u.id, u.email::text AS email, u.first_name AS "firstName", u.last_name AS "lastName", u.role,
  u.department_id AS "departmentId", d.name AS "departmentName",
  COALESCE(u.faculty_id, d.faculty_id) AS "facultyId",
  u.is_service_account AS "isServiceAccount",
  COALESCE((SELECT array_agg(ub.building_id) FROM user_buildings ub WHERE ub.user_id = u.id), '{}') AS "buildingIds"`;

export interface UserWithPassword extends RequestUser {
  passwordHash: string;
  isActive: boolean;
}

export async function findAuthUserById(db: Queryable, id: string): Promise<(RequestUser & { isActive: boolean }) | null> {
  return queryOne(
    db,
    `SELECT ${AUTH_USER_COLUMNS}, u.is_active AS "isActive"
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.id = $1`,
    [id],
  );
}

export async function findUserByEmail(db: Queryable, email: string): Promise<UserWithPassword | null> {
  return queryOne(
    db,
    `SELECT ${AUTH_USER_COLUMNS}, u.is_active AS "isActive", u.password_hash AS "passwordHash"
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.email = $1`,
    [email],
  );
}

export async function touchLastLogin(db: Queryable, userId: string): Promise<void> {
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [userId]);
}

export async function createUser(
  db: Queryable,
  input: { email: string; passwordHash: string; firstName: string; lastName: string; role: UserRole; departmentId?: string | null },
): Promise<{ id: string }> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO users (email, password_hash, first_name, last_name, role, department_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.email, input.passwordHash, input.firstName, input.lastName, input.role, input.departmentId ?? null],
  );
  return row!;
}

export async function listUsers(
  db: Queryable,
  filters: { q?: string; role?: UserRole[]; page: number; pageSize: number },
): Promise<{ rows: AdminUser[]; total: number }> {
  const p = new SqlParams();
  const conds: string[] = ['u.is_service_account = false'];
  if (filters.q) {
    const like = p.add(likePattern(filters.q));
    conds.push(`(u.email::text ILIKE ${like} OR u.first_name ILIKE ${like} OR u.last_name ILIKE ${like})`);
  }
  if (filters.role?.length) conds.push(`u.role = ANY(${p.add(filters.role)}::user_role[])`);
  const where = whereClause(conds);
  const countRow = await queryOne<{ count: number }>(db, `SELECT count(*) AS count FROM users u ${where}`, p.values);
  const limit = p.add(filters.pageSize);
  const offset = p.add((filters.page - 1) * filters.pageSize);
  const rows = await query<AdminUser>(
    db,
    `SELECT ${AUTH_USER_COLUMNS}, u.is_active AS "isActive", u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt"
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
       ${where}
      ORDER BY u.last_name, u.first_name
      LIMIT ${limit} OFFSET ${offset}`,
    p.values,
  );
  return { rows, total: countRow?.count ?? 0 };
}

export async function findAdminUserById(db: Queryable, id: string): Promise<AdminUser | null> {
  return queryOne<AdminUser>(
    db,
    `SELECT ${AUTH_USER_COLUMNS}, u.is_active AS "isActive", u.last_login_at AS "lastLoginAt", u.created_at AS "createdAt"
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.id = $1`,
    [id],
  );
}

export async function updateUserRole(
  db: Queryable,
  id: string,
  input: { role: UserRole; departmentId?: string | null; facultyId?: string | null; isActive?: boolean },
): Promise<void> {
  const sets = ['role = $2'];
  const params: unknown[] = [id, input.role];
  if (input.departmentId !== undefined) {
    params.push(input.departmentId);
    sets.push(`department_id = $${params.length}`);
  }
  if (input.facultyId !== undefined) {
    params.push(input.facultyId);
    sets.push(`faculty_id = $${params.length}`);
  }
  if (input.isActive !== undefined) {
    params.push(input.isActive);
    sets.push(`is_active = $${params.length}`);
  }
  await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $1`, params);
}

export async function setUserBuildings(db: Queryable, userId: string, buildingIds: string[]): Promise<void> {
  await db.query('DELETE FROM user_buildings WHERE user_id = $1', [userId]);
  if (buildingIds.length) {
    await db.query(
      `INSERT INTO user_buildings (user_id, building_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
      [userId, buildingIds],
    );
  }
}

const ACTIVE_HUMAN = `u.is_active AND NOT u.is_service_account`;

async function ids(db: Queryable, sql: string, params: unknown[]): Promise<string[]> {
  return (await query<{ id: string }>(db, sql, params)).map((r) => r.id);
}

/** N3 accounts. */
export function findRectorateIds(db: Queryable): Promise<string[]> {
  return ids(db, `SELECT u.id FROM users u WHERE ${ACTIVE_HUMAN} AND u.role = 'rectorate'`, []);
}

/** N2 (doyen / secrétaire général) of a faculty. */
export function findFacultyHeadIds(db: Queryable, facultyId: string | null): Promise<string[]> {
  if (!facultyId) return Promise.resolve([]);
  return ids(db, `SELECT u.id FROM users u WHERE ${ACTIVE_HUMAN} AND u.role = 'faculty_head' AND u.faculty_id = $1`, [facultyId]);
}

/** N1 heads of the given departments. */
export function findDepartmentHeadIds(db: Queryable, departmentIds: (string | null)[]): Promise<string[]> {
  const list = [...new Set(departmentIds.filter((d): d is string => !!d))];
  if (!list.length) return Promise.resolve([]);
  return ids(db, `SELECT u.id FROM users u WHERE ${ACTIVE_HUMAN} AND u.role = 'department_head' AND u.department_id = ANY($1::uuid[])`, [list]);
}

/** A3 room managers of a faculty. */
export function findFacultyRoomManagerIds(db: Queryable, facultyId: string | null): Promise<string[]> {
  if (!facultyId) return Promise.resolve([]);
  return ids(db, `SELECT u.id FROM users u WHERE ${ACTIVE_HUMAN} AND u.role = 'room_manager' AND u.faculty_id = $1`, [facultyId]);
}

/** A3 maintenance managers of a faculty (NULL faculty = central / rectorate maintenance). */
export function findMaintenanceManagerIds(db: Queryable, facultyId: string | null): Promise<string[]> {
  return ids(
    db,
    `SELECT u.id FROM users u WHERE ${ACTIVE_HUMAN} AND u.role = 'maintenance_manager' AND u.faculty_id IS NOT DISTINCT FROM $1::uuid`,
    [facultyId],
  );
}

/**
 * RG-03: the manager of a room on a slot — head of the department attributaire, otherwise the
 * faculty room manager (A3), and the rectorate for central rooms. Falls back to N2 when the
 * faculty has no room manager account.
 */
export async function findRoomManagerIdsAt(
  db: Queryable,
  room: { facultyId: string | null },
  assignedDepartmentId: string | null,
): Promise<string[]> {
  if (!room.facultyId) return findRectorateIds(db);
  if (assignedDepartmentId) {
    const heads = await findDepartmentHeadIds(db, [assignedDepartmentId]);
    if (heads.length) return heads;
  }
  const managers = await findFacultyRoomManagerIds(db, room.facultyId);
  return managers.length ? managers : findFacultyHeadIds(db, room.facultyId);
}

/** Room manager (RG-03) of a room *today* — used for maintenance notifications. */
export async function findRoomManagerIdsToday(db: Queryable, roomId: string, timezone: string): Promise<string[]> {
  const row = await queryOne<{ facultyId: string | null; departmentId: string | null }>(
    db,
    `SELECT b.faculty_id AS "facultyId",
            (SELECT ra.department_id FROM room_assignment_at(r.id, now(), now() + interval '1 minute', $2) ra) AS "departmentId"
       FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE r.id = $1`,
    [roomId, timezone],
  );
  if (!row) return [];
  return findRoomManagerIdsAt(db, { facultyId: row.facultyId }, row.departmentId);
}

export async function findAssignableAgents(db: Queryable, roomId: string): Promise<{ id: string; firstName: string; lastName: string; role: UserRole }[]> {
  return query(
    db,
    `SELECT u.id, u.first_name AS "firstName", u.last_name AS "lastName", u.role
       FROM users u
      WHERE u.is_active AND NOT u.is_service_account AND u.role = 'ats'
        AND (EXISTS (SELECT 1 FROM user_buildings ub JOIN rooms r ON r.building_id = ub.building_id
                      WHERE ub.user_id = u.id AND r.id = $1)
             OR NOT EXISTS (SELECT 1 FROM user_buildings ub2 WHERE ub2.user_id = u.id))
      ORDER BY u.last_name`,
    [roomId],
  );
}
