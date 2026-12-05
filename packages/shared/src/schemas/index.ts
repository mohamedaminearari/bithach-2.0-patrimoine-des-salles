import { z } from 'zod';
import {
  ARBITRATION_DECISIONS,
  BOOKING_STATUSES,
  BOOKING_TYPES,
  EQUIPMENT_CODES,
  EXCHANGE_STATUSES,
  MAINTENANCE_CATEGORIES,
  MAINTENANCE_STATUSES,
  MAINTENANCE_URGENCIES,
  LEGACY_URGENCY_MAP,
  ROOM_STATUSES,
  ROOM_TYPES,
  SESSION_KINDS,
  USER_ROLES,
} from '../constants';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------
export const uuidSchema = z.uuid({ message: 'Identifiant invalide' });

/** ISO-8601 date-time with timezone offset (Z or ±hh:mm). */
export const isoDateTimeSchema = z.iso.datetime({ offset: true, message: 'Date/heure ISO-8601 attendue' });

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

/** Accepts `a,b,c` or repeated query parameters and validates each value against an enum. */
export const csvEnum = <const T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) =>
      (Array.isArray(v) ? v : v.split(','))
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(values)));

export const booleanFromQuery = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const endsAfterStarts = (d: { startsAt: string; endsAt: string }) =>
  new Date(d.endsAt).getTime() > new Date(d.startsAt).getTime();
const endsAfterStartsMessage = { message: 'La fin doit être postérieure au début', path: ['endsAt'] };

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email({ message: 'Adresse e-mail invalide' }),
  password: z.string().min(1, { message: 'Mot de passe requis' }).max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const passwordSchema = z
  .string()
  .min(10, { message: 'Au moins 10 caractères' })
  .max(128)
  .regex(/[a-z]/, { message: 'Au moins une minuscule' })
  .regex(/[A-Z]/, { message: 'Au moins une majuscule' })
  .regex(/[0-9]/, { message: 'Au moins un chiffre' });

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email({ message: 'Adresse e-mail invalide' }),
  password: passwordSchema,
  firstName: trimmed(1, 80),
  lastName: trimmed(1, 80),
  departmentId: uuidSchema.optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------
export const roomEquipmentInputSchema = z.object({
  code: z.enum(EQUIPMENT_CODES),
  quantity: z.number().int().min(1).max(500).default(1),
});

