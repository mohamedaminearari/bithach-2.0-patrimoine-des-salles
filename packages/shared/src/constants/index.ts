/**
 * Domain constants shared by the API and the web application.
 * The order of every tuple matters: it is reused for PostgreSQL enums,
 * Zod validation and UI ordering.
 */

// ---------------------------------------------------------------------------
// Users & roles
// ---------------------------------------------------------------------------
/**
 * CDC V2.0 profiles:
 * - A1 `student` · A2 `teacher`
 * - A3 `room_manager` (gestionnaire de salles de la faculté), `maintenance_manager` (responsable
 *   maintenance), `ats` (agent de maintenance)
 * - N1 `department_head` · N2 `faculty_head` (doyen / secrétaire général) · N3 `rectorate`
 * - N4 `lab_director`
 */
export const USER_ROLES = [
  'student',
  'teacher',
  'ats',
  'department_head',
  'faculty_head',
  'rectorate',
  'lab_director',
  'room_manager',
  'maintenance_manager',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** CDC profile code of each role (A1…N4). */
export const ROLE_PROFILE: Record<UserRole, 'A1' | 'A2' | 'A3' | 'N1' | 'N2' | 'N3' | 'N4'> = {
  student: 'A1',
  teacher: 'A2',
  room_manager: 'A3',
  maintenance_manager: 'A3',
  ats: 'A3',
  department_head: 'N1',
  faculty_head: 'N2',
  rectorate: 'N3',
  lab_director: 'N4',
};

/** Roles that may validate bookings (RG-03 room manager, N2 on their faculty, N3 everywhere) — matrix « Validation ». */
export const MANAGER_ROLES: readonly UserRole[] = ['room_manager', 'department_head', 'faculty_head', 'rectorate'];

/** Roles that may resolve priority arbitrations (room manager, N2 between departments, N3). */
export const ARBITRATOR_ROLES: readonly UserRole[] = ['room_manager', 'department_head', 'faculty_head', 'rectorate'];

/** Roles allowed to act on maintenance tickets (matrix « Maintenance — gestion » ✓; the agent works on assigned tickets). */
export const MAINTENANCE_MANAGER_ROLES: readonly UserRole[] = ['maintenance_manager', 'ats', 'faculty_head', 'rectorate'];

/** Roles allowed to qualify / plan / accept tickets (the agent only executes). */
export const MAINTENANCE_SUPERVISOR_ROLES: readonly UserRole[] = ['maintenance_manager', 'faculty_head', 'rectorate'];

/** Roles that may request a booking (RG-09: students never book). */
export const BOOKING_ROLES: readonly UserRole[] = [
  'teacher',
  'room_manager',
  'maintenance_manager',
  'ats',
  'department_head',
  'faculty_head',
  'rectorate',
  'lab_director',
];

/** Roles that may edit the space registry and inventory (matrix « Référentiel » ✓, within scope). */
export const REGISTRY_EDITOR_ROLES: readonly UserRole[] = ['room_manager', 'faculty_head', 'rectorate'];

/** Roles that may see the semester room assignment (matrix « Attribution » ✓ or ◎). */
export const ASSIGNMENT_VIEWER_ROLES: readonly UserRole[] = ['room_manager', 'department_head', 'faculty_head', 'rectorate'];

/** Roles that may see a dashboard (matrix « Tableaux de bord »: A3 ◎, N1/N2/N3 ✓). */
export const DASHBOARD_ROLES: readonly UserRole[] = [
  'room_manager',
  'maintenance_manager',
  'ats',
  'department_head',
  'faculty_head',
  'rectorate',
];

// ---------------------------------------------------------------------------
// Department ↔ faculty exchanges
// ---------------------------------------------------------------------------
/** Department heads report a point, the faculty head answers. */
export const EXCHANGE_STATUSES = ['pending', 'answered'] as const;
export type ExchangeStatus = (typeof EXCHANGE_STATUSES)[number];

/** Roles that can read the exchange workspace (own department or own faculty). */
export const DEPARTMENT_EXCHANGE_VIEWER_ROLES: readonly UserRole[] = ['department_head', 'faculty_head'];
/** Roles that can submit a point to the faculty (own department only). */
export const DEPARTMENT_EXCHANGE_AUTHOR_ROLES: readonly UserRole[] = ['department_head'];
/** Roles that can answer a submission (own faculty only). */
export const DEPARTMENT_EXCHANGE_RESPONDER_ROLES: readonly UserRole[] = ['faculty_head'];

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------
export const ROOM_TYPES = [
  'lecture_hall',
  'tutorial_room',
  'teaching_lab',
  'laboratory',
  'meeting_room',
  'videoconference_room',
  'sports_facility',
] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export const ROOM_STATUSES = ['available', 'maintenance', 'inactive'] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

export const EQUIPMENT_CODES = [
  'projector',
  'interactive_whiteboard',
  'air_conditioning',
  'network',
  'wheelchair_access',
  'videoconference',
] as const;
export type EquipmentCode = (typeof EQUIPMENT_CODES)[number];

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------
export const BOOKING_STATUSES = [
  'requested',
  'confirmed',
  'refused',
  'cancelled',
  'pending_arbitration',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/**
 * Booking types (motifs), ordered by default priority outside exam periods (RG-08):
 * cours > examens > manifestations > soutenances > réunions > rattrapages > utilisation libre.
 */
export const BOOKING_TYPES = ['class', 'exam', 'event', 'defense', 'meeting', 'makeup', 'free_use'] as const;
export type BookingType = (typeof BOOKING_TYPES)[number];

export const DEFAULT_BOOKING_PRIORITIES: Record<BookingType, number> = {
  class: 1,
  exam: 2,
  event: 3,
  defense: 4,
  meeting: 5,
  makeup: 6,
  free_use: 7,
};

/** Default ranks during exam periods (RG-08): examens > cours > le reste. */
export const DEFAULT_EXAM_PERIOD_PRIORITIES: Record<BookingType, number> = {
  exam: 1,
  class: 2,
  event: 3,
  defense: 4,
  meeting: 5,
  makeup: 6,
  free_use: 7,
};

/** RG-06: usage of a session, used for room type compatibility. */
export const SESSION_KINDS = ['cm', 'td', 'tp', 'visio'] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/** RG-11: declared / measured use of a booking. */
export const BOOKING_USAGES = ['unknown', 'used', 'not_used'] as const;
export type BookingUsage = (typeof BOOKING_USAGES)[number];

/** V2 lifecycle shown to users: « déplacée » is a confirmed booking moved to another room. */
export const BOOKING_LIFECYCLE_STATUSES = ['requested', 'confirmed', 'moved', 'refused', 'cancelled', 'pending_arbitration'] as const;
export type BookingLifecycleStatus = (typeof BOOKING_LIFECYCLE_STATUSES)[number];

/** Statuses that still represent an intention to occupy the room. */
export const ACTIVE_BOOKING_STATUSES: readonly BookingStatus[] = [
  'requested',
  'confirmed',
  'pending_arbitration',
];

/** Statuses that make a slot unavailable to other requests. */
export const BLOCKING_BOOKING_STATUSES: readonly BookingStatus[] = ['confirmed', 'pending_arbitration'];

export const BOOKING_SOURCES = ['web', 'api'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

/** Weekly booking series submitted by external modules (R2) and resolved by N1. */
export const SERIES_OCCURRENCE_STATUSES = [
  'not_processed',
  'confirmed',
  'requested',
  'pending_arbitration',
  'unresolved',
  'expired',
] as const;
export type SeriesOccurrenceStatus = (typeof SERIES_OCCURRENCE_STATUSES)[number];
/** Maximum number of generated weekly dates (excluded dates included) per series. */
export const SERIES_MAX_OCCURRENCES = 52;

/** Extra rights granted to API clients. `series:resolve` lets a client (N1) read and resolve any series. */
export const API_CLIENT_SCOPES = ['series:resolve'] as const;
export type ApiClientScope = (typeof API_CLIENT_SCOPES)[number];

export const ARBITRATION_STATUSES = ['pending', 'resolved', 'cancelled'] as const;
export type ArbitrationStatus = (typeof ARBITRATION_STATUSES)[number];

export const ARBITRATION_DECISIONS = ['favor_incoming', 'keep_existing'] as const;
export type ArbitrationDecision = (typeof ARBITRATION_DECISIONS)[number];

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------
export const MAINTENANCE_STATUSES = [
  'reported',
  'qualified',
  'planned',
  'in_progress',
  'completed',
  'accepted',
  'cancelled',
] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

export const OPEN_MAINTENANCE_STATUSES: readonly MaintenanceStatus[] = [
  'reported',
  'qualified',
  'planned',
  'in_progress',
  'completed',
];

/** RG-12 urgency scale: urgent 24 h, important 72 h, normal 7 days (configurable). */
export const MAINTENANCE_URGENCIES = ['urgent', 'important', 'normal'] as const;
export type MaintenanceUrgency = (typeof MAINTENANCE_URGENCIES)[number];

/** Pre-V2 urgency values still accepted on input and mapped to the V2 scale. */
export const LEGACY_URGENCY_MAP: Record<'low' | 'medium' | 'high' | 'critical', MaintenanceUrgency> = {
  low: 'normal',
  medium: 'normal',
  high: 'important',
  critical: 'urgent',
};

/** Risk level of a condition-assessment finding (former urgency scale). */
export const RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const MAINTENANCE_CATEGORIES = [
  'hvac',
  'electrical',
  'plumbing',
  'it_network',
  'audiovisual',
  'furniture',
  'safety',
  'cleaning',
  'other',
] as const;
export type MaintenanceCategory = (typeof MAINTENANCE_CATEGORIES)[number];

/**
 * Allowed ticket status transitions. `planned -> planned` allows re-scheduling,
 * `completed -> in_progress` sends work back for rework before acceptance.
 */
export const MAINTENANCE_TRANSITIONS: Record<MaintenanceStatus, readonly MaintenanceStatus[]> = {
  reported: ['qualified', 'planned', 'cancelled'],
  qualified: ['planned', 'cancelled'],
  planned: ['planned', 'in_progress', 'cancelled'],
  in_progress: ['completed'],
  completed: ['accepted', 'in_progress'],
  accepted: [],
  cancelled: [],
};

export const INTERVENTION_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled'] as const;
export type InterventionStatus = (typeof INTERVENTION_STATUSES)[number];

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
/**
 * In-app notification types. The V2.0 events (M7 table) and their recipients are listed in
 * `NOTIFICATION_EVENTS` (packages/shared/src/v2/constants.ts). Legacy types are kept so that
 * stored notifications remain readable.
 */
export const NOTIFICATION_TYPES = [
  'assignment_published',
  'booking_confirmed',
  'booking_requested',
  'booking_reminder',
  'booking_refused',
  'booking_cancelled',
  'booking_relocated',
  'arbitration_required',
  'arbitration_opened',
  'arbitration_resolved',
  'booking_affected_by_maintenance',
  'maintenance_reported',
  'maintenance_planned',
  'maintenance_closed',
  'maintenance_escalated',
  'maintenance_recurrent',
  'maintenance_updated',
  'maintenance_reminder',
  'department_exchange_submitted',
  'department_exchange_answered',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

// ---------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------
export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf',
] as const;
export const MAX_ATTACHMENTS_PER_UPLOAD = 5;

// ---------------------------------------------------------------------------
// API error codes (stable, machine readable)
// ---------------------------------------------------------------------------
export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  INVALID_TOKEN: 'INVALID_TOKEN',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  BOOKING_CONFLICT: 'BOOKING_CONFLICT',
  ROOM_UNAVAILABLE: 'ROOM_UNAVAILABLE',
  ROOM_BLOCKED: 'ROOM_BLOCKED',
  CAPACITY_EXCEEDED: 'CAPACITY_EXCEEDED',
  EQUIPMENT_MISSING: 'EQUIPMENT_MISSING',
  BOOKING_TYPE_NOT_ALLOWED: 'BOOKING_TYPE_NOT_ALLOWED',
  DURATION_EXCEEDED: 'DURATION_EXCEEDED',
  BOOKING_IN_PAST: 'BOOKING_IN_PAST',
  INSUFFICIENT_NOTICE: 'INSUFFICIENT_NOTICE',
  OUTSIDE_OPENING_HOURS: 'OUTSIDE_OPENING_HOURS',
  CALENDAR_CLOSED: 'CALENDAR_CLOSED',
  ROOM_TYPE_INCOMPATIBLE: 'ROOM_TYPE_INCOMPATIBLE',
  BOOKING_TOO_FAR: 'BOOKING_TOO_FAR',
  STUDENT_CANNOT_BOOK: 'STUDENT_CANNOT_BOOK',
  ASSIGNMENT_SCOPE: 'ASSIGNMENT_SCOPE',
  NO_PUBLISHED_ASSIGNMENT: 'NO_PUBLISHED_ASSIGNMENT',
  RAMADAN_TIMETABLE: 'RAMADAN_TIMETABLE',
  IDEMPOTENCY_CONFLICT: 'IDEMPOTENCY_CONFLICT',
  DEMO_CLOCK_DISABLED: 'DEMO_CLOCK_DISABLED',
  SERIES_TOO_LONG: 'SERIES_TOO_LONG',
  QR_TOKEN_INVALID: 'QR_TOKEN_INVALID',
  CHECKIN_REFUSED: 'CHECKIN_REFUSED',
  ALREADY_CHECKED_IN: 'ALREADY_CHECKED_IN',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  RATE_LIMITED: 'RATE_LIMITED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  STORAGE_ERROR: 'STORAGE_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const API_PREFIX = '/api/v1';
