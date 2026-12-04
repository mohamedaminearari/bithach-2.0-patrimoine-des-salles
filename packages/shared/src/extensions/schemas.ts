import { z } from 'zod';
import { BOOKING_TYPES, EQUIPMENT_CODES, MAINTENANCE_CATEGORIES, RISK_LEVELS, SESSION_KINDS } from '../constants';
import { isoDateTimeSchema, localDateSchema, urgencySchema, uuidSchema } from '../schemas';
import {
  CONDITION_RATINGS,
  CONTRACT_FREQUENCIES,
  CONTRACT_STATES,
  CONTRACT_STATUSES,
  EXPENSE_KINDS,
  PREVENTIVE_TASK_STATES,
  PROPERTY_DOCUMENT_KINDS,
} from './constants';

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
/** Optional free text: empty strings become null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'Heure HH:MM attendue' });
const money = z.coerce.number().min(0).max(1_000_000_000);
const csvList = <const T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)));

// ---------------------------------------------------------------------------
// M6 — Semester series
// ---------------------------------------------------------------------------
export const semesterSeriesSchema = z
  .object({
    roomId: uuidSchema,
    title: trimmed(3, 160),
    reason: z.string().trim().max(2000).default(''),
    bookingType: z.enum(BOOKING_TYPES),
    headcount: z.coerce.number().int().min(1).max(5000),
    requiredEquipment: z.array(z.enum(EQUIPMENT_CODES)).max(10).default([]),
    /** Semester start and end (local calendar dates, inclusive). */
    startsOn: localDateSchema,
    endsOn: localDateSchema,
    /** Weekdays (0 = Sunday … 6 = Saturday). */
    weekdays: z.array(z.coerce.number().int().min(0).max(6)).min(1, { message: 'Choisissez au moins un jour' }).max(7),
    startTime: timeOfDay,
    endTime: timeOfDay,
    /** Holidays, exam weeks, breaks… (university holidays and vacations are skipped automatically, RG-04). */
    excludeDates: z.array(localDateSchema).max(200).default([]),
    /** RG-06: usage of the sessions (CM/TD/TP/visio). */
    sessionKind: z.enum(SESSION_KINDS).optional(),
  })
  .refine((d) => d.endTime > d.startTime, { message: 'La fin doit être postérieure au début', path: ['endTime'] })
  .refine((d) => d.endsOn >= d.startsOn, { message: 'La fin du semestre doit suivre son début', path: ['endsOn'] })
  .refine((d) => new Date(d.endsOn).getTime() - new Date(d.startsOn).getTime() <= 366 * 24 * 3600 * 1000, {
    message: 'Une série couvre au plus un an',
    path: ['endsOn'],
  });
export type SemesterSeriesInput = z.infer<typeof semesterSeriesSchema>;

export const semesterSeriesListQuerySchema = z.object({
  /** `mine` (default) or `manage`: series of rooms within the manager's scope. */
  scope: z.enum(['mine', 'manage']).default('mine'),
  includeCancelled: z.union([z.boolean(), z.enum(['true', 'false'])]).transform((v) => v === true || v === 'true').default(false),
});
export type SemesterSeriesListQuery = z.infer<typeof semesterSeriesListQuerySchema>;

export const seriesApproveSchema = z.object({ note: z.string().trim().max(500).optional() });
export const seriesRefuseSchema = z.object({ note: trimmed(3, 500) });
export const seriesCancelSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  /** Only occurrences on or after this local date are cancelled (default: every upcoming one). */
  fromDate: localDateSchema.optional(),
});
export type SeriesCancelInput = z.infer<typeof seriesCancelSchema>;
export const seriesRelocateSchema = z.object({
  roomId: uuidSchema,
  fromDate: localDateSchema.optional(),
  note: z.string().trim().max(500).optional(),
});
export type SeriesRelocateInput = z.infer<typeof seriesRelocateSchema>;

/** Books again an occurrence that has no active booking, optionally in another room or slot. */
export const occurrenceRebookSchema = z
  .object({
    roomId: uuidSchema.optional(),
    startsAt: isoDateTimeSchema.optional(),
    endsAt: isoDateTimeSchema.optional(),
  })
  .refine((d) => !d.startsAt === !d.endsAt, { message: 'Début et fin vont ensemble', path: ['endsAt'] })
  .refine((d) => !d.startsAt || !d.endsAt || new Date(d.endsAt) > new Date(d.startsAt), {
    message: 'La fin doit être postérieure au début',
    path: ['endsAt'],
  });
