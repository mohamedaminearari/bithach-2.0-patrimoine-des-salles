/**
 * Domain constants shared by the API and the web application.
 * The order of every tuple matters: it is reused for PostgreSQL enums,
 * Zod validation and UI ordering.
 */

// ---------------------------------------------------------------------------
// Users & roles
// ---------------------------------------------------------------------------
export const USER_ROLES = [
  'student',
  'teacher',
  'ats',
  'department_head',
  'faculty_head',
  'rectorate',
  'lab_director',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Roles that can hold a management scope over rooms (building, department, faculty, lab or global). */
export const MANAGER_ROLES: readonly UserRole[] = [
  'ats',
  'department_head',
  'faculty_head',
  'rectorate',
  'lab_director',
];

/** Roles that may resolve priority arbitrations (each within its own scope). */
export const ARBITRATOR_ROLES: readonly UserRole[] = ['department_head', 'faculty_head', 'rectorate'];

/** Roles allowed to manage maintenance tickets (within their scope). */
export const MAINTENANCE_MANAGER_ROLES: readonly UserRole[] = [
  'ats',
  'department_head',
  'faculty_head',
  'rectorate',
  'lab_director',
];

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------
export const ROOM_TYPES = [
  'lecture_hall',
  'tutorial_room',
  'teaching_lab',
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

/** Booking types, ordered by default priority (1 = highest). */
export const BOOKING_TYPES = ['class', 'exam', 'event', 'meeting', 'free_use'] as const;
export type BookingType = (typeof BOOKING_TYPES)[number];

export const DEFAULT_BOOKING_PRIORITIES: Record<BookingType, number> = {
  class: 1,
  exam: 2,
  event: 3,
  meeting: 4,
  free_use: 5,
};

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

export const MAINTENANCE_URGENCIES = ['low', 'medium', 'high', 'critical'] as const;
export type MaintenanceUrgency = (typeof MAINTENANCE_URGENCIES)[number];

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
export const NOTIFICATION_TYPES = [
  'booking_confirmed',
  'booking_requested',
  'booking_refused',
  'booking_cancelled',
  'booking_relocated',
  'arbitration_required',
  'arbitration_opened',
  'arbitration_resolved',
  'booking_affected_by_maintenance',
  'maintenance_reported',
  'maintenance_updated',
  'maintenance_reminder',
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
