import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { R2_KEY, R6_KEY, as, booking, getApp, resetDatabase, type Fixture } from './helpers';

/**
 * W4 — R2 sends a semester series: holidays and vacations are skipped with their label, the
 * Ramadan grid of the department is applied, the room must be assigned to the department
 * (shared amphi by weekly slots), and the whole flow is idempotent and traced (RG-16).
 */
let fx: Fixture;
const api = () => request(getApp());
const DAY = 86_400_000;

/** Next Monday at least 3 days ahead, 09:00 UTC (10:00 in Africa/Algiers). */
function firstMonday(): Date {
  const d = new Date(Date.now() + 3 * DAY);
  d.setUTCHours(9, 0, 0, 0);
  while (d.getUTCDay() !== 1) d.setTime(d.getTime() + DAY);
  return d;
}
const base = firstMonday();
const week = (k: number, minutes = 90, minuteShift = 0) => {
  const start = new Date(base.getTime() + (k - 1) * 7 * DAY + minuteShift * 60_000);
  return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60_000).toISOString() };
};
const localDate = (k: number) => week(k).startsAt.slice(0, 10);
const plusDays = (date: string, n: number) => new Date(new Date(`${date}T12:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);

const seriesBody = (extra: Record<string, unknown> = {}) => ({
  seriesRef: 'W4-INFO-ALGO-CM',
  departmentCode: 'INFO',
  sessionKind: 'td',
  course: { code: 'ALGO3', label: 'Algorithmique 3', group: 'L2 Info G1' },
  roomId: fx.rooms.td1,
  title: 'TD Algorithmique 3 — L2 Info G1',
  bookingType: 'class',
  headcount: 35,
  firstStartsAt: week(1).startsAt,
  firstEndsAt: week(1).endsAt,
  until: localDate(8),
  ...extra,
});

const submit = (body: object, key = R2_KEY) => api().post('/api/v1/external/booking-series').set('X-API-Key', key).send(body);

beforeAll(async () => {
  fx = await resetDatabase();
  // RG-04 university calendar shared with R2.
  await pool.query(
    `INSERT INTO calendar_periods (kind, label, starts_on, ends_on) VALUES
       ('holiday', 'Fête de test', $1, $1),
       ('vacation', 'Vacances de printemps (test)', $2, $3),
       ('ramadan', 'Ramadan (test)', $4, $5)`,
    [localDate(2), localDate(4), plusDays(localDate(5), 1), localDate(6), localDate(7)],
  );
  // Timetable grids of INFO: slot 2 is 10:00–11:30, 09:30–10:45 during Ramadan.
  await pool.query(
    `INSERT INTO department_timetable_slots (department_id, grid, slot_index, start_minute, end_minute) VALUES
       ($1, 'normal', 1, 480, 570), ($1, 'normal', 2, 600, 690),
       ($1, 'ramadan', 1, 510, 560), ($1, 'ramadan', 2, 570, 645)`,
    [fx.departments.info],
  );
  // The amphitheatre is shared: INFO on Monday morning, MATH on Monday afternoon (RG-02).
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO room_assignments (plan_id, room_id, mode) VALUES ($1, $2, 'shared') RETURNING id`,
    [fx.planId, fx.rooms.amphi],
  );
  await pool.query(
    `INSERT INTO room_assignment_slots (assignment_id, department_id, weekday, start_minute, end_minute) VALUES ($1, $2, 1, 480, 720), ($1, $3, 1, 780, 1080)`,
    [rows[0].id, fx.departments.info, fx.departments.math],
  );
});

