import type { BookingStatus, BookingType, EquipmentCode, MaintenanceCategory, MaintenanceStatus, MaintenanceUrgency, RiskLevel, RoomStatus, RoomType } from '../constants';
import type {
  Booking,
  BookingConflictSummary,
  Building,
  ISODateString,
  RoomSummary,
  SeriesOccurrence,
  SeriesSkippedDate,
  SeriesSummary,
} from '../types';
import type {
  AssessmentStatus,
  CheckinRefusalReason,
  ConditionRating,
  ContractFrequency,
  ContractState,
  ContractStatus,
  ExpenseKind,
  PreventiveTaskState,
  PreventiveTaskStatus,
  PropertyDocumentKind,
  SeriesPreviewStatus,
} from './constants';

interface PersonName {
  firstName: string;
  lastName: string;
}

// ---------------------------------------------------------------------------
// M6 — Semester series
// ---------------------------------------------------------------------------
export interface SeriesPreviewOccurrence {
  index: number;
  localDate: string;
  weekday: number;
  startsAt: ISODateString;
  endsAt: ISODateString;
  status: SeriesPreviewStatus;
  message: string | null;
  conflicts: BookingConflictSummary[];
  blocks: { startsAt: ISODateString; endsAt: ISODateString; reason: string }[];
}

export interface SeriesPreviewResult {
  room: RoomSummary;
  rule: { bookingType: BookingType; label: string; priority: number; requiresApproval: boolean; canTriggerArbitration: boolean };
  /** True when bookable occurrences will wait for a manager's approval. */
  requiresApproval: boolean;
  /** Series-level rule violations: nothing can be booked until they are fixed. */
  errors: { code: string; message: string }[];
  warnings: string[];
  occurrences: SeriesPreviewOccurrence[];
  totals: Record<SeriesPreviewStatus, number> & { total: number; bookable: number };
}

export interface SemesterSeriesListItem {
  id: string;
  title: string;
  bookingType: BookingType;
  headcount: number;
  room: RoomSummary;
  weekdays: number[];
  startsOn: string;
  endsOn: string;
  /** Local wall-clock time of the slot (APP_TIMEZONE). */
  startTime: string;
  endTime: string;
  requester: { id: string } & PersonName;
  summary: SeriesSummary;
  checkedIn: number;
  cancelledAt: ISODateString | null;
  createdAt: ISODateString;
}

export interface SemesterSeriesOccurrence extends SeriesOccurrence {
  checkedInAt: ISODateString | null;
}

export interface SemesterSeries extends SemesterSeriesListItem {
  reason: string | null;
  requiredEquipment: EquipmentCode[];
  excludeDates: string[];
  skipped: SeriesSkippedDate[];
  occurrences: SemesterSeriesOccurrence[];
  permissions: { canCancel: boolean; canApprove: boolean; canRelocate: boolean; canRebook: boolean; canViewQr: boolean };
}

export interface SeriesBulkResult {
  series: SemesterSeries;
  processed: number;
  succeeded: number;
  failed: { index: number; code: string; message: string }[];
}

// ---------------------------------------------------------------------------
// M6 — QR confirmation and check-in
// ---------------------------------------------------------------------------
export interface QrConfirmation {
  tokenId: string;
  /** Opaque bearer value encoded in the QR code (`<tokenId>.<signature>`): no personal data. */
  token: string;
  issuedAt: ISODateString;
  /** Relative URL opened by a phone camera: `/check-in/<token>`. */
  checkInPath: string;
}

export interface BookingCheckin {
  checkedInAt: ISODateString;
  method: 'qr' | 'manual';
  checkedInBy: PersonName | null;
}

export interface BookingConfirmation {
  booking: Booking;
  series: { id: string; title: string } | null;
  qr: QrConfirmation | null;
  /** Why no QR code is available (booking not confirmed yet, cancelled…). */
  qrUnavailableReason: string | null;
  checkin: BookingCheckin | null;
  canRevoke: boolean;
  canCheckIn: boolean;
}

export interface SeriesQrConfirmation {
  series: { id: string; title: string; room: RoomSummary };
  qr: QrConfirmation | null;
  qrUnavailableReason: string | null;
  canRevoke: boolean;
}

/** Result of scanning a QR code. Contains no requester identity. */
export interface CheckinVerification {
  valid: boolean;
  reason: CheckinRefusalReason | null;
  message: string | null;
  scope: 'booking' | 'series' | null;
  booking: { id: string; title: string; bookingType: BookingType; status: BookingStatus; startsAt: ISODateString; endsAt: ISODateString; room: RoomSummary } | null;
  series: { id: string; title: string } | null;
  window: { opensAt: ISODateString; closesAt: ISODateString } | null;
  checkin: BookingCheckin | null;
  /** True when the current user may record the attendance (room manager or requester). */
  canCheckIn: boolean;
}

