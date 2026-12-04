import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { env } from '../src/config/env';
import { runScheduledJobs } from '../src/jobs/maintenance-reminders';
import { flushOutbox, resetEmailTransport } from '../src/modules/notifications/email.service';
import { as, getApp, resetDatabase, slot, type Fixture } from './helpers';
import { startSmtpSink } from './smtp-sink';

/**
 * W3 / M5 V2: RG-12 deadlines, RG-13 escalation (deadline exceeded → maintenance manager,
 * doubled → faculty SG) driven by the application clock, recurrent breakdowns, N-02 e-mails
 * through SMTP, agent vs manager rights, final cost, and the RG-15 inventory.
 */
let fx: Fixture;
let sink: Awaited<ReturnType<typeof startSmtpSink>>;
const saved = { host: env.SMTP_HOST, port: env.SMTP_PORT };

async function report(email: string, fields: Record<string, string>) {
  const user = await as(email);
  let req = request(getApp()).post('/api/v1/maintenance/tickets').set('Authorization', `Bearer ${user.token}`);
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  return req;
}

beforeAll(async () => {
  fx = await resetDatabase();
  sink = await startSmtpSink();
  env.SMTP_HOST = '127.0.0.1';
  env.SMTP_PORT = sink.port;
  resetEmailTransport();
});

afterAll(async () => {
  env.SMTP_HOST = saved.host;
  env.SMTP_PORT = saved.port;
  resetEmailTransport();
  await (await as(fx.users.rector.email)).post('/api/v1/admin/clock/reset', {});
  await sink.close();
});

