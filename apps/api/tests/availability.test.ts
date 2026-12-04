import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, booking, getApp, R2_KEY, resetDatabase, slot, type Fixture } from './helpers';

let fx: Fixture;
const s = slot(9, 8);

beforeAll(async () => {
  fx = await resetDatabase();
  const head = await as(fx.users.headInfo.email);
  await head.post('/api/v1/bookings', booking(fx.rooms.td1, s));
  await pool.query(`UPDATE rooms SET status = 'maintenance' WHERE id = $1`, [fx.rooms.td4]);
});

const api = () => request(getApp());

describe('availability API for external modules (R2, R6)', () => {
  it('requires a valid API key on external endpoints', async () => {
    expect((await api().post('/api/v1/external/bookings').send({})).status).toBe(401);
    const wrong = await api().post('/api/v1/external/bookings').set('X-API-Key', 'r13_R2testk1_wrongwrongwrongwrongw').send({});
    expect(wrong.status).toBe(401);
    // A user JWT is not enough for machine-to-machine booking creation.
    const teacher = await as(fx.users.teacher.email);
    expect((await teacher.post('/api/v1/external/bookings', {})).status).toBe(401);
  });

  it('checks several rooms × slots with structured reasons', async () => {
    const other = slot(9, 12);
    const res = await api()
      .post('/api/v1/availability/check')
      .set('X-API-Key', R2_KEY)
      .send({ roomIds: [fx.rooms.td1, fx.rooms.td2, fx.rooms.td4], slots: [s, other] });
    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(6);
    const find = (roomId: string, startsAt: string) =>
      res.body.data.results.find((r: { roomId: string; startsAt: string }) => r.roomId === roomId && r.startsAt === startsAt);
    expect(find(fx.rooms.td1, s.startsAt)).toMatchObject({ available: false, reasons: ['BOOKED'], status: 'booked', rule: 'RG-06' });
    expect(find(fx.rooms.td1, s.startsAt).conflicts[0]).toMatchObject({ kind: 'booking', bookingType: 'class' });
    expect(find(fx.rooms.td1, other.startsAt)).toMatchObject({ available: true, reasons: [], status: 'free', rule: null });
    expect(find(fx.rooms.td2, s.startsAt).available).toBe(true);
    expect(find(fx.rooms.td4, s.startsAt).reasons).toContain('ROOM_UNDER_MAINTENANCE');
  });

  it('lists free rooms matching capacity and equipment (bearer token also accepted)', async () => {
    const teacher = await as(fx.users.teacher.email);
    const res = await teacher.get(
      `/api/v1/availability?startsAt=${encodeURIComponent(s.startsAt)}&endsAt=${encodeURIComponent(s.endsAt)}&minCapacity=40&equipment=projector`,
    );
    expect(res.status).toBe(200);
    const codes = res.body.data.rooms.map((r: { code: string }) => r.code);
    expect(codes).not.toContain('A-101'); // booked
    expect(codes).not.toContain('B-201'); // under maintenance
    expect(codes).toContain('A-102');
    expect(res.body.data.rooms[0].equipment).toEqual(expect.arrayContaining(['projector']));
  });

  it('creates bookings with the same business rules, idempotently', async () => {
    const free = slot(10, 8);
    // RG-02: the EDT books for a department — without it the request is rejected.
    const noDept = await api().post('/api/v1/external/bookings').set('X-API-Key', R2_KEY).send(booking(fx.rooms.td2, free, { externalRef: 'EDT-41' }));
    expect(noDept.status).toBe(400);
    expect(noDept.body.error.details.rule).toBe('RG-02');
    const payload = booking(fx.rooms.td2, free, { title: 'CM importé de R2', externalRef: 'EDT-42', departmentCode: 'INFO' });
    const created = await api().post('/api/v1/external/bookings').set('X-API-Key', R2_KEY).send(payload);
    expect(created.status).toBe(201);
    expect(created.body.data.booking.source).toBe('api');
    expect(created.body.data.booking.requester.firstName).toBe('svcR2');
    expect(created.body.data.booking.isEdt).toBe(true);
    expect(created.body.data.booking.departmentId).toBe(fx.departments.info);

    const replay = await api().post('/api/v1/external/bookings').set('X-API-Key', R2_KEY).send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.data.warnings).toContain('IDEMPOTENT_REPLAY');
    expect(replay.body.data.booking.id).toBe(created.body.data.booking.id);

    const conflict = await api()
      .post('/api/v1/external/bookings')
      .set('X-API-Key', R2_KEY)
      .send(booking(fx.rooms.td1, s, { title: 'Conflit R2', bookingType: 'class', externalRef: 'EDT-43', departmentCode: 'INFO' }));
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('BOOKING_CONFLICT');
    expect(conflict.body.error.details.alternatives.length).toBeGreaterThanOrEqual(3);

    const capacity = await api()
      .post('/api/v1/external/bookings')
      .set('X-API-Key', R2_KEY)
      .send(booking(fx.rooms.small, slot(10, 12), { headcount: 80, externalRef: 'EDT-44', departmentCode: 'MATH' }));
    expect(capacity.status).toBe(422);
  });

  it('restricts each client to its allowed booking types', async () => {
    const res = await api()
      .post('/api/v1/external/bookings')
      .set('X-API-Key', R2_KEY)
      .send(booking(fx.rooms.td2, slot(11, 8), { bookingType: 'event' }));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BOOKING_TYPE_NOT_ALLOWED');
  });

  it('documents the API with OpenAPI', async () => {
    const res = await api().get('/api/v1/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining(['/availability', '/availability/check', '/external/bookings']));
    expect(res.body.paths['/external/bookings'].post.requestBody.content['application/json'].schema.properties).toHaveProperty('externalRef');
    // CDC V2.0 endpoints (AP-01..AP-03, W1, M8, M9, RG-04/11/15).
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining([
        '/external/rooms', '/external/bookings/{ref}/cancel', '/external/attendance', '/external/occupancy',
        '/assignments/plans', '/assignments/plans/{id}/publish', '/inventory/assets', '/dashboards/rectorate',
        '/exports/occupancy/monthly', '/university/derogations', '/admin/clock/advance', '/bookings/{id}/usage',
      ]),
    );
    expect(res.body.paths['/assignments/plans/{id}/rooms/{roomId}'].put.requestBody.content['application/json'].schema.properties).toHaveProperty('slots');
    expect(res.body.paths['/external/bookings'].post.parameters.map((p: { name: string }) => p.name)).toContain('Idempotency-Key');
    expect(res.body.paths['/exports/inventory'].get.responses['200'].content).toHaveProperty('text/csv');
  });
});