export type OccurrenceRebookInput = z.infer<typeof occurrenceRebookSchema>;

// ---------------------------------------------------------------------------
// M6 — QR check-in
// ---------------------------------------------------------------------------
export const checkinTokenSchema = z.object({ token: z.string().trim().min(20).max(200) });
export const qrRevokeSchema = z.object({ reason: z.string().trim().max(300).optional() });
export const manualCheckinSchema = z.object({ note: z.string().trim().max(300).optional() });

// ---------------------------------------------------------------------------
// M7 — Monthly occupancy
// ---------------------------------------------------------------------------
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Mois AAAA-MM attendu' });
export const monthlyOccupancyQuerySchema = z.object({
  month: monthSchema,
  buildingId: uuidSchema.optional(),
  campusId: uuidSchema.optional(),
});
export type MonthlyOccupancyQuery = z.infer<typeof monthlyOccupancyQuerySchema>;
export const roomMonthlyOccupancyQuerySchema = z.object({ month: monthSchema });

// ---------------------------------------------------------------------------
// M8 — Property registry
// ---------------------------------------------------------------------------
const latitude = z.coerce.number().min(-90).max(90).nullish();
const longitude = z.coerce.number().min(-180).max(180).nullish();

export const campusCreateSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,20}$/, { message: 'Code : lettres, chiffres, - et _ (20 max.)' }),
  name: trimmed(2, 160),
  universityName: trimmed(2, 160).optional(),
  city: optionalText(120),
  address: optionalText(300),
  description: optionalText(2000),
  latitude,
  longitude,
});
export type CampusCreateInput = z.infer<typeof campusCreateSchema>;
export const campusUpdateSchema = campusCreateSchema.partial();
export type CampusUpdateInput = z.infer<typeof campusUpdateSchema>;

export const buildingPropertyUpdateSchema = z
  .object({
    campusId: uuidSchema.nullable(),
    name: trimmed(2, 160),
    address: optionalText(300),
    description: optionalText(2000),
    floors: z.coerce.number().int().min(1).max(60),
    constructionYear: z.coerce.number().int().min(1800).max(2200).nullable(),
    grossAreaM2: z.coerce.number().positive().max(10_000_000).nullable(),
  })
  .partial();
export type BuildingPropertyUpdateInput = z.infer<typeof buildingPropertyUpdateSchema>;

export const floorParamsSchema = z.object({ id: uuidSchema, level: z.coerce.number().int().min(-3).max(60) });
export const floorUpdateSchema = z.object({
  label: optionalText(80),
  areaM2: z.coerce.number().positive().max(1_000_000).nullish(),
  notes: optionalText(2000),
});
export type FloorUpdateInput = z.infer<typeof floorUpdateSchema>;

/** Multipart fields sent with a property document. */
export const propertyDocumentFieldsSchema = z.object({
  title: trimmed(2, 160),
  kind: z.enum(PROPERTY_DOCUMENT_KINDS).default('other'),
  description: optionalText(1000),
  floorLevel: z.preprocess((v) => (v === '' || v === undefined || v === null ? null : v), z.coerce.number().int().min(-3).max(60).nullable()),
  isIllustrative: z.preprocess((v) => v === true || v === 'true' || v === '1' || v === 'on', z.boolean()),
});
export type PropertyDocumentFields = z.infer<typeof propertyDocumentFieldsSchema>;

// ---------------------------------------------------------------------------
// M8 — Assessments
// ---------------------------------------------------------------------------
export const assessmentCreateSchema = z
  .object({
    year: z.coerce.number().int().min(2000).max(2200),
    inspectionDate: localDateSchema,
    inspectorId: uuidSchema.nullish(),
    inspectorName: trimmed(2, 160),
    overallRating: z.enum(CONDITION_RATINGS),
    summary: optionalText(4000),
  })
  .refine((d) => Number(d.inspectionDate.slice(0, 4)) === d.year, {
    message: "La date d'inspection doit appartenir à l'année de l'état des lieux",
    path: ['inspectionDate'],
  });
export type AssessmentCreateInput = z.infer<typeof assessmentCreateSchema>;

export const assessmentUpdateSchema = z
  .object({
    inspectionDate: localDateSchema,
    inspectorId: uuidSchema.nullable(),
    inspectorName: trimmed(2, 160),
    overallRating: z.enum(CONDITION_RATINGS),
    summary: optionalText(4000),
  })
  .partial();
export type AssessmentUpdateInput = z.infer<typeof assessmentUpdateSchema>;

export const assessmentListQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2200).optional(),
  buildingId: uuidSchema.optional(),
});

