import { ARBITRATOR_ROLES, MAINTENANCE_MANAGER_ROLES, MANAGER_ROLES, PROPERTY_MANAGER_ROLES, REPORT_VIEWER_ROLES, type AuthUser } from '@r13/shared';

/** UI-level capabilities. They only drive visibility — the API enforces every rule. */
export const can = {
  manageRooms: (u: AuthUser) => MANAGER_ROLES.includes(u.role),
  manageBookings: (u: AuthUser) => MANAGER_ROLES.includes(u.role),
  arbitrate: (u: AuthUser) => ARBITRATOR_ROLES.includes(u.role),
  manageMaintenance: (u: AuthUser) => MAINTENANCE_MANAGER_ROLES.includes(u.role),
  administrate: (u: AuthUser) => u.role === 'rectorate' || u.role === 'faculty_head',
  editPriorityRules: (u: AuthUser) => u.role === 'rectorate',
  changeRoles: (u: AuthUser) => u.role === 'rectorate',
  viewReports: (u: AuthUser) => ['rectorate', 'faculty_head', 'department_head', 'ats', 'lab_director'].includes(u.role),
  /** Property registry browsing (plans are not shown to students). */
  viewProperty: (u: AuthUser) => u.role !== 'student',
  /** Building-level scope: registry metadata, plans, assessments, maintenance contracts and costs. */
  manageProperty: (u: AuthUser) => PROPERTY_MANAGER_ROLES.includes(u.role),
  viewAssessments: (u: AuthUser) => MANAGER_ROLES.includes(u.role),
  viewOccupancyAnalytics: (u: AuthUser) => REPORT_VIEWER_ROLES.includes(u.role),
  manageCampuses: (u: AuthUser) => u.role === 'rectorate',
};