describe('RG-15 — inventory', () => {
  let assetId: string;

  it('the room manager registers an asset with its R7 MGx number', async () => {
    const manager = await as(fx.users.roomManager.email);
    const bad = await manager.post('/api/v1/inventory/assets', { inventoryNumber: 'chaise 12', designation: 'Chaise', entryDate: '2024-09-01', roomId: fx.rooms.td1 });
    expect(bad.status).toBe(400);
    const res = await manager.post('/api/v1/inventory/assets', {
      inventoryNumber: 'mgx-fst-2024-00001',
      designation: 'Vidéoprojecteur Epson',
      category: 'audiovisuel',
      entryDate: '2024-09-01',
      roomId: fx.rooms.td1,
      unitValue: 85000,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.inventoryNumber).toBe('MGX-FST-2024-00001');
    assetId = res.body.data.id;
    const dup = await manager.post('/api/v1/inventory/assets', { inventoryNumber: 'MGX-FST-2024-00001', designation: 'Doublon', entryDate: '2024-09-01', roomId: fx.rooms.td2 });
    expect(dup.status).toBe(409);
  });

  it('only registry editors of the faculty create or move assets', async () => {
    const body = { inventoryNumber: 'MGX-FST-2024-00002', designation: 'Table', entryDate: '2024-09-01', roomId: fx.rooms.td1 };
    expect((await (await as(fx.users.teacher.email)).post('/api/v1/inventory/assets', body)).status).toBe(403);
    expect((await (await as(fx.users.headInfo.email)).post('/api/v1/inventory/assets', body)).status).toBe(403);
    expect((await (await as(fx.users.otherRoomManager.email)).post('/api/v1/inventory/assets', body)).status).toBe(403);
    expect((await (await as(fx.users.otherRoomManager.email)).post(`/api/v1/inventory/assets/${assetId}/move`, { toRoomId: fx.rooms.td2, reason: 'Test' })).status).toBe(403);
    // Read access for everyone (« lecture par tous »).
    const list = await (await as(fx.users.student.email)).get(`/api/v1/inventory/assets?roomId=${fx.rooms.td1}`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
  });

  it('a moved asset appears in the new room with its history, and the move is audited', async () => {
    const manager = await as(fx.users.roomManager.email);
    const moved = await manager.post(`/api/v1/inventory/assets/${assetId}/move`, { toRoomId: fx.rooms.td3, reason: 'Remplacement du projecteur de A-103' });
    expect(moved.status).toBe(200);
    expect(moved.body.data.room.id).toBe(fx.rooms.td3);
    const detail = await manager.get(`/api/v1/inventory/assets/${assetId}`);
    expect(detail.body.data.history.map((h: { toRoom: { code: string } }) => h.toRoom.code)).toEqual(expect.arrayContaining(['A-101', 'A-103']));
    expect((await manager.get(`/api/v1/inventory/assets?roomId=${fx.rooms.td1}`)).body.data).toHaveLength(0);
    const audit = await pool.query(`SELECT before_state, after_state, reason FROM audit_logs WHERE action = 'inventory.moved' AND entity_id = $1`, [assetId]);
    expect(audit.rows[0]).toMatchObject({ before_state: { roomCode: 'A-101' }, after_state: { roomCode: 'A-103' } });
    expect((await manager.post(`/api/v1/inventory/assets/${assetId}/move`, { toRoomId: fx.rooms.td3, reason: 'Encore' })).status).toBe(400);
  });

  it('a ticket can name an asset only if it is in the reported room', async () => {
    const wrong = await report(fx.users.teacher.email, { roomId: fx.rooms.td1, title: 'Projecteur HS', description: 'Ne s’allume plus', urgency: 'normal', category: 'audiovisual', inventoryAssetId: assetId });
    expect(wrong.status).toBe(400);
    const ok = await report(fx.users.teacher.email, { roomId: fx.rooms.td3, title: 'Projecteur HS', description: 'Ne s’allume plus', urgency: 'normal', category: 'audiovisual', inventoryAssetId: assetId });
    expect(ok.status).toBe(201);
    expect(ok.body.data.inventoryAsset).toMatchObject({ inventoryNumber: 'MGX-FST-2024-00001' });
  });
});

describe('RG-12 / RG-13 — deadlines and escalation with the application clock', () => {
  let ticketId: string;

  it('an urgent ticket gets a 24 h deadline', async () => {
    const res = await report(fx.users.teacher.email, { roomId: fx.rooms.td2, title: 'Fuite d’eau au plafond', description: 'Infiltration au-dessus du tableau', urgency: 'urgent', category: 'plumbing' });
    expect(res.status).toBe(201);
    ticketId = res.body.data.id;
    expect(Math.round((new Date(res.body.data.dueAt).getTime() - new Date(res.body.data.createdAt).getTime()) / 3600_000)).toBe(24);
    expect(res.body.data).toMatchObject({ overdue: false, escalationLevel: 0 });
    expect((await runScheduledJobs()).escalations).toBe(0);
  });

  it('deadline exceeded → level 1, maintenance manager notified in-app and by e-mail', async () => {
    const before = sink.mails.length;
    const advanced = await (await as(fx.users.rector.email)).post('/api/v1/admin/clock/advance', { hours: 25 });
    expect(advanced.status).toBe(200);
    expect(advanced.body.data.jobs.escalations).toBe(1);
    await flushOutbox();
    const t = await (await as(fx.users.maintManager.email)).get(`/api/v1/maintenance/tickets/${ticketId}`);
    expect(t.body.data).toMatchObject({ overdue: true, escalationLevel: 1 });
    const notes = await pool.query(`SELECT user_id FROM notifications WHERE type = 'maintenance_escalated' AND data->>'ticketId' = $1`, [ticketId]);
    expect(notes.rows.map((r) => r.user_id)).toEqual([fx.users.maintManager.id]);
    const outbox = await pool.query(`SELECT to_address, status FROM email_outbox WHERE event_type = 'maintenance_escalated'`);
    expect(outbox.rows).toEqual([{ to_address: fx.users.maintManager.email, status: 'sent' }]);
    const mails = sink.mails.slice(before);
    expect(mails).toHaveLength(1);
    expect(mails[0].to).toEqual([fx.users.maintManager.email]);
    expect(mails[0].data).toContain('Subject:');
    // Overdue filter of the list (RG-12).
    const overdue = await (await as(fx.users.maintManager.email)).get('/api/v1/maintenance/tickets?overdue=true');
    expect(overdue.body.data.map((x: { id: string }) => x.id)).toContain(ticketId);
  });

  it('deadline doubled → level 2, faculty SG (N2) added; nothing is sent twice', async () => {
    const before = sink.mails.length;
    const advanced = await (await as(fx.users.dean.email)).post('/api/v1/admin/clock/advance', { hours: 24 });
    expect(advanced.status).toBe(200);
    expect(advanced.body.data.jobs.escalations).toBe(1);
    await flushOutbox();
    const level2 = await pool.query(
      `SELECT user_id FROM notifications WHERE type = 'maintenance_escalated' AND data->>'ticketId' = $1 AND (data->>'level')::int = 2`,
      [ticketId],
    );
    expect(level2.rows.map((r) => r.user_id).sort()).toEqual([fx.users.maintManager.id, fx.users.dean.id].sort());
    expect(sink.mails.slice(before).flatMap((m) => m.to).sort()).toEqual([fx.users.dean.email, fx.users.maintManager.email].sort());
    const events = await pool.query(`SELECT message FROM maintenance_ticket_events WHERE ticket_id = $1 AND event_type = 'escalation'`, [ticketId]);
    expect(events.rows).toHaveLength(2);

    const replay = await runScheduledJobs();
    expect(replay.escalations).toBe(0);
    await flushOutbox();
    expect(sink.mails.length).toBe(before + 2);
    const audit = await pool.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'maintenance.escalated' AND entity_id = $1`, [ticketId]);
    expect(audit.rows[0].n).toBe(2);
  });

  it('only N2 / N3 drive the clock', async () => {
    expect((await (await as(fx.users.maintManager.email)).post('/api/v1/admin/clock/advance', { hours: 1 })).status).toBe(403);
    expect((await (await as(fx.users.roomManager.email)).post('/api/v1/admin/clock/advance', { hours: 1 })).status).toBe(403);
  });
});

describe('RG-13 — recurrent breakdown', () => {
  it('the third breakdown of a room within 30 days raises the alert (in-app + e-mail)', async () => {
    await (await as(fx.users.rector.email)).post('/api/v1/admin/clock/reset', {});
    const before = sink.mails.length;
    const fields = (n: number) => ({ roomId: fx.rooms.meeting, title: `Prise HS n°${n}`, description: 'Prise électrique sans courant', urgency: 'normal', category: 'electrical' });
    const first = await report(fx.users.teacher.email, fields(1));
    const second = await report(fx.users.teacher.email, fields(2));
    expect(first.body.data.isRecurrent).toBe(false);
    expect(second.body.data.isRecurrent).toBe(false);
    const third = await report(fx.users.teacher.email, fields(3));
    expect(third.status).toBe(201);
    expect(third.body.data.isRecurrent).toBe(true);
    const notes = await pool.query(`SELECT user_id FROM notifications WHERE type = 'maintenance_recurrent'`);
    expect(notes.rows.map((r) => r.user_id).sort()).toEqual([fx.users.maintManager.id, fx.users.dean.id].sort());
    await flushOutbox();
    const mails = sink.mails.slice(before);
    expect(mails.flatMap((m) => m.to).sort()).toEqual([fx.users.dean.email, fx.users.maintManager.email].sort());
    const recurrent = await (await as(fx.users.maintManager.email)).get('/api/v1/maintenance/tickets?recurrent=true');
    expect(recurrent.body.data.map((x: { id: string }) => x.id)).toEqual([third.body.data.id]);
  });
});

describe('MA-02 / MA-03 — manager vs agent, final cost', () => {
  it('the agent works on the ticket; qualification, planning and acceptance belong to the maintenance manager', async () => {
    const created = await report(fx.users.teacher.email, { roomId: fx.rooms.lab, title: 'Poste réseau HS', description: 'Le switch du labo ne répond plus', urgency: 'important', category: 'it_network' });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    const agent = await as(fx.users.ats.email);
    const manager = await as(fx.users.maintManager.email);

    const asAgent = await agent.get(`/api/v1/maintenance/tickets/${id}`);
    expect(asAgent.body.data).toMatchObject({ canSupervise: false, canWork: true });
    expect((await agent.patch(`/api/v1/maintenance/tickets/${id}`, { status: 'qualified' })).status).toBe(403);
    expect((await (await as(fx.users.teacher.email)).patch(`/api/v1/maintenance/tickets/${id}`, { status: 'qualified' })).status).toBe(403);
    // A department head only reads the tickets of its rooms (N1 ◎).
    expect((await (await as(fx.users.headInfo.email)).patch(`/api/v1/maintenance/tickets/${id}`, { status: 'qualified' })).status).toBe(403);

    // The maintenance manager lists the agents of the room to assign one (MA-02); others cannot.
    const agents = await manager.get(`/api/v1/users/assignable?roomId=${fx.rooms.lab}`);
    expect(agents.status).toBe(200);
    expect(agents.body.data.map((u: { id: string }) => u.id)).toContain(fx.users.ats.id);
    expect((await (await as(fx.users.headInfo.email)).get(`/api/v1/users/assignable?roomId=${fx.rooms.lab}`)).status).toBe(403);
    expect((await agent.get(`/api/v1/users/assignable?roomId=${fx.rooms.lab}`)).status).toBe(403);

    const qualified = await manager.patch(`/api/v1/maintenance/tickets/${id}`, { status: 'qualified', isBlocking: true, assignedToId: fx.users.ats.id });
    expect(qualified.status).toBe(200);
    expect(qualified.body.data).toMatchObject({ status: 'qualified', isBlocking: true, canSupervise: true });

    const window = slot(12, 8, 120);
    expect((await agent.post(`/api/v1/maintenance/tickets/${id}/plan`, { scheduledStart: window.startsAt, scheduledEnd: window.endsAt, blockRoom: true })).status).toBe(403);
    const planned = await manager.post(`/api/v1/maintenance/tickets/${id}/plan`, { scheduledStart: window.startsAt, scheduledEnd: window.endsAt, blockRoom: true });
    expect(planned.status).toBe(200);

    expect((await agent.post(`/api/v1/maintenance/tickets/${id}/start`, {})).status).toBe(200);
    expect((await agent.patch(`/api/v1/maintenance/tickets/${id}`, { progressPercent: 50, progressNote: 'Switch remplacé' })).status).toBe(200);
    expect((await agent.post(`/api/v1/maintenance/tickets/${id}/complete`, { resolutionNotes: 'Switch remplacé et testé' })).status).toBe(200);
    expect((await agent.post(`/api/v1/maintenance/tickets/${id}/accept`, { finalCost: 1 })).status).toBe(403);

    const accepted = await manager.post(`/api/v1/maintenance/tickets/${id}/accept`, { note: 'Conforme', finalCost: 42000 });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toMatchObject({ status: 'accepted', finalCost: 42000 });

    // MA-07: the cumulative cost of the room is visible on its sheet.
    const history = await (await as(fx.users.student.email)).get(`/api/v1/maintenance/rooms/${fx.rooms.lab}/history`);
    expect(history.status).toBe(200);
    expect(history.body.data.reduce((s: number, t: { finalCost: number | null }) => s + (t.finalCost ?? 0), 0)).toBe(42000);
    const audit = await pool.query(`SELECT after_state FROM audit_logs WHERE entity_id = $1 AND action LIKE 'maintenance.%accept%'`, [id]);
    expect(audit.rows.length).toBeGreaterThan(0);
  });

  it('the maintenance manager of another faculty cannot supervise', async () => {
    const created = await report(fx.users.teacher.email, { roomId: fx.rooms.td4, title: 'Tableau abîmé', description: 'Tableau fissuré', urgency: 'normal', category: 'furniture' });
    const id = created.body.data.id;
    await pool.query(`UPDATE users SET faculty_id = $1 WHERE id = $2`, [fx.otherFacultyId, fx.users.maintManager.id]);
    try {
      const res = await (await as(fx.users.maintManager.email)).patch(`/api/v1/maintenance/tickets/${id}`, { status: 'qualified' });
      expect(res.status).toBe(403);
    } finally {
      await pool.query(`UPDATE users SET faculty_id = $1 WHERE id = $2`, [fx.facultyId, fx.users.maintManager.id]);
    }
  });
});
