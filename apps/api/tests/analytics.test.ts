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
/** Local Algiers time (UTC+1, no DST). */
const at = (month: string, day: number, time: string) => new Date(`${month}-${String(day).padStart(2, '0')}T${time}:00+01:00`).toISOString();

const MONTH = monthFromNow(2);

async function seedMonth() {
  const teacher = await as(fx.users.teacher.email);
  const book = async (roomId: string, day: number, from: string, to: string) => {
    const res = await teacher.post('/api/v1/bookings', {
      roomId, title: 'Séance', bookingType: 'class', headcount: 10, startsAt: at(MONTH, day, from), endsAt: at(MONTH, day, to),
    });
    expect(res.status).toBe(201);
  };
  await book(fx.rooms.td4, 3, '10:00', '12:00'); // 2 h
  await book(fx.rooms.td4, 5, '09:00', '10:30'); // 1.5 h
  await book(fx.rooms.td5, 3, '18:00', '20:00'); // only 18–19 is within opening hours: 1 h
  await book(fx.rooms.td5, 10, '10:00', '12:00'); // 11–12 is blocked below: 1 h
  await pool.query(`INSERT INTO room_blocks (room_id, reason, starts_at, ends_at) VALUES ($1, 'Peinture', $2, $3)`, [
    fx.rooms.td5, at(MONTH, 10, '11:00'), at(MONTH, 10, '14:00'),
  ]);
}

describe('monthly occupancy', () => {
  it('computes booked / available room-hours within opening hours minus maintenance blocks', async () => {
    await seedMonth();
    const rector = await as(fx.users.rector.email);
    const res = await rector.get(`/api/v1/analytics/occupancy/monthly?month=${MONTH}&buildingId=${fx.buildings.b}`);
    expect(res.status).toBe(200);
    const r = res.body.data;
    const days = daysIn(MONTH);
    const roomHours = days * 11; // 08:00–19:00, no closed weekday in tests

    expect(r.openDays).toBe(days);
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

    // Peak hour: 10:00 (td4 day 3 + td5 day 10 + half an hour on day 5).
    const peak = [...r.byHour].sort((a, b) => b.bookedHours - a.bookedHours)[0];
    expect(peak).toMatchObject({ hour: 10, bookedHours: 2.5 });
    expect(r.byHour.find((h: { hour: number }) => h.hour === 11).bookedHours).toBe(1);
    expect(r.byHour).toHaveLength(11);
    const day3 = r.byDay.find((d: { date: string }) => d.date === `${MONTH}-03`);
    expect(day3.bookedHours).toBe(3);
    expect(r.byDay).toHaveLength(days);
    expect(r.heatmap).toHaveLength(7 * 11);
    // byType counts whole bookings clipped to the month (not to opening hours).
    expect(r.byType).toEqual([{ bookingType: 'class', count: 4, bookedHours: 7.5 }]);
    expect(r.previous).toMatchObject({ month: monthFromNow(1), bookedHours: 0, occupancyRate: 0 });
  });

  it('measures actual use separately from bookings, from check-ins of past bookings', async () => {
    const month = monthFromNow(-1);
    const insert = async (day: number, checkedIn: boolean) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO bookings (room_id, requester_id, title, booking_type, priority, status, headcount, starts_at, ends_at)
         VALUES ($1, $2, 'Cours passé', 'class', 1, 'confirmed', 20, $3, $4) RETURNING id`,
        [fx.rooms.td1, fx.users.teacher.id, at(month, day, '10:00'), at(month, day, '11:00')],
      );
      if (checkedIn) await pool.query(`INSERT INTO booking_checkins (booking_id, method) VALUES ($1, 'qr')`, [rows[0].id]);
    };
    await insert(2, true);
    await insert(3, false);
    const rector = await as(fx.users.rector.email);
    const r = (await rector.get(`/api/v1/analytics/occupancy/monthly?month=${month}&buildingId=${fx.buildings.a}`)).body.data;
    expect(r.totals).toMatchObject({ bookingCount: 2, pastConfirmedBookings: 2, checkedInBookings: 1, checkinRate: 0.5, bookedHours: 2 });
    const td1 = r.byRoom.find((x: { roomCode: string }) => x.roomCode === 'A-101');
    expect(td1).toMatchObject({ checkinRate: 0.5, bookingCount: 2 });
  });

  it('is restricted to report viewers and scoped to their rooms', async () => {
    await seedMonth();
    const teacher = await as(fx.users.teacher.email);
    expect((await teacher.get(`/api/v1/analytics/occupancy/monthly?month=${MONTH}`)).status).toBe(403);
    const student = await as(fx.users.student.email);
    expect((await student.get(`/api/v1/analytics/occupancy/monthly?month=${MONTH}`)).status).toBe(403);

    const scoped = async (email: string) => (await (await as(email)).get(`/api/v1/analytics/occupancy/monthly?month=${MONTH}`)).body.data;
    expect((await scoped(fx.users.ats.email)).totals.rooms).toBe(9);
    expect((await scoped(fx.users.atsB.email)).totals.rooms).toBe(4);
    const math = await scoped(fx.users.headMath.email);
    expect(math.byRoom.map((x: { roomCode: string }) => x.roomCode).sort()).toEqual(['A-103', 'B-201', 'B-SMALL']);

    const atsB = await as(fx.users.atsB.email);
    expect((await atsB.get(`/api/v1/analytics/occupancy/monthly/rooms/${fx.rooms.td1}?month=${MONTH}`)).status).toBe(403);
    const drill = await atsB.get(`/api/v1/analytics/occupancy/monthly/rooms/${fx.rooms.td4}?month=${MONTH}`);
    expect(drill.status).toBe(200);
    expect(drill.body.data.room.bookedHours).toBe(3.5);
    expect(drill.body.data.byDay.find((d: { date: string }) => d.date === `${MONTH}-03`).bookedHours).toBe(2);
    expect(drill.body.data.bookings).toHaveLength(2);
    expect(JSON.stringify(drill.body.data.bookings)).not.toMatch(/requester/);

    const bad = await atsB.get('/api/v1/analytics/occupancy/monthly?month=2026-13');
    expect(bad.status).toBe(400);
  });
});
