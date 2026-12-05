import type {
  ArbitrationDecision,
  ArbitrationStatus,
  BookingSource,
  BookingStatus,
  BookingLifecycleStatus,
  BookingType,
  BookingUsage,
  EquipmentCode,
  ErrorCode,
  ExchangeStatus,
  InterventionStatus,
  MaintenanceCategory,
  MaintenanceStatus,
  MaintenanceUrgency,
  NotificationType,
  SeriesOccurrenceStatus,
  RoomStatus,
  RoomType,
  SessionKind,
  UserRole,
} from '../constants';

/** ISO-8601 timestamp string (always serialized in UTC by the API). */
export type ISODateString = string;

// ---------------------------------------------------------------------------
// API envelopes
// ---------------------------------------------------------------------------
export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccess<T> {
  data: T;
  meta?: PaginationMeta;
}

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

// ---------------------------------------------------------------------------
// Users & organisation
// ---------------------------------------------------------------------------
export interface Faculty {
  id: string;
  code: string;
  name: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  facultyId: string;
}

export interface UserSummary {
  id: string;
  firstName: string;
  lastName: string;
  role: UserRole;
}

export interface AuthUser extends UserSummary {
  email: string;
  departmentId: string | null;
  departmentName: string | null;
  facultyId: string | null;
  buildingIds: string[];
}

export interface AdminUser extends AuthUser {
  isActive: boolean;
  isServiceAccount: boolean;
  lastLoginAt: ISODateString | null;
  createdAt: ISODateString;
}

export interface LoginResponse {
  accessToken: string;
  expiresIn: number;
  user: AuthUser;
}

// ---------------------------------------------------------------------------
// Buildings & rooms
// ---------------------------------------------------------------------------
export interface Building {
  id: string;
  code: string;
  name: string;
  address: string | null;
  description: string | null;
  floors: number;
  facultyId: string | null;
  roomCount: number;
  availableRoomCount: number;
  maintenanceRoomCount: number;
  totalCapacity: number;
}

export interface Equipment {
  id: string;
  code: EquipmentCode;
  label: string;
}

export interface RoomEquipmentItem {
  code: EquipmentCode;
  label: string;
  quantity: number;
}

export interface RoomSummary {
  id: string;
  code: string;
  name: string;
  type: RoomType;
  capacity: number;
  maxCapacity: number;
  /** RG-07: exam capacity (explicit value or the configured share of the nominal capacity). */
  examCapacity: number;
  floor: number;
  status: RoomStatus;
  buildingId: string;
  buildingCode: string;
  buildingName: string;
}

/** RG-01: every room belongs to a faculty or to the rectorate (central rooms). */
export interface RoomOwner {
  kind: 'faculty' | 'rectorate';
  facultyId: string | null;
  facultyCode: string | null;
  facultyName: string | null;
}

