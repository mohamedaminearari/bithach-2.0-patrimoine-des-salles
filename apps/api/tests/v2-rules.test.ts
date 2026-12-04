import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { runScheduledJobs } from '../src/jobs/maintenance-reminders';
import { as, booking, confirmedBooking, getApp, localDate, openDay, R2_KEY, R6_KEY, resetDatabase, slot, type Fixture } from './helpers';

/** Business rules RG-01 … RG-11 of the CDC V2.0 (booking side). */
let fx: Fixture;
beforeEach(async () => {
  fx = await resetDatabase();
});

const api = () => request(getApp());
/** Local Algiers wall-clock time (UTC+1) on the n-th open day. */
const local = (n: number, hhmm: string, minutes = 90) => {
  const d = openDay(n).toISOString().slice(0, 10);
  const start = new Date(`${d}T${hhmm}:00+01:00`);
  return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60_000).toISOString() };
};
/** A date `days` ahead with the requested weekday (0 = Sunday … 6 = Saturday). */
const nextWeekday = (weekday: number, minDays = 3) => {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + minDays);
  while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const at = (date: string, hhmm: string, minutes = 90) => {
  const start = new Date(`${date}T${hhmm}:00+01:00`);
  return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60_000).toISOString() };
};

describe('RG-01 / RG-03 — ownership and room manager', () => {
  it('a central room belongs to the rectorate, which validates its bookings', async () => {
    const teacher = await as(fx.users.teacher.email);
    const room = (await teacher.get(`/api/v1/rooms/${fx.rooms.auditorium}`)).body.data;
    expect(room.owner).toMatchObject({ kind: 'rectorate', facultyId: null });
    const req = await teacher.post('/api/v1/bookings', booking(fx.rooms.auditorium, local(3, '10:00'), { bookingType: 'event', headcount: 120 }));
    expect(req.status).toBe(202);
    const id = req.body.data.booking.id;
    const notified = await pool.query(`SELECT user_id FROM notifications WHERE type = 'booking_requested' AND data->>'bookingId' = $1`, [id]);
    expect(notified.rows.map((r) => r.user_id)).toEqual([fx.users.rector.id]);
    // N2 and the faculty room manager have no authority over central rooms.
    expect((await (await as(fx.users.dean.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(403);
    expect((await (await as(fx.users.roomManager.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(403);
    expect((await (await as(fx.users.rector.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(200);
  });

  it('the managing department follows the published semester assignment (RG-02/RG-03), not a static field', async () => {
    // Reassign A-101 to MATH in the published plan (with a reason, versioned, notified).
    const dean = await as(fx.users.dean.email);
    const changed = await dean.put(`/api/v1/assignments/plans/${fx.planId}/rooms/${fx.rooms.td1}`, {
      mode: 'department',
      departmentId: fx.departments.math,
      reason: 'Besoin de salles supplémentaires en mathématiques',
    });
    expect(changed.status).toBe(200);
    const teacher = await as(fx.users.teacher.email);
    const req = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, local(2, '10:00'), { bookingType: 'meeting', headcount: 10 }));
    const id = req.body.data.booking.id;
    expect((await (await as(fx.users.headInfo.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(403);
    expect((await (await as(fx.users.headMath.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(200);
  });
});

describe('RG-04 — university calendar', () => {
  it('refuses holidays and vacations, except with a derogation granted by N2', async () => {
    const holiday = localDate(local(4, '10:00').startsAt);
    const vacation = localDate(local(5, '10:00').startsAt);
    await pool.query(
      `INSERT INTO calendar_periods (kind, label, starts_on, ends_on) VALUES ('holiday', 'Fête nationale', $1, $1), ('vacation', 'Vacances d''hiver', $2, $2)`,
      [holiday, vacation],
    );
    const head = await as(fx.users.headInfo.email);
    const onHoliday = await head.post('/api/v1/bookings', booking(fx.rooms.td1, local(4, '10:00')));
    expect(onHoliday.status).toBe(422);
    expect(onHoliday.body.error).toMatchObject({ code: 'CALENDAR_CLOSED', details: { rule: 'RG-04', holiday: 'Fête nationale' } });
    expect(onHoliday.body.error.message).toContain('RG-04');
    const onVacation = await head.post('/api/v1/bookings', booking(fx.rooms.td1, local(5, '10:00')));
    expect(onVacation.body.error.details).toMatchObject({ rule: 'RG-04', vacation: "Vacances d'hiver" });

    // Only N2 (or N3) grants a derogation for their faculty.
    expect((await head.post('/api/v1/university/derogations', { onDate: holiday, reason: 'Journée portes ouvertes' })).status).toBe(403);
    expect((await (await as(fx.users.otherDean.email)).post('/api/v1/university/derogations', { onDate: holiday, roomId: fx.rooms.td1, reason: 'x x x' })).status).toBe(403);
    const derogation = await (await as(fx.users.dean.email)).post('/api/v1/university/derogations', { onDate: holiday, roomId: fx.rooms.td1, reason: 'Journée portes ouvertes' });
    expect(derogation.status).toBe(201);
    const allowed = await head.post('/api/v1/bookings', booking(fx.rooms.td1, local(4, '10:00')));
    expect(allowed.status).toBe(201);
    expect(allowed.body.data.warnings).toContain('CALENDAR_DEROGATION');
    // The derogation covers that room only.
    expect((await head.post('/api/v1/bookings', booking(fx.rooms.td2, local(4, '10:00')))).status).toBe(422);
    const audit = await pool.query(`SELECT reason FROM audit_logs WHERE action = 'calendar.derogation_granted'`);
    expect(audit.rows[0].reason).toBe('Journée portes ouvertes');
  });

  it('exposes the calendar to R2 (API key) and lets only the rectorate import the kit file', async () => {
    const payload = {
      academicYear: '2099-2100',
      semesters: [{ code: '2099-S1', label: 'S1 2099', startsOn: '2099-09-13', endsOn: '2100-01-28' }],
      periods: [{ kind: 'holiday', label: 'Test', startsOn: '2099-11-01', endsOn: '2099-11-01' }],
    };
    expect((await (await as(fx.users.dean.email)).put('/api/v1/admin/university-calendar', payload)).status).toBe(403);
    const imported = await (await as(fx.users.rector.email)).put('/api/v1/admin/university-calendar', payload);
    expect(imported.status).toBe(200);
    expect(imported.body.data).toMatchObject({ semesters: 1, periods: 1 });
    const fromR2 = await api().get('/api/v1/university/calendar?from=2099-01-01&to=2100-12-31').set('X-API-Key', R2_KEY);
    expect(fromR2.status).toBe(200);
    expect(fromR2.body.data.periods).toEqual([expect.objectContaining({ kind: 'holiday', label: 'Test', startsOn: '2099-11-01' })]);
  });
});

describe('RG-05 — opening hours', () => {
  it('refuses Friday, Saturday and bookings outside 07:30–18:30, naming the rule', async () => {
    const head = await as(fx.users.headInfo.email);
    for (const s of [at(nextWeekday(5), '10:00'), at(nextWeekday(6), '10:00'), local(2, '07:00'), local(2, '17:30', 90)]) {
      const res = await head.post('/api/v1/bookings', booking(fx.rooms.td1, s));
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('OUTSIDE_OPENING_HOURS');
      expect(res.body.error.details.rule).toBe('RG-05');
    }
    expect((await head.post('/api/v1/bookings', booking(fx.rooms.td1, local(2, '07:30')))).status).toBe(201);
    expect((await head.post('/api/v1/bookings', booking(fx.rooms.td1, local(2, '17:00')))).status).toBe(201);
  });

  it('applies the hours of each building, editable by the registry managers only', async () => {
    const rector = await as(fx.users.rector.email);
    const days = [0, 1, 2, 3, 4].map((weekday) => ({ weekday, open: '08:00', close: '17:00' }));
    expect((await (await as(fx.users.headInfo.email)).put(`/api/v1/university/buildings/${fx.buildings.central}/opening-hours`, { days })).status).toBe(403);
    const set = await rector.put(`/api/v1/university/buildings/${fx.buildings.central}/opening-hours`, { days });
    expect(set.status).toBe(200);
    expect(set.body.data.usesDefault).toBe(false);
    const early = await rector.post('/api/v1/bookings', booking(fx.rooms.auditorium, local(3, '07:30'), { bookingType: 'event', headcount: 100 }));
    expect(early.status).toBe(422);
    expect(early.body.error.details.rule).toBe('RG-05');
    expect((await rector.post('/api/v1/bookings', booking(fx.rooms.auditorium, local(3, '08:00'), { bookingType: 'event', headcount: 100 }))).status).toBe(201);
  });
});

describe('RG-06 / RG-07 — room type and capacities', () => {
  it('refuses a room type incompatible with the usage (CM / TD / TP / visio)', async () => {
    const dean = await as(fx.users.dean.email);
    const tdInAmphi = await dean.post('/api/v1/bookings', booking(fx.rooms.amphi, local(2, '10:00'), { sessionKind: 'td' }));
    expect(tdInAmphi.status).toBe(422);
    expect(tdInAmphi.body.error).toMatchObject({ code: 'ROOM_TYPE_INCOMPATIBLE', details: { rule: 'RG-06' } });
    expect((await dean.post('/api/v1/bookings', booking(fx.rooms.amphi, local(2, '10:00'), { sessionKind: 'cm' }))).status).toBe(201);
    expect((await dean.post('/api/v1/bookings', booking(fx.rooms.td1, local(3, '10:00'), { sessionKind: 'tp' }))).status).toBe(422);
    expect((await dean.post('/api/v1/bookings', booking(fx.rooms.lab, local(3, '10:00'), { sessionKind: 'tp', headcount: 20 }))).status).toBe(201);
    // Visio requires a videoconference room or a room equipped with videoconference.
    expect((await dean.post('/api/v1/bookings', booking(fx.rooms.meeting, local(4, '10:00'), { sessionKind: 'visio', headcount: 10 }))).status).toBe(422);
  });

  it('uses the exam capacity (50 % by default, configurable per room) for exams', async () => {
    const head = await as(fx.users.headInfo.email);
    const room = (await head.get(`/api/v1/rooms/${fx.rooms.td1}`)).body.data;
    expect(room.examCapacity).toBe(20); // 50 % of 40
    const tooMany = await head.post('/api/v1/bookings', booking(fx.rooms.td1, local(2, '10:00'), { bookingType: 'exam', headcount: 25 }));
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error).toMatchObject({ code: 'CAPACITY_EXCEEDED', details: { rule: 'RG-07', examCapacity: 20 } });
    // A class of 25 fits the same room (maximal capacity 44).
    expect((await head.post('/api/v1/bookings', booking(fx.rooms.td1, local(3, '10:00'), { headcount: 25 }))).status).toBe(201);
    // The room manager sets an explicit exam capacity.
    expect((await (await as(fx.users.roomManager.email)).patch(`/api/v1/rooms/${fx.rooms.td1}`, { examCapacity: 30 })).status).toBe(200);
    expect((await head.post('/api/v1/bookings', booking(fx.rooms.td1, local(2, '10:00'), { bookingType: 'exam', headcount: 25 }))).status).toBe(201);
    // Search by exam capacity (SA-04).
    const search = await head.get('/api/v1/rooms?minExamCapacity=30&pageSize=50');
    expect(search.body.data.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining(['A-101', 'A-AMPHI']));
    expect(search.body.data.map((r: { code: string }) => r.code)).not.toContain('A-102');
  });
});

describe('RG-08 — priorities and exam periods', () => {
  it('outside exam periods a course outranks an exam; during exam periods the exam outranks the course', async () => {
    const s = local(3, '10:00');
    await confirmedBooking(fx.users.teacher.email, fx.users.headInfo.email, booking(fx.rooms.td1, s, { bookingType: 'exam', headcount: 18 }));
    const head = await as(fx.users.headInfo.email);
    const course = await head.post('/api/v1/bookings', booking(fx.rooms.td1, s, { title: 'Cours prioritaire' }));
    expect(course.status).toBe(202);
    expect(course.body.data.outcome).toBe('pending_arbitration');
    await head.patch(`/api/v1/bookings/${course.body.data.booking.id}/cancel`, {});

    // Same situation during an exam period: the course cannot challenge the exam.
    const day = localDate(s.startsAt);
    await pool.query(`INSERT INTO calendar_periods (kind, label, starts_on, ends_on) VALUES ('exam_period', 'Examens S1', $1, $1)`, [day]);
    const blocked = await head.post('/api/v1/bookings', booking(fx.rooms.td1, s, { title: 'Cours en période d’examens' }));
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details.rule).toBe('RG-06');
    expect(blocked.body.error.details.conflicts[0]).toMatchObject({ bookingType: 'exam', priority: 1 });

    // …and an exam challenges a course during the exam period.
    const s2 = local(3, '13:00');
    await pool.query(
      `INSERT INTO bookings (room_id, requester_id, department_id, title, booking_type, priority, status, headcount, starts_at, ends_at)
       VALUES ($1, $2, $3, 'Cours régulier', 'class', 1, 'confirmed', 30, $4, $5)`,
      [fx.rooms.td2, fx.users.teacher.id, fx.departments.info, s2.startsAt, s2.endsAt],
    );
    const exam = await head.post('/api/v1/bookings', booking(fx.rooms.td2, s2, { bookingType: 'exam', headcount: 18 }));
    expect(exam.body.data.outcome).toBe('pending_arbitration');
    expect(exam.body.data.booking.priority).toBe(1);
  });

  it('an intra-department arbitration is decided by the room manager (department head)', async () => {
    const s = local(4, '10:00');
    const meetingId = await confirmedBooking(fx.users.teacher.email, fx.users.headInfo.email, booking(fx.rooms.td1, s, { bookingType: 'meeting', headcount: 10 }));
    const exam = await (await as(fx.users.labDirector.email)).post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'event', headcount: 15 }));
    expect(exam.body.data.outcome).toBe('pending_arbitration');
    // M7: not between two departments → the room manager is asked (« réservation demandée »), not N2.
    const asked = await pool.query(`SELECT user_id, type FROM notifications WHERE data->>'arbitrationId' IS NOT NULL`);
    expect(asked.rows).toEqual([{ user_id: fx.users.headInfo.id, type: 'booking_requested' }]);
    const decided = await (await as(fx.users.headInfo.email)).post(`/api/v1/bookings/${exam.body.data.booking.id}/arbitrate`, {
      decision: 'favor_incoming',
      note: 'Manifestation prioritaire',
      relocateDisplaced: true,
    });
    expect(decided.status).toBe(200);
    const moved = await (await as(fx.users.teacher.email)).get(`/api/v1/bookings/${meetingId}`);
    expect(moved.body.data.lifecycleStatus).toBe('moved');
    expect((await pool.query(`SELECT type FROM notifications WHERE user_id = $1`, [fx.users.teacher.id])).rows.map((r) => r.type)).toContain('booking_relocated');
  });
});

describe('RG-09 / RG-10 — who books, notice and horizon', () => {
  it('requires 24 h notice and at most 90 days ahead, except for EDT (R2) and R6', async () => {
    const head = await as(fx.users.headInfo.email);
    const soon = new Date(Date.now() + 3 * 3600_000);
    const tomorrowish = { startsAt: soon.toISOString(), endsAt: new Date(soon.getTime() + 3600_000).toISOString() };
    const short = await head.post('/api/v1/bookings', booking(fx.rooms.td1, tomorrowish));
    expect(short.status).toBe(422);
    expect(short.body.error).toMatchObject({ code: 'INSUFFICIENT_NOTICE', details: { rule: 'RG-10' } });
    const far = at(nextWeekday(1, 95), '10:00');
    const tooFar = await head.post('/api/v1/bookings', booking(fx.rooms.td1, far));
    expect(tooFar.status).toBe(422);
    expect(tooFar.body.error).toMatchObject({ code: 'BOOKING_TOO_FAR', details: { rule: 'RG-10' } });
    // R2 (EDT) is exempt from the horizon (the semester of the fixture covers 120 days).
    const edt = await api()
      .post('/api/v1/external/bookings')
      .set('X-API-Key', R2_KEY)
      .send(booking(fx.rooms.td1, far, { externalRef: 'EDT-FAR', departmentCode: 'INFO' }));
    expect(edt.status).toBe(201);
    // R6 is exempt too, but its bookings are validated by the room manager (RG-09).
    const r6 = await api()
      .post('/api/v1/external/bookings')
      .set('X-API-Key', R6_KEY)
      .send(booking(fx.rooms.td5, at(nextWeekday(2, 95), '10:00'), { bookingType: 'event', externalRef: 'R6-FAR', headcount: 30 }));
    expect(r6.status).toBe(202);
    expect(r6.body.data.outcome).toBe('requested');
  });

  it('reminds the room manager after 48 h without decision (application clock)', async () => {
    const teacher = await as(fx.users.teacher.email);
    const req = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, local(8, '10:00'), { bookingType: 'meeting', headcount: 8 }));
    const id = req.body.data.booking.id;
    expect((await runScheduledJobs()).bookingReminders).toBe(0);
    const rector = await as(fx.users.rector.email);
    expect((await (await as(fx.users.teacher.email)).post('/api/v1/admin/clock/advance', { hours: 49 })).status).toBe(403);
    const advanced = await rector.post('/api/v1/admin/clock/advance', { hours: 49 });
    expect(advanced.status).toBe(200);
    expect(advanced.body.data.jobs.bookingReminders).toBe(1);
    const reminders = await pool.query(`SELECT user_id FROM notifications WHERE type = 'booking_reminder' AND data->>'bookingId' = $1`, [id]);
    expect(reminders.rows.map((r) => r.user_id)).toEqual([fx.users.headInfo.id]);
    // Sent once only.
    expect((await runScheduledJobs()).bookingReminders).toBe(0);
    const history = (await teacher.get(`/api/v1/bookings/${id}`)).body.data.history;
    expect(history.at(-1).note).toMatch(/Relance automatique/);
    expect((await rector.post('/api/v1/admin/clock/reset', {})).body.data.offsetSeconds).toBe(0);
  });
});

describe('RG-11 — actual occupancy', () => {
  it('counts an R2 session as used only when its call was opened; non-EDT holders declare the use', async () => {
    // Most recent open day (Sunday–Thursday) at least two days ago, 10:00 local.
    let back = -2;
    while (new Date(Date.now() + back * 86400_000).getUTCDay() > 4) back -= 1;
    const past = slot(back, 9);
    const insert = async (isEdt: boolean, ref: string | null) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO bookings (room_id, requester_id, department_id, title, booking_type, priority, status, headcount, starts_at, ends_at, is_edt, source, api_client_id, external_ref)
           VALUES ($1, $2, $3, 'Séance', 'class', 1, 'confirmed', 30, $4, $5, $6, $7, (SELECT id FROM api_clients WHERE code = 'R2' AND $6), $8) RETURNING id`,
          [isEdt ? fx.rooms.td1 : fx.rooms.td2, isEdt ? fx.users.svcR2.id : fx.users.teacher.id, fx.departments.info, past.startsAt, past.endsAt, isEdt, isEdt ? 'api' : 'web', ref],
        )
      ).rows[0].id;
    const r2 = await insert(true, 'EDT-PAST-1');
    const web = await insert(false, null);
    const calls = await api()
      .post('/api/v1/external/attendance')
      .set('X-API-Key', R2_KEY)
      .send({ events: [{ externalRef: 'EDT-PAST-1', openedAt: past.startsAt }, { externalRef: 'UNKNOWN', openedAt: past.startsAt }] });
    expect(calls.status).toBe(200);
    expect(calls.body.data).toMatchObject({ recorded: 1, duplicates: 0, unknown: [{ externalRef: 'UNKNOWN' }] });
    // Replay is ignored.
    const replay = await api().post('/api/v1/external/attendance').set('X-API-Key', R2_KEY).send({ events: [{ externalRef: 'EDT-PAST-1', openedAt: past.startsAt }] });
    expect(replay.body.data).toMatchObject({ recorded: 0, duplicates: 1 });
    expect((await api().post('/api/v1/external/attendance').set('X-API-Key', R6_KEY).send({ events: [{ bookingId: r2, openedAt: past.startsAt }] })).status).toBe(403);

    const teacher = await as(fx.users.teacher.email);
    // EDT usage cannot be declared by hand.
    expect((await (await as(fx.users.headInfo.email)).post(`/api/v1/bookings/${r2}/usage`, { used: true })).status).toBe(422);
    expect((await (await as(fx.users.teacher2.email)).post(`/api/v1/bookings/${web}/usage`, { used: false })).status).toBe(403);
    const declared = await teacher.post(`/api/v1/bookings/${web}/usage`, { used: false });
    expect(declared.status).toBe(200);
    expect(declared.body.data.usageStatus).toBe('not_used');

    const occupancy = await (await as(fx.users.rector.email)).get(
      `/api/v1/occupancy?from=${encodeURIComponent(new Date(Date.now() - 10 * 86400_000).toISOString())}&to=${encodeURIComponent(new Date().toISOString())}&buildingId=${fx.buildings.a}`,
    );
    const td1 = occupancy.body.data.rooms.find((r: { roomCode: string }) => r.roomCode === 'A-101');
    const td2 = occupancy.body.data.rooms.find((r: { roomCode: string }) => r.roomCode === 'A-102');
    expect(td1).toMatchObject({ reservedHours: 1.5, usedHours: 1.5 });
    expect(td2).toMatchObject({ reservedHours: 1.5, usedHours: 0, unknownHours: 0 });
    expect(td2.actualRate).toBe(0);
    expect(td2.reservedRate).toBeGreaterThan(0);
  });
});
