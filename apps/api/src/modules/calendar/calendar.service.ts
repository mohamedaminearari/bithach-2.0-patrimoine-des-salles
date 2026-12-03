import type { CalendarEvent, CalendarQuery, CalendarResponse, OccupancyReport } from '@r13/shared';
import { pool } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { isManagerRole, roomScopeSql } from '../../shared/utils/access';
import { findBuildingById } from '../buildings/buildings.repository';
import { getRoomScope } from '../rooms/rooms.repository';
import * as repo from './calendar.repository';

/**
 * Organizer names are shown for staff bookings; students' names are only visible to themselves
 * and to managers (data minimisation).
 */
function toEvent(user: RequestUser, row: repo.CalendarRow): CalendarEvent {
  const isMine = row.requesterId === user.id;
  const showOrganizer = row.kind === 'booking' && (isMine || isManagerRole(user) || row.organizerRole !== 'student');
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
  };
}

export async function getCalendar(user: RequestUser, q: CalendarQuery): Promise<CalendarResponse> {
  const [bookings, maintenance, rooms] = await Promise.all([
    repo.listBookingEvents(pool, q),
    q.includeMaintenance ? repo.listMaintenanceEvents(pool, q) : Promise.resolve([]),
    repo.listCalendarRooms(pool, q),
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

/** Number of opening minutes between two instants (opening hours × open days in APP_TIMEZONE). */
function openingMinutes(from: Date, to: Date): { total: number; perDay: number } {
  const perDay = (env.CLOSING_HOUR - env.OPENING_HOUR) * 60;
  const weekdayFmt = new Intl.DateTimeFormat('en-US', { timeZone: env.APP_TIMEZONE, weekday: 'short' });
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  let days = 0;
  for (let t = from.getTime(); t < to.getTime(); t += 24 * 3600 * 1000) {
    const dow = map[weekdayFmt.format(new Date(t))];
    if (!env.CLOSED_WEEKDAYS.includes(dow)) days += 1;
  }
  return { total: days * perDay, perDay };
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
  const { total, perDay } = openingMinutes(from, to);
  const reportRows = rows.map((r) => ({
    ...r,
    availableMinutes: total,
    occupancyRate: total > 0 ? Math.min(1, r.bookedMinutes / total) : 0,
  }));
  const booked = reportRows.reduce((s, r) => s + r.bookedMinutes, 0);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    openingMinutesPerDay: perDay,
    overallOccupancyRate: total > 0 && reportRows.length ? Math.min(1, booked / (total * reportRows.length)) : 0,
    byType,
    rows: reportRows,
  };
}
