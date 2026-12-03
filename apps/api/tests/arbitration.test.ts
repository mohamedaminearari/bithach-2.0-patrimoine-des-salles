import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, booking, resetDatabase, slot, type Fixture } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await resetDatabase();
});

async function meetingThenExam(examRequester = fx.users.teacher2.email) {
  const meetingOwner = await as(fx.users.teacher.email);
  const s = slot(5, 13);
  const meeting = await meetingOwner.post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'meeting', headcount: 15, title: 'Réunion pédagogique' }));
  expect(meeting.status).toBe(201);
  const examClient = await as(examRequester);
  const exam = await examClient.post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'exam', headcount: 38, title: 'Examen Analyse' }));
  return { meetingId: meeting.body.data.booking.id as string, exam };
}

describe('priority arbitration', () => {
  it('a higher-priority request never overwrites: it opens an arbitration and notifies everyone', async () => {
    const { meetingId, exam } = await meetingThenExam();
    expect(exam.status).toBe(202);
    expect(exam.body.data.outcome).toBe('pending_arbitration');
    expect(exam.body.data.arbitration.status).toBe('pending');

    const meeting = await pool.query(`SELECT status FROM bookings WHERE id = $1`, [meetingId]);
    expect(meeting.rows[0].status).toBe('confirmed');

    const notified = await pool.query(`SELECT user_id, type FROM notifications`);
    const types = (id: string) => notified.rows.filter((r) => r.user_id === id).map((r) => r.type);
    expect(types(fx.users.teacher.id)).toContain('arbitration_opened'); // owner of the challenged booking
    expect(types(fx.users.dean.id)).toContain('arbitration_required');
    expect(types(fx.users.rector.id)).toContain('arbitration_required');
  });

  it('lower or equal priority requests are rejected with alternatives instead', async () => {
    const teacher = await as(fx.users.teacher.email);
    const s = slot(5, 8);
    await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'exam', headcount: 30 }));
    const other = await as(fx.users.teacher2.email);
    const meeting = await other.post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'meeting', headcount: 10 }));
    expect(meeting.status).toBe(409);
    expect(meeting.body.error.details.alternatives.length).toBeGreaterThan(0);
  });

  it('inter-department conflicts are reserved to the faculty head / rectorate', async () => {
    const { exam } = await meetingThenExam(); // meeting by INFO teacher, exam by MATH teacher
    const id = exam.body.data.booking.id;
    const headInfo = await as(fx.users.headInfo.email);
    const forbidden = await headInfo.post(`/api/v1/bookings/${id}/arbitrate`, { decision: 'favor_incoming', note: 'Examen prioritaire' });
    expect(forbidden.status).toBe(403);
    const queue = await (await as(fx.users.dean.email)).get('/api/v1/bookings/arbitrations');
    expect(queue.body.data).toHaveLength(1);
    expect(queue.body.data[0].canResolve).toBe(true);
  });

  it('favor_incoming confirms the exam and relocates the meeting to an equivalent room', async () => {
    const { meetingId, exam } = await meetingThenExam();
    const dean = await as(fx.users.dean.email);
    const res = await dean.post(`/api/v1/bookings/${exam.body.data.booking.id}/arbitrate`, {
      decision: 'favor_incoming',
      note: 'Calendrier des examens prioritaire',
      relocateDisplaced: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('resolved');
    expect(res.body.data.incoming.status).toBe('confirmed');
    const meeting = await pool.query(`SELECT status, room_id FROM bookings WHERE id = $1`, [meetingId]);
    expect(meeting.rows[0].status).toBe('confirmed');
    expect(meeting.rows[0].room_id).not.toBe(fx.rooms.td1);

    const audit = await pool.query(`SELECT action FROM audit_logs WHERE action = 'arbitration.resolved'`);
    expect(audit.rowCount).toBe(1);
    const notified = await pool.query(`SELECT type FROM notifications WHERE user_id = $1`, [fx.users.teacher.id]);
    expect(notified.rows.map((r) => r.type)).toContain('booking_relocated');
  });

  it('favor_incoming without relocation cancels the displaced booking', async () => {
    const { meetingId, exam } = await meetingThenExam();
    const rector = await as(fx.users.rector.email);
    await rector.post(`/api/v1/bookings/${exam.body.data.booking.id}/arbitrate`, { decision: 'favor_incoming', note: 'Décision du rectorat', relocateDisplaced: false });
    const meeting = await pool.query(`SELECT status, cancellation_reason FROM bookings WHERE id = $1`, [meetingId]);
    expect(meeting.rows[0].status).toBe('cancelled');
    expect(meeting.rows[0].cancellation_reason).toMatch(/Arbitrage/);
  });

  it('keep_existing refuses the incoming request and keeps the meeting', async () => {
    const { meetingId, exam } = await meetingThenExam();
    const dean = await as(fx.users.dean.email);
    const res = await dean.post(`/api/v1/bookings/${exam.body.data.booking.id}/arbitrate`, { decision: 'keep_existing', note: 'Réunion du conseil maintenue' });
    expect(res.body.data.incoming.status).toBe('refused');
    expect((await pool.query(`SELECT status FROM bookings WHERE id = $1`, [meetingId])).rows[0].status).toBe('confirmed');
    // Already resolved.
    expect((await dean.post(`/api/v1/bookings/${exam.body.data.booking.id}/arbitrate`, { decision: 'keep_existing', note: 'bis' })).status).toBe(404);
  });

  it('cancelling the challenged booking resolves the arbitration automatically', async () => {
    const { meetingId, exam } = await meetingThenExam();
    const owner = await as(fx.users.teacher.email);
    await owner.patch(`/api/v1/bookings/${meetingId}/cancel`, { reason: 'Réunion reportée' });
    const incoming = await pool.query(`SELECT status FROM bookings WHERE id = $1`, [exam.body.data.booking.id]);
    expect(incoming.rows[0].status).toBe('confirmed');
    const arb = await pool.query(`SELECT status, decision FROM arbitrations`);
    expect(arb.rows[0]).toMatchObject({ status: 'resolved', decision: 'favor_incoming' });
  });
});
