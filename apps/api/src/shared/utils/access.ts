import { MANAGER_ROLES, type RoomType } from '@r13/shared';
import type { RequestUser } from '../types';
import type { SqlParams } from './sql';

/**
 * Role-based access control with organisational scopes.
 *
 * | role            | room management scope                                              |
 * |-----------------|--------------------------------------------------------------------|
 * | rectorate       | every room                                                         |
 * | faculty_head    | rooms located in buildings of their faculty                       |
 * | department_head | rooms assigned to their department                                 |
 * | lab_director    | rooms they are responsible for + teaching labs of their department |
 * | ats             | rooms located in the buildings assigned to them (user_buildings)   |
 * | teacher/student | none (they only manage their own bookings and reports)             |
 */
export interface RoomScopeInfo {
  id: string;
  buildingId: string;
  departmentId: string | null;
  responsibleUserId: string | null;
  type: RoomType;
  facultyId: string | null;
}

export function isManagerRole(user: RequestUser): boolean {
  return MANAGER_ROLES.includes(user.role);
}

export function canManageRoom(user: RequestUser, room: RoomScopeInfo): boolean {
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
      return !!user.facultyId && room.facultyId === user.facultyId;
    case 'department_head':
      return !!user.departmentId && room.departmentId === user.departmentId;
    case 'lab_director':
      return (
        room.responsibleUserId === user.id ||
        (room.type === 'teaching_lab' && !!user.departmentId && room.departmentId === user.departmentId)
      );
    case 'ats':
      return user.buildingIds.includes(room.buildingId);
    default:
      return false;
  }
}

/** Can the user create rooms in a given building/department? */
export function canCreateRoomIn(user: RequestUser, buildingId: string, buildingFacultyId: string | null, departmentId: string | null): boolean {
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
      return !!user.facultyId && buildingFacultyId === user.facultyId;
    case 'ats':
      return user.buildingIds.includes(buildingId);
    case 'department_head':
      return !!user.departmentId && departmentId === user.departmentId;
    default:
      return false;
  }
}

/**
 * SQL predicate restricting rooms (alias `roomAlias`) to the user's management scope.
 * Returns `FALSE` for roles without scope.
 */
export function roomScopeSql(user: RequestUser, p: SqlParams, roomAlias = 'r'): string {
  switch (user.role) {
    case 'rectorate':
      return 'TRUE';
    case 'faculty_head':
      return user.facultyId
        ? `${roomAlias}.building_id IN (SELECT id FROM buildings WHERE faculty_id = ${p.add(user.facultyId)})`
        : 'FALSE';
    case 'department_head':
      return user.departmentId ? `${roomAlias}.department_id = ${p.add(user.departmentId)}` : 'FALSE';
    case 'lab_director': {
      const own = `${roomAlias}.responsible_user_id = ${p.add(user.id)}`;
      return user.departmentId
        ? `(${own} OR (${roomAlias}.type = 'teaching_lab' AND ${roomAlias}.department_id = ${p.add(user.departmentId)}))`
        : own;
    }
    case 'ats':
      return user.buildingIds.length ? `${roomAlias}.building_id = ANY(${p.add(user.buildingIds)}::uuid[])` : 'FALSE';
    default:
      return 'FALSE';
  }
}

/**
 * Arbitration authority:
 * - rectorate: always;
 * - faculty head: conflicts on rooms of their faculty (including inter-department conflicts);
 * - department head: only intra-department conflicts on rooms of their department.
 */
export function canArbitrate(
  user: RequestUser,
  room: RoomScopeInfo,
  involvedDepartmentIds: (string | null)[],
): boolean {
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
      return !!user.facultyId && room.facultyId === user.facultyId;
    case 'department_head':
      return (
        !!user.departmentId &&
        room.departmentId === user.departmentId &&
        involvedDepartmentIds.every((d) => d === user.departmentId)
      );
    default:
      return false;
  }
}

/** May the user subscribe to a department calendar channel? */
export function canWatchDepartment(user: RequestUser, departmentId: string, departmentFacultyId: string | null): boolean {
  if (user.role === 'rectorate') return true;
  if (user.departmentId === departmentId) return true;
  if (user.role === 'faculty_head' && user.facultyId && user.facultyId === departmentFacultyId) return true;
  if (user.role === 'ats') return true; // facility agents follow occupancy across departments
  return false;
}

/**
 * Building-level management (property registry metadata, plans, condition assessments,
 * maintenance contracts): rectorate everywhere, faculty heads on their faculty's buildings,
 * ATS agents on their assigned buildings.
 */
export function canManageBuilding(user: RequestUser, building: { id: string; facultyId: string | null }): boolean {
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
      return !!user.facultyId && building.facultyId === user.facultyId;
    case 'ats':
      return user.buildingIds.includes(building.id);
    default:
      return false;
  }
}

/** SQL predicate restricting buildings (alias `buildingAlias`) to the user's building-level scope. */
export function buildingScopeSql(user: RequestUser, p: SqlParams, buildingAlias = 'b'): string {
  switch (user.role) {
    case 'rectorate':
      return 'TRUE';
    case 'faculty_head':
      return user.facultyId ? `${buildingAlias}.faculty_id = ${p.add(user.facultyId)}` : 'FALSE';
    case 'ats':
      return user.buildingIds.length ? `${buildingAlias}.id = ANY(${p.add(user.buildingIds)}::uuid[])` : 'FALSE';
    default:
      return 'FALSE';
  }
}

/** Buildings a manager may consult: building-level scope, or at least one room in their room scope. */
export function buildingVisibleSql(user: RequestUser, p: SqlParams, buildingAlias = 'b'): string {
  return `(${buildingScopeSql(user, p, buildingAlias)} OR EXISTS (SELECT 1 FROM rooms vr WHERE vr.building_id = ${buildingAlias}.id AND ${roomScopeSql(user, p, 'vr')}))`;
}
