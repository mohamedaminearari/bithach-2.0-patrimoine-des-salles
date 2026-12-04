/**
 * Contracts added by the CDC V2.0 upgrade: semesters and room assignment (M2), university
 * calendar (RG-04), opening hours (RG-05), inventory (RG-15), real occupancy (RG-11),
 * dashboards (M9), configurable rule settings and the demo clock.
 */
import { z } from 'zod';
import type { BookingType, MaintenanceStatus, MaintenanceUrgency, RoomType, UserRole } from '../constants';
import { booleanFromQuery, isoDateTimeSchema, localDateSchema, paginationQuerySchema, uuidSchema } from '../schemas';
import type { ISODateString, RoomSummary, WorkflowStep } from '../types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
export const CALENDAR_PERIOD_KINDS = ['holiday', 'vacation', 'exam_period', 'ramadan'] as const;
export type CalendarPeriodKind = (typeof CALENDAR_PERIOD_KINDS)[number];

export const ASSIGNMENT_MODES = ['department', 'faculty', 'shared'] as const;
export type AssignmentMode = (typeof ASSIGNMENT_MODES)[number];

export const ASSIGNMENT_PLAN_STATUSES = ['draft', 'published'] as const;
export type AssignmentPlanStatus = (typeof ASSIGNMENT_PLAN_STATUSES)[number];

export const ASSET_CONDITIONS = ['new', 'good', 'fair', 'poor', 'out_of_service'] as const;
export type AssetCondition = (typeof ASSET_CONDITIONS)[number];

/** `HH:MM` (24 h) local wall-clock time. */
export const hhmmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, { message: 'Heure HH:MM attendue' });

/**
 * M7 — mandatory events and their recipients (CDC V2.0 table). The API routes every
 * notification through these events; `docs/notifications.md` explains the mapping.
 */
export const NOTIFICATION_EVENTS = {
  assignmentPublished: { types: ['assignment_published'], recipients: ['department_head'] },
  bookingRequested: { types: ['booking_requested', 'booking_reminder'], recipients: ['room_manager'] },
  bookingDecided: { types: ['booking_confirmed', 'booking_refused', 'booking_relocated'], recipients: ['requester'] },
  interDepartmentArbitration: { types: ['arbitration_required'], recipients: ['department_head', 'faculty_head'] },
  faultReported: { types: ['maintenance_reported'], recipients: ['room_manager', 'maintenance'] },
  interventionPlannedOrClosed: { types: ['maintenance_planned', 'maintenance_closed'], recipients: ['reporter', 'room_manager'] },
  roomUnavailable: { types: ['booking_affected_by_maintenance'], recipients: ['requester', 'department_head'] },
  escalation1: { types: ['maintenance_escalated'], recipients: ['maintenance'] },
  escalation2OrRecurrent: { types: ['maintenance_escalated', 'maintenance_recurrent'], recipients: ['maintenance', 'faculty_head'] },
} as const;

// ---------------------------------------------------------------------------
// Rule settings (rectorate) & demo clock
// ---------------------------------------------------------------------------
export interface OpeningHoursDefault {
  weekdays: number[];
  open: string;
  close: string;
}

export interface RuleSettings {
  bookingMinNoticeHours: number;
  bookingMaxAdvanceDays: number;
  approvalReminderHours: number;
  examCapacityRatio: number;
  largeRoomMinCapacity: number;
  openingHoursDefault: OpeningHoursDefault;
  maintenanceDeadlineHours: Record<MaintenanceUrgency, number>;
  recurrence: { count: number; windowDays: number };
}

export const ruleSettingsUpdateSchema = z
  .object({
    bookingMinNoticeHours: z.number().int().min(0).max(24 * 30),
    bookingMaxAdvanceDays: z.number().int().min(1).max(730),
    approvalReminderHours: z.number().int().min(1).max(24 * 30),
    examCapacityRatio: z.number().min(0.1).max(1),
    largeRoomMinCapacity: z.number().int().min(1).max(5000),
    openingHoursDefault: z
      .object({ weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7), open: hhmmSchema, close: hhmmSchema })
      .refine((o) => o.close > o.open, { message: 'La fermeture doit suivre l’ouverture', path: ['close'] }),
    maintenanceDeadlineHours: z.object({
      urgent: z.number().int().min(1).max(24 * 60),
      important: z.number().int().min(1).max(24 * 60),
      normal: z.number().int().min(1).max(24 * 60),
    }),
    recurrence: z.object({ count: z.number().int().min(2).max(20), windowDays: z.number().int().min(1).max(365) }),
  })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: 'Aucune modification fournie' });
