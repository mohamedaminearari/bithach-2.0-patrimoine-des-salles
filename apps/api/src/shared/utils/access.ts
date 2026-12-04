import { MANAGER_ROLES, type RoomType } from '@r13/shared';
import { env } from '../../config/env';
import type { RequestUser } from '../types';
import type { SqlParams } from './sql';

/**
 * Role-based access control with organisational scopes (CDC V2.0, §3).
 *
 * | profile | role                  | scope                                                                          |
 * |---------|-----------------------|--------------------------------------------------------------------------------|
 * | A1      | student               | none — consults public occupancy, reports faults, never books                   |
 * | A2      | teacher               | own bookings and reports                                                        |
 * | A3      | room_manager          | registry + inventory of their faculty; validates bookings of unassigned rooms   |
 * | A3      | maintenance_manager   | qualifies / plans / accepts tickets of their faculty (NULL faculty = central)   |
 * | A3      | ats (agent)           | executes tickets assigned to them or located in their buildings                 |
 * | N1      | department_head       | rooms assigned to their department for the semester (RG-02 / RG-03)            |
 * | N2      | faculty_head          | every room of their faculty; arbitrates between departments                     |
 * | N3      | rectorate             | everything, central rooms                                                       |
 * | N4      | lab_director          | books for their lab and R6 events — no validation, no maintenance management   |
 *
 * The managing department of a room depends on the published semester assignment at the time
 * of the booking (`room_assignment_at`). Services resolve it and pass it to these predicates.
 */
export interface RoomScopeInfo {
  id: string;
  buildingId: string;
  /** Home department (informative only since V2.0). */
  departmentId: string | null;
  responsibleUserId: string | null;
  type: RoomType;
  /** NULL = central room of the rectorate (RG-01). */
  facultyId: string | null;
}

const TZ = () => env.APP_TIMEZONE;

export function isManagerRole(user: RequestUser): boolean {
  return MANAGER_ROLES.includes(user.role);
}

const sameFaculty = (user: RequestUser, room: { facultyId: string | null }) =>
  !!user.facultyId && !!room.facultyId && room.facultyId === user.facultyId;

/** RG-01: central rooms belong to the rectorate. */
export const isCentralRoom = (room: { facultyId: string | null }) => room.facultyId === null;

// ---------------------------------------------------------------------------
// Registry (SA-02, inventory, opening hours): A3 room manager / N2 on their faculty, N3 everywhere.
// ---------------------------------------------------------------------------
export function canManageRoom(user: RequestUser, room: RoomScopeInfo): boolean {
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
    case 'room_manager':
      return sameFaculty(user, room);
    default:
      return false;
  }
}

/** Can the user create rooms in a building (registry editors of the owning faculty, rectorate)? */
export function canCreateRoomIn(user: RequestUser, _buildingId: string, buildingFacultyId: string | null): boolean {
  if (user.role === 'rectorate') return true;
  if (user.role === 'faculty_head' || user.role === 'room_manager') return !!user.facultyId && buildingFacultyId === user.facultyId;
  return false;
}

// ---------------------------------------------------------------------------
// Booking validation (RG-03 / RE-05). `assignedDepartmentId` = department attributaire on the slot.
// ---------------------------------------------------------------------------
export function canValidateBooking(user: RequestUser, room: RoomScopeInfo, assignedDepartmentId: string | null): boolean {
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
      return sameFaculty(user, room);
    case 'department_head':
      return !isCentralRoom(room) && !!assignedDepartmentId && assignedDepartmentId === user.departmentId;
    case 'room_manager':
      return sameFaculty(user, room) && assignedDepartmentId === null;
    default:
      return false;
  }
}

/** RG-03: who is the room manager on a slot (used to route requests and reminders). */
export function managerKind(room: RoomScopeInfo, assignedDepartmentId: string | null): 'department_head' | 'room_manager' | 'rectorate' {
  if (isCentralRoom(room)) return 'rectorate';
  return assignedDepartmentId ? 'department_head' : 'room_manager';
}

/**
 * RG-08 arbitration: the room manager arbitrates; between two departments, N2 (faculty)
 * — and N3 everywhere.
 */
export function canArbitrate(
  user: RequestUser,
  room: RoomScopeInfo,
  involvedDepartmentIds: (string | null)[],
  assignedDepartmentId: string | null = null,
): boolean {
  const distinct = new Set(involvedDepartmentIds.filter((d): d is string => !!d));
  const interDepartment = distinct.size > 1;
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
      return sameFaculty(user, room);
    case 'department_head':
      return (
        !interDepartment &&
        !!user.departmentId &&
        assignedDepartmentId === user.departmentId &&
        [...distinct].every((d) => d === user.departmentId)
      );
    case 'room_manager':
      return !interDepartment && sameFaculty(user, room) && assignedDepartmentId === null;
    default:
      return false;
  }
}

/** True when the conflict involves bookings of two different departments (N2 arbitrates). */
export function isInterDepartment(departmentIds: (string | null)[]): boolean {
  return new Set(departmentIds.filter((d): d is string => !!d)).size > 1;
}

