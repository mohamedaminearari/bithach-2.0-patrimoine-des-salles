import {
  UNDERUTILIZED_THRESHOLD,
  type MonthlyOccupancyBuildingRow,
  type MonthlyOccupancyQuery,
  type MonthlyOccupancyReport,
  type MonthlyOccupancyRoomRow,
  type OccupancyMeasures,
  type RoomMonthlyOccupancy,
} from '@r13/shared';
import { pool } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { roomScopeSql } from '../../shared/utils/access';
import { SqlParams } from '../../shared/utils/sql';
import { toMinute } from '../../shared/utils/time';
import { getSettings } from '../settings/settings.service';
import { dayInfo, loadPeriods } from '../university/university.service';
import { getRoomScope } from '../rooms/rooms.repository';
import * as repo from './analytics.repository';

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const rate = (booked: number, available: number) => (available > 0 ? Math.min(1, booked / available) : 0);

function measures(a: { availableHours: number; blockedHours: number; bookedHours: number } | undefined): OccupancyMeasures {
  const availableHours = a?.availableHours ?? 0;
  const bookedHours = a?.bookedHours ?? 0;
  return {
    availableHours: round(availableHours),
    blockedHours: round(a?.blockedHours ?? 0),
    bookedHours: round(bookedHours),
    occupancyRate: round(rate(bookedHours, availableHours), 4),
  };
}

const monthStart = (month: string) => `${month}-01`;
function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Every calendar day of the month with its weekday (local dates). */
function calendarDays(month: string) {
  const [y, m] = month.split('-').map(Number);
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1, i + 1));
    return { date: d.toISOString().slice(0, 10), weekday: d.getUTCDay() };
  });
}

/** Default opening hours (RG-05) and closed calendar days (RG-04) of the month. */
async function schedule(month: string) {
  const settings = await getSettings();
  const openMinute = toMinute(settings.openingHoursDefault.open);
  const closeMinute = toMinute(settings.openingHoursDefault.close);
  const closedWeekdays = [0, 1, 2, 3, 4, 5, 6].filter((w) => !settings.openingHoursDefault.weekdays.includes(w));
  const days = calendarDays(month);
  const periods = await loadPeriods(pool, days[0].date, days[days.length - 1].date);
  const closedDates = days.map((d) => d.date).filter((d) => {
    const info = dayInfo(periods, d);
    return !!info.holiday || !!info.vacation;
  });
  const hours = Array.from({ length: Math.ceil(closeMinute / 60) - Math.floor(openMinute / 60) }, (_, i) => Math.floor(openMinute / 60) + i);
  return { openMinute, closeMinute, closedWeekdays, closedDates, hours };
}

async function filters(user: RequestUser, month: string, extra: Partial<repo.OccupancyFilters> = {}): Promise<repo.OccupancyFilters> {
  const s = await schedule(month);
  return {
    monthStart: monthStart(month),
    timezone: env.APP_TIMEZONE,
    openMinute: s.openMinute,
    closeMinute: s.closeMinute,
    closedWeekdays: s.closedWeekdays,
    closedDates: s.closedDates,
    scopeSql: (p) => roomScopeSql(user, p, 'r'),
    ...extra,
  };
}

const checkinRate = (checked: number, past: number) => (past > 0 ? round(checked / past, 4) : null);

/**
 * Monthly occupancy within the user's management scope.
 *
 * Definition — occupancy rate = booked room-hours / available room-hours, where
 * - available room-hours = opening hours (OPENING_HOUR–CLOSING_HOUR, APP_TIMEZONE) of open days
 *   (CLOSED_WEEKDAYS excluded) minus maintenance blocks;
 * - booked room-hours = confirmed bookings within those available hours.
 * Bookings are reservations, not attendance: actual use is reported separately as the share of
 * past confirmed bookings with a QR/manual check-in.
 */
