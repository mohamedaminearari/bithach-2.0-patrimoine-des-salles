import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, booking, resetDatabase, slot, type Fixture } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await resetDatabase();
});

/** A booking starting in `minutes` minutes (inside the check-in window when ≤ 30). */
const soon = (minutes: number, duration = 60) => {
  const start = new Date(Date.now() + minutes * 60_000);
  start.setSeconds(0, 0);
  return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + duration * 60_000).toISOString() };
};

/**
 * Confirmed booking of the teacher, inserted directly: these tests exercise the check-in window,
 * which needs slots starting within minutes (the booking API enforces the 24 h notice, RG-10).
 */
async function confirmedBooking(s: { startsAt: string; endsAt: string }, roomId = fx.rooms.td1) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO bookings (room_id, requester_id, department_id, title, booking_type, priority, status, headcount, starts_at, ends_at)
     VALUES ($1, $2, $3, 'Séance de test', 'class', 1, 'confirmed', 30, $4, $5) RETURNING id`,
    [roomId, fx.users.teacher.id, fx.departments.info, s.startsAt, s.endsAt],
  );
  return rows[0].id;
}

describe('QR confirmation', () => {
  it('is issued for confirmed bookings only, carries no personal data and is stable until revoked', async () => {
    const id = await confirmedBooking(slot(3, 8));
    const teacher = await as(fx.users.teacher.email);
    const first = await teacher.get(`/api/v1/bookings/${id}/confirmation`);
    expect(first.status).toBe(200);
    const qr = first.body.data.qr;
    expect(qr.token).toMatch(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(qr.token).not.toContain(fx.users.teacher.email);
    expect(qr.checkInPath).toBe(`/check-in/${encodeURIComponent(qr.token)}`);
    // Same token on the next read; nothing secret is stored in the database.
    const again = await teacher.get(`/api/v1/bookings/${id}/confirmation`);
    expect(again.body.data.qr.token).toBe(qr.token);
    const { rows } = await pool.query('SELECT * FROM booking_qr_tokens WHERE booking_id = $1', [id]);
    expect(rows.length).toBe(1);
    expect(JSON.stringify(rows[0])).not.toContain(qr.token.split('.')[1]);

    // Revocation invalidates the old code and issues a new one.
    const revoked = await teacher.post(`/api/v1/bookings/${id}/qr/revoke`, { reason: 'Code diffusé par erreur' });
    expect(revoked.status).toBe(200);
    expect(revoked.body.data.qr.token).not.toBe(qr.token);
    const old = await teacher.post('/api/v1/check-in/verify', { token: qr.token });
    expect(old.body.data).toMatchObject({ valid: false, reason: 'TOKEN_REVOKED' });
  });

  it('is withheld while a request awaits approval and from unrelated users', async () => {
    const student = await as(fx.users.teacher.email);
    const req = await student.post('/api/v1/bookings', booking(fx.rooms.td1, slot(3, 8), { bookingType: 'meeting', headcount: 5 }));
    expect(req.status).toBe(202);
    const conf = await student.get(`/api/v1/bookings/${req.body.data.booking.id}/confirmation`);
    expect(conf.body.data.qr).toBeNull();
    expect(conf.body.data.qrUnavailableReason).toMatch(/validation/);

    const id = await confirmedBooking(slot(4, 8));
    const other = await as(fx.users.teacher2.email);
    expect((await other.get(`/api/v1/bookings/${id}/confirmation`)).status).toBe(403);
  });
});

describe('QR check-in', () => {
  it('verifies, records attendance once and refuses reuse', async () => {
    const id = await confirmedBooking(soon(10));
    const teacher = await as(fx.users.teacher.email);
    const token = (await teacher.get(`/api/v1/bookings/${id}/confirmation`)).body.data.qr.token;

    // Any staff member can scan: the answer has no requester identity.
    const scanner = await as(fx.users.teacher2.email);
    const verify = await scanner.post('/api/v1/check-in/verify', { token });
    expect(verify.status).toBe(200);
    expect(verify.body.data).toMatchObject({ valid: true, scope: 'booking', canCheckIn: false });
    expect(verify.body.data.booking.room.code).toBe('A-101');
    expect(JSON.stringify(verify.body.data)).not.toMatch(/requester|email|teacher@/);
    // …but only the requester or a room manager may record attendance.
    expect((await scanner.post('/api/v1/check-in', { token })).status).toBe(403);

    const ats = await as(fx.users.headInfo.email);
    const done = await ats.post('/api/v1/check-in', { token });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ valid: false, reason: 'ALREADY_CHECKED_IN' });
    expect(done.body.data.checkin.method).toBe('qr');

    const reuse = await teacher.post('/api/v1/check-in', { token });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe('ALREADY_CHECKED_IN');
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM booking_checkins WHERE booking_id = $1', [id]);
    expect(rows[0].n).toBe(1);
  });

  it('enforces the booking lifecycle: window, cancellation, forged tokens', async () => {
    const later = await confirmedBooking(slot(3, 8));
    const teacher = await as(fx.users.teacher.email);
    const lateToken = (await teacher.get(`/api/v1/bookings/${later}/confirmation`)).body.data.qr.token;
    const early = await teacher.post('/api/v1/check-in', { token: lateToken });
    expect(early.status).toBe(409);
    expect(early.body.error.details.reason).toBe('TOO_EARLY');

    const now = await confirmedBooking(soon(5));
    const token = (await teacher.get(`/api/v1/bookings/${now}/confirmation`)).body.data.qr.token;
    await teacher.patch(`/api/v1/bookings/${now}/cancel`, { reason: 'Annulé' });
    const cancelled = await teacher.post('/api/v1/check-in/verify', { token });
    expect(cancelled.body.data).toMatchObject({ valid: false, reason: 'BOOKING_NOT_CONFIRMED' });
    expect((await teacher.post('/api/v1/check-in', { token })).status).toBe(409);

    const [tokenId, sig] = token.split('.');
    const forged = `${tokenId}.${sig.slice(0, -2)}AA`;
    const bad = await teacher.post('/api/v1/check-in', { token: forged });
    expect(bad.status).toBe(404);
    expect(bad.body.error.code).toBe('QR_TOKEN_INVALID');
    const unknown = await teacher.post('/api/v1/check-in/verify', { token: `00000000-0000-4000-8000-000000000000.${sig}` });
    expect(unknown.body.data.reason).toBe('TOKEN_INVALID');
  });

  it('a series QR checks in the occurrence currently in its window; managers can check in manually', async () => {
    const teacher = await as(fx.users.teacher.email);
    const id = await confirmedBooking(soon(15));
    // Attach the booking to a web series (as the series service would).
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO booking_series (api_client_id, source, series_ref, definition_hash, requester_id, room_id, title, booking_type, headcount,
                                   first_starts_at, first_ends_at, until_date, weekdays, starts_on)
       SELECT NULL, 'web', 'WEB-TEST', 'h', requester_id, room_id, title, booking_type, headcount, starts_at, ends_at,
              (starts_at + interval '30 days')::date, '{1}', starts_at::date FROM bookings WHERE id = $1
       RETURNING id`,
      [id],
    );
    const seriesId = rows[0].id;
    await pool.query(
      `INSERT INTO booking_series_occurrences (series_id, occurrence_index, local_date, starts_at, ends_at, booking_id, attempts)
       SELECT $1, 1, starts_at::date, starts_at, ends_at, id, 1 FROM bookings WHERE id = $2`,
      [seriesId, id],
    );
    const seriesQr = await teacher.get(`/api/v1/booking-series/${seriesId}/qr`);
    expect(seriesQr.status).toBe(200);
    const token = seriesQr.body.data.qr.token;
    const verify = await teacher.post('/api/v1/check-in/verify', { token });
    expect(verify.body.data).toMatchObject({ valid: true, scope: 'series', series: { id: seriesId } });
    expect(verify.body.data.booking.id).toBe(id);
    expect((await teacher.post('/api/v1/check-in', { token })).status).toBe(200);

    // Manual check-in by the room manager (RG-03: INFO department head) on another booking.
    const other = await confirmedBooking(soon(90));
    const ats = await as(fx.users.headInfo.email);
    const tooEarly = await ats.post(`/api/v1/bookings/${other}/check-in`);
    expect(tooEarly.status).toBe(409);
    const third = await confirmedBooking(soon(200), fx.rooms.td2);
    await pool.query(`UPDATE bookings SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '1 hour' WHERE id = $1`, [third]);
    const manual = await ats.post(`/api/v1/bookings/${third}/check-in`);
    expect(manual.status).toBe(200);
    expect(manual.body.data.checkin.method).toBe('manual');
    const student = await as(fx.users.student.email);
    expect((await student.post(`/api/v1/bookings/${third}/check-in`)).status).toBe(403);
  });
});