// ---------------------------------------------------------------------------
// Maintenance (MA-02 / MA-03): supervisors qualify, plan and accept; agents execute.
// ---------------------------------------------------------------------------
export function canSuperviseMaintenance(user: RequestUser, room: { facultyId: string | null }): boolean {
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
      return sameFaculty(user, room);
    case 'maintenance_manager':
      // A maintenance manager without faculty is the rectorate's (central rooms).
      return user.facultyId ? room.facultyId === user.facultyId : room.facultyId === null;
    default:
      return false;
  }
}

export function canWorkOnTicket(
  user: RequestUser,
  ticket: { assignedToId: string | null },
  room: { buildingId: string },
): boolean {
  if (user.role !== 'ats') return false;
  return ticket.assignedToId === user.id || user.buildingIds.includes(room.buildingId);
}

/** Read access to tickets of a room (matrix « Maintenance — gestion »: N1 ◎ read-only on their rooms). */
export function canViewMaintenanceOf(
  user: RequestUser,
  room: RoomScopeInfo,
  departmentsToday: string[],
): boolean {
  if (canSuperviseMaintenance(user, room)) return true;
  if (user.role === 'ats') return user.buildingIds.includes(room.buildingId);
  if (user.role === 'room_manager') return sameFaculty(user, room);
  if (user.role === 'department_head') return !!user.departmentId && departmentsToday.includes(user.departmentId);
  return false;
}

// ---------------------------------------------------------------------------
// SQL predicates
// ---------------------------------------------------------------------------
const facultyOf = (roomAlias: string) => `(SELECT fb.faculty_id FROM buildings fb WHERE fb.id = ${roomAlias}.building_id)`;
const today = (p: SqlParams) => `(now() AT TIME ZONE ${p.add(TZ())})::date`;

/**
 * Rooms within the user's management / statistics scope **today** (rooms list flags, dashboards,
 * analytics, maintenance lists). Returns `FALSE` for roles without scope.
 */
export function roomScopeSql(user: RequestUser, p: SqlParams, roomAlias = 'r'): string {
  switch (user.role) {
    case 'rectorate':
      return 'TRUE';
    case 'faculty_head':
    case 'room_manager':
      return user.facultyId ? `${facultyOf(roomAlias)} = ${p.add(user.facultyId)}` : 'FALSE';
    case 'maintenance_manager':
      return user.facultyId ? `${facultyOf(roomAlias)} = ${p.add(user.facultyId)}` : `${facultyOf(roomAlias)} IS NULL`;
    case 'department_head':
      return user.departmentId
        ? `${p.add(user.departmentId)}::uuid = ANY(room_departments_on(${roomAlias}.id, ${today(p)}))`
        : 'FALSE';
    case 'ats':
      return user.buildingIds.length ? `${roomAlias}.building_id = ANY(${p.add(user.buildingIds)}::uuid[])` : 'FALSE';
    default:
      return 'FALSE';
  }
}

/**
 * Bookings the user may validate / manage (RG-03 at the time of each booking).
 * Expects aliases `bk` (bookings) and `roomAlias` (rooms).
 */
export function bookingScopeSql(user: RequestUser, p: SqlParams, roomAlias = 'r', bookingAlias = 'bk'): string {
  const assigned = () =>
    `(SELECT ra.department_id FROM room_assignment_at(${bookingAlias}.room_id, ${bookingAlias}.starts_at, ${bookingAlias}.ends_at, ${p.add(TZ())}) ra)`;
  switch (user.role) {
    case 'rectorate':
      return 'TRUE';
    case 'faculty_head':
      return user.facultyId ? `${facultyOf(roomAlias)} = ${p.add(user.facultyId)}` : 'FALSE';
    case 'room_manager':
      return user.facultyId ? `(${facultyOf(roomAlias)} = ${p.add(user.facultyId)} AND ${assigned()} IS NULL)` : 'FALSE';
    case 'department_head':
      return user.departmentId ? `${assigned()} = ${p.add(user.departmentId)}::uuid` : 'FALSE';
    default:
      return 'FALSE';
  }
}

/** May the user subscribe to a department calendar channel? */
export function canWatchDepartment(user: RequestUser, departmentId: string, departmentFacultyId: string | null): boolean {
  if (user.role === 'rectorate') return true;
  if (user.departmentId === departmentId) return true;
  if ((user.role === 'faculty_head' || user.role === 'room_manager') && user.facultyId && user.facultyId === departmentFacultyId) return true;
  if (user.role === 'ats' || user.role === 'maintenance_manager') return true; // facility staff follow occupancy across departments
  return false;
}

/**
 * Building-level management (property registry metadata, plans, condition assessments,
 * maintenance contracts): rectorate everywhere, N2 / room manager / maintenance manager on
 * their faculty's buildings, maintenance agents on their assigned buildings.
 */
export function canManageBuilding(user: RequestUser, building: { id: string; facultyId: string | null }): boolean {
  switch (user.role) {
    case 'rectorate':
      return true;
    case 'faculty_head':
    case 'room_manager':
    case 'maintenance_manager':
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
    case 'room_manager':
    case 'maintenance_manager':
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
