import {
  ARBITRATOR_ROLES,
  ASSIGNMENT_VIEWER_ROLES,
  BOOKING_ROLES,
  DASHBOARD_ROLES,
  DEPARTMENT_EXCHANGE_AUTHOR_ROLES,
  DEPARTMENT_EXCHANGE_RESPONDER_ROLES,
  DEPARTMENT_EXCHANGE_VIEWER_ROLES,
  MAINTENANCE_MANAGER_ROLES,
  MAINTENANCE_SUPERVISOR_ROLES,
  MANAGER_ROLES,
  PROPERTY_MANAGER_ROLES,
  REGISTRY_EDITOR_ROLES,
  REPORT_VIEWER_ROLES,
  type AuthUser,
} from '@r13/shared';

/** UI-level capabilities. They only drive visibility — the API enforces every rule. */
export const can = {
  /** SA-02: registry edition (room manager, N2, N3). */
  manageRooms: (u: AuthUser) => REGISTRY_EDITOR_ROLES.includes(u.role),
  /** RG-09: students never book. */
  book: (u: AuthUser) => BOOKING_ROLES.includes(u.role),
  viewAssignments: (u: AuthUser) => ASSIGNMENT_VIEWER_ROLES.includes(u.role),
  viewDashboards: (u: AuthUser) => DASHBOARD_ROLES.includes(u.role),
  superviseMaintenance: (u: AuthUser) => MAINTENANCE_SUPERVISOR_ROLES.includes(u.role),
  editInventory: (u: AuthUser) => REGISTRY_EDITOR_ROLES.includes(u.role),
  driveClock: (u: AuthUser) => u.role === 'rectorate' || u.role === 'faculty_head',
  manageBookings: (u: AuthUser) => MANAGER_ROLES.includes(u.role),
  arbitrate: (u: AuthUser) => ARBITRATOR_ROLES.includes(u.role),
  manageMaintenance: (u: AuthUser) => MAINTENANCE_MANAGER_ROLES.includes(u.role),
  administrate: (u: AuthUser) => u.role === 'rectorate' || u.role === 'faculty_head',
  editPriorityRules: (u: AuthUser) => u.role === 'rectorate',
  changeRoles: (u: AuthUser) => u.role === 'rectorate',
  viewReports: (u: AuthUser) => REPORT_VIEWER_ROLES.includes(u.role),
  /** Property registry browsing (plans are not shown to students). */
  viewProperty: (u: AuthUser) => u.role !== 'student',
  /** Building-level scope: registry metadata, plans, assessments, maintenance contracts and costs. */
  manageProperty: (u: AuthUser) => PROPERTY_MANAGER_ROLES.includes(u.role),
  viewAssessments: (u: AuthUser) => MANAGER_ROLES.includes(u.role),
  /** Coordination workspace shared by department, faculty and rectorate managers. */
  viewTasks: (u: AuthUser) => MANAGER_ROLES.includes(u.role),
  /** Department ↔ faculty exchange workspace (own department or own faculty). */
  viewExchanges: (u: AuthUser) => DEPARTMENT_EXCHANGE_VIEWER_ROLES.includes(u.role),
  submitExchange: (u: AuthUser) => DEPARTMENT_EXCHANGE_AUTHOR_ROLES.includes(u.role),
  respondToExchange: (u: AuthUser) => DEPARTMENT_EXCHANGE_RESPONDER_ROLES.includes(u.role),
  viewOccupancyAnalytics: (u: AuthUser) => REPORT_VIEWER_ROLES.includes(u.role),
  manageCampuses: (u: AuthUser) => u.role === 'rectorate',
};