export interface Room extends RoomSummary {
  /** Home department (informative; the semester assignment decides the managing department). */
  departmentId: string | null;
  departmentName: string | null;
  /** Explicit exam capacity (null = default ratio). */
  examCapacityOverride: number | null;
  owner: RoomOwner;
  /** Semester assignment in force today (null when no published plan covers today). */
  currentAssignment?: {
    semesterCode: string;
    mode: 'department' | 'faculty' | 'shared';
    departmentId: string | null;
    departmentName: string | null;
    slots: { departmentId: string; departmentName: string; weekday: number; start: string; end: string }[];
  } | null;
  responsibleUserId: string | null;
  description: string | null;
  areaM2: number | null;
  equipment: RoomEquipmentItem[];
  /** Only filled when an availability window was requested. */
  isAvailable?: boolean;
  /** True when the current user can edit the room / approve its bookings. */
  canManage?: boolean;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

// ---------------------------------------------------------------------------
// Bookings & arbitration
// ---------------------------------------------------------------------------
export interface BookingEvent {
  id: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  note: string | null;
  actorName: string | null;
  createdAt: ISODateString;
}

export interface Booking {
  id: string;
  title: string;
  reason: string | null;
  bookingType: BookingType;
  priority: number;
  status: BookingStatus;
  headcount: number;
  requiredEquipment: EquipmentCode[];
  startsAt: ISODateString;
  endsAt: ISODateString;
  source: BookingSource;
  externalRef: string | null;
  room: RoomSummary;
  requester: UserSummary;
  departmentId: string | null;
  decisionNote: string | null;
  decidedAt: ISODateString | null;
  decidedBy: UserSummary | null;
  cancellationReason: string | null;
  cancelledAt: ISODateString | null;
  flaggedTicketId: string | null;
  flaggedTicketNumber: string | null;
  arbitrationId: string | null;
  /** RG-06 usage of the session (CM/TD/TP/visio) when provided. */
  sessionKind: SessionKind | null;
  /** Timetable session created by R2 (EDT): no manager validation, no RG-10 delays. */
  isEdt: boolean;
  /** RG-11: declared use (non-EDT) — EDT sessions use `r2CallOpenedAt`. */
  usageStatus: BookingUsage;
  usageDeclaredAt: ISODateString | null;
  r2CallOpenedAt: ISODateString | null;
  /** Confirmed booking moved to another room (arbitration, maintenance). */
  movedAt: ISODateString | null;
  movedFromRoomCode: string | null;
  /** V2 status shown to users (demandée / confirmée / déplacée / refusée / annulée / en arbitrage). */
  lifecycleStatus: BookingLifecycleStatus;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  /** Permissions computed for the current user. */
  permissions?: BookingPermissions;
  history?: BookingEvent[];
}

export interface BookingPermissions {
  canCancel: boolean;
  canApprove: boolean;
  canArbitrate: boolean;
  canRelocate: boolean;
  /** RG-11: the holder may declare whether the room was used (non-EDT, after the start). */
  canDeclareUsage: boolean;
}

export interface BookingConflictSummary {
  id: string;
  title: string;
  bookingType: BookingType;
  priority: number;
  status: BookingStatus;
  startsAt: ISODateString;
  endsAt: ISODateString;
}

export type AlternativeKind = 'other_room' | 'other_time';

export interface BookingAlternative {
  kind: AlternativeKind;
  room: RoomSummary;
  startsAt: ISODateString;
  endsAt: ISODateString;
  /** Short French explanation suitable for display. */
  reason: string;
  /** True when the room is assigned to / managed for the requester's department or faculty. */
  inRequesterScope?: boolean;
}

export type BookingOutcome = 'confirmed' | 'requested' | 'pending_arbitration';

export interface BookingCreateResult {
  booking: Booking;
  outcome: BookingOutcome;
  warnings: string[];
  arbitration: ArbitrationSummary | null;
}

export interface ArbitrationSummary {
  id: string;
  status: ArbitrationStatus;
  decision: ArbitrationDecision | null;
  reason: string;
  createdAt: ISODateString;
}

export interface Arbitration extends ArbitrationSummary {
  room: RoomSummary;
  incoming: Booking;
  conflicts: Booking[];
  resolvedBy: UserSummary | null;
  resolvedAt: ISODateString | null;
  resolutionNote: string | null;
  canResolve: boolean;
}

export interface PriorityRule {
  id: string;
  bookingType: BookingType;
  priority: number;
  /** RG-08: rank during exam periods. */
  examPeriodPriority: number;
  label: string;
  description: string | null;
  requiresApproval: boolean;
  canTriggerArbitration: boolean;
  allowedRoles: UserRole[];
  maxDurationMinutes: number;
  minNoticeMinutes: number;
  updatedAt: ISODateString;
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------
export type CalendarEventKind = 'booking' | 'maintenance';

export interface CalendarEvent {
  id: string;
  kind: CalendarEventKind;
  roomId: string;
  roomCode: string;
  buildingId: string;
  departmentId: string | null;
  title: string;
  startsAt: ISODateString;
  endsAt: ISODateString;
  bookingType: BookingType | null;
  status: BookingStatus | null;
  flagged: boolean;
  ticketId: string | null;
  ticketNumber: string | null;
  /** Only provided when the viewer is allowed to see it. */
  organizerName: string | null;
  isMine: boolean;
  /** Department to which the room is assigned on this slot (semester assignment). */
  assignedDepartmentId?: string | null;
  isEdt?: boolean;
  /** RG-11: true = used, false = not used, null = unknown / not yet measured. */
  used?: boolean | null;
}

export interface CalendarResponse {
  from: ISODateString;
  to: ISODateString;
  rooms: RoomSummary[];
  events: CalendarEvent[];
}

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------
export interface Attachment {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: ISODateString;
  uploadedBy: UserSummary | null;
}

export interface Intervention {
  id: string;
  status: InterventionStatus;
  scheduledStart: ISODateString;
  scheduledEnd: ISODateString;
  actualStart: ISODateString | null;
  actualEnd: ISODateString | null;
  providerName: string | null;
  technicianName: string | null;
  notes: string | null;
  blocksRoom: boolean;
  createdAt: ISODateString;
}

export interface MaintenanceTicketEvent {
  id: string;
  eventType: string;
  fromStatus: MaintenanceStatus | null;
  toStatus: MaintenanceStatus | null;
  message: string | null;
  data: Record<string, unknown>;
  actor: UserSummary | null;
  createdAt: ISODateString;
}

export interface AffectedBooking {
  booking: Booking;
  alternatives: BookingAlternative[];
}

export interface MaintenanceTicketSummary {
  id: string;
  ticketNumber: string;
  title: string;
  category: MaintenanceCategory;
  urgency: MaintenanceUrgency;
  status: MaintenanceStatus;
  progressPercent: number;
  room: RoomSummary;
  reporter: UserSummary;
  assignedTo: UserSummary | null;
  attachmentCount: number;
  nextInterventionStart: ISODateString | null;
  /** RG-12: deadline computed from the urgency. */
  dueAt: ISODateString;
  /** Deadline exceeded at the application clock. */
  overdue: boolean;
  /** RG-13: 0 none, 1 deadline exceeded (maintenance manager), 2 deadline doubled (faculty SG). */
  escalationLevel: number;
  isRecurrent: boolean;
  isBlocking: boolean;
  finalCost: number | null;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export interface MaintenanceTicket extends MaintenanceTicketSummary {
  description: string;
  equipmentCode: EquipmentCode | null;
  inventoryAsset: { id: string; inventoryNumber: string; designation: string } | null;
  providerName: string | null;
  providerContact: string | null;
  quoteAmount: number | null;
  quoteReference: string | null;
  quoteApproved: boolean | null;
  resolutionNotes: string | null;
  cancellationReason: string | null;
  qualifiedAt: ISODateString | null;
  plannedAt: ISODateString | null;
  startedAt: ISODateString | null;
  completedAt: ISODateString | null;
  acceptedAt: ISODateString | null;
  acceptedBy: UserSummary | null;
  interventions: Intervention[];
  attachments: Attachment[];
  events: MaintenanceTicketEvent[];
  affectedBookings: AffectedBooking[];
  canManage: boolean;
  /** The maintenance agent may update progress / complete; supervisors qualify, plan and accept. */
  canSupervise: boolean;
  canWork: boolean;
}

export interface SignedUrl {
  url: string;
  expiresAt: ISODateString;
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  link: string | null;
  data: Record<string, unknown>;
  readAt: ISODateString | null;
  createdAt: ISODateString;
}

// ---------------------------------------------------------------------------
// Department ↔ faculty exchanges
// ---------------------------------------------------------------------------
export interface DepartmentExchange {
  id: string;
  departmentId: string;
  departmentName: string;
  facultyId: string;
  facultyName: string;
  author: { id: string; firstName: string; lastName: string };
  hasIssue: boolean;
  description: string | null;
  response: string | null;
  status: ExchangeStatus;
  submittedAt: ISODateString;
  respondedAt: ISODateString | null;
  responder: { id: string; firstName: string; lastName: string } | null;
}

// ---------------------------------------------------------------------------
// Availability API (R2 / R6 integration)
// ---------------------------------------------------------------------------
export type UnavailabilityReason =
  | 'BOOKED'
  | 'PENDING_ARBITRATION'
  | 'MAINTENANCE_BLOCK'
  | 'ROOM_UNDER_MAINTENANCE'
  | 'ROOM_INACTIVE'
  | 'ROOM_NOT_FOUND'
  | 'CLOSED'
  | 'HOLIDAY'
  | 'VACATION';

/** AP-02 verdict: free, booked (occupée), maintenance, closed (fermée) or holiday / vacation (jour férié). */
export type AvailabilityStatus = 'free' | 'booked' | 'maintenance' | 'closed' | 'holiday' | 'vacation' | 'unknown';

export interface BusyInterval {
  startsAt: ISODateString;
  endsAt: ISODateString;
  kind: 'booking' | 'maintenance';
  bookingType: BookingType | null;
  status: BookingStatus | null;
}

export interface AvailabilityCheckResult {
  roomId: string;
  roomCode: string | null;
  startsAt: ISODateString;
  endsAt: ISODateString;
  available: boolean;
  /** AP-02: main verdict and the business rule in cause (RG-04, RG-05, RG-06, RG-14). */
  status: AvailabilityStatus;
  rule: string | null;
  message: string | null;
  reasons: UnavailabilityReason[];
  conflicts: BusyInterval[];
}

export interface AvailableRoom extends RoomSummary {
  equipment: EquipmentCode[];
}

// ---------------------------------------------------------------------------
// Booking series (R2 → R13 → N1)
// ---------------------------------------------------------------------------
export interface SeriesOccurrenceError {
  /** HTTP error code of the last failed attempt, or BOOKING_REFUSED / BOOKING_CANCELLED. */
  code: string;
  message: string;
  details?: unknown;
}

export interface SeriesOccurrenceBooking {
  id: string;
  status: BookingStatus;
  startsAt: ISODateString;
  endsAt: ISODateString;
  externalRef: string | null;
  room: RoomSummary;
  arbitrationId: string | null;
}

export interface SeriesOccurrence {
  index: number;
  localDate: string;
  /** Slot planned by the series (the booking may have been moved to another slot). */
  startsAt: ISODateString;
  endsAt: ISODateString;
  status: SeriesOccurrenceStatus;
  booking: SeriesOccurrenceBooking | null;
  attempts: number;
  /** Why the occurrence is not booked (only for unresolved / expired occurrences). */
  lastError: SeriesOccurrenceError | null;
  resolution: { clientCode: string | null; resolvedAt: ISODateString; relocated: boolean; rescheduled: boolean } | null;
  /** RG-04: shift applied to follow the department's Ramadan timetable. */
  adjustment?: string | null;
}

export interface SeriesSummary {
  total: number;
  notProcessed: number;
  confirmed: number;
  requested: number;
  pendingArbitration: number;
  unresolved: number;
  expired: number;
}

export interface SeriesSkippedDate {
  localDate: string;
  /**
   * EXCLUDED = date excluded by the caller; PAST = already started; CLOSED = closed weekday;
   * HOLIDAY / VACATION = university calendar (RG-04), never booked.
   */
  reason: 'EXCLUDED' | 'PAST' | 'CLOSED' | 'HOLIDAY' | 'VACATION';
  /** Calendar label (e.g. « Aïd el-Fitr ») for HOLIDAY / VACATION. */
  label?: string;
}

export interface BookingSeriesListItem {
  id: string;
  seriesRef: string;
  client: { code: string; name: string };
  title: string;
  reason: string | null;
  bookingType: BookingType;
  headcount: number;
  requiredEquipment: EquipmentCode[];
  room: RoomSummary;
  firstStartsAt: ISODateString;
  firstEndsAt: ISODateString;
  until: string;
  intervalWeeks: number;
  excludeDates: string[];
  skipped: SeriesSkippedDate[];
  summary: SeriesSummary;
  /** W4: department scope, semester and course metadata (null for legacy series). */
  department: { id: string; code: string; name: string } | null;
  semester: { id: string; code: string; label: string } | null;
  sessionKind: SessionKind | null;
  course: { code?: string; label?: string; group?: string } & Record<string, unknown>;
  createdAt: ISODateString;
}

export interface BookingSeries extends BookingSeriesListItem {
  occurrences: SeriesOccurrence[];
  /** W4 timeline: sent → booked by R13 → conflicts returned → resolved in R2. */
  timeline: WorkflowStep[];
}

/** One step of a workflow timeline (W1–W4): done, current or upcoming, with its timestamp. */
export interface WorkflowStep {
  key: string;
  label: string;
  state: 'done' | 'current' | 'upcoming';
  at: ISODateString | null;
  detail?: string | null;
}

/** W4 occurrence-level outcome returned to R2. */
export interface SeriesOccurrenceOutcome {
  index: number;
  localDate: string;
  startsAt: ISODateString;
  endsAt: ISODateString;
  /** Ramadan timetable shift (RG-04) applied to the planned slot. */
  adjustment: string | null;
  bookingId: string | null;
}

export interface SeriesConflictOutcome extends SeriesOccurrenceOutcome {
  /** Stable error code (BOOKING_CONFLICT, ASSIGNMENT_SCOPE, ROOM_BLOCKED, CAPACITY_EXCEEDED…). */
  code: string;
  /** Business rule in cause (RG-02, RG-06…). */
  rule: string | null;
  message: string;
  conflictingBookings: BookingConflictSummary[];
  alternatives: BookingAlternative[];
}

export interface SeriesSubmissionResult {
  booked: SeriesOccurrenceOutcome[];
  /** Occurrences sent to priority arbitration (RG-08) — booked once the arbitrator decides. */
  pendingArbitration: SeriesOccurrenceOutcome[];
  skipped: SeriesSkippedDate[];
  conflicts: SeriesConflictOutcome[];
}

export interface BookingSeriesCreateResult extends BookingSeries {
  /** true when the same definition had already been submitted (idempotent replay). */
  replayed: boolean;
  /** W4: booked / pending arbitration / skipped / conflicting occurrences, at submission time. */
  result: SeriesSubmissionResult;
}

export interface SeriesConflict extends SeriesOccurrence {
  alternatives: BookingAlternative[];
}

export interface SeriesConflictsResult {
  seriesId: string;
  seriesRef: string;
  count: number;
  conflicts: SeriesConflict[];
}

// ---------------------------------------------------------------------------
// Dashboard, reports & administration
// ---------------------------------------------------------------------------
export interface ActivityItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  actorName: string | null;
  createdAt: ISODateString;
}

export interface DashboardSummary {
  rooms: { total: number; available: number; maintenance: number; inactive: number };
  bookings: { today: number; pendingRequests: number; pendingArbitrations: number };
  maintenance: { open: number; critical: number; overdue: number };
  myUpcomingBookings: Booking[];
  todayBookings: Booking[];
  recentActivity: ActivityItem[];
  /** True when pending counters reflect the user's management scope instead of their own items. */
  scoped: boolean;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  reason: string | null;
  beforeState: unknown;
  afterState: unknown;
  actorName: string | null;
  actorLabel: string | null;
  ipAddress: string | null;
  createdAt: ISODateString;
}

export interface OccupancyReportRow {
  roomId: string;
  roomCode: string;
  roomName: string;
  roomType: RoomType;
  buildingName: string;
  capacity: number;
  bookedMinutes: number;
  availableMinutes: number;
  occupancyRate: number;
  bookingCount: number;
  averageHeadcount: number | null;
  fillRate: number | null;
}

export interface OccupancyReport {
  from: ISODateString;
  to: ISODateString;
  openingMinutesPerDay: number;
  overallOccupancyRate: number;
  byType: { bookingType: BookingType; count: number; minutes: number }[];
  rows: OccupancyReportRow[];
}
