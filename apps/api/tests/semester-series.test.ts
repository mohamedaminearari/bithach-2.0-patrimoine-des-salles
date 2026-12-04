import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, confirmedBooking, resetDatabase, type Fixture } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await resetDatabase();
});

/** Local date (Africa/Algiers ≈ UTC+1, far from midnight at 10:00) `days` after the first Monday ≥ 14 days ahead. */
function semesterDay(days: number): string {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + 14);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const at = (date: string, time: string) => new Date(`${date}T${time}:00+01:00`).toISOString();

/** Mondays and Wednesdays over four weeks, 10:00–11:30 local: 8 dates. */
const body = (extra: Record<string, unknown> = {}) => ({
  roomId: fx.rooms.td1,
  title: 'Algorithmique — TD groupe 2',
  bookingType: 'class',
  headcount: 30,
  startsOn: semesterDay(0),
  endsOn: semesterDay(25),
  weekdays: [1, 3],
  startTime: '10:00',
  endTime: '11:30',
  excludeDates: [semesterDay(14)],
  ...extra,
});

async function seedObstacles() {
  // Same-priority class on Wednesday #1 → plain conflict (validated by the INFO head, RG-03).
  await confirmedBooking(fx.users.teacher2.email, fx.users.headInfo.email, {
    roomId: fx.rooms.td1, title: 'Cours existant', bookingType: 'class', headcount: 20,
    startsAt: at(semesterDay(2), '10:00'), endsAt: at(semesterDay(2), '11:30'),
  });
  // Lower-priority meeting on Wednesday #2 → arbitration.
  const meetingId = await confirmedBooking(fx.users.teacher2.email, fx.users.headInfo.email, {
    roomId: fx.rooms.td1, title: 'Réunion pédagogique', bookingType: 'meeting', headcount: 10,
    startsAt: at(semesterDay(9), '10:30'), endsAt: at(semesterDay(9), '11:00'),
  });
  // Maintenance block on Wednesday #3.
  await pool.query(`INSERT INTO room_blocks (room_id, reason, starts_at, ends_at) VALUES ($1, 'Remplacement vidéoprojecteur', $2, $3)`, [
    fx.rooms.td1, at(semesterDay(16), '08:00'), at(semesterDay(16), '18:00'),
  ]);
  return { meetingId };
}

