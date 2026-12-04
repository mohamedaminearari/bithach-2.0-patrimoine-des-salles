import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { R2_KEY, R6_KEY, as, getApp, resetDatabase, type Fixture } from './helpers';

/**
 * W1 — semester room assignment (M2, RG-02, RG-03, AT-01..AT-04): the room manager prepares a
 * draft (copy of the previous semester), the faculty (N2) validates and publishes, department
 * heads are notified and R2 only sees the rooms of the department.
 */
let fx: Fixture;
let nextSemesterId: string;
let planId: string;
const api = '/api/v1/assignments';

const day = (offset: number) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  fx = await resetDatabase();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO semesters (code, label, academic_year, starts_on, ends_on) VALUES ('TEST-S2', 'Semestre suivant', '2026-2027', $1, $2) RETURNING id`,
    [day(121), day(240)],
  );
  nextSemesterId = rows[0].id;
});

describe('W1 step 1 — preparation (AT-03)', () => {
  it('suggests the previous semester as the copy source', async () => {
    const res = await (await as(fx.users.roomManager.email)).get(`${api}/semesters/${nextSemesterId}/previous`);
    expect(res.status).toBe(200);
    expect(res.body.data.code).toBe('TEST-S1');
  });

  it('the room manager copies the previous assignment into an editable draft', async () => {
    const res = await (await as(fx.users.roomManager.email)).post(`${api}/plans`, { semesterId: nextSemesterId, copyFromSemesterId: fx.semesterId });
    expect(res.status).toBe(201);
    planId = res.body.data.id;
    expect(res.body.data.status).toBe('draft');
    expect(res.body.data.copiedFrom.semesterCode).toBe('TEST-S1');
    const byRoom = new Map<string, { mode: string; departmentId: string | null }>(
      res.body.data.assignments.map((a: { room: { id: string }; mode: string; departmentId: string | null }) => [a.room.id, a]),
    );
    expect(byRoom.get(fx.rooms.td1)).toMatchObject({ mode: 'department', departmentId: fx.departments.info });
    expect(byRoom.get(fx.rooms.td3)).toMatchObject({ mode: 'department', departmentId: fx.departments.math });
    expect(byRoom.get(fx.rooms.amphi)?.mode).toBe('faculty');
    // Central rooms never appear in a faculty plan (RG-01).
    expect(byRoom.has(fx.rooms.auditorium)).toBe(false);
    expect(res.body.data.permissions).toEqual({ canEdit: true, canPublish: false });
    expect(res.body.data.timeline.map((s: { key: string }) => s.key)).toContain('publish');

    const audit = await pool.query(`SELECT action FROM audit_logs WHERE entity_id = $1`, [planId]);
    expect(audit.rows.map((r) => r.action)).toContain('assignment.copied');
  });

  it('refuses a second plan for the same faculty and semester', async () => {
    const res = await (await as(fx.users.dean.email)).post(`${api}/plans`, { semesterId: nextSemesterId });
    expect(res.status).toBe(409);
  });

  it('refuses preparation outside the faculty or by non-managers', async () => {
    expect((await (await as(fx.users.otherRoomManager.email)).post(`${api}/plans`, { semesterId: nextSemesterId, facultyId: fx.facultyId })).status).toBe(403);
    expect((await (await as(fx.users.headInfo.email)).post(`${api}/plans`, { semesterId: nextSemesterId })).status).toBe(403);
  });
});

describe('W1 step 2 — allocation (RG-02, AT-02)', () => {
  it('shares the amphitheatre by weekly slots and rejects overlapping slots of two departments', async () => {
    const manager = await as(fx.users.roomManager.email);
    const overlap = await manager.put(`${api}/plans/${planId}/rooms/${fx.rooms.amphi}`, {
      mode: 'shared',
      slots: [
        { departmentId: fx.departments.info, weekday: 0, start: '08:00', end: '12:00' },
        { departmentId: fx.departments.math, weekday: 0, start: '10:00', end: '14:00' },
      ],
    });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.details.rule).toBe('RG-02');

    const ok = await manager.put(`${api}/plans/${planId}/rooms/${fx.rooms.amphi}`, {
      mode: 'shared',
      slots: [
        { departmentId: fx.departments.info, weekday: 0, start: '08:00', end: '12:00' },
        { departmentId: fx.departments.math, weekday: 0, start: '12:00', end: '16:00' },
        { departmentId: fx.departments.math, weekday: 1, start: '08:00', end: '12:00' },
      ],
    });
    expect(ok.status).toBe(200);
    const amphi = ok.body.data.assignments.find((a: { room: { id: string } }) => a.room.id === fx.rooms.amphi);
    expect(amphi.mode).toBe('shared');
    expect(amphi.slots).toHaveLength(3);
  });

  it('only an amphitheatre can be shared, and departments must belong to the faculty', async () => {
    const manager = await as(fx.users.roomManager.email);
    const td = await manager.put(`${api}/plans/${planId}/rooms/${fx.rooms.td5}`, {
      mode: 'shared',
      slots: [{ departmentId: fx.departments.info, weekday: 0, start: '08:00', end: '12:00' }],
    });
    expect(td.status).toBe(400);
    const foreign = await manager.put(`${api}/plans/${planId}/rooms/${fx.rooms.td5}`, { mode: 'department', departmentId: fx.departments.other });
    expect(foreign.status).toBe(400);
    const central = await manager.put(`${api}/plans/${planId}/rooms/${fx.rooms.auditorium}`, { mode: 'department', departmentId: fx.departments.info });
    expect(central.status).toBe(400);
  });

  it('assigns B-202 to INFO in the draft', async () => {
    const res = await (await as(fx.users.roomManager.email)).put(`${api}/plans/${planId}/rooms/${fx.rooms.td5}`, {
      mode: 'department',
      departmentId: fx.departments.info,
    });
    expect(res.status).toBe(200);
  });

  it('a department head does not see a draft', async () => {
    expect((await (await as(fx.users.headInfo.email)).get(`${api}/plans/${planId}`)).status).toBe(403);
    const list = await (await as(fx.users.headInfo.email)).get(`${api}/plans?semesterId=${nextSemesterId}`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(0);
  });
});

describe('W1 step 3 — validation and publication (AT-04)', () => {
  it('the room manager cannot publish', async () => {
    expect((await (await as(fx.users.roomManager.email)).post(`${api}/plans/${planId}/publish`, {})).status).toBe(403);
  });

  it('the dean of another faculty cannot publish nor read it', async () => {
    const other = await as(fx.users.otherDean.email);
    expect((await other.post(`${api}/plans/${planId}/publish`, {})).status).toBe(403);
    expect((await other.get(`${api}/plans/${planId}`)).status).toBe(403);
  });

  it('the dean (N2) publishes; every department head of the faculty is notified once', async () => {
    const res = await (await as(fx.users.dean.email)).post(`${api}/plans/${planId}/publish`, { note: 'Validé en conseil' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('published');
    expect(res.body.data.version).toBe(1);
    const notes = await pool.query<{ user_id: string }>(`SELECT user_id FROM notifications WHERE type = 'assignment_published'`);
    expect(notes.rows.map((r) => r.user_id).sort()).toEqual([fx.users.headInfo.id, fx.users.headMath.id].sort());
    const audit = await pool.query(`SELECT reason, after_state FROM audit_logs WHERE entity_id = $1 AND action = 'assignment.published'`, [planId]);
    expect(audit.rows[0].reason).toBe('Validé en conseil');
    expect(audit.rows[0].after_state).toMatchObject({ status: 'published' });

    expect((await (await as(fx.users.dean.email)).post(`${api}/plans/${planId}/publish`, {})).status).toBe(409);
  });

  it('a department head reads the published plan, restricted to its rooms, without editing', async () => {
    const head = await as(fx.users.headMath.email);
    const res = await head.get(`${api}/plans/${planId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.permissions).toEqual({ canEdit: false, canPublish: false });
    const rooms = res.body.data.assignments.map((a: { room: { id: string } }) => a.room.id);
    expect(rooms).toEqual(expect.arrayContaining([fx.rooms.td3, fx.rooms.td4, fx.rooms.amphi]));
    expect(rooms).not.toContain(fx.rooms.td1);
    expect((await head.put(`${api}/plans/${planId}/rooms/${fx.rooms.td4}`, { mode: 'faculty', reason: 'test' })).status).toBe(403);
  });

  it('after publication the room manager can no longer edit; N2 must give a reason (RG-16)', async () => {
    expect((await (await as(fx.users.roomManager.email)).put(`${api}/plans/${planId}/rooms/${fx.rooms.td4}`, { mode: 'faculty', reason: 'Travaux' })).status).toBe(403);
    const dean = await as(fx.users.dean.email);
    expect((await dean.put(`${api}/plans/${planId}/rooms/${fx.rooms.td4}`, { mode: 'faculty' })).status).toBe(400);
    const res = await dean.put(`${api}/plans/${planId}/rooms/${fx.rooms.td4}`, { mode: 'faculty', reason: 'Salle reprise par la faculté' });
    expect(res.status).toBe(200);
    expect(res.body.data.version).toBe(2);
    const audit = await pool.query(
      `SELECT reason, before_state, after_state FROM audit_logs WHERE entity_id = $1 AND action = 'assignment.room_updated' ORDER BY created_at DESC LIMIT 1`,
      [planId],
    );
    expect(audit.rows[0].reason).toBe('Salle reprise par la faculté');
    expect(audit.rows[0].before_state).toMatchObject({ mode: 'department', departmentId: fx.departments.math });
    expect(audit.rows[0].after_state).toMatchObject({ mode: 'faculty' });
  });

  it.each(['student', 'teacher', 'labDirector', 'ats'] as const)('%s has no access to the assignment module', async (who) => {
    const res = await (await as(fx.users[who].email)).get(`${api}/plans`);
    expect(res.status).toBe(403);
  });
});