const roomBaseSchema = z.object({
  buildingId: uuidSchema,
  departmentId: uuidSchema.nullable().optional(),
  responsibleUserId: uuidSchema.nullable().optional(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .regex(/^[A-Za-z0-9._-]+$/, { message: 'Lettres, chiffres, point, tiret ou underscore uniquement' }),
  name: trimmed(2, 120),
  type: z.enum(ROOM_TYPES),
  floor: z.number().int().min(-3).max(60),
  capacity: z.number().int().min(1).max(5000),
  maxCapacity: z.number().int().min(1).max(5000),
  /** RG-07: explicit exam capacity; null/omitted = configured share of the nominal capacity. */
  examCapacity: z.number().int().min(1).max(5000).nullable().optional(),
  status: z.enum(ROOM_STATUSES),
  description: z.string().trim().max(2000).nullable().optional(),
  areaM2: z.number().positive().max(100000).nullable().optional(),
});

export const roomCreateSchema = roomBaseSchema
  .extend({
    status: z.enum(ROOM_STATUSES).default('available'),
    equipment: z.array(roomEquipmentInputSchema).max(20).default([]),
  })
  .refine((r) => r.maxCapacity >= r.capacity, {
    message: 'La capacité maximale doit être supérieure ou égale à la capacité',
    path: ['maxCapacity'],
  })
  .refine((r) => r.examCapacity == null || r.examCapacity <= r.maxCapacity, {
    message: 'La capacité en examen ne peut pas dépasser la capacité maximale',
    path: ['examCapacity'],
  });
export type RoomCreateInput = z.infer<typeof roomCreateSchema>;

export const roomUpdateSchema = roomBaseSchema
  .partial()
  .refine((r) => r.capacity === undefined || r.maxCapacity === undefined || r.maxCapacity >= r.capacity, {
    message: 'La capacité maximale doit être supérieure ou égale à la capacité',
    path: ['maxCapacity'],
  })
  .refine((r) => Object.keys(r).length > 0, { message: 'Aucune modification fournie' });
export type RoomUpdateInput = z.infer<typeof roomUpdateSchema>;

export const roomEquipmentUpdateSchema = z.object({
  equipment: z.array(roomEquipmentInputSchema).max(20),
});
export type RoomEquipmentUpdateInput = z.infer<typeof roomEquipmentUpdateSchema>;

export const roomSearchQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  buildingId: uuidSchema.optional(),
  departmentId: uuidSchema.optional(),
  type: csvEnum(ROOM_TYPES).optional(),
  status: csvEnum(ROOM_STATUSES).optional(),
  minCapacity: z.coerce.number().int().min(1).max(5000).optional(),
  /** SA-04: minimum exam capacity (RG-07). */
  minExamCapacity: z.coerce.number().int().min(1).max(5000).optional(),
  equipment: csvEnum(EQUIPMENT_CODES).optional(),
  /** Rooms assigned to this department today (semester assignment). */
  assignedDepartmentId: uuidSchema.optional(),
  availableFrom: isoDateTimeSchema.optional(),
  availableTo: isoDateTimeSchema.optional(),
  onlyAvailable: booleanFromQuery.optional(),
  sort: z.enum(['code', 'name', 'capacity', 'building', 'type']).default('code'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type RoomSearchQuery = z.infer<typeof roomSearchQuerySchema>;

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------
const bookingFieldsSchema = z.object({
  roomId: uuidSchema,
  title: trimmed(3, 160),
  reason: z.string().trim().max(2000).default(''),
  bookingType: z.enum(BOOKING_TYPES),
  headcount: z.coerce.number().int().min(1).max(5000),
  startsAt: isoDateTimeSchema,
  endsAt: isoDateTimeSchema,
  requiredEquipment: z.array(z.enum(EQUIPMENT_CODES)).max(10).default([]),
  /** RG-06: CM (amphi ou grande salle), TD, TP (salle de TP ou labo), visio (salle équipée). */
  sessionKind: z.enum(SESSION_KINDS).optional(),
});

export const bookingCreateSchema = bookingFieldsSchema.refine(endsAfterStarts, endsAfterStartsMessage);
export type BookingCreateInput = z.infer<typeof bookingCreateSchema>;

export const externalBookingCreateSchema = bookingFieldsSchema
  .extend({
    /** Idempotency key of the client (the `Idempotency-Key` header is accepted too). */
    externalRef: trimmed(1, 120).optional(),
    /** EDT (R2): department on whose behalf the session is booked (RG-02). */
    departmentId: uuidSchema.optional(),
    departmentCode: z.string().trim().min(1).max(30).optional(),
  })
  .refine(endsAfterStarts, endsAfterStartsMessage);
export type ExternalBookingCreateInput = z.infer<typeof externalBookingCreateSchema>;

export const bookingListQuerySchema = paginationQuerySchema.extend({
  status: csvEnum(BOOKING_STATUSES).optional(),
  bookingType: csvEnum(BOOKING_TYPES).optional(),
  roomId: uuidSchema.optional(),
  buildingId: uuidSchema.optional(),
  from: isoDateTimeSchema.optional(),
  to: isoDateTimeSchema.optional(),
  q: z.string().trim().max(100).optional(),
  flagged: booleanFromQuery.optional(),
  /** `manage` = only the bookings the user validates (RG-03 scope), without their own. */
  scope: z.enum(['all', 'manage']).optional(),
  sort: z.enum(['startsAt', 'createdAt', 'priority']).default('startsAt'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type BookingListQuery = z.infer<typeof bookingListQuerySchema>;

/** RG-11: the holder declares after the start whether the room was actually used. */
export const bookingUsageSchema = z.object({ used: z.boolean() });
export type BookingUsageInput = z.infer<typeof bookingUsageSchema>;

export const bookingCancelSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export const bookingApproveSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export const bookingRefuseSchema = z.object({
  note: trimmed(3, 500),
});
export const bookingArbitrateSchema = z.object({
  decision: z.enum(ARBITRATION_DECISIONS),
  note: trimmed(3, 1000),
  /** When favouring the incoming request, try to move displaced bookings to an equivalent free room. */
  relocateDisplaced: z.boolean().default(true),
});
export type BookingArbitrateInput = z.infer<typeof bookingArbitrateSchema>;

export const bookingRelocateSchema = z.object({
  roomId: uuidSchema,
  note: z.string().trim().max(500).optional(),
});

export const alternativesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(10).default(5),
});

/** Ad-hoc alternatives search before a booking exists (used by the booking form on conflict). */
export const alternativesSearchSchema = z
  .object({
    roomId: uuidSchema.optional(),
    startsAt: isoDateTimeSchema,
    endsAt: isoDateTimeSchema,
    headcount: z.coerce.number().int().min(1).max(5000),
    requiredEquipment: csvEnum(EQUIPMENT_CODES).optional(),
    limit: z.coerce.number().int().min(1).max(10).default(5),
  })
  .refine(endsAfterStarts, endsAfterStartsMessage);

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------
export const calendarQuerySchema = z
  .object({
    from: isoDateTimeSchema,
    to: isoDateTimeSchema,
    buildingId: uuidSchema.optional(),
    roomId: uuidSchema.optional(),
    departmentId: uuidSchema.optional(),
    roomType: csvEnum(ROOM_TYPES).optional(),
    bookingType: csvEnum(BOOKING_TYPES).optional(),
    status: csvEnum(BOOKING_STATUSES).optional(),
    includeMaintenance: booleanFromQuery.default(true),
  })
  .refine((d) => new Date(d.to).getTime() > new Date(d.from).getTime(), {
    message: 'La fin doit être postérieure au début',
    path: ['to'],
  })
  .refine((d) => new Date(d.to).getTime() - new Date(d.from).getTime() <= 62 * 24 * 3600 * 1000, {
    message: 'Fenêtre maximale de 62 jours',
    path: ['to'],
  });
export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------
/** RG-12 urgency; pre-V2 values (low/medium/high/critical) are still accepted and mapped. */
export const urgencySchema = z.preprocess(
  (v) => (typeof v === 'string' && v in LEGACY_URGENCY_MAP ? LEGACY_URGENCY_MAP[v as keyof typeof LEGACY_URGENCY_MAP] : v),
  z.enum(MAINTENANCE_URGENCIES),
);

export const maintenanceTicketCreateSchema = z.object({
  roomId: uuidSchema,
  title: trimmed(3, 160),
  description: trimmed(5, 4000),
  urgency: urgencySchema.default('normal'),
  category: z.enum(MAINTENANCE_CATEGORIES).default('other'),
  equipmentCode: z.enum(EQUIPMENT_CODES).optional(),
  /** MA-01: inventory asset concerned (must be located in the room). */
  inventoryAssetId: uuidSchema.optional(),
});
export type MaintenanceTicketCreateInput = z.infer<typeof maintenanceTicketCreateSchema>;

export const maintenanceTicketUpdateSchema = z
  .object({
    title: trimmed(3, 160),
    description: trimmed(5, 4000),
    urgency: urgencySchema,
    category: z.enum(MAINTENANCE_CATEGORIES),
    status: z.enum(['qualified', 'cancelled', 'in_progress'] as const),
    /** MA-02: blocking intervention (the room becomes unavailable when planned). */
    isBlocking: z.boolean(),
    /** MA-07: final cost of the intervention. */
    finalCost: z.number().min(0).max(100_000_000).nullable(),
    assignedToId: uuidSchema.nullable(),
    providerName: z.string().trim().max(160).nullable(),
    providerContact: z.string().trim().max(160).nullable(),
    quoteAmount: z.number().min(0).max(100_000_000).nullable(),
    quoteReference: z.string().trim().max(80).nullable(),
    quoteApproved: z.boolean().nullable(),
    progressPercent: z.number().int().min(0).max(100),
    progressNote: z.string().trim().max(1000),
    cancellationReason: z.string().trim().max(500),
    comment: z.string().trim().min(1).max(2000),
  })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: 'Aucune modification fournie' });
export type MaintenanceTicketUpdateInput = z.infer<typeof maintenanceTicketUpdateSchema>;

export const maintenancePlanSchema = z
  .object({
    scheduledStart: isoDateTimeSchema,
    scheduledEnd: isoDateTimeSchema,
    providerName: z.string().trim().max(160).optional(),
    technicianName: z.string().trim().max(160).optional(),
    notes: z.string().trim().max(2000).optional(),
    blockRoom: z.boolean().default(true),
    assignedToId: uuidSchema.optional(),
  })
  .refine((d) => new Date(d.scheduledEnd).getTime() > new Date(d.scheduledStart).getTime(), {
    message: 'La fin doit être postérieure au début',
    path: ['scheduledEnd'],
  });
export type MaintenancePlanInput = z.infer<typeof maintenancePlanSchema>;

export const maintenanceStartSchema = z.object({ note: z.string().trim().max(1000).optional() });
export const maintenanceCompleteSchema = z.object({
  resolutionNotes: trimmed(3, 4000),
});
export const maintenanceAcceptSchema = z.object({
  note: z.string().trim().max(1000).optional(),
  /** MA-07: final cost of the intervention (added to the room's cumulative cost). */
  finalCost: z.number().min(0).max(100_000_000).nullable().optional(),
});

export const maintenanceListQuerySchema = paginationQuerySchema.extend({
  status: csvEnum(MAINTENANCE_STATUSES).optional(),
  urgency: csvEnum(MAINTENANCE_URGENCIES).optional(),
  overdue: booleanFromQuery.optional(),
  recurrent: booleanFromQuery.optional(),
  roomId: uuidSchema.optional(),
  buildingId: uuidSchema.optional(),
  mine: booleanFromQuery.optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(['createdAt', 'urgency', 'status', 'updatedAt', 'dueAt']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type MaintenanceListQuery = z.infer<typeof maintenanceListQuerySchema>;

// ---------------------------------------------------------------------------
// Availability API
// ---------------------------------------------------------------------------
export const availabilityQuerySchema = z
  .object({
    startsAt: isoDateTimeSchema,
    endsAt: isoDateTimeSchema,
    roomId: uuidSchema.optional(),
    buildingId: uuidSchema.optional(),
    type: csvEnum(ROOM_TYPES).optional(),
    minCapacity: z.coerce.number().int().min(1).max(5000).optional(),
    equipment: csvEnum(EQUIPMENT_CODES).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine(endsAfterStarts, endsAfterStartsMessage);
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export const availabilityCheckSchema = z
  .object({
    roomIds: z.array(uuidSchema).min(1).max(50),
    slots: z
      .array(
        z
          .object({ startsAt: isoDateTimeSchema, endsAt: isoDateTimeSchema })
          .refine(endsAfterStarts, endsAfterStartsMessage),
      )
      .min(1)
      .max(50),
  })
  .refine((d) => d.roomIds.length * d.slots.length <= 500, {
    message: 'Au plus 500 combinaisons salle × créneau par requête',
    path: ['slots'],
  });
export type AvailabilityCheckInput = z.infer<typeof availabilityCheckSchema>;

// ---------------------------------------------------------------------------
// Booking series (R2 → R13 → N1)
// ---------------------------------------------------------------------------
/** Calendar date `YYYY-MM-DD` (interpreted in the institution's timezone). */
export const localDateSchema = z.iso.date({ message: 'Date AAAA-MM-JJ attendue' });

export const bookingSeriesCreateSchema = z
  .object({
    /** Client-side identifier of the series (idempotency key, unique per API client). */
    seriesRef: trimmed(1, 100).regex(/^[A-Za-z0-9._:/-]+$/, { message: 'Caractères autorisés : lettres, chiffres, . _ : / -' }),
    /**
     * W4: department on whose behalf R2 books (RG-02: only rooms / shared slots assigned to it).
     * Required for timetable (EDT) clients; `departmentCode` may be sent instead of the id.
     */
    departmentId: uuidSchema.optional(),
    departmentCode: z.string().trim().min(1).max(30).optional(),
    /** Semester code (e.g. `2026-2027-S2`); defaults to the semester containing the first occurrence. */
    semesterCode: z.string().trim().min(2).max(30).optional(),
    /** RG-06 usage (CM/TD/TP/visio). */
    sessionKind: z.enum(SESSION_KINDS).optional(),
    /** Course metadata kept for R2 (code, label, group…). */
    course: z
      .object({
        code: z.string().trim().max(40).optional(),
        label: z.string().trim().max(160).optional(),
        group: z.string().trim().max(60).optional(),
      })
      .default({}),
    roomId: uuidSchema,
    title: trimmed(3, 160),
    reason: z.string().trim().max(2000).default(''),
    bookingType: z.enum(BOOKING_TYPES),
    headcount: z.coerce.number().int().min(1).max(5000),
    requiredEquipment: z.array(z.enum(EQUIPMENT_CODES)).max(10).default([]),
    /** First occurrence; following ones keep the same local wall-clock time every `intervalWeeks` weeks. */
    firstStartsAt: isoDateTimeSchema,
    firstEndsAt: isoDateTimeSchema,
    /** Last possible date (inclusive, local calendar date). Defaults to the end of the semester. */
    until: localDateSchema.optional(),
    intervalWeeks: z.coerce.number().int().min(1).max(4).default(1),
    /** Local dates to skip (public holidays, exam weeks, breaks…). */
    excludeDates: z.array(localDateSchema).max(60).default([]),
  })
  .refine((d) => new Date(d.firstEndsAt).getTime() > new Date(d.firstStartsAt).getTime(), {
    message: 'La fin doit être postérieure au début',
    path: ['firstEndsAt'],
  });
// `until` before the first occurrence's local date is rejected by the service (it depends on APP_TIMEZONE).
export type BookingSeriesCreateInput = z.infer<typeof bookingSeriesCreateSchema>;

export const bookingSeriesListQuerySchema = paginationQuerySchema.extend({
  seriesRef: z.string().trim().max(100).optional(),
  /** Only series with at least one upcoming unresolved occurrence (N1 work queue). */
  hasUnresolved: booleanFromQuery.optional(),
});
export type BookingSeriesListQuery = z.infer<typeof bookingSeriesListQuerySchema>;

export const seriesOccurrenceParamsSchema = z.object({
  id: uuidSchema,
  index: z.coerce.number().int().min(1).max(1000),
});
export type SeriesOccurrenceParams = z.infer<typeof seriesOccurrenceParamsSchema>;

export const seriesConflictsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(10).default(5),
});

/** N1 resolution: another room, another slot, or both. Omitted times keep the planned slot. */
export const seriesOccurrenceResolveSchema = z
  .object({
    roomId: uuidSchema,
    startsAt: isoDateTimeSchema.optional(),
    endsAt: isoDateTimeSchema.optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((d) => (d.startsAt === undefined) === (d.endsAt === undefined), {
    message: 'startsAt et endsAt doivent être fournis ensemble',
    path: ['endsAt'],
  })
  .refine((d) => !d.startsAt || !d.endsAt || new Date(d.endsAt).getTime() > new Date(d.startsAt).getTime(), endsAfterStartsMessage);
export type SeriesOccurrenceResolveInput = z.infer<typeof seriesOccurrenceResolveSchema>;

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------
export const userRoleUpdateSchema = z.object({
  role: z.enum(USER_ROLES),
  departmentId: uuidSchema.nullable().optional(),
  facultyId: uuidSchema.nullable().optional(),
  buildingIds: z.array(uuidSchema).max(50).optional(),
  isActive: z.boolean().optional(),
});
export type UserRoleUpdateInput = z.infer<typeof userRoleUpdateSchema>;

export const adminUserListQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  role: csvEnum(USER_ROLES).optional(),
});

export const priorityRuleInputSchema = z.object({
  bookingType: z.enum(BOOKING_TYPES),
  priority: z.number().int().min(1).max(99),
  /** RG-08: rank during exam periods (defaults to `priority`). */
  examPeriodPriority: z.number().int().min(1).max(99).optional(),
  label: trimmed(2, 80),
  description: z.string().trim().max(500).nullable().optional(),
  requiresApproval: z.boolean(),
  canTriggerArbitration: z.boolean(),
  allowedRoles: z.array(z.enum(USER_ROLES)).min(1),
  maxDurationMinutes: z.number().int().min(15).max(24 * 60),
  minNoticeMinutes: z.number().int().min(0).max(60 * 24 * 60),
});
export const priorityRulesUpdateSchema = z.object({
  rules: z
    .array(priorityRuleInputSchema)
    .length(BOOKING_TYPES.length, { message: 'Une règle par type de réservation est requise' })
    .refine((rules) => new Set(rules.map((r) => r.bookingType)).size === rules.length, {
      message: 'Chaque type de réservation doit apparaître une seule fois',
    }),
});
export type PriorityRulesUpdateInput = z.infer<typeof priorityRulesUpdateSchema>;

export const auditLogQuerySchema = paginationQuerySchema.extend({
  entityType: z.string().trim().max(50).optional(),
  action: z.string().trim().max(80).optional(),
  actorId: uuidSchema.optional(),
});

export const occupancyReportQuerySchema = z
  .object({
    from: isoDateTimeSchema,
    to: isoDateTimeSchema,
    buildingId: uuidSchema.optional(),
  })
  .refine((d) => new Date(d.to).getTime() > new Date(d.from).getTime(), {
    message: 'La fin doit être postérieure au début',
    path: ['to'],
  });

export const notificationListQuerySchema = paginationQuerySchema.extend({
  unread: booleanFromQuery.optional(),
});

// ---------------------------------------------------------------------------
// Department ↔ faculty exchanges
// ---------------------------------------------------------------------------
export const exchangeCreateSchema = z
  .object({
    hasIssue: z.boolean(),
    description: trimmed(1, 2000).optional(),
  })
  .refine((d) => !d.hasIssue || (d.description !== undefined && d.description.length > 0), {
    message: 'La description est requise lorsqu’un point est signalé',
    path: ['description'],
  });
export type ExchangeCreateInput = z.infer<typeof exchangeCreateSchema>;

export const exchangeListQuerySchema = paginationQuerySchema.extend({
  status: z.enum(EXCHANGE_STATUSES).optional(),
  q: z.string().trim().max(120).optional(),
});
export type ExchangeListQuery = z.infer<typeof exchangeListQuerySchema>;

export const exchangeResponseSchema = z.object({
  response: trimmed(1, 4000),
});
export type ExchangeResponseInput = z.infer<typeof exchangeResponseSchema>;
