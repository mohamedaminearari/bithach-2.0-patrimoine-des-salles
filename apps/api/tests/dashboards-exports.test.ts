import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { R2_KEY, R6_KEY, as, booking, getApp, openDay, resetDatabase, type Fixture } from './helpers';

/**
 * M8 / M9 — role dashboards (TB-01..TB-04), D-01..D-05 exports and their scope (N-02 matrix):
 * one occupancy engine, so the dashboards, /occupancy, the exports and the external API agree.
 */
let fx: Fixture;
const DAY = 86_400_000;
const first = openDay(3);
const from = new Date(first.getTime() - 2 * DAY).toISOString();
const to = new Date(first.getTime() + 10 * DAY).toISOString();
const range = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
const at = (dayOffset: number, hourUtc: number, minutes = 90) => {
  const s = new Date(first.getTime() + dayOffset * DAY);
  s.setUTCHours(hourUtc, 0, 0, 0);
  return { startsAt: s.toISOString(), endsAt: new Date(s.getTime() + minutes * 60_000).toISOString() };
};
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

beforeAll(async () => {
  fx = await resetDatabase();
  const r2 = (roomId: string, s: { startsAt: string; endsAt: string }, dept: string, ref: string) =>
    request(getApp()).post('/api/v1/external/bookings').set('X-API-Key', R2_KEY).send(booking(roomId, s, { departmentCode: dept, externalRef: ref, sessionKind: 'td' }));
  expect((await r2(fx.rooms.td1, at(0, 8), 'INFO', 'DB-1')).status).toBe(201);
  expect((await r2(fx.rooms.td2, at(0, 10), 'INFO', 'DB-2')).status).toBe(201);
  expect((await r2(fx.rooms.td3, at(0, 8), 'MATH', 'DB-3')).status).toBe(201);
  const central = await request(getApp())
    .post('/api/v1/external/bookings')
    .set('X-API-Key', R6_KEY)
    .send(booking(fx.rooms.auditorium, at(0, 9, 120), { title: 'Conférence', bookingType: 'event', headcount: 200, externalRef: 'R6-CONF', sessionKind: 'cm' }));
  // RG-09: R6 events in central rooms are validated by the rectorate.
  expect(central.status).toBe(202);
  const approved = await (await as(fx.users.rector.email)).post(`/api/v1/bookings/${central.body.data.booking.id}/approve`, {});
  expect(approved.body.data.status).toBe('confirmed');
  await pool.query(
    `INSERT INTO inventory_assets (inventory_number, designation, category, condition, entry_date, room_id)
     VALUES ('MGX-FST-2020-00001', 'Table étudiant', 'mobilier', 'good', '2020-09-01', $1),
            ('MGX-FST-2020-00002', 'Chaise; modèle "A"', 'mobilier', 'fair', '2020-09-01', $1)`,
    [fx.rooms.td1],
  );
});

