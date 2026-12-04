import type { UserRole } from '../constants';

// ---------------------------------------------------------------------------
// M6 — Semester series (web) and QR check-in
// ---------------------------------------------------------------------------
/** Maximum number of dates generated for one semester series (all selected weekdays). */
export const SEMESTER_SERIES_MAX_OCCURRENCES = 160;
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Outcome predicted for each occurrence before submission (read-only dry run). */
export const SERIES_PREVIEW_STATUSES = [
  'available',
  'requires_approval',
  'arbitration',
  'conflict',
  'blocked',
  'closed',
  'past',
  'excluded',
] as const;
export type SeriesPreviewStatus = (typeof SERIES_PREVIEW_STATUSES)[number];

/** Check-in opens this many minutes before the start of a confirmed booking and closes at its end. */
export const CHECKIN_OPENS_BEFORE_MINUTES = 30;

export const CHECKIN_REFUSAL_REASONS = [
  'TOKEN_INVALID',
  'TOKEN_REVOKED',
  'BOOKING_NOT_CONFIRMED',
  'TOO_EARLY',
  'ENDED',
  'ALREADY_CHECKED_IN',
  'NO_CURRENT_OCCURRENCE',
] as const;
export type CheckinRefusalReason = (typeof CHECKIN_REFUSAL_REASONS)[number];

// ---------------------------------------------------------------------------
// M7 — Monthly occupancy analytics
// ---------------------------------------------------------------------------
/** Roles allowed to read occupancy analytics (each within its own room scope). */
/** Occupancy reports and exports (matrix « Tableaux de bord »: A3 ◎, N1/N2/N3 ✓; N4 ✗). */
export const REPORT_VIEWER_ROLES: readonly UserRole[] = ['rectorate', 'faculty_head', 'department_head', 'room_manager'];
/** A room below this monthly booked occupancy rate is reported as under-utilized. */
export const UNDERUTILIZED_THRESHOLD = 0.2;

// ---------------------------------------------------------------------------
// M8 — Property registry and condition assessments
// ---------------------------------------------------------------------------
/** Roles with a building-level scope (registry metadata, documents, assessments, contracts). */
export const PROPERTY_MANAGER_ROLES: readonly UserRole[] = ['ats', 'maintenance_manager', 'room_manager', 'faculty_head', 'rectorate'];

export const PROPERTY_DOCUMENT_KINDS = ['building_plan', 'floor_plan', 'technical', 'report', 'other'] as const;
export type PropertyDocumentKind = (typeof PROPERTY_DOCUMENT_KINDS)[number];

export const CONDITION_RATINGS = ['good', 'fair', 'poor', 'critical'] as const;
export type ConditionRating = (typeof CONDITION_RATINGS)[number];

export const ASSESSMENT_STATUSES = ['draft', 'completed'] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

// ---------------------------------------------------------------------------
// M9 — Preventive maintenance contracts and costs
// ---------------------------------------------------------------------------
export const CONTRACT_FREQUENCIES = ['weekly', 'monthly', 'quarterly', 'semiannual', 'annual'] as const;
export type ContractFrequency = (typeof CONTRACT_FREQUENCIES)[number];

export const CONTRACT_STATUSES = ['draft', 'active', 'suspended', 'terminated'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

/** Displayed state, derived from the stored status and the dates. */
export const CONTRACT_STATES = ['draft', 'upcoming', 'active', 'expiring', 'expired', 'suspended', 'terminated'] as const;
export type ContractState = (typeof CONTRACT_STATES)[number];
/** An active contract ending within this many days is reported as "expiring". */
export const CONTRACT_EXPIRING_DAYS = 60;

export const PREVENTIVE_TASK_STATUSES = ['planned', 'done', 'skipped', 'cancelled'] as const;
export type PreventiveTaskStatus = (typeof PREVENTIVE_TASK_STATUSES)[number];
/** Displayed task state: `overdue` = planned with a due date in the past. */
export const PREVENTIVE_TASK_STATES = ['planned', 'overdue', 'done', 'skipped', 'cancelled'] as const;
export type PreventiveTaskState = (typeof PREVENTIVE_TASK_STATES)[number];
/** Maximum number of tasks generated per contract and building. */
export const CONTRACT_MAX_TASKS_PER_BUILDING = 400;

export const EXPENSE_KINDS = ['contract_fee', 'intervention', 'parts', 'other'] as const;
export type ExpenseKind = (typeof EXPENSE_KINDS)[number];