// ---------------------------------------------------------------------------
// M7 — Monthly occupancy analytics
// ---------------------------------------------------------------------------
export interface OccupancyMeasures {
  availableHours: number;
  blockedHours: number;
  bookedHours: number;
  /** bookedHours / availableHours (0 when nothing was available). */
  occupancyRate: number;
}

export interface MonthlyOccupancyRoomRow extends OccupancyMeasures {
  roomId: string;
  roomCode: string;
  roomName: string;
  roomType: RoomType;
  roomStatus: RoomStatus;
  capacity: number;
  buildingId: string;
  buildingCode: string;
  buildingName: string;
  bookingCount: number;
  /** Confirmed bookings of the month that have already ended (the only ones that could be checked in). */
  pastConfirmedBookings: number;
  checkedInBookings: number;
  /** checkedInBookings / pastConfirmedBookings, null when no booking has ended yet. */
  checkinRate: number | null;
  underutilized: boolean;
}

export interface MonthlyOccupancyBuildingRow extends OccupancyMeasures {
  buildingId: string;
  buildingCode: string;
  buildingName: string;
  roomCount: number;
  underutilizedRooms: number;
  bookingCount: number;
  checkinRate: number | null;
}

export interface MonthlyOccupancyReport {
  month: string;
  from: ISODateString;
  to: ISODateString;
  timezone: string;
  openingHour: number;
  closingHour: number;
  closedWeekdays: number[];
  openDays: number;
  underutilizedThreshold: number;
  totals: OccupancyMeasures & {
    rooms: number;
    bookingCount: number;
    pastConfirmedBookings: number;
    checkedInBookings: number;
    checkinRate: number | null;
  };
  previous: (OccupancyMeasures & { month: string }) | null;
  byBuilding: MonthlyOccupancyBuildingRow[];
  byRoom: MonthlyOccupancyRoomRow[];
  byHour: ({ hour: number } & OccupancyMeasures)[];
  byWeekday: ({ weekday: number } & OccupancyMeasures)[];
  byDay: ({ date: string; weekday: number; open: boolean } & OccupancyMeasures)[];
  heatmap: { weekday: number; hour: number; occupancyRate: number; bookedHours: number }[];
  byType: { bookingType: BookingType; bookedHours: number; count: number }[];
}

export interface RoomMonthlyOccupancy {
  month: string;
  room: MonthlyOccupancyRoomRow;
  byDay: ({ date: string; weekday: number; open: boolean } & OccupancyMeasures)[];
  byHour: ({ hour: number } & OccupancyMeasures)[];
  /** Confirmed bookings of the month (no requester identity). */
  bookings: { id: string; title: string; bookingType: BookingType; startsAt: ISODateString; endsAt: ISODateString; checkedIn: boolean }[];
}

// ---------------------------------------------------------------------------
// M8 — Property registry
// ---------------------------------------------------------------------------
export interface Campus {
  id: string;
  code: string;
  name: string;
  universityName: string;
  city: string | null;
  address: string | null;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  buildingCount: number;
  roomCount: number;
}

export interface PropertyTreeBuilding {
  id: string;
  code: string;
  name: string;
  roomCount: number;
  totalCapacity: number;
  maintenanceRoomCount: number;
  floors: { level: number; label: string | null; roomCount: number }[];
  latestAssessment: { year: number; overallRating: ConditionRating; status: AssessmentStatus } | null;
  /** RG-01: owning faculty, or the rectorate for central buildings. */
  owner: { kind: 'faculty' | 'rectorate'; facultyId: string | null; code: string | null; name: string | null };
}

/** SA-01: université → faculté / rectorat → bâtiment → étage → local. */
export interface PropertyTreeOwner {
  kind: 'faculty' | 'rectorate';
  facultyId: string | null;
  code: string | null;
  name: string;
  buildings: PropertyTreeBuilding[];
}

export interface PropertyTree {
  /** Hierarchy by owner (rectorate first, then the faculties). */
  owners: PropertyTreeOwner[];
  universities: { name: string; campuses: (Campus & { buildings: PropertyTreeBuilding[] })[] }[];
  /** Buildings not attached to a campus yet. */
  unassigned: PropertyTreeBuilding[];
  canManageCampuses: boolean;
}

export interface PropertyRoom {
  id: string;
  code: string;
  name: string;
  type: RoomType;
  status: RoomStatus;
  capacity: number;
  maxCapacity: number;
  areaM2: number | null;
  departmentName: string | null;
  equipment: EquipmentCode[];
  openTickets: number;
}

export interface PropertyFloor {
  level: number;
  label: string | null;
  areaM2: number | null;
  notes: string | null;
  rooms: PropertyRoom[];
  totalCapacity: number;
  documentCount: number;
}

