import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import request from 'supertest';
import { as, booking, getApp, R2_KEY, resetDatabase, slot, type Fixture } from './helpers';

let fx: Fixture;
beforeAll(async () => {
  fx = await resetDatabase();
});

describe('concurrent booking requests', () => {
  it('only one of many simultaneous requests for the same slot is confirmed', async () => {
    // Users entitled to validate B-201 (MATH head, N2, N3) are confirmed immediately: they race for the slot.
    const users = [fx.users.headMath, fx.users.dean, fx.users.rector];
    const clients = await Promise.all(users.map((u) => as(u.email)));
    const s = slot(7, 9);

    const results = await Promise.all(
      clients.flatMap((c, i) =>
        [0, 1, 2, 3].map((k) => c.post('/api/v1/bookings', booking(fx.rooms.td3, s, { title: `Demande concurrente ${i}-${k}`, bookingType: 'meeting', headcount: 10 }))),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((st) => st === 201)).toHaveLength(1);
    expect(statuses.filter((st) => st === 409)).toHaveLength(results.length - 1);
    for (const r of results.filter((x) => x.status === 409)) expect(r.body.error.code).toBe('BOOKING_CONFLICT');

    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE room_id = $1 AND status = 'confirmed'`, [fx.rooms.td3]);
    expect(rows[0].n).toBe(1);
  });

  it('concurrent EDT bookings from R2 never double-book', async () => {
    const s = slot(7, 12);
    const results = await Promise.all(
      [0, 1, 2, 3, 4, 5].map((i) =>
        request(getApp())
          .post('/api/v1/external/bookings')
          .set('X-API-Key', R2_KEY)
          .send(booking(fx.rooms.td1, s, { title: `CM ${i}`, externalRef: `CONC-${i}`, departmentCode: 'INFO' })),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
  });

  it('concurrent approvals of overlapping requests confirm only one', async () => {
    const teachers = [await as(fx.users.teacher.email), await as(fx.users.labDirector.email)];
    const s = slot(8, 13);
    const ids: string[] = [];
    for (const [i, t] of teachers.entries()) {
      const r = await t.post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'meeting', headcount: 5, title: `Réunion ${i}` }));
      expect(r.body.data.outcome).toBe('requested');
      ids.push(r.body.data.booking.id);
    }
    const head = await as(fx.users.headInfo.email);
    const approvals = await Promise.all(ids.map((id) => head.post(`/api/v1/bookings/${id}/approve`, {})));
    expect(approvals.map((a) => a.status).sort()).toEqual([200, 409]);
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM bookings WHERE room_id = $1 AND status = 'confirmed' AND starts_at = $2`,
      [fx.rooms.td1, s.startsAt],
    );
    expect(rows[0].n).toBe(1);
  });
});
