import type { CalendarEvent, CalendarQuery, CalendarResponse, OccupancyReport } from '@r13/shared';
import { pool } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { isManagerRole, roomScopeSql } from '../../shared/utils/access';
import { findBuildingById } from '../buildings/buildings.repository';
import { getRoomScope } from '../rooms/rooms.repository';
import * as repo from './calendar.repository';
import { computeOccupancy } from '../occupancy/occupancy.service';
import { getSettings } from '../settings/settings.service';
import { toMinute } from '../../shared/utils/time';

/**
 * Organizer names are shown for staff bookings; students' names are only visible to themselves
 * and to managers (data minimisation).
 */
function toEvent(user: RequestUser, row: repo.CalendarRow): CalendarEvent {
  const isMine = row.requesterId === user.id;
  // Matrix « Calendrier d'occupation »: A1 (◎) consults the public occupancy — no organizer names.
  const showOrganizer =
    row.kind === 'booking' && user.role !== 'student' && (isMine || isManagerRole(user) || row.organizerRole !== 'student');
  return {
    id: row.id,
    kind: row.kind,
    roomId: row.roomId,
    roomCode: row.roomCode,
    buildingId: row.buildingId,
    departmentId: row.departmentId,
    title: row.title,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    bookingType: row.bookingType,
    status: row.status,
    flagged: row.flagged,
    ticketId: row.ticketId,
    ticketNumber: row.ticketNumber,
    organizerName: showOrganizer ? row.organizerName : null,
    isMine,
    assignedDepartmentId: row.assignedDepartmentId ?? null,
    isEdt: row.isEdt ?? false,
    used: row.used ?? null,
  };
}

export async function getCalendar(user: RequestUser, q: CalendarQuery): Promise<CalendarResponse> {
  const [bookings, maintenance, rooms] = await Promise.all([
    repo.listBookingEvents(pool, { ...q, timezone: env.APP_TIMEZONE }),
    q.includeMaintenance ? repo.listMaintenanceEvents(pool, { ...q, timezone: env.APP_TIMEZONE }) : Promise.resolve([]),
    repo.listCalendarRooms(pool, { ...q, timezone: env.APP_TIMEZONE }),
  ]);
  return {
    from: q.from,
    to: q.to,
    rooms,
    events: [...bookings, ...maintenance].map((row) => toEvent(user, row)),
  };
}

export async function getRoomCalendar(user: RequestUser, roomId: string, q: CalendarQuery): Promise<CalendarResponse> {
  if (!(await getRoomScope(pool, roomId))) throw AppError.notFound('Salle');
  return getCalendar(user, { ...q, roomId, buildingId: undefined });
}

export async function getBuildingCalendar(user: RequestUser, buildingId: string, q: CalendarQuery): Promise<CalendarResponse> {
  if (!(await findBuildingById(pool, buildingId))) throw AppError.notFound('Bâtiment');
  return getCalendar(user, { ...q, buildingId, roomId: undefined });
}

export async function occupancyReport(
  user: RequestUser,
  q: { from: string; to: string; buildingId?: string },
): Promise<OccupancyReport> {
  const from = new Date(q.from);
  const to = new Date(q.to);
  if (to.getTime() - from.getTime() > 92 * 24 * 3600 * 1000) throw AppError.badRequest('Période maximale de 92 jours');
  const scopeSql = (p: Parameters<typeof roomScopeSql>[1]) => roomScopeSql(user, p, 'r');
  const [rows, byType] = await Promise.all([
    repo.occupancyByRoom(pool, { ...q, scopeSql }),
    repo.occupancyByType(pool, { ...q, scopeSql }),
  ]);
  // Same engine as the dashboards and the D-04 export (opening hours, calendar, maintenance).
  const engine = await computeOccupancy(from, to, { roomSql: scopeSql, buildingId: q.buildingId });
  const byRoom = new Map(engine.rooms.map((r) => [r.roomId, r]));
  const settings = await getSettings();
  const reportRows = rows.map((r) => {
    const e = byRoom.get(r.roomId);
    return {
      ...r,
      bookedMinutes: e ? Math.round(e.reservedHours * 60) : r.bookedMinutes,
      availableMinutes: e ? Math.round(e.availableHours * 60) : 0,
      occupancyRate: e?.reservedRate ?? 0,
    };
  });
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    openingMinutesPerDay: toMinute(settings.openingHoursDefault.close) - toMinute(settings.openingHoursDefault.open),
    overallOccupancyRate: engine.totals.reservedRate,
    byType,
    rows: reportRows,
  };
}