describe('M9 — dashboards by role and scope', () => {
  it('a department head sees its department only, whatever the query says', async () => {
    const res = await (await as(fx.users.headInfo.email)).get(`/api/v1/dashboards/department?${range}&departmentId=${fx.departments.math}`);
    expect(res.status).toBe(200);
    expect(res.body.data.department.code).toBe('INFO');
    const codes = res.body.data.occupancy.rooms.map((r: { roomCode: string }) => r.roomCode);
    expect(codes).toEqual(expect.arrayContaining(['A-101', 'A-102']));
    expect(codes).not.toContain('A-103');
    expect(res.body.data.occupancy.totals.bookingCount).toBe(2);
  });

  it.each(['student', 'teacher', 'labDirector'] as const)('%s has no dashboard', async (who) => {
    expect((await (await as(fx.users[who].email)).get(`/api/v1/dashboards/department?${range}`)).status).toBe(403);
    expect((await (await as(fx.users[who].email)).get(`/api/v1/dashboards/faculty?${range}`)).status).toBe(403);
  });

  it('the faculty dashboard equals /occupancy for the same scope and period', async () => {
    const dean = await as(fx.users.dean.email);
    const dash = await dean.get(`/api/v1/dashboards/faculty?${range}`);
    expect(dash.status).toBe(200);
    expect(dash.body.data.faculty.code).toBe('FST');
    const occ = await dean.get(`/api/v1/occupancy?${range}&facultyId=${fx.facultyId}`);
    expect(occ.status).toBe(200);
    expect(dash.body.data.occupancy.totals).toEqual(occ.body.data.totals);
    expect(dash.body.data.occupancy.totals.bookingCount).toBe(3);
    expect(dash.body.data.property.assets).toBe(2);
    const byDept = Object.fromEntries(dash.body.data.byDepartment.map((d: { departmentName: string; bookingCount: number }) => [d.departmentName, d.bookingCount]));
    expect(byDept).toMatchObject({ Informatique: 2, 'Mathématiques': 1 });
  });

  it('a dean cannot read another faculty (the facultyId parameter is ignored)', async () => {
    const other = await (await as(fx.users.otherDean.email)).get(`/api/v1/dashboards/faculty?${range}&facultyId=${fx.facultyId}`);
    expect(other.status).toBe(200);
    expect(other.body.data.faculty.code).toBe('FDR');
    expect(other.body.data.occupancy.totals.bookingCount).toBe(0);
    expect((await (await as(fx.users.otherDean.email)).get(`/api/v1/dashboards/department?${range}&departmentId=${fx.departments.info}`)).status).toBe(403);
    expect((await (await as(fx.users.dean.email)).get(`/api/v1/dashboards/rectorate?${range}`)).status).toBe(403);
  });

  it('the rectorate totals are the sum of the faculties and the central rooms', async () => {
    const res = await (await as(fx.users.rector.email)).get(`/api/v1/dashboards/rectorate?${range}`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    const sum = (k: 'reservedHours' | 'bookingCount' | 'availableHours' | 'rooms') =>
      d.faculties.reduce((s: number, f: Record<string, number>) => s + f[k], 0) + d.central[k];
    expect(d.totals.bookingCount).toBe(4);
    expect(d.central.bookingCount).toBe(1);
    for (const k of ['reservedHours', 'bookingCount', 'availableHours', 'rooms'] as const) expect(d.totals[k]).toBeCloseTo(sum(k), 5);
  });

  it('the maintenance dashboard is for maintenance staff, N2 and N3', async () => {
    expect((await (await as(fx.users.maintManager.email)).get('/api/v1/dashboards/maintenance')).status).toBe(200);
    expect((await (await as(fx.users.ats.email)).get('/api/v1/dashboards/maintenance')).status).toBe(200);
    expect((await (await as(fx.users.headInfo.email)).get('/api/v1/dashboards/maintenance')).status).toBe(403);
    expect((await (await as(fx.users.teacher.email)).get('/api/v1/dashboards/maintenance')).status).toBe(403);
  });
});

describe('M8 — exports', () => {
  it('D-01 room sheet and D-02 weekly plan are PDF documents', async () => {
    const teacher = await as(fx.users.teacher.email);
    const sheet = await teacher.get(`/api/v1/exports/rooms/${fx.rooms.td1}/fact-sheet`).buffer(true).parse(binary);
    expect(sheet.status).toBe(200);
    expect(sheet.headers['content-type']).toBe('application/pdf');
    expect(sheet.headers['content-disposition']).toMatch(/attachment; filename=".+\.pdf"/);
    expect((sheet.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const week = localWeek(first);
    const plan = await teacher.get(`/api/v1/exports/rooms/${fx.rooms.td1}/weekly-plan?week=${week}`).buffer(true).parse(binary);
    expect(plan.status).toBe(200);
    expect((plan.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('D-03 inventory CSV: UTF-8 BOM, « ; » separator, quoted values', async () => {
    const res = await (await as(fx.users.student.email)).get(`/api/v1/exports/inventory?format=csv&roomId=${fx.rooms.td1}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    const lines = res.text.slice(1).split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0].split(';').length).toBeGreaterThan(4);
    expect(lines[2]).toContain('"Chaise; modèle ""A"""');
    expect((await (await as(fx.users.student.email)).get('/api/v1/exports/inventory?format=csv')).status).toBe(400);
  });

  it('D-04 monthly report follows the scope of the viewer', async () => {
    const month = new Date(first.getTime() + 3600_000).toISOString().slice(0, 7);
    expect((await (await as(fx.users.teacher.email)).get(`/api/v1/exports/occupancy/monthly?format=csv&month=${month}`)).status).toBe(403);
    const head = await (await as(fx.users.headInfo.email)).get(`/api/v1/exports/occupancy/monthly?format=csv&month=${month}`);
    expect(head.status).toBe(200);
    const rooms = head.text.slice(1).split('\r\n').slice(1).map((l) => l.split(';')[0]);
    expect(rooms).toEqual(expect.arrayContaining(['A-101', 'A-102']));
    expect(rooms).not.toContain('A-103');
    expect(rooms).not.toContain('R-AUDI');
    const pdf = await (await as(fx.users.rector.email)).get(`/api/v1/exports/occupancy/monthly?format=pdf&month=${month}`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('D-05 assignment table: one line per room, shared slots listed; hidden from teachers', async () => {
    const { rows } = await pool.query<{ id: string }>(`INSERT INTO room_assignments (plan_id, room_id, mode) VALUES ($1, $2, 'shared') RETURNING id`, [fx.planId, fx.rooms.amphi]);
    await pool.query(
      `INSERT INTO room_assignment_slots (assignment_id, department_id, weekday, start_minute, end_minute) VALUES ($1, $2, 0, 480, 720), ($1, $3, 0, 780, 1020)`,
      [rows[0].id, fx.departments.info, fx.departments.math],
    );
    const res = await (await as(fx.users.dean.email)).get(`/api/v1/exports/assignments/${fx.planId}?format=csv`);
    expect(res.status).toBe(200);
    const lines = res.text.slice(1).split('\r\n');
    expect(lines[0]).toBe('salle;type;capacite;capacite_examen;attribution;creneaux_partages');
    expect(lines).toHaveLength(1 + 9); // every room of the faculty, central room excluded
    const amphi = lines.find((l) => l.startsWith('A-AMPHI;'))!;
    expect(amphi).toContain('Amphi partagé');
    expect(amphi).toContain('INFO');
    expect(amphi).toContain('MATH');
    expect((await (await as(fx.users.teacher.email)).get(`/api/v1/exports/assignments/${fx.planId}?format=csv`)).status).toBe(403);
    expect((await (await as(fx.users.otherDean.email)).get(`/api/v1/exports/assignments/${fx.planId}?format=csv`)).status).toBe(403);
  });

  it('API keys cannot download human exports', async () => {
    const res = await request(getApp()).get(`/api/v1/exports/rooms/${fx.rooms.td1}/fact-sheet`).set('X-API-Key', R2_KEY);
    expect([401, 403]).toContain(res.status);
  });
});

/** Sunday (local) of the week containing `d`. */
function localWeek(d: Date): string {
  const local = new Date(d.getTime() + 3600_000);
  local.setUTCDate(local.getUTCDate() - local.getUTCDay());
  return local.toISOString().slice(0, 10);
}