export type RuleSettingsUpdateInput = z.infer<typeof ruleSettingsUpdateSchema>;

export interface ClockState {
  now: ISODateString;
  realNow: ISODateString;
  offsetSeconds: number;
  enabled: boolean;
}

export const clockAdvanceSchema = z.object({
  hours: z.number().min(0.25).max(24 * 60),
  /** Runs reminders and escalations immediately after advancing (default true). */
  runJobs: z.boolean().default(true),
});
export type ClockAdvanceInput = z.infer<typeof clockAdvanceSchema>;

export interface ClockAdvanceResult extends ClockState {
  jobs: { bookingReminders: number; escalations: number; emailsSent: number } | null;
}

// ---------------------------------------------------------------------------
// University calendar (RG-04)
// ---------------------------------------------------------------------------
export interface CalendarPeriod {
  id: string;
  kind: CalendarPeriodKind;
  label: string;
  startsOn: string;
  endsOn: string;
  academicYear: string | null;
  source: string;
}

export interface Semester {
  id: string;
  code: string;
  label: string;
  academicYear: string;
  startsOn: string;
  endsOn: string;
}

export interface UniversityCalendar {
  timezone: string;
  semesters: Semester[];
  periods: CalendarPeriod[];
}

/** Format of the calendar file of the kit (`database/kit/calendrier-universitaire.json`). */
export const calendarImportSchema = z.object({
  academicYear: z.string().trim().min(4).max(20),
  semesters: z
    .array(z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/), label: z.string().trim().min(2).max(80), startsOn: localDateSchema, endsOn: localDateSchema }))
    .max(10)
    .default([]),
  periods: z
    .array(
      z.object({
        kind: z.enum(CALENDAR_PERIOD_KINDS),
        label: z.string().trim().min(2).max(160),
        startsOn: localDateSchema,
        endsOn: localDateSchema,
      }),
    )
    .max(200),
  /** Replace the periods of this academic year (default) or only add new ones. */
  mode: z.enum(['replace', 'merge']).default('replace'),
});
export type CalendarImportInput = z.infer<typeof calendarImportSchema>;

export const derogationCreateSchema = z.object({
  onDate: localDateSchema,
  /** Specific room; omitted = every room of the faculty. */
  roomId: uuidSchema.optional(),
  facultyId: uuidSchema.optional(),
  reason: z.string().trim().min(3).max(500),
});
export type DerogationCreateInput = z.infer<typeof derogationCreateSchema>;

export interface CalendarDerogation {
  id: string;
  onDate: string;
  facultyId: string | null;
  roomId: string | null;
  roomCode: string | null;
  reason: string;
  grantedBy: string | null;
  createdAt: ISODateString;
}

/** Department timetable grids (normal / Ramadan). */
export const timetableGridUpdateSchema = z.object({
  grid: z.enum(['normal', 'ramadan']),
  slots: z
    .array(z.object({ start: hhmmSchema, end: hhmmSchema }).refine((s) => s.end > s.start, { message: 'Fin après début' }))
    .min(1)
    .max(12),
});

// ---------------------------------------------------------------------------
// Opening hours (RG-05)
// ---------------------------------------------------------------------------
export interface OpeningHoursDay {
  weekday: number;
  open: string | null;
  close: string | null;
}

export interface BuildingOpeningHours {
  buildingId: string;
  /** True when the building follows the rectorate default. */
  usesDefault: boolean;
  days: OpeningHoursDay[];
}

export const openingHoursUpdateSchema = z.object({
  /** Empty array = back to the default hours. */
  days: z
    .array(z.object({ weekday: z.number().int().min(0).max(6), open: hhmmSchema, close: hhmmSchema }).refine((d) => d.close > d.open, { message: 'Fermeture après ouverture' }))
    .max(7)
    .refine((days) => new Set(days.map((d) => d.weekday)).size === days.length, { message: 'Un seul horaire par jour' }),
});
export type OpeningHoursUpdateInput = z.infer<typeof openingHoursUpdateSchema>;

// ---------------------------------------------------------------------------
// Semester assignment (M2 / RG-02 / W1)
// ---------------------------------------------------------------------------
export interface AssignmentSlot {
  id: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  weekday: number;
  start: string;
  end: string;
}

export interface RoomAssignment {
  room: RoomSummary;
  mode: AssignmentMode;
  departmentId: string | null;
  departmentName: string | null;
  note: string | null;
  slots: AssignmentSlot[];
}