export const findingCreateSchema = z.object({
  roomId: uuidSchema.nullish(),
  floorLevel: z.coerce.number().int().min(-3).max(60).nullish(),
  category: z.enum(MAINTENANCE_CATEGORIES).default('other'),
  rating: z.enum(CONDITION_RATINGS),
  risk: z.enum(RISK_LEVELS).default('medium'),
  description: trimmed(3, 4000),
  recommendedAction: optionalText(2000),
  estimatedCost: money.nullish(),
});
export type FindingCreateInput = z.infer<typeof findingCreateSchema>;
export const findingUpdateSchema = findingCreateSchema.partial();
export type FindingUpdateInput = z.infer<typeof findingUpdateSchema>;

/** Creates a maintenance ticket from a finding (through the existing maintenance workflow). */
export const findingTicketSchema = z.object({
  roomId: uuidSchema.optional(),
  title: trimmed(3, 160).optional(),
  urgency: urgencySchema.optional(),
});
export const findingLinkSchema = z.object({ ticketId: uuidSchema });

// ---------------------------------------------------------------------------
// M9 — Contracts, tasks, expenses
// ---------------------------------------------------------------------------
const contractFields = z.object({
  reference: z.string().trim().toUpperCase().min(2).max(60).regex(/^[A-Z0-9._/-]+$/, { message: 'Référence : lettres, chiffres, . _ / -' }),
  title: trimmed(3, 160),
  providerName: trimmed(2, 160),
  providerContact: optionalText(200),
  description: optionalText(4000),
  category: z.enum(MAINTENANCE_CATEGORIES).default('other'),
  coveredAssets: optionalText(1000),
  startsOn: localDateSchema,
  endsOn: localDateSchema,
  frequency: z.enum(CONTRACT_FREQUENCIES),
  annualAmount: money.default(0),
  status: z.enum(CONTRACT_STATUSES).default('active'),
  buildingIds: z.array(uuidSchema).min(1, { message: 'Au moins un bâtiment couvert' }).max(50),
});

export const contractCreateSchema = contractFields.refine((d) => d.endsOn >= d.startsOn, {
  message: 'La fin doit suivre le début',
  path: ['endsOn'],
});
export type ContractCreateInput = z.infer<typeof contractCreateSchema>;
export const contractUpdateSchema = contractFields.omit({ reference: true }).partial();
export type ContractUpdateInput = z.infer<typeof contractUpdateSchema>;

export const contractListQuerySchema = z.object({
  state: csvList(CONTRACT_STATES).optional(),
  buildingId: uuidSchema.optional(),
  q: z.string().trim().max(100).optional(),
});
export type ContractListQuery = z.infer<typeof contractListQuerySchema>;

export const taskListQuerySchema = z.object({
  state: csvList(PREVENTIVE_TASK_STATES).optional(),
  contractId: uuidSchema.optional(),
  buildingId: uuidSchema.optional(),
  from: localDateSchema.optional(),
  to: localDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

export const taskTicketSchema = z.object({
  roomId: uuidSchema,
  urgency: urgencySchema.default('normal'),
  description: optionalText(4000),
});
export type TaskTicketInput = z.infer<typeof taskTicketSchema>;

export const taskCompleteSchema = z.object({
  notes: optionalText(2000),
  /** Optional cost recorded as an expense linked to the contract and the task. */
  amount: money.nullish(),
  incurredOn: localDateSchema.optional(),
  invoiceReference: optionalText(80),
});
export type TaskCompleteInput = z.infer<typeof taskCompleteSchema>;
export const taskSkipSchema = z.object({ notes: trimmed(3, 2000) });

export const expenseCreateSchema = z.object({
  buildingId: uuidSchema,
  contractId: uuidSchema.nullish(),
  ticketId: uuidSchema.nullish(),
  category: z.enum(MAINTENANCE_CATEGORIES).default('other'),
  kind: z.enum(EXPENSE_KINDS).default('other'),
  amount: money,
  incurredOn: localDateSchema,
  description: trimmed(3, 500),
  invoiceReference: optionalText(80),
});
export type ExpenseCreateInput = z.infer<typeof expenseCreateSchema>;

export const costSummaryQuerySchema = z
  .object({
    from: localDateSchema,
    to: localDateSchema,
    buildingId: uuidSchema.optional(),
    contractId: uuidSchema.optional(),
  })
  .refine((d) => d.to >= d.from, { message: 'La fin doit suivre le début', path: ['to'] });
export type CostSummaryQuery = z.infer<typeof costSummaryQuerySchema>;