describe('W4 — calendar of the semester', () => {
  let seriesId: string;

  it('skips holidays and vacations with their label and applies the Ramadan grid', async () => {
    const res = await submit(seriesBody());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const s = res.body.data;
    seriesId = s.id;
    expect(s.result.skipped).toEqual([
      { localDate: localDate(2), reason: 'HOLIDAY', label: 'Fête de test' },
      { localDate: localDate(4), reason: 'VACATION', label: 'Vacances de printemps (test)' },
      { localDate: localDate(5), reason: 'VACATION', label: 'Vacances de printemps (test)' },
    ]);
    expect(s.result.booked.map((o: { index: number }) => o.index)).toEqual([1, 3, 6, 7, 8]);
    expect(s.result.conflicts).toHaveLength(0);
    expect(s.summary).toMatchObject({ total: 5, confirmed: 5, unresolved: 0 });

    // Ramadan: 10:00–11:30 becomes 09:30–10:45 (local), the adjustment is explained.
    for (const k of [6, 7]) {
      const o = s.occurrences.find((x: { localDate: string }) => x.localDate === localDate(k));
      expect(o.adjustment).toContain('Grille Ramadan');
      expect(o.booking.startsAt).toBe(week(k, 75, -30).startsAt);
      expect(o.booking.endsAt).toBe(week(k, 75, -30).endsAt);
    }
    const normal = s.occurrences.find((x: { localDate: string }) => x.localDate === localDate(8));
    expect(normal.adjustment).toBeNull();
    expect(normal.booking).toMatchObject({ status: 'confirmed' });
    const { rows } = await pool.query(`SELECT is_edt, session_kind, department_id FROM bookings WHERE id = $1`, [normal.booking.id]);
    expect(rows[0]).toEqual({ is_edt: true, session_kind: 'td', department_id: fx.departments.info });
  });

  it('creates no booking on the skipped dates', async () => {
    const { rows } = await pool.query<{ d: string }>(
      `SELECT to_char(b.starts_at AT TIME ZONE 'Africa/Algiers', 'YYYY-MM-DD') AS d
         FROM booking_series_occurrences o JOIN bookings b ON b.id = o.booking_id WHERE o.series_id = $1 ORDER BY b.starts_at`,
      [seriesId],
    );
    expect(rows.map((r) => r.d)).toEqual([localDate(1), localDate(3), localDate(6), localDate(7), localDate(8)]);
  });

  it('shows the sessions in the calendar of R13 as EDT sessions of the department', async () => {
    const head = await as(fx.users.headInfo.email);
    const res = await head.get(`/api/v1/calendar?from=${encodeURIComponent(week(1).startsAt)}&to=${encodeURIComponent(week(8, 600).endsAt)}&roomId=${fx.rooms.td1}`);
    expect(res.status).toBe(200);
    const edt = res.body.data.events.filter((e: { isEdt?: boolean }) => e.isEdt);
    expect(edt).toHaveLength(5);
    expect(edt.every((e: { assignedDepartmentId: string }) => e.assignedDepartmentId === fx.departments.info)).toBe(true);
  });

  it('traces the submission in the audit log (RG-16)', async () => {
    const { rows } = await pool.query(`SELECT action, details FROM audit_logs WHERE entity_id = $1`, [seriesId]);
    expect(rows.map((r) => r.action)).toContain('booking_series.created');
  });

  it('a replay (same Idempotency-Key) creates no booking and no notification', async () => {
    const before = await pool.query<{ b: number; n: number }>(
      `SELECT (SELECT count(*)::int FROM bookings) AS b, (SELECT count(*)::int FROM notifications) AS n`,
    );
    const replay = await api()
      .post('/api/v1/external/booking-series')
      .set('X-API-Key', R2_KEY)
      .set('Idempotency-Key', 'W4-INFO-ALGO-CM')
      .send(seriesBody());
    expect(replay.status).toBe(200);
    expect(replay.body.data).toMatchObject({ id: seriesId, replayed: true });
    const after = await pool.query<{ b: number; n: number }>(
      `SELECT (SELECT count(*)::int FROM bookings) AS b, (SELECT count(*)::int FROM notifications) AS n`,
    );
    expect(after.rows[0]).toEqual(before.rows[0]);

    const wrongKey = await api().post('/api/v1/external/booking-series').set('X-API-Key', R2_KEY).set('Idempotency-Key', 'OTHER').send(seriesBody());
    expect(wrongKey.status).toBe(400);
  });

  it('refuses a series reaching beyond the semester', async () => {
    const res = await submit(seriesBody({ seriesRef: 'W4-TOO-LONG', until: plusDays(localDate(1), 200) }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('TEST-S1');
  });
});

describe('W4 — room assigned to the department (RG-02)', () => {
  it('books the INFO slot of the shared amphitheatre', async () => {
    const res = await submit(
      seriesBody({ seriesRef: 'W4-INFO-AMPHI', roomId: fx.rooms.amphi, sessionKind: 'cm', headcount: 150, firstStartsAt: week(1, 90, -60).startsAt, firstEndsAt: week(1, 90, -60).endsAt, until: localDate(1) }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.result.booked).toHaveLength(1);
  });

  it('returns a RG-02 conflict when INFO uses the MATH afternoon of the amphitheatre or a MATH room', async () => {
    const afternoon = week(1, 90, 300); // 15:00 local, MATH slot
    const amphi = await submit(
      seriesBody({ seriesRef: 'W4-INFO-AMPHI-PM', roomId: fx.rooms.amphi, sessionKind: 'cm', headcount: 150, firstStartsAt: afternoon.startsAt, firstEndsAt: afternoon.endsAt, until: localDate(1) }),
    );
    expect(amphi.status).toBe(201);
    expect(amphi.body.data.result.booked).toHaveLength(0);
    expect(amphi.body.data.result.conflicts[0]).toMatchObject({ code: 'ASSIGNMENT_SCOPE', rule: 'RG-02' });

    const mathRoom = await submit(seriesBody({ seriesRef: 'W4-INFO-IN-MATH', roomId: fx.rooms.td3, until: localDate(1) }));
    expect(mathRoom.status).toBe(201);
    expect(mathRoom.body.data.result.conflicts[0]).toMatchObject({ code: 'ASSIGNMENT_SCOPE', rule: 'RG-02' });
    // Alternatives proposed to R2 stay inside the department's rooms.
    const alternatives = mathRoom.body.data.result.conflicts[0].alternatives as { room: { id: string } }[];
    expect(alternatives.length).toBeGreaterThan(0);
    const infoRooms = [fx.rooms.td1, fx.rooms.td2, fx.rooms.meeting, fx.rooms.lab, fx.rooms.amphi];
    expect(alternatives.some((a) => infoRooms.includes(a.room.id))).toBe(true);
  });

  it('never lets the EDT use a central room of the rectorate', async () => {
    const res = await submit(seriesBody({ seriesRef: 'W4-INFO-CENTRAL', roomId: fx.rooms.auditorium, sessionKind: 'cm', headcount: 150, until: localDate(1) }));
    expect(res.status).toBe(201);
    expect(res.body.data.result.conflicts[0]).toMatchObject({ code: 'ASSIGNMENT_SCOPE', rule: 'RG-02' });
  });
});

describe('W4 — EMD and single EDT bookings (AP-02, AP-03, RG-07)', () => {
  const ext = (path: string) => api().post(path).set('X-API-Key', R2_KEY);

  it('an EMD uses the exam capacity of the room (RG-07)', async () => {
    const emd = week(3, 90, 300);
    const tooMany = await ext('/api/v1/external/bookings').send(booking(fx.rooms.td1, emd, { bookingType: 'exam', headcount: 30, departmentCode: 'INFO', externalRef: 'EMD-1' }));
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error.details.rule).toBe('RG-07');
    const ok = await ext('/api/v1/external/bookings').send(booking(fx.rooms.td1, emd, { bookingType: 'exam', headcount: 20, departmentCode: 'INFO', externalRef: 'EMD-1' }));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
  });

  it('the Idempotency-Key header makes a single booking request replay-safe', async () => {
    const s = week(1, 90, 300);
    const body = booking(fx.rooms.td2, s, { title: 'TP rattrapage', departmentCode: 'INFO' });
    const first = await ext('/api/v1/external/bookings').set('Idempotency-Key', 'EDT-IK-1').send(body);
    expect(first.status).toBe(201);
    const notifications = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM notifications')).rows[0].n;
    const replay = await ext('/api/v1/external/bookings').set('Idempotency-Key', 'EDT-IK-1').send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.data.booking.id).toBe(first.body.data.booking.id);
    expect(replay.body.data.warnings).toContain('IDEMPOTENT_REPLAY');
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE external_ref = 'EDT-IK-1'`);
    expect(rows[0].n).toBe(1);
    expect((await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM notifications')).rows[0].n).toBe(notifications);
  });

  it('AP-03: R2 cancels its booking by request key; replays are idempotent; another module cannot', async () => {
    const other = await api().post('/api/v1/external/bookings/EDT-IK-1/cancel').set('X-API-Key', R6_KEY).send({});
    expect(other.status).toBe(404);
    const res = await ext('/api/v1/external/bookings/EDT-IK-1/cancel').send({ reason: 'Séance supprimée de l’EDT' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ replayed: false, booking: { status: 'cancelled' } });
    const again = await ext('/api/v1/external/bookings/EDT-IK-1/cancel').send({});
    expect(again.status).toBe(200);
    expect(again.body.data.replayed).toBe(true);
  });

  it('AP-02 explains closed slots: holiday, vacation, closing hours', async () => {
    const holiday = week(2);
    const vacation = week(4);
    const friday = { startsAt: new Date(base.getTime() + 4 * DAY).toISOString(), endsAt: new Date(base.getTime() + 4 * DAY + 90 * 60_000).toISOString() };
    const res = await ext('/api/v1/availability/check').send({ roomIds: [fx.rooms.td2], slots: [holiday, vacation, friday] });
    expect(res.status).toBe(200);
    const byStart = new Map(res.body.data.results.map((r: { startsAt: string }) => [r.startsAt, r]));
    expect(byStart.get(holiday.startsAt)).toMatchObject({ available: false, status: 'holiday', rule: 'RG-04' });
    expect(byStart.get(vacation.startsAt)).toMatchObject({ available: false, status: 'vacation', rule: 'RG-04' });
    expect(byStart.get(friday.startsAt)).toMatchObject({ available: false, status: 'closed', rule: 'RG-05' });
  });

  it('the occupancy exposed to R2 equals the internal figures (single engine)', async () => {
    const from = encodeURIComponent(new Date(base.getTime() - DAY).toISOString());
    const to = encodeURIComponent(new Date(base.getTime() + 60 * DAY).toISOString());
    const external = await api().get(`/api/v1/external/occupancy?from=${from}&to=${to}&roomId=${fx.rooms.td1}`).set('X-API-Key', R2_KEY);
    const internal = await (await as(fx.users.dean.email)).get(`/api/v1/occupancy?from=${from}&to=${to}&roomId=${fx.rooms.td1}`);
    expect(external.status).toBe(200);
    expect(internal.status).toBe(200);
    expect(external.body.data.totals).toEqual(internal.body.data.totals);
    // 5 series sessions of 90 or 75 minutes + the EMD.
    expect(internal.body.data.totals.bookingCount).toBe(6);
    expect(internal.body.data.totals.reservedHours).toBeCloseTo(3 * 1.5 + 2 * 1.25 + 1.5, 5);
  });
});