export async function monthlyOccupancy(user: RequestUser, q: MonthlyOccupancyQuery): Promise<MonthlyOccupancyReport> {
  const f = await filters(user, q.month, { buildingId: q.buildingId, campusId: q.campusId });
  const sched = await schedule(q.month);
  const prevFilters = await filters(user, previousMonth(q.month), { buildingId: q.buildingId, campusId: q.campusId });
  const [cells, rooms, byType, previous] = await Promise.all([
    repo.aggregateCells(f, ['room', 'day', 'heatmap', 'hour', 'weekday', 'total']),
    repo.roomMeta(pool, f),
    repo.byBookingType(pool, f),
    repo.aggregateCells(prevFilters, ['total']),
  ]);

  const byRoomCell = new Map(cells.filter((c) => c.g === 7).map((c) => [c.roomId, c]));
  const byRoom: MonthlyOccupancyRoomRow[] = rooms.map((r) => {
    const m = measures(byRoomCell.get(r.roomId));
    return {
      ...r,
      ...m,
      checkinRate: checkinRate(r.checkedInBookings, r.pastConfirmedBookings),
      underutilized: r.roomStatus !== 'inactive' && m.availableHours > 0 && m.occupancyRate < UNDERUTILIZED_THRESHOLD,
    };
  });

  const buildings = new Map<string, MonthlyOccupancyBuildingRow & { _past: number; _checked: number }>();
  for (const r of byRoom) {
    const b = buildings.get(r.buildingId) ?? {
      buildingId: r.buildingId,
      buildingCode: r.buildingCode,
      buildingName: r.buildingName,
      roomCount: 0,
      underutilizedRooms: 0,
      bookingCount: 0,
      availableHours: 0,
      blockedHours: 0,
      bookedHours: 0,
      occupancyRate: 0,
      checkinRate: null,
      _past: 0,
      _checked: 0,
    };
    b.roomCount += 1;
    b.underutilizedRooms += r.underutilized ? 1 : 0;
    b.bookingCount += r.bookingCount;
    b.availableHours += r.availableHours;
    b.blockedHours += r.blockedHours;
    b.bookedHours += r.bookedHours;
    b._past += r.pastConfirmedBookings;
    b._checked += r.checkedInBookings;
    buildings.set(r.buildingId, b);
  }
  const byBuilding = [...buildings.values()]
    .map(({ _past, _checked, ...b }) => ({
      ...b,
      ...measures(b),
      checkinRate: checkinRate(_checked, _past),
    }))
    .sort((a, b) => b.occupancyRate - a.occupancyRate);

  const dayCells = new Map(cells.filter((c) => c.g === 9).map((c) => [c.day, c]));
  const byDay = calendarDays(q.month).map((d) => ({
    ...d,
    open: !sched.closedWeekdays.includes(d.weekday) && !sched.closedDates.includes(d.date),
    ...measures(dayCells.get(d.date)),
  }));
  const hours = sched.hours;
  const hourCells = new Map(cells.filter((c) => c.g === 14).map((c) => [c.hour, c]));
  const weekdayCells = new Map(cells.filter((c) => c.g === 13).map((c) => [c.dow, c]));
  const heatCells = new Map(cells.filter((c) => c.g === 12).map((c) => [`${c.dow}:${c.hour}`, c]));
  const openWeekdays = [0, 1, 2, 3, 4, 5, 6].filter((w) => !sched.closedWeekdays.includes(w));

  const totalCell = cells.find((c) => c.g === 15);
  const totals = measures(totalCell);
  const pastConfirmed = rooms.reduce((s, r) => s + r.pastConfirmedBookings, 0);
  const checkedIn = rooms.reduce((s, r) => s + r.checkedInBookings, 0);
  const prevCell = previous.find((c) => c.g === 15);

  return {
    month: q.month,
    // Local calendar bounds of the month: [from, to).
    from: monthStart(q.month),
    to: monthStart(nextMonth(q.month)),
    timezone: env.APP_TIMEZONE,
    openingHour: Math.floor(sched.openMinute / 60),
    closingHour: Math.ceil(sched.closeMinute / 60),
    closedWeekdays: sched.closedWeekdays,
    openDays: byDay.filter((d) => d.open).length,
    underutilizedThreshold: UNDERUTILIZED_THRESHOLD,
    totals: {
      ...totals,
      rooms: rooms.length,
      bookingCount: rooms.reduce((s, r) => s + r.bookingCount, 0),
      pastConfirmedBookings: pastConfirmed,
      checkedInBookings: checkedIn,
      checkinRate: checkinRate(checkedIn, pastConfirmed),
    },
    previous: prevCell && prevCell.availableHours > 0 ? { month: previousMonth(q.month), ...measures(prevCell) } : null,
    byBuilding,
    byRoom: byRoom.sort((a, b) => b.occupancyRate - a.occupancyRate || a.roomCode.localeCompare(b.roomCode)),
    byHour: hours.map((hour) => ({ hour, ...measures(hourCells.get(hour)) })),
    byWeekday: openWeekdays.map((weekday) => ({ weekday, ...measures(weekdayCells.get(weekday)) })),
    byDay,
    heatmap: openWeekdays.flatMap((weekday) =>
      hours.map((hour) => {
        const m = measures(heatCells.get(`${weekday}:${hour}`));
        return { weekday, hour, occupancyRate: m.occupancyRate, bookedHours: m.bookedHours };
      }),
    ),
    byType: byType.map((t) => ({ ...t, bookedHours: round(t.bookedHours) })),
  };
}

/** Drill-down for one room (must be within the user's management scope). */
export async function roomMonthlyOccupancy(user: RequestUser, roomId: string, month: string): Promise<RoomMonthlyOccupancy> {
  const room = await getRoomScope(pool, roomId);
  if (!room) throw AppError.notFound('Salle');
  const p = new SqlParams();
  const idPh = p.add(roomId);
  const inScope = await pool.query(`SELECT 1 FROM rooms r WHERE r.id = ${idPh} AND ${roomScopeSql(user, p, 'r')}`, p.values);
  if (!inScope.rowCount) throw AppError.forbidden('Cette salle est hors de votre périmètre');
  const report = await monthlyOccupancy(user, { month, buildingId: room.buildingId });
  const row = report.byRoom.find((r) => r.roomId === roomId);
  if (!row) throw AppError.notFound('Salle');
  const f = await filters(user, month, { roomId });
  const [cells, bookings] = await Promise.all([
    repo.aggregateCells(f, ['day', 'hour']),
    repo.roomBookings(pool, roomId, monthStart(month), env.APP_TIMEZONE),
  ]);
  const dayCells = new Map(cells.filter((c) => c.g === 9).map((c) => [c.day, c]));
  const hourCells = new Map(cells.filter((c) => c.g === 14).map((c) => [c.hour, c]));
  const sched = await schedule(month);
  const hours = sched.hours;
  return {
    month,
    room: row,
    byDay: calendarDays(month).map((d) => ({ ...d, open: !sched.closedWeekdays.includes(d.weekday) && !sched.closedDates.includes(d.date), ...measures(dayCells.get(d.date)) })),
    byHour: hours.map((hour) => ({ hour, ...measures(hourCells.get(hour)) })),
    bookings: bookings.map((b) => ({ ...b, startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString() })),
  };
}