export interface AssignmentPlan {
  id: string;
  faculty: { id: string; code: string; name: string };
  semester: Semester;
  status: AssignmentPlanStatus;
  version: number;
  copiedFrom: { planId: string; semesterCode: string } | null;
  publishedAt: ISODateString | null;
  publishedBy: string | null;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  assignments: RoomAssignment[];
  departments: { id: string; code: string; name: string }[];
  /** Rooms of the faculty without an assignment line (kept by the faculty). */
  unassignedRoomCount: number;
  timeline: WorkflowStep[];
  permissions: { canEdit: boolean; canPublish: boolean };
}

export interface AssignmentPlanSummary {
  id: string;
  facultyId: string;
  facultyCode: string;
  semesterId: string;
  semesterCode: string;
  semesterLabel: string;
  status: AssignmentPlanStatus;
  version: number;
  publishedAt: ISODateString | null;
  assignmentCount: number;
}

export const assignmentPlanCreateSchema = z.object({
  semesterId: uuidSchema,
  facultyId: uuidSchema.optional(),
  /** AT-03: copy the assignment of this semester (usually the previous one). */
  copyFromSemesterId: uuidSchema.optional(),
});
export type AssignmentPlanCreateInput = z.infer<typeof assignmentPlanCreateSchema>;

const slotInputSchema = z
  .object({ departmentId: uuidSchema, weekday: z.number().int().min(0).max(6), start: hhmmSchema, end: hhmmSchema })
  .refine((s) => s.end > s.start, { message: 'La fin doit suivre le début', path: ['end'] });

export const roomAssignmentUpdateSchema = z
  .object({
    mode: z.enum(ASSIGNMENT_MODES),
    departmentId: uuidSchema.nullable().optional(),
    slots: z.array(slotInputSchema).max(40).default([]),
    note: z.string().trim().max(500).nullable().optional(),
    /** Reason recorded in the audit log (required after publication). */
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .refine((d) => (d.mode === 'department') === !!d.departmentId, {
    message: 'Un département est requis pour une salle attribuée (et seulement dans ce cas)',
    path: ['departmentId'],
  })
  .refine((d) => d.mode === 'shared' || d.slots.length === 0, { message: 'Créneaux réservés aux salles partagées', path: ['slots'] })
  .refine((d) => d.mode !== 'shared' || d.slots.length > 0, { message: 'Au moins un créneau pour un amphi partagé', path: ['slots'] });
export type RoomAssignmentUpdateInput = z.infer<typeof roomAssignmentUpdateSchema>;

export const assignmentPublishSchema = z.object({ note: z.string().trim().max(500).optional() });

export const assignmentListQuerySchema = z.object({
  semesterId: uuidSchema.optional(),
  facultyId: uuidSchema.optional(),
});

// ---------------------------------------------------------------------------
// Inventory (RG-15 / SA-03)
// ---------------------------------------------------------------------------
export const inventoryNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]+(-[A-Z0-9]+)+$/, { message: 'Numéro d’inventaire R7 MGx attendu (ex. MGX-FSEI-2021-00042)' })
  .max(60);

export interface InventoryMovement {
  id: string;
  fromRoom: { id: string; code: string } | null;
  toRoom: { id: string; code: string };
  movedAt: ISODateString;
  movedBy: string | null;
  reason: string;
}

export interface InventoryAsset {
  id: string;
  inventoryNumber: string;
  designation: string;
  category: string;
  condition: AssetCondition;
  entryDate: string;
  unitValue: number | null;
  notes: string | null;
  room: { id: string; code: string; name: string; buildingId: string; buildingCode: string };
  movementCount: number;
  lastMovedAt: ISODateString | null;
  updatedAt: ISODateString;
  history?: InventoryMovement[];
  canManage?: boolean;
}

export const inventoryListQuerySchema = paginationQuerySchema.extend({
  roomId: uuidSchema.optional(),
  buildingId: uuidSchema.optional(),
  condition: z.enum(ASSET_CONDITIONS).optional(),
  q: z.string().trim().max(100).optional(),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});
export type InventoryListQuery = z.infer<typeof inventoryListQuerySchema>;

