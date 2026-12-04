import {
  ERROR_CODES,
  type BookingAlternative,
  type BookingType,
  type ErrorCode,
  type PriorityRule,
  type RuleSettings,
  type SessionKind,
} from '@r13/shared';
import type { Queryable } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { formatMinutes } from '../../shared/utils/format';
import { hhmm, localParts } from '../../shared/utils/time';
import type { LockedRoom } from '../rooms/rooms.repository';
import { assignmentAt, getRoomEquipmentCodes } from '../rooms/rooms.repository';
import {
  describeHours,
  findDerogation,
  getDayInfo,
  loadOpeningHours,
  openIntervalFor,
  ramadanAdjustment,
  type DayInfo,
} from '../university/university.service';
import * as repo from './bookings.repository';

/**
 * Blocking checks of the CDC V2.0 (RE-02). Every rejection names the rule in cause
 * (`details.rule` and the message), as required by the acceptance criterion.
 */
export function ruleError(
  status: number,
  code: ErrorCode,
  rule: string,
  message: string,
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(status, code, `${message} (${rule})`, { rule, ...details });
}

export const SESSION_KIND_LABELS: Record<SessionKind, string> = {
  cm: 'CM (amphi ou grande salle)',
  td: 'TD (salle de TD)',
  tp: 'TP (salle de TP ou labo)',
  visio: 'visioconférence (salle équipée)',
};

/** RG-06: room type compatible with the usage of the session. */
export function typeCompatible(
  room: { type: string; capacity: number },
  kind: SessionKind | null | undefined,
  equipment: string[],
  settings: RuleSettings,
): boolean {
  if (!kind) return true;
  switch (kind) {
    case 'cm':
      return (
        room.type === 'lecture_hall' ||
        (['tutorial_room', 'meeting_room', 'videoconference_room'].includes(room.type) && room.capacity >= settings.largeRoomMinCapacity)
      );
    case 'td':
      return room.type === 'tutorial_room';
    case 'tp':
      return room.type === 'teaching_lab' || room.type === 'laboratory';
    case 'visio':
      return room.type === 'videoconference_room' || equipment.includes('videoconference');
    default:
      return true;
  }
}

/** RG-08: rank of a booking type, depending on the exam period. */
export function effectivePriority(rule: Pick<PriorityRule, 'priority' | 'examPeriodPriority'>, examPeriod: boolean): number {
  return examPeriod ? (rule.examPeriodPriority ?? rule.priority) : rule.priority;
}

export interface RuleCheckInput {
  user: RequestUser;
  room: LockedRoom;
  rule: PriorityRule;
  bookingType: BookingType;
  sessionKind: SessionKind | null;
  headcount: number;
  requiredEquipment: string[];
  startsAt: Date;
  endsAt: Date;
  /** Timetable session sent by R2 (EDT): exempt from validation and RG-10 delays. */
  isEdt: boolean;
  /** Manifestation sent by R6: exempt from RG-10 delays. */
  isR6: boolean;
  /** EDT only: department on whose behalf R2 books (RG-02). */
  edtDepartmentId: string | null;
  settings: RuleSettings;
  /** Real current time (business checks never use the demo clock). */
  now: Date;
  /** Skips the RG-10 delays (re-validation of an existing booking, e.g. approval). */
  skipDelays?: boolean;
}

export interface RuleCheckOutcome {
  day: DayInfo;
  derogationId: string | null;
  assignedDepartmentId: string | null;
  planPublished: boolean;
  examPeriod: boolean;
}

/**
 * Runs the blocking checks in a stable order (calendar, opening hours, delays, room status,
 * type, capacity, equipment, maintenance, assignment scope). Overlaps and priorities (RG-06 /
 * RG-08) are handled by the caller because they may lead to an arbitration instead of a refusal.
 */
