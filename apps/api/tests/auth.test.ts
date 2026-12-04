import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, getApp, PASSWORD, resetDatabase, type Fixture } from './helpers';

let fx: Fixture;
beforeAll(async () => {
  fx = await resetDatabase();
});

const refreshCookie = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('r13_rt='))!.split(';')[0];

describe('authentication', () => {
  it('logs in, sets HttpOnly cookies and returns the current user', async () => {
    const res = await request(getApp()).post('/api/v1/auth/login').send({ email: fx.users.teacher.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toEqual(expect.any(String));
    expect(res.body.data.user).toMatchObject({ email: fx.users.teacher.email, role: 'teacher' });
    expect(res.body.data.user).not.toHaveProperty('passwordHash');
    const cookies = ([] as string[]).concat(res.headers['set-cookie']);
    expect(cookies.find((c) => c.startsWith('r13_rt='))).toMatch(/HttpOnly/);
    expect(cookies.find((c) => c.startsWith('r13_rt='))).toMatch(/Path=\/api\/v1\/auth/);

    const me = await request(getApp()).get('/api/v1/auth/me').set('Authorization', `Bearer ${res.body.data.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.data.id).toBe(fx.users.teacher.id);
  });

  it('rejects wrong credentials with a generic error', async () => {
    const wrongPassword = await request(getApp()).post('/api/v1/auth/login').send({ email: fx.users.teacher.email, password: 'nope' });
    const unknownUser = await request(getApp()).post('/api/v1/auth/login').send({ email: 'ghost@test.local', password: 'nope' });
    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknownUser.body.error.message).toBe(wrongPassword.body.error.message);
  });

  it('refuses service accounts on the login form', async () => {
    const res = await request(getApp()).post('/api/v1/auth/login').send({ email: fx.users.svcR2.email, password: PASSWORD });
    expect(res.status).toBe(401);
  });

  it('protects routes and validates tokens', async () => {
    expect((await request(getApp()).get('/api/v1/rooms')).status).toBe(401);
    const bad = await request(getApp()).get('/api/v1/rooms').set('Authorization', 'Bearer not-a-jwt');
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_TOKEN');
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const login = await request(getApp()).post('/api/v1/auth/login').send({ email: fx.users.student.email, password: PASSWORD });
    const first = refreshCookie(login);

    const rotated = await request(getApp()).post('/api/v1/auth/refresh').set('Cookie', first);
    expect(rotated.status).toBe(200);
    const second = refreshCookie(rotated);
    expect(second).not.toBe(first);

    // Simulate a replay of the first token long after rotation (outside the grace window).
    await pool.query(`UPDATE refresh_tokens SET revoked_at = now() - interval '1 hour' WHERE revoked_at IS NOT NULL`);
    const replay = await request(getApp()).post('/api/v1/auth/refresh').set('Cookie', first);
    expect(replay.status).toBe(401);
    // The whole family is revoked: the legitimate token is no longer usable either.
    const afterReuse = await request(getApp()).post('/api/v1/auth/refresh').set('Cookie', second);
    expect(afterReuse.status).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const login = await request(getApp()).post('/api/v1/auth/login').send({ email: fx.users.ats.email, password: PASSWORD });
    const cookie = refreshCookie(login);
    expect((await request(getApp()).post('/api/v1/auth/logout').set('Cookie', cookie)).status).toBe(204);
    expect((await request(getApp()).post('/api/v1/auth/refresh').set('Cookie', cookie)).status).toBe(401);
  });

  it('self-registration only creates student accounts', async () => {
    const res = await request(getApp())
      .post('/api/v1/auth/register')
      .send({ email: 'new.student@test.local', password: 'Strong-Pass-123', firstName: 'Nouvel', lastName: 'Étudiant', role: 'rectorate' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('student');
  });
});

describe('role-based access control', () => {
  it('students cannot create rooms or edit priority rules', async () => {
    const student = await as(fx.users.student.email);
    const room = await student.post('/api/v1/rooms', {
      buildingId: fx.buildings.a,
      code: 'X-1',
      name: 'X',
      type: 'tutorial_room',
      floor: 0,
      capacity: 10,
      maxCapacity: 10,
    });
    expect(room.status).toBe(403);
    expect((await student.get('/api/v1/admin/users')).status).toBe(403);
    expect((await student.get('/api/v1/bookings/arbitrations')).status).toBe(403);
  });

  it('the faculty room manager (A3) edits the registry of their faculty only (SA-02)', async () => {
    const manager = await as(fx.users.roomManager.email);
    const payload = { code: 'B-NEW', name: 'Nouvelle salle', type: 'tutorial_room', floor: 1, capacity: 20, maxCapacity: 22, examCapacity: 12 };
    const created = await manager.post('/api/v1/rooms', { ...payload, buildingId: fx.buildings.b });
    expect(created.status).toBe(201);
    expect(created.body.data.examCapacity).toBe(12);
    expect(created.body.data.owner).toMatchObject({ kind: 'faculty', facultyId: fx.facultyId });
    // Central rooms belong to the rectorate (RG-01).
    expect((await manager.post('/api/v1/rooms', { ...payload, code: 'R-NEW', buildingId: fx.buildings.central })).status).toBe(403);
    expect((await manager.patch(`/api/v1/rooms/${fx.rooms.td4}`, { name: 'B-201 rénovée' })).status).toBe(200);
    const other = await as(fx.users.otherRoomManager.email);
    expect((await other.patch(`/api/v1/rooms/${fx.rooms.td1}`, { name: 'Renommée' })).status).toBe(403);
    const rector = await as(fx.users.rector.email);
    expect((await rector.patch(`/api/v1/rooms/${fx.rooms.auditorium}`, { description: 'Salle centrale' })).status).toBe(200);
  });

  it('maintenance staff, department heads and lab directors only read the registry (matrix ◎)', async () => {
    for (const email of [fx.users.ats.email, fx.users.maintManager.email, fx.users.headInfo.email, fx.users.labDirector.email, fx.users.teacher.email]) {
      const client = await as(email);
      expect((await client.get(`/api/v1/rooms/${fx.rooms.td1}`)).status).toBe(200);
      expect((await client.patch(`/api/v1/rooms/${fx.rooms.td1}`, { description: 'non' })).status).toBe(403);
      expect((await client.put(`/api/v1/rooms/${fx.rooms.lab}/equipment`, { equipment: [{ code: 'network', quantity: 24 }] })).status).toBe(403);
    }
  });

  it('only the rectorate edits priority rules and changes roles, with an audit trail', async () => {
    const dean = await as(fx.users.dean.email);
    const rector = await as(fx.users.rector.email);
    const rules = (await rector.get('/api/v1/admin/priority-rules')).body.data;
    const payload = {
      rules: rules.map((r: Record<string, unknown>) => ({
        bookingType: r.bookingType,
        priority: r.priority,
        label: r.label,
        description: r.description,
        requiresApproval: r.requiresApproval,
        canTriggerArbitration: r.canTriggerArbitration,
        allowedRoles: r.allowedRoles,
        maxDurationMinutes: r.maxDurationMinutes,
        minNoticeMinutes: r.minNoticeMinutes,
        examPeriodPriority: r.examPeriodPriority,
      })),
    };
    expect((await dean.put('/api/v1/admin/priority-rules', payload)).status).toBe(403);
    expect((await rector.put('/api/v1/admin/priority-rules', payload)).status).toBe(200);

    expect((await dean.patch(`/api/v1/admin/users/${fx.users.student.id}/role`, { role: 'teacher' })).status).toBe(403);
    expect((await rector.patch(`/api/v1/admin/users/${fx.users.student2.id}/role`, { role: 'teacher' })).status).toBe(200);
    expect((await rector.patch(`/api/v1/admin/users/${fx.users.rector.id}/role`, { role: 'student' })).status).toBe(403);

    const audit = await rector.get('/api/v1/admin/audit-logs');
    expect(audit.body.data.map((a: { action: string }) => a.action)).toEqual(
      expect.arrayContaining(['priority_rules.updated', 'user.role_updated']),
    );
  });

  it('role changes apply immediately (user reloaded from the database on each request)', async () => {
    const rector = await as(fx.users.rector.email);
    const teacher = await as(fx.users.teacher2.email);
    expect((await teacher.get('/api/v1/admin/users')).status).toBe(403);
    await rector.patch(`/api/v1/admin/users/${fx.users.teacher2.id}/role`, { role: 'faculty_head', facultyId: fx.facultyId });
    expect((await teacher.get('/api/v1/admin/users')).status).toBe(200);
  });
});