describe('RG-03 — room sheet shows the assignment in force today', () => {
  it('returns the department of the published plan covering today, or the faculty', async () => {
    const teacher = await as(fx.users.teacher.email);
    const td1 = await teacher.get(`/api/v1/rooms/${fx.rooms.td1}`);
    expect(td1.body.data.currentAssignment).toMatchObject({ semesterCode: 'TEST-S1', mode: 'department', departmentId: fx.departments.info });
    const td5 = await teacher.get(`/api/v1/rooms/${fx.rooms.td5}`);
    expect(td5.body.data.currentAssignment).toMatchObject({ semesterCode: 'TEST-S1', mode: 'faculty', departmentId: null });
    const central = await teacher.get(`/api/v1/rooms/${fx.rooms.auditorium}`);
    expect(central.body.data.currentAssignment).toBeNull();
  });
});

describe('AP-01 — R2 only sees the rooms of the department', () => {
  const ext = (url: string) => request(getApp()).get(url).set('X-API-Key', R2_KEY);

  it('lists the INFO rooms and the INFO slots of the shared amphi for the next semester', async () => {
    const res = await ext(`/api/v1/external/rooms?departmentCode=INFO&semesterCode=TEST-S2`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.planStatus).toBe('published');
    const codes = res.body.data.rooms.map((r: { code: string }) => r.code).sort();
    expect(codes).toEqual(['A-101', 'A-102', 'A-AMPHI', 'A-REU', 'B-202', 'B-LAB']);
    const amphi = res.body.data.rooms.find((r: { code: string }) => r.code === 'A-AMPHI');
    expect(amphi.slots).toEqual([{ weekday: 0, start: '08:00', end: '12:00', departmentCode: 'INFO' }]);
    expect(amphi.examCapacity).toBeGreaterThan(0);
  });

  it('MATH no longer sees B-201 once the faculty took it back', async () => {
    const res = await ext(`/api/v1/external/rooms?departmentCode=MATH&semesterCode=TEST-S2`);
    expect(res.status).toBe(200);
    const codes = res.body.data.rooms.map((r: { code: string }) => r.code);
    expect(codes).not.toContain('B-201');
    expect(codes).toContain('A-103');
  });

  it('the rooms are empty for a semester without a published assignment', async () => {
    await pool.query(`UPDATE room_assignment_plans SET status = 'draft', published_at = NULL WHERE id = $1`, [planId]);
    const res = await ext(`/api/v1/external/rooms?departmentCode=INFO&semesterCode=TEST-S2`);
    expect(res.status).toBe(200);
    expect(res.body.data.rooms).toHaveLength(0);
    await pool.query(`UPDATE room_assignment_plans SET status = 'published', published_at = now() WHERE id = $1`, [planId]);
  });

  it('R6 lists the central rooms of the rectorate, and a whole faculty can be listed', async () => {
    const central = await request(getApp()).get('/api/v1/external/rooms?central=true&semesterCode=TEST-S2').set('X-API-Key', R6_KEY);
    expect(central.status).toBe(200);
    expect(central.body.data.rooms.map((r: { code: string; mode: string }) => [r.code, r.mode])).toEqual([['R-AUDI', 'central']]);
    const faculty = await ext(`/api/v1/external/rooms?facultyId=${fx.facultyId}&semesterCode=TEST-S2`);
    expect(faculty.status).toBe(200);
    expect(faculty.body.data.rooms).toHaveLength(9);
  });

  it('requires an API key', async () => {
    const res = await request(getApp()).get(`/api/v1/external/rooms?departmentCode=INFO`);
    expect(res.status).toBe(401);
  });
});