export interface PropertyDocument {
  id: string;
  buildingId: string;
  floorLevel: number | null;
  kind: PropertyDocumentKind;
  title: string;
  description: string | null;
  isIllustrative: boolean;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: PersonName | null;
  createdAt: ISODateString;
}

export interface PropertyBuildingDetail {
  building: Building & {
    campus: { id: string; code: string; name: string; universityName: string } | null;
    constructionYear: number | null;
    grossAreaM2: number | null;
    facultyName: string | null;
  };
  floors: PropertyFloor[];
  documents: PropertyDocument[];
  assessments: BuildingAssessmentSummary[];
  contracts: { id: string; reference: string; title: string; providerName: string; state: ContractState }[];
  openTickets: number;
  canManage: boolean;
  canViewDocuments: boolean;
}

// ---------------------------------------------------------------------------
// M8 — Annual condition assessments
// ---------------------------------------------------------------------------
export interface BuildingAssessmentSummary {
  id: string;
  building: { id: string; code: string; name: string };
  year: number;
  inspectionDate: string;
  inspectorName: string;
  overallRating: ConditionRating;
  status: AssessmentStatus;
  findingCount: number;
  highRiskFindingCount: number;
  linkedTicketCount: number;
  estimatedCost: number;
  completedAt: ISODateString | null;
  createdAt: ISODateString;
}

export interface AssessmentFinding {
  id: string;
  room: { id: string; code: string; name: string; floor: number } | null;
  floorLevel: number | null;
  category: MaintenanceCategory;
  rating: ConditionRating;
  risk: RiskLevel;
  description: string;
  recommendedAction: string | null;
  estimatedCost: number | null;
  ticket: { id: string; ticketNumber: string; title: string; status: MaintenanceStatus } | null;
  createdAt: ISODateString;
}

export interface BuildingAssessment extends BuildingAssessmentSummary {
  summary: string | null;
  inspector: ({ id: string } & PersonName) | null;
  createdBy: PersonName | null;
  findings: AssessmentFinding[];
  previous: { id: string; year: number; overallRating: ConditionRating } | null;
  canEdit: boolean;
}

// ---------------------------------------------------------------------------
// M9 — Contracts, preventive tasks and costs
// ---------------------------------------------------------------------------
export interface MaintenanceContractListItem {
  id: string;
  reference: string;
  title: string;
  providerName: string;
  category: MaintenanceCategory;
  frequency: ContractFrequency;
  startsOn: string;
  endsOn: string;
  annualAmount: number;
  status: ContractStatus;
  state: ContractState;
  buildings: { id: string; code: string; name: string }[];
  nextDueOn: string | null;
  plannedTasks: number;
  overdueTasks: number;
  doneTasks: number;
  spentTotal: number;
}

export interface PreventiveTask {
  id: string;
  contract: { id: string; reference: string; title: string };
  building: { id: string; code: string; name: string };
  dueOn: string;
  title: string;
  status: PreventiveTaskStatus;
  state: PreventiveTaskState;
  ticket: { id: string; ticketNumber: string; status: MaintenanceStatus } | null;
  completedAt: ISODateString | null;
  notes: string | null;
}

export interface MaintenanceExpense {
  id: string;
  building: { id: string; code: string; name: string };
  contract: { id: string; reference: string } | null;
  ticket: { id: string; ticketNumber: string } | null;
  taskId: string | null;
  category: MaintenanceCategory;
  kind: ExpenseKind;
  amount: number;
  incurredOn: string;
  description: string;
  invoiceReference: string | null;
  recordedBy: PersonName | null;
  createdAt: ISODateString;
}

export interface MaintenanceContract extends MaintenanceContractListItem {
  providerContact: string | null;
  description: string | null;
  coveredAssets: string | null;
  tasks: PreventiveTask[];
  expenses: MaintenanceExpense[];
  costByYear: { year: number; amount: number }[];
  canManage: boolean;
}

export interface CostEntry {
  id: string;
  /** `expense` = recorded expense; `ticket_quote` = approved quote of a completed ticket without recorded expense. */
  source: 'expense' | 'ticket_quote';
  date: string;
  amount: number;
  building: { id: string; code: string; name: string };
  category: MaintenanceCategory;
  kind: ExpenseKind | null;
  description: string;
  contract: { id: string; reference: string } | null;
  ticket: { id: string; ticketNumber: string } | null;
}

export interface MaintenanceCostSummary {
  from: string;
  to: string;
  total: number;
  expenseTotal: number;
  quoteBasedTotal: number;
  byMonth: { month: string; expenses: number; quotes: number }[];
  byBuilding: { buildingId: string; code: string; name: string; amount: number }[];
  byCategory: { category: MaintenanceCategory; amount: number }[];
  byContract: { contractId: string; reference: string; title: string; amount: number; annualAmount: number }[];
  entries: CostEntry[];
}
