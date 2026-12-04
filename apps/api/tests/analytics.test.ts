import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, resetDatabase, type Fixture } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await resetDatabase();
});

/** `YYYY-MM` shifted by `delta` months from the current month. */
function monthFromNow(delta: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
}
const daysIn = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
/** Open days of the month (RG-05 default: Sunday–Thursday). */
const openDays = (month: string) =>
  Array.from({ length: daysIn(month) }, (_, i) => i + 1).filter((d) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, d)).getUTCDay() <= 4);
/** Local Algiers time (UTC+1, no DST). */
const at = (month: string, day: number, time: string) => new Date(`${month}-${String(day).padStart(2, '0')}T${time}:00+01:00`).toISOString();

const MONTH = monthFromNow(2);

async function insertBooking(roomId: string, month: string, day: number, from: string, to: string) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO bookings (room_id, requester_id, title, booking_type, priority, status, headcount, starts_at, ends_at)
     VALUES ($1, $2, 'Séance', 'class', 1, 'confirmed', 10, $3, $4) RETURNING id`,
    [roomId, fx.users.teacher.id, at(month, day, from), at(month, day, to)],
  );
  return rows[0].id;
}

async function seedMonth() {
  const [d1, d2, , , d5] = openDays(MONTH);
  await insertBooking(fx.rooms.td4, MONTH, d1, '10:00', '12:00'); // 2 h
  await insertBooking(fx.rooms.td4, MONTH, d2, '09:00', '10:30'); // 1.5 h
  await insertBooking(fx.rooms.td5, MONTH, d1, '17:30', '19:30'); // only 17:30–18:30 is within opening hours: 1 h
  await insertBooking(fx.rooms.td5, MONTH, d5, '10:00', '12:00'); // 11–12 is blocked below: 1 h
  await pool.query(`INSERT INTO room_blocks (room_id, reason, starts_at, ends_at) VALUES ($1, 'Peinture', $2, $3)`, [
    fx.rooms.td5, at(MONTH, d5, '11:00'), at(MONTH, d5, '14:00'),
  ]);
  return { d1, d2, d5 };
}

describe('monthly occupancy', () => {
  it('computes booked / available room-hours within opening hours minus maintenance blocks', async () => {
    const { d1 } = await seedMonth();
    const rector = await as(fx.users.rector.email);
    const res = await rector.get(`/api/v1/analytics/occupancy/monthly?month=${MONTH}&buildingId=${fx.buildings.b}`);
    expect(res.status).toBe(200);
    const r = res.body.data;
    const open = openDays(MONTH).length;
    const roomHours = open * 11; // 07:30–18:30, Sunday–Thursday (RG-05)

    expect(r.openDays).toBe(open);
    expect(r.totals.rooms).toBe(4);
    expect(r.totals.blockedHours).toBe(3);
    expect(r.totals.availableHours).toBe(4 * roomHours - 3);
    expect(r.totals.bookedHours).toBe(5.5);
    expect(r.totals.occupancyRate).toBeCloseTo(5.5 / (4 * roomHours - 3), 4);
    // Bookings in the future: no attendance can be measured yet.
    expect(r.totals).toMatchObject({ bookingCount: 4, pastConfirmedBookings: 0, checkedInBookings: 0, checkinRate: null });

    const td4 = r.byRoom.find((x: { roomCode: string }) => x.roomCode === 'B-201');
    expect(td4).toMatchObject({ bookedHours: 3.5, availableHours: roomHours, bookingCount: 2, underutilized: true });
    const td5 = r.byRoom.find((x: { roomCode: string }) => x.roomCode === 'B-202');
    expect(td5).toMatchObject({ bookedHours: 2, blockedHours: 3, availableHours: roomHours - 3 });
    expect(r.byRoom.filter((x: { underutilized: boolean }) => x.underutilized).length).toBe(4);
    expect(r.byBuilding).toHaveLength(1);
    expect(r.byBuilding[0]).toMatchObject({ buildingCode: 'B', roomCount: 4, bookedHours: 5.5, underutilizedRooms: 4 });

    // Peak hour: 10:00 (td4 on d1 + td5 on d5 + half an hour on d2).
    const peak = [...r.byHour].sort((a, b) => b.bookedHours - a.bookedHours)[0];
    expect(peak).toMatchObject({ hour: 10, bookedHours: 2.5 });
    expect(r.byHour.find((h: { hour: number }) => h.hour === 11).bookedHours).toBe(1);
    expect(r.byHour).toHaveLength(12); // 07h (from 07:30) … 18h (until 18:30)
    const day1 = r.byDay.find((d: { date: string }) => d.date === `${MONTH}-${String(d1).padStart(2, '0')}`);
    expect(day1.bookedHours).toBe(3);
    expect(r.byDay).toHaveLength(daysIn(MONTH));
    expect(r.heatmap).toHaveLength(5 * 12);
    // byType counts whole bookings clipped to the month (not to opening hours).
    expect(r.byType).toEqual([{ bookingType: 'class', count: 4, bookedHours: 7.5 }]);
    expect(r.previous).toMatchObject({ month: monthFromNow(1), bookedHours: 0, occupancyRate: 0 });
  });

  it('excludes university holidays and vacations from the available hours (RG-04)', async () => {
    const [d1, d2] = openDays(MONTH);
    const date = (d: number) => `${MONTH}-${String(d).padStart(2, '0')}`;
    await pool.query(`INSERT INTO calendar_periods (kind, label, starts_on, ends_on) VALUES ('holiday', 'Jour férié', $1, $1), ('vacation', 'Vacances', $2, $2)`, [
      date(d1),
      date(d2),
    ]);
    const rector = await as(fx.users.rector.email);
    const r = (await rector.get(`/api/v1/analytics/occupancy/monthly?month=${MONTH}&buildingId=${fx.buildings.b}`)).body.data;
    expect(r.openDays).toBe(openDays(MONTH).length - 2);
    expect(r.totals.availableHours).toBe(4 * (openDays(MONTH).length - 2) * 11);
  });

  it('measures actual use separately from bookings, from check-ins of past bookings', async () => {
    const month = monthFromNow(-1);
    const [a, b] = openDays(month);
    const id1 = await insertBooking(fx.rooms.td1, month, a, '10:00', '11:00');
    await insertBooking(fx.rooms.td1, month, b, '10:00', '11:00');
    await pool.query(`INSERT INTO booking_checkins (booking_id, method) VALUES ($1, 'qr')`, [id1]);
    const rector = await as(fx.users.rector.email);
    const r = (await rector.get(`/api/v1/analytics/occupancy/monthly?month=${month}&buildingId=${fx.buildings.a}`)).body.data;
    expect(r.totals).toMatchObject({ bookingCount: 2, pastConfirmedBookings: 2, checkedInBookings: 1, checkinRate: 0.5, bookedHours: 2 });
    const td1 = r.byRoom.find((x: { roomCode: string }) => x.roomCode === 'A-101');
    expect(td1).toMatchObject({ checkinRate: 0.5, bookingCount: 2 });
  });

  it('is restricted to report viewers and scoped to their rooms', async () => {
    const { d1 } = await seedMonth();
    for (const email of [fx.users.teacher.email, fx.users.student.email, fx.users.ats.email, fx.users.labDirector.email]) {
      expect((await (await as(email)).get(`/api/v1/analytics/occupancy/monthly?month=${MONTH}`)).status).toBe(403);
    }

    const scoped = async (email: string) => (await (await as(email)).get(`/api/v1/analytics/occupancy/monthly?month=${MONTH}`)).body.data;
    expect((await scoped(fx.users.roomManager.email)).totals.rooms).toBe(9); // every room of the faculty
    expect((await scoped(fx.users.otherRoomManager.email)).totals.rooms).toBe(0);
    const math = await scoped(fx.users.headMath.email);
    expect(math.byRoom.map((x: { roomCode: string }) => x.roomCode).sort()).toEqual(['A-103', 'B-201', 'B-SMALL']);

    const other = await as(fx.users.otherRoomManager.email);
    expect((await other.get(`/api/v1/analytics/occupancy/monthly/rooms/${fx.rooms.td4}?month=${MONTH}`)).status).toBe(403);
    const manager = await as(fx.users.roomManager.email);
    const drill = await manager.get(`/api/v1/analytics/occupancy/monthly/rooms/${fx.rooms.td4}?month=${MONTH}`);
    expect(drill.status).toBe(200);
    expect(drill.body.data.room.bookedHours).toBe(3.5);
    expect(drill.body.data.byDay.find((d: { date: string }) => d.date === `${MONTH}-${String(d1).padStart(2, '0')}`).bookedHours).toBe(2);
    expect(drill.body.data.bookings).toHaveLength(2);
    expect(JSON.stringify(drill.body.data.bookings)).not.toMatch(/requester/);

    const bad = await manager.get('/api/v1/analytics/occupancy/monthly?month=2026-13');
    expect(bad.status).toBe(400);
  });
});
