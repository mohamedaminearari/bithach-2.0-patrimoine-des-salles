import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, booking, resetDatabase, slot, type Fixture } from './helpers';

let fx: Fixture;
beforeAll(async () => {
  fx = await resetDatabase();
});

describe('concurrent booking requests', () => {
  it('only one of many simultaneous requests for the same slot is confirmed', async () => {
    const users = [fx.users.teacher, fx.users.teacher2, fx.users.headInfo, fx.users.headMath, fx.users.dean, fx.users.rector, fx.users.ats, fx.users.labDirector];
    const clients = await Promise.all(users.map((u) => as(u.email)));
    const s = slot(7, 9);

    const results = await Promise.all(
      clients.flatMap((c, i) => [
        c.post('/api/v1/bookings', booking(fx.rooms.td3, s, { title: `Demande concurrente ${i}a`, bookingType: 'meeting', headcount: 10 })),
        c.post('/api/v1/bookings', booking(fx.rooms.td3, s, { title: `Demande concurrente ${i}b`, bookingType: 'meeting', headcount: 10 })),
      ]),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((st) => st === 201)).toHaveLength(1);
    expect(statuses.filter((st) => st === 409)).toHaveLength(results.length - 1);
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.error.code).toBe('BOOKING_CONFLICT');

    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE room_id = $1 AND status = 'confirmed'`, [fx.rooms.td3]);
    expect(rows[0].n).toBe(1);
  });

  it('concurrent approvals of overlapping requests confirm only one', async () => {
    const students = [await as(fx.users.student.email), await as(fx.users.student2.email)];
    const s = slot(8, 13);
    const ids: string[] = [];
    for (const [i, st] of students.entries()) {
      const r = await st.post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'free_use', headcount: 5, title: `Groupe ${i}` }));
      expect(r.body.data.outcome).toBe('requested');
      ids.push(r.body.data.booking.id);
    }
    const ats = await as(fx.users.ats.email);
    const approvals = await Promise.all(ids.map((id) => ats.post(`/api/v1/bookings/${id}/approve`, {})));
    expect(approvals.map((a) => a.status).sort()).toEqual([200, 409]);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE room_id = $1 AND status = 'confirmed'`, [fx.rooms.td1]);
    expect(rows[0].n).toBe(1);
  });
});