describe('semester series — preview', () => {
  it('expands the selected weekdays and predicts conflicts, arbitration, blocks and exclusions', async () => {
    await seedObstacles();
    const teacher = await as(fx.users.headInfo.email);
    const res = await teacher.post('/api/v1/booking-series/preview', body());
    expect(res.status).toBe(200);
    const preview = res.body.data;
    expect(preview.errors).toEqual([]);
    expect(preview.occurrences.map((o: { localDate: string; status: string }) => [o.localDate, o.status])).toEqual([
      [semesterDay(0), 'available'],
      [semesterDay(2), 'conflict'],
      [semesterDay(7), 'available'],
      [semesterDay(9), 'arbitration'],
      [semesterDay(14), 'excluded'],
      [semesterDay(16), 'blocked'],
      [semesterDay(21), 'available'],
      [semesterDay(23), 'available'],
    ]);
    expect(preview.totals).toMatchObject({ total: 8, available: 4, conflict: 1, arbitration: 1, excluded: 1, blocked: 1, bookable: 5 });
    expect(preview.occurrences[1].conflicts[0]).toMatchObject({ bookingType: 'class', title: 'Cours existant' });
    expect(preview.occurrences[0].startsAt).toBe(at(semesterDay(0), '10:00'));
    // Preview never writes anything.
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM booking_series`);
    expect(rows[0].n).toBe(0);
  });

  it('reports series-level rule violations (role, opening hours, capacity)', async () => {
    const student = await as(fx.users.student.email);
    const res = await student.post('/api/v1/booking-series/preview', body({ startTime: '07:00', endTime: '08:30', headcount: 60 }));
    expect(res.status).toBe(200);
    const codes = res.body.data.errors.map((e: { code: string }) => e.code);
    expect(codes).toEqual(expect.arrayContaining(['BOOKING_TYPE_NOT_ALLOWED', 'OUTSIDE_OPENING_HOURS', 'CAPACITY_EXCEEDED']));
    expect(res.body.data.totals.bookable).toBe(0);
    // RG-09: students never book.
    const create = await student.post('/api/v1/booking-series', body({ startTime: '07:00', endTime: '08:30', headcount: 60 }));
    expect(create.status).toBe(403);
    const teacher = await as(fx.users.teacher.email);
    const outside = await teacher.post('/api/v1/booking-series', body({ startTime: '07:00', endTime: '08:30' }));
    expect(outside.status).toBe(422);
    expect(outside.body.error.code).toBe('OUTSIDE_OPENING_HOURS');
  });

  it('validates the definition', async () => {
    const teacher = await as(fx.users.teacher.email);
    const res = await teacher.post('/api/v1/booking-series/preview', body({ weekdays: [], endTime: '09:00' }));
    expect(res.status).toBe(400);
  });
});

describe('semester series — submission and lifecycle', () => {
  it('books every date through the booking engine and records rejected ones (partial success)', async () => {
    const { meetingId } = await seedObstacles();
    const teacher = await as(fx.users.headInfo.email);
    const res = await teacher.post('/api/v1/booking-series', body());
    expect(res.status).toBe(201);
    const series = res.body.data;
    expect(series.summary).toMatchObject({ total: 7, confirmed: 4, pendingArbitration: 1, unresolved: 2, notProcessed: 0 });
    expect(series.skipped).toEqual([{ localDate: semesterDay(14), reason: 'EXCLUDED' }]);
    expect(series.weekdays).toEqual([1, 3]);
    expect(series.startTime).toBe('10:00');
    const byDate = Object.fromEntries(series.occurrences.map((o: { localDate: string }) => [o.localDate, o]));
    expect(byDate[semesterDay(2)].lastError.code).toBe('BOOKING_CONFLICT');
    expect(byDate[semesterDay(16)].lastError.code).toBe('ROOM_BLOCKED');
    expect(byDate[semesterDay(9)].booking.arbitrationId).toBeTruthy();

    // Occurrences are regular bookings (no duplicate entity) and the meeting is untouched.
    const { rows } = await pool.query(
      `SELECT b.status FROM booking_series_occurrences o JOIN bookings b ON b.id = o.booking_id WHERE o.series_id = $1`,
      [series.id],
    );
    expect(rows.length).toBe(5);
    const meeting = await pool.query('SELECT status FROM bookings WHERE id = $1', [meetingId]);
    expect(meeting.rows[0].status).toBe('confirmed');
    // Web series stay out of the R2/N1 integration listing.
    const { rows: apiSeries } = await pool.query(`SELECT count(*)::int AS n FROM booking_series WHERE source = 'web' AND api_client_id IS NULL`);
    expect(apiSeries[0].n).toBe(1);
  });

  it('requested occurrences go through the approval workflow (single notification, manager approval)', async () => {
    const student = await as(fx.users.teacher.email);
    const res = await student.post('/api/v1/booking-series', body({ bookingType: 'meeting', excludeDates: [], title: 'Réunions de suivi' }));
    expect(res.status).toBe(201);
    const series = res.body.data;
    expect(series.summary).toMatchObject({ total: 8, requested: 8 });
    expect(series.permissions.canApprove).toBe(false);

    const { rows: notifications } = await pool.query(
      `SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND type = 'booking_requested'`,
      [fx.users.headInfo.id],
    );
    expect(notifications[0].n).toBe(1);

    // Out-of-scope manager cannot approve.
    const headMath = await as(fx.users.headMath.email);
    expect((await headMath.post(`/api/v1/booking-series/${series.id}/approve`, {})).status).toBe(403);

    const headInfo = await as(fx.users.headInfo.email);
    const approved = await headInfo.post(`/api/v1/booking-series/${series.id}/approve`, { note: 'OK pour le semestre' });
    expect(approved.status).toBe(200);
    expect(approved.body.data).toMatchObject({ processed: 8, succeeded: 8, failed: [] });
    expect(approved.body.data.series.summary).toMatchObject({ confirmed: 8, requested: 0 });
  });

  it('supports cancelling one occurrence, rebooking it elsewhere, relocating and cancelling the series', async () => {
    const teacher = await as(fx.users.headInfo.email);
    const created = await teacher.post('/api/v1/booking-series', body({ excludeDates: [] }));
    const series = created.body.data;
    expect(series.summary.confirmed).toBe(8);

    // Cancel a single occurrence with the existing booking endpoint.
    const second = series.occurrences.find((o: { index: number }) => o.index === 2);
    const cancel = await teacher.patch(`/api/v1/bookings/${second.booking.id}/cancel`, { reason: 'Jour férié' });
    expect(cancel.status).toBe(200);
    let detail = (await teacher.get(`/api/v1/booking-series/${series.id}`)).body.data;
    expect(detail.summary).toMatchObject({ confirmed: 7, unresolved: 1 });
    expect(detail.permissions.canRebook).toBe(true);

    // Rebook it in another room.
    const rebook = await teacher.post(`/api/v1/booking-series/${series.id}/occurrences/2/rebook`, { roomId: fx.rooms.td2 });
    expect(rebook.status).toBe(200);
    const rebooked = rebook.body.data.occurrences.find((o: { index: number }) => o.index === 2);
    expect(rebooked.status).toBe('confirmed');
    expect(rebooked.booking.room.id).toBe(fx.rooms.td2);
    expect(rebooked.resolution).toBeNull();

    // Another teacher cannot see or manage the series.
    const other = await as(fx.users.teacher2.email);
    expect((await other.get(`/api/v1/booking-series/${series.id}`)).status).toBe(403);
    expect((await other.post(`/api/v1/booking-series/${series.id}/cancel`, {})).status).toBe(403);

    // Relocate the rest of the series from the third week.
    const relocate = await teacher.post(`/api/v1/booking-series/${series.id}/relocate`, { roomId: fx.rooms.td5, fromDate: semesterDay(14) });
    expect(relocate.status).toBe(200);
    expect(relocate.body.data.succeeded).toBe(4);
    detail = relocate.body.data.series;
    expect(detail.occurrences.filter((o: { booking: { room: { id: string } } }) => o.booking.room.id === fx.rooms.td5).length).toBe(4);

    // Cancel the whole series.
    const cancelAll = await teacher.post(`/api/v1/booking-series/${series.id}/cancel`, { reason: 'Fin du module' });
    expect(cancelAll.status).toBe(200);
    expect(cancelAll.body.data.succeeded).toBe(8);
    expect(cancelAll.body.data.series.cancelledAt).not.toBeNull();
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM booking_series_occurrences o JOIN bookings b ON b.id = o.booking_id
        WHERE o.series_id = $1 AND b.status = 'cancelled'`,
      [series.id],
    );
    expect(rows[0].n).toBe(8);
    const list = await teacher.get('/api/v1/booking-series');
    expect(list.body.data).toEqual([]);
    const withCancelled = await teacher.get('/api/v1/booking-series?includeCancelled=true');
    expect(withCancelled.body.data.length).toBe(1);
  });

  it('conflict checks stay transactional: concurrent single bookings never double-book an occurrence', async () => {
    // Both requesters are entitled to validate A-101 (INFO head, faculty N2): both race for confirmed slots.
    const teacher = await as(fx.users.headInfo.email);
    const teacher2 = await as(fx.users.dean.email);
    const [seriesRes, single] = await Promise.all([
      teacher.post('/api/v1/booking-series', body({ excludeDates: [] })),
      teacher2.post('/api/v1/bookings', {
        roomId: fx.rooms.td1, title: 'Cours concurrent', bookingType: 'class', headcount: 20,
        startsAt: at(semesterDay(7), '10:00'), endsAt: at(semesterDay(7), '11:30'),
      }),
    ]);
    expect(seriesRes.status).toBe(201);
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM bookings WHERE room_id = $1 AND status = 'confirmed'
         AND period && tstzrange($2::timestamptz, $3::timestamptz)`,
      [fx.rooms.td1, at(semesterDay(7), '10:00'), at(semesterDay(7), '11:30')],
    );
    expect(rows[0].n).toBe(1);
    const occurrence = seriesRes.body.data.occurrences.find((o: { localDate: string }) => o.localDate === semesterDay(7));
    // Exactly one of the two requests won the slot.
    if (single.status === 201) {
      expect(occurrence.status).toBe('unresolved');
      expect(occurrence.lastError.code).toBe('BOOKING_CONFLICT');
    } else {
      expect(single.status).toBe(409);
      expect(occurrence.status).toBe('confirmed');
    }
  });
});