export async function checkBookingRules(
  db: Queryable,
  input: RuleCheckInput,
  alternatives: () => Promise<BookingAlternative[]>,
): Promise<RuleCheckOutcome> {
  const tz = env.APP_TIMEZONE;
  const { room, rule, settings } = input;
  const start = localParts(input.startsAt, tz);
  const end = localParts(input.endsAt, tz);

  // RG-10 — delays (except EDT and R6).
  if (!input.isEdt && !input.isR6 && !input.skipDelays) {
    const noticeMs = Math.max(settings.bookingMinNoticeHours * 3600_000, rule.minNoticeMinutes * 60_000);
    if (input.startsAt.getTime() - input.now.getTime() < noticeMs) {
      throw ruleError(422, ERROR_CODES.INSUFFICIENT_NOTICE, 'RG-10', `Délais de réservation : demande à faire au moins ${formatMinutes(noticeMs / 60_000)} à l'avance`, {
        minNoticeHours: noticeMs / 3600_000,
        alternatives: await alternatives(),
      });
    }
    if (input.startsAt.getTime() - input.now.getTime() > settings.bookingMaxAdvanceDays * 86400_000) {
      throw ruleError(422, ERROR_CODES.BOOKING_TOO_FAR, 'RG-10', `Délais de réservation : au plus ${settings.bookingMaxAdvanceDays} jours à l'avance`, {
        maxAdvanceDays: settings.bookingMaxAdvanceDays,
      });
    }
  }

  // RG-04 — university calendar (holidays and vacations refused, except N2 derogation).
  const day = await getDayInfo(db, start.date);
  let derogationId: string | null = null;
  if (day.holiday || day.vacation) {
    const derogation = await findDerogation(db, room, start.date);
    if (!derogation) {
      const what = day.holiday ? `jour férié (${day.holiday})` : `vacances universitaires (${day.vacation})`;
      throw ruleError(422, ERROR_CODES.CALENDAR_CLOSED, 'RG-04', `Calendrier universitaire : le ${start.date} est un ${what} — réservation refusée sauf dérogation du doyen / SG`, {
        date: start.date,
        holiday: day.holiday,
        vacation: day.vacation,
        alternatives: await alternatives(),
      });
    }
    derogationId = derogation.id;
  }

  // RG-05 — opening hours of the building.
  const hours = await loadOpeningHours(db, [room.buildingId], settings);
  const interval = openIntervalFor(hours, room.buildingId, start.weekday);
  const sameDay = start.date === end.date;
  if (!interval || !sameDay || start.minute < interval.open || end.minute > interval.close) {
    const schedule = describeHours(hours.get(room.buildingId)!.days);
    throw ruleError(
      422,
      ERROR_CODES.OUTSIDE_OPENING_HOURS,
      'RG-05',
      interval
        ? `Horaires d'ouverture : le bâtiment ${room.buildingCode} est ouvert de ${hhmm(interval.open)} à ${hhmm(interval.close)} ce jour-là`
        : `Horaires d'ouverture : le bâtiment ${room.buildingCode} est fermé ce jour-là (${schedule})`,
      { openingHours: schedule, alternatives: await alternatives() },
    );
  }

  // Duration of the booking type.
  const durationMin = Math.round((input.endsAt.getTime() - input.startsAt.getTime()) / 60000);
  if (durationMin > rule.maxDurationMinutes) {
    throw AppError.unprocessable(ERROR_CODES.DURATION_EXCEEDED, `Durée maximale pour « ${rule.label} » : ${formatMinutes(rule.maxDurationMinutes)}`, {
      maxDurationMinutes: rule.maxDurationMinutes,
    });
  }

  // RG-14 / RG-06 — room status.
  if (room.status !== 'available') {
    throw ruleError(409, ERROR_CODES.ROOM_UNAVAILABLE, room.status === 'maintenance' ? 'RG-14' : 'RG-06',
      `La salle ${room.code} est ${room.status === 'maintenance' ? 'indisponible (maintenance)' : 'inactive'}`,
      { alternatives: await alternatives() });
  }

  // RG-06 — room type compatible with the usage.
  const equipment = await getRoomEquipmentCodes(db, room.id);
  if (!typeCompatible(room, input.sessionKind, equipment, settings)) {
    throw ruleError(422, ERROR_CODES.ROOM_TYPE_INCOMPATIBLE, 'RG-06',
      `Type de salle incompatible : ${room.code} ne convient pas à une séance de ${SESSION_KIND_LABELS[input.sessionKind!]}`,
      { sessionKind: input.sessionKind, roomType: room.type, alternatives: await alternatives() });
  }

  // RG-07 — capacities (exam capacity for exams / EMD).
  if (input.bookingType === 'exam') {
    if (input.headcount > room.examCapacity) {
      throw ruleError(422, ERROR_CODES.CAPACITY_EXCEEDED, 'RG-07',
        `Capacité en examen dépassée : ${input.headcount} candidats pour ${room.examCapacity} places d'examen en ${room.code}`,
        { capacity: room.capacity, maxCapacity: room.maxCapacity, examCapacity: room.examCapacity, alternatives: await alternatives() });
    }
  } else if (input.headcount > room.maxCapacity) {
    throw ruleError(422, ERROR_CODES.CAPACITY_EXCEEDED, 'RG-06',
      `Effectif (${input.headcount}) supérieur à la capacité maximale de ${room.code} (${room.maxCapacity})`,
      { capacity: room.capacity, maxCapacity: room.maxCapacity, examCapacity: room.examCapacity, alternatives: await alternatives() });
  }

  const missing = input.requiredEquipment.filter((code) => !equipment.includes(code));
  if (missing.length) {
    throw ruleError(422, ERROR_CODES.EQUIPMENT_MISSING, 'RG-06', `Équipement manquant dans ${room.code}`, {
      missing,
      alternatives: await alternatives(),
    });
  }

  // RG-06 / RG-14 — maintenance unavailability.
  const blocks = await repo.findActiveBlocks(db, room.id, input.startsAt, input.endsAt);
  if (blocks.length) {
    throw ruleError(409, ERROR_CODES.ROOM_BLOCKED, 'RG-14', `La salle ${room.code} est indisponible (intervention de maintenance) sur ce créneau`, {
      blocks: blocks.map((b) => ({ startsAt: b.startsAt, endsAt: b.endsAt, reason: b.reason })),
      alternatives: await alternatives(),
    });
  }

  // RG-02 / RG-03 — semester assignment.
  const assignment = await assignmentAt(db, room.id, input.startsAt, input.endsAt, tz);
  if (input.isEdt) {
    if (room.facultyId === null) {
      throw ruleError(403, ERROR_CODES.ASSIGNMENT_SCOPE, 'RG-02', `L'EDT ne peut pas utiliser la salle centrale ${room.code} (salle du rectorat)`);
    }
    if (!assignment.planPublished) {
      throw ruleError(409, ERROR_CODES.NO_PUBLISHED_ASSIGNMENT, 'RG-02',
        `Aucune attribution publiée pour le semestre du ${start.date} : la faculté doit d'abord publier l'attribution des salles`);
    }
    if (!input.edtDepartmentId || assignment.departmentId !== input.edtDepartmentId) {
      throw ruleError(403, ERROR_CODES.ASSIGNMENT_SCOPE, 'RG-02',
        assignment.mode === 'shared'
          ? `${room.code} est un amphi partagé : ce créneau n'est pas attribué au département demandeur`
          : `${room.code} n'est pas attribuée au département demandeur pour ce semestre`,
        { mode: assignment.mode, alternatives: await alternatives() });
    }
    // RG-04 — Ramadan timetable of the department.
    if (day.ramadan) {
      const adj = await ramadanAdjustment(db, input.edtDepartmentId, start.minute, end.minute);
      if (adj) {
        throw ruleError(422, ERROR_CODES.RAMADAN_TIMETABLE, 'RG-04',
          'error' in adj ? `Pendant le Ramadan, les séances EDT suivent la grille Ramadan du département : ${adj.error}` : `Pendant le Ramadan, cette séance doit suivre la grille Ramadan du département (${adj.label})`,
          'error' in adj ? {} : { expected: { start: hhmm(adj.start), end: hhmm(adj.end) } });
      }
    }
  }

  return { day, derogationId, assignedDepartmentId: assignment.departmentId, planPublished: assignment.planPublished, examPeriod: day.examPeriod };
}