export const inventoryCreateSchema = z.object({
  inventoryNumber: inventoryNumberSchema,
  designation: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(60).default('mobilier'),
  condition: z.enum(ASSET_CONDITIONS).default('good'),
  entryDate: localDateSchema,
  roomId: uuidSchema,
  unitValue: z.number().min(0).max(100_000_000).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export type InventoryCreateInput = z.infer<typeof inventoryCreateSchema>;

export const inventoryUpdateSchema = z
  .object({
    designation: z.string().trim().min(2).max(160),
    category: z.string().trim().min(2).max(60),
    condition: z.enum(ASSET_CONDITIONS),
    unitValue: z.number().min(0).max(100_000_000).nullable(),
    notes: z.string().trim().max(1000).nullable(),
    reason: z.string().trim().min(3).max(500),
  })
  .partial()
  .refine((d) => Object.keys(d).some((k) => k !== 'reason'), { message: 'Aucune modification fournie' });
export type InventoryUpdateInput = z.infer<typeof inventoryUpdateSchema>;

export const inventoryMoveSchema = z.object({
  toRoomId: uuidSchema,
  reason: z.string().trim().min(3).max(500),
});
export type InventoryMoveInput = z.infer<typeof inventoryMoveSchema>;

// ---------------------------------------------------------------------------
// Occupancy (RG-11 / CA-04 / D-04 / TB-01..04)
// ---------------------------------------------------------------------------
export interface OccupancyFigures {
  /** Open hours of the period (opening hours × open days − holidays/vacations − maintenance blocks). */
  availableHours: number;
  /** Confirmed bookings. */
  reservedHours: number;
  /** RG-11: R2 sessions with an opened call + non-EDT bookings declared used. */
  usedHours: number;
  /** Reserved hours whose use is still unknown (non-EDT, not declared). */
  unknownHours: number;
  reservedRate: number;
  actualRate: number;
  bookingCount: number;
}

export interface RoomOccupancy extends OccupancyFigures {
  roomId: string;
  roomCode: string;
  roomName: string;
  roomType: RoomType;
  buildingCode: string;
  facultyCode: string | null;
  departmentId: string | null;
  departmentName: string | null;
  underused: boolean;
}

export interface OccupancyResult {
  from: ISODateString;
  to: ISODateString;
  definition: string;
  totals: OccupancyFigures;
  rooms: RoomOccupancy[];
  /** Busiest local hours (reserved hours per hour of day). */
  peakHours: { hour: number; reservedHours: number }[];
  underusedThreshold: number;
}

export const occupancyQuerySchema = z
  .object({
    from: isoDateTimeSchema,
    to: isoDateTimeSchema,
    roomId: uuidSchema.optional(),
    buildingId: uuidSchema.optional(),
    departmentId: uuidSchema.optional(),
    facultyId: uuidSchema.optional(),
  })
  .refine((d) => new Date(d.to).getTime() > new Date(d.from).getTime(), { message: 'La fin doit suivre le début', path: ['to'] })
  .refine((d) => new Date(d.to).getTime() - new Date(d.from).getTime() <= 190 * 24 * 3600 * 1000, {
    message: 'Fenêtre maximale de 190 jours',
    path: ['to'],
  });
export type OccupancyQuery = z.infer<typeof occupancyQuerySchema>;

// ---------------------------------------------------------------------------
// External API (M6)
// ---------------------------------------------------------------------------
export const externalRoomsQuerySchema = z
  .object({
    departmentId: uuidSchema.optional(),
    departmentCode: z.string().trim().min(1).max(30).optional(),
    /** Every room of a faculty (assigned, shared or kept by the faculty). */
    facultyId: uuidSchema.optional(),
    /** Central rooms of the rectorate (R6). */
    central: booleanFromQuery.optional(),
    semesterCode: z.string().trim().min(2).max(30).optional(),
  })
  .refine((d) => [d.departmentId ?? d.departmentCode, d.facultyId, d.central].filter(Boolean).length === 1, {
    message: 'Indiquer exactement une entité : departmentId/departmentCode, facultyId ou central=true',
  });
export type ExternalRoomsQuery = z.infer<typeof externalRoomsQuerySchema>;

export interface AccessibleRoom extends RoomSummary {
  equipment: string[];
  owner: 'faculty' | 'rectorate';
  facultyCode: string | null;
  /** department = whole room, shared = only the listed weekly slots, faculty = kept by the faculty. */
  mode: AssignmentMode | 'central';
  slots: { weekday: number; start: string; end: string; departmentCode: string }[];
}

export interface AccessibleRoomsResult {
  semester: Semester;
  entity: { kind: 'department' | 'faculty' | 'central'; id: string | null; code: string | null; name: string };
  planStatus: AssignmentPlanStatus | null;
  rooms: AccessibleRoom[];
}

export const externalCancelSchema = z.object({ reason: z.string().trim().min(3).max(500).optional() });

/** RG-11: R2 call-open events (one per session). */
export const r2CallEventsSchema = z.object({
  events: z
    .array(
      z
        .object({ externalRef: z.string().trim().min(1).max(160).optional(), bookingId: uuidSchema.optional(), openedAt: isoDateTimeSchema })
        .refine((e) => !!e.externalRef !== !!e.bookingId, { message: 'externalRef ou bookingId (exactement un)' }),
    )
    .min(1)
    .max(500),
});
export type R2CallEventsInput = z.infer<typeof r2CallEventsSchema>;

export interface R2CallEventsResult {
  recorded: number;
  duplicates: number;
  unknown: { externalRef: string | null; bookingId: string | null; reason: string }[];
}

// ---------------------------------------------------------------------------
// Dashboards (M9)
// ---------------------------------------------------------------------------
export interface DashboardTicketRow {
  id: string;
  ticketNumber: string;
  title: string;
  urgency: MaintenanceUrgency;
  status: MaintenanceStatus;
  roomCode: string;
  dueAt: ISODateString;
  overdue: boolean;
  escalationLevel: number;
  isRecurrent: boolean;
  cost: number;
}

export interface MaintenanceStats {
  open: number;
  overdue: number;
  recurrent: number;
  byUrgency: Record<MaintenanceUrgency, number>;
  byStatus: Partial<Record<MaintenanceStatus, number>>;
  totalCost: number;
}

export interface DepartmentDashboard {
  kind: 'department';
  period: { from: ISODateString; to: ISODateString };
  department: { id: string; code: string; name: string };
  occupancy: OccupancyResult;
  pendingValidations: { id: string; title: string; roomCode: string; startsAt: ISODateString; requester: string; waitingHours: number }[];
}

export interface MaintenanceDashboard {
  kind: 'maintenance';
  scope: { facultyId: string | null; label: string };
  stats: MaintenanceStats;
  /** Overdue tickets first, then by urgency and deadline. */
  queue: DashboardTicketRow[];
  costByRoom: { roomId: string; roomCode: string; tickets: number; cost: number }[];
}

export interface FacultyDashboard {
  kind: 'faculty';
  period: { from: ISODateString; to: ISODateString };
  faculty: { id: string; code: string; name: string };
  occupancy: OccupancyResult;
  byDepartment: ({ departmentId: string | null; departmentName: string } & OccupancyFigures)[];
  maintenance: MaintenanceStats;
  property: { rooms: number; available: number; maintenance: number; inactive: number; assets: number; assetsByCondition: Partial<Record<AssetCondition, number>> };
}

export interface RectorateDashboard {
  kind: 'rectorate';
  period: { from: ISODateString; to: ISODateString };
  faculties: ({
    facultyId: string;
    code: string;
    name: string;
    rooms: number;
    maintenance: MaintenanceStats;
  } & OccupancyFigures)[];
  central: { rooms: number; maintenance: MaintenanceStats } & OccupancyFigures;
  totals: { rooms: number; maintenance: MaintenanceStats } & OccupancyFigures;
}

export const dashboardQuerySchema = z.object({
  from: isoDateTimeSchema.optional(),
  to: isoDateTimeSchema.optional(),
  facultyId: uuidSchema.optional(),
  departmentId: uuidSchema.optional(),
});
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

// ---------------------------------------------------------------------------
// Exports (M8)
// ---------------------------------------------------------------------------
export const exportFormatSchema = z.enum(['pdf', 'csv']);
export type ExportFormat = z.infer<typeof exportFormatSchema>;

export const weeklyPlanQuerySchema = z.object({ week: localDateSchema.optional() });
export const inventoryExportQuerySchema = z
  .object({ format: exportFormatSchema.default('pdf'), roomId: uuidSchema.optional(), buildingId: uuidSchema.optional() })
  .refine((d) => !!d.roomId !== !!d.buildingId, { message: 'Indiquer roomId ou buildingId' });
export const monthlyReportExportQuerySchema = z.object({
  format: exportFormatSchema.default('pdf'),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Mois AAAA-MM attendu' }),
  buildingId: uuidSchema.optional(),
  facultyId: uuidSchema.optional(),
});
export const assignmentExportQuerySchema = z.object({ format: exportFormatSchema.default('pdf') });

// ---------------------------------------------------------------------------
// Helpers shared by API and UI
// ---------------------------------------------------------------------------
export const minutesToHhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const hhmmToMinutes = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};

export const WEEKDAY_LABELS_FR = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'] as const;

/** French labels of the V2 rules, used in error messages (« le message nomme la règle »). */
export const RULE_LABELS: Record<string, string> = {
  'RG-02': 'attribution par semestre',
  'RG-04': 'calendrier universitaire',
  'RG-05': 'horaires d’ouverture',
  'RG-06': 'conflits bloquants',
  'RG-07': 'capacités',
  'RG-08': 'priorités',
  'RG-09': 'qui réserve',
  'RG-10': 'délais de réservation',
  'RG-14': 'indisponibilité',
};

export type { BookingType, UserRole };
