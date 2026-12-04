import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, booking, confirmedBooking, getApp, N1_KEY, R2_KEY, R6_KEY, resetDatabase, type Fixture } from './helpers';

/**
 * R2 → R13 → N1 workflow: R2 submits a weekly series, R13 books what it can and records the
 * conflicting occurrences, N1 resolves each one with another room or slot.
 */
let fx: Fixture;
const api = () => request(getApp());
const DAY = 86_400_000;

/** Next Monday at least 3 days ahead, 09:00 UTC (10:00 in Africa/Algiers). */
function firstMonday(): Date {
  const d = new Date(Date.now() + 3 * DAY);
  d.setUTCHours(9, 0, 0, 0);
  while (d.getUTCDay() !== 1) d.setTime(d.getTime() + DAY);
  return d;
}
const base = firstMonday();
const week = (k: number, minutes = 90, hourShift = 0) => {
  const start = new Date(base.getTime() + (k - 1) * 7 * DAY + hourShift * 3_600_000);
  return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60_000).toISOString() };
};
const localDate = (k: number) => week(k).startsAt.slice(0, 10);

const SERIES_REF = 'S2-ANA2-CM';
const seriesBody = (extra: Record<string, unknown> = {}) => ({
  seriesRef: SERIES_REF,
  departmentCode: 'INFO',
  sessionKind: 'td',
  course: { code: 'ANA2', label: 'Analyse 2', group: 'L1 Info' },
  roomId: fx.rooms.td1,
  title: 'CM Analyse 2 — L1 Info',
  bookingType: 'class',
  headcount: 35,
  requiredEquipment: ['projector'],
  firstStartsAt: week(1).startsAt,
  firstEndsAt: week(1).endsAt,
  until: localDate(6),
  excludeDates: [localDate(5)],
  ...extra,
});

let seriesId: string;
let meetingId: string;

beforeAll(async () => {
  fx = await resetDatabase();
  const head = await as(fx.users.headInfo.email);
  // Week 2: another class already holds A-101 (same priority ⇒ plain conflict).
  expect((await head.post('/api/v1/bookings', booking(fx.rooms.td1, week(2), { title: 'TD Algo existant' }))).status).toBe(201);
  // Week 3: a meeting holds A-101 (lower priority ⇒ arbitration, never overwritten).
  meetingId = await confirmedBooking(
    fx.users.teacher.email,
    fx.users.headInfo.email,
    booking(fx.rooms.td1, week(3), { title: 'Réunion pédagogique', bookingType: 'meeting', headcount: 10 }),
  );
});

/** Occurrence as returned by the API (JSON). */
interface OccurrenceJson {
  index: number;
  status: string;
  localDate: string;
  startsAt: string;
  attempts: number;
  booking: { id: string; status: string; externalRef: string | null; arbitrationId: string | null; room: { id: string } } | null;
  lastError: { code: string; message: string; details: { conflicts: { bookingType: string }[]; alternatives: unknown[] } } | null;
}
const occurrence = (series: { occurrences: OccurrenceJson[] }, index: number): OccurrenceJson => {
  const found = series.occurrences.find((o) => o.index === index);
  if (!found) throw new Error(`occurrence ${index} missing`);
  return found;
};

describe('booking series (R2 → R13 → N1)', () => {
  it('R2 submits a weekly series: available occurrences are booked, conflicts are returned (partial success)', async () => {
    const res = await api().post('/api/v1/external/booking-series').set('X-API-Key', R2_KEY).send(seriesBody());
    expect(res.status).toBe(201);
    const series = res.body.data;
    seriesId = series.id;
    expect(series.replayed).toBe(false);
    expect(series.client.code).toBe('R2');
    expect(series.skipped).toEqual([{ localDate: localDate(5), reason: 'EXCLUDED' }]);
    expect(series.summary).toMatchObject({ total: 5, confirmed: 3, pendingArbitration: 1, unresolved: 1, notProcessed: 0 });
    expect(series.occurrences.map((o: { index: number }) => o.index)).toEqual([1, 2, 3, 4, 6]);
    // W4: the response distinguishes booked, arbitrated, skipped and conflicting occurrences.
    expect(series.department).toMatchObject({ code: 'INFO' });
    expect(series.result.booked.map((o: { index: number }) => o.index)).toEqual([1, 4, 6]);
    expect(series.result.pendingArbitration.map((o: { index: number }) => o.index)).toEqual([3]);
    expect(series.result.skipped).toEqual([{ localDate: localDate(5), reason: 'EXCLUDED' }]);
    expect(series.result.conflicts).toHaveLength(1);
    expect(series.result.conflicts[0]).toMatchObject({ index: 2, localDate: localDate(2), code: 'BOOKING_CONFLICT', rule: 'RG-06' });
    expect(series.result.conflicts[0].conflictingBookings[0]).toMatchObject({ bookingType: 'class' });
    expect(series.result.conflicts[0].alternatives.length).toBeGreaterThanOrEqual(3);
    expect(series.timeline.map((t: { key: string; state: string }) => `${t.key}:${t.state}`)).toEqual([
      'sent:done',
      'booked:done',
      'conflicts:current',
      'resolved:upcoming',
    ]);

    const first = occurrence(series, 1);
    expect(first).toMatchObject({ status: 'confirmed', localDate: localDate(1), startsAt: week(1).startsAt, attempts: 1 });
    expect(first.booking).toMatchObject({ status: 'confirmed', externalRef: `${SERIES_REF}#1` });
    expect(first.booking?.room.id).toBe(fx.rooms.td1);

    const conflict = occurrence(series, 2);
    expect(conflict.status).toBe('unresolved');
    expect(conflict.booking).toBeNull();
    expect(conflict.lastError?.code).toBe('BOOKING_CONFLICT');
    expect(conflict.lastError?.details.conflicts[0]).toMatchObject({ bookingType: 'class' });
    expect(conflict.lastError?.details.alternatives.length).toBeGreaterThanOrEqual(3);

    const arbitration = occurrence(series, 3);
    expect(arbitration.status).toBe('pending_arbitration');
    expect(arbitration.booking?.arbitrationId).toBeTruthy();
    // The meeting is not overwritten.
    const { rows } = await pool.query('SELECT status FROM bookings WHERE id = $1', [meetingId]);
    expect(rows[0].status).toBe('confirmed');

    const { rows: created } = await pool.query(
      `SELECT b.external_ref, b.requester_id, c.code FROM bookings b JOIN api_clients c ON c.id = b.api_client_id
        WHERE b.external_ref LIKE $1 ORDER BY b.starts_at`,
      [`${SERIES_REF}#%`],
    );
    expect(created.map((r) => r.external_ref)).toEqual([`${SERIES_REF}#1`, `${SERIES_REF}#3`, `${SERIES_REF}#4`, `${SERIES_REF}#6`]);
    expect(created.every((r) => r.requester_id === fx.users.svcR2.id && r.code === 'R2')).toBe(true);
  });

  it('is idempotent per seriesRef and rejects a different definition under the same reference', async () => {
    const replay = await api().post('/api/v1/external/booking-series').set('X-API-Key', R2_KEY).send(seriesBody());
    expect(replay.status).toBe(200);
    expect(replay.body.data).toMatchObject({ id: seriesId, replayed: true });
    expect(replay.body.data.summary).toMatchObject({ total: 5, confirmed: 3, unresolved: 1 });
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE external_ref LIKE $1`, [`${SERIES_REF}#%`]);
    expect(rows[0].n).toBe(4);

    const changed = await api().post('/api/v1/external/booking-series').set('X-API-Key', R2_KEY).send(seriesBody({ headcount: 30 }));
    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('restricts series to their owner, except clients holding the series:resolve scope (N1)', async () => {
    expect((await api().get(`/api/v1/external/booking-series/${seriesId}`).set('X-API-Key', R6_KEY)).status).toBe(403);
    const r6List = await api().get('/api/v1/external/booking-series').set('X-API-Key', R6_KEY);
    expect(r6List.status).toBe(200);
    expect(r6List.body.data).toHaveLength(0);

    const r2List = await api().get(`/api/v1/external/booking-series?seriesRef=${SERIES_REF}`).set('X-API-Key', R2_KEY);
    expect(r2List.body.data.map((s: { id: string }) => s.id)).toEqual([seriesId]);

    const queue = await api().get('/api/v1/external/booking-series?hasUnresolved=true').set('X-API-Key', N1_KEY);
    expect(queue.status).toBe(200);
    expect(queue.body.data.map((s: { id: string }) => s.id)).toEqual([seriesId]);
    expect(queue.body.meta.total).toBe(1);

    // A user token is not accepted on machine-to-machine endpoints.
    const teacher = await as(fx.users.teacher.email);
    expect((await teacher.get(`/api/v1/external/booking-series/${seriesId}`)).status).toBe(401);
  });

  it('N1 lists conflicts with fresh alternatives and resolves an occurrence in another room', async () => {
    const conflicts = await api().get(`/api/v1/external/booking-series/${seriesId}/conflicts`).set('X-API-Key', N1_KEY);
    expect(conflicts.status).toBe(200);
    expect(conflicts.body.data).toMatchObject({ seriesId, seriesRef: SERIES_REF, count: 1 });
    const conflict = conflicts.body.data.conflicts[0];
    expect(conflict.index).toBe(2);
    const otherRoom = conflict.alternatives.find((a: { kind: string }) => a.kind === 'other_room');
    expect(otherRoom).toBeTruthy();
    expect(otherRoom.startsAt).toBe(week(2).startsAt);
    expect(conflict.alternatives.some((a: { kind: string }) => a.kind === 'other_time')).toBe(true);

    const url = `/api/v1/external/booking-series/${seriesId}/occurrences/2/resolve`;
    // A non-owner without the scope cannot resolve.
    expect((await api().post(url).set('X-API-Key', R6_KEY).send({ roomId: fx.rooms.td2 })).status).toBe(403);

    // Still busy: the failure is returned with alternatives and recorded on the occurrence.
    const busy = await api().post(url).set('X-API-Key', N1_KEY).send({ roomId: fx.rooms.td1 });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('BOOKING_CONFLICT');
    expect(busy.body.error.details.alternatives.length).toBeGreaterThan(0);

    const resolved = await api().post(url).set('X-API-Key', N1_KEY).send({ roomId: otherRoom.room.id, note: 'Salle équivalente' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data).toMatchObject({ index: 2, status: 'confirmed', attempts: 3, lastError: null });
    expect(resolved.body.data.booking.room.id).toBe(otherRoom.room.id);
    expect(resolved.body.data.resolution).toMatchObject({ clientCode: 'N1', relocated: true, rescheduled: false });

    // The booking belongs to the series owner (R2's account) and records N1 as the creating client.
    const { rows } = await pool.query(
      `SELECT b.requester_id, b.external_ref, c.code FROM bookings b JOIN api_clients c ON c.id = b.api_client_id WHERE b.id = $1`,
      [resolved.body.data.booking.id],
    );
    expect(rows[0]).toMatchObject({ requester_id: fx.users.svcR2.id, external_ref: `${SERIES_REF}#2.r3`, code: 'N1' });
    const audit = await pool.query(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'booking_series.occurrence_resolved'`);
    expect(audit.rows[0].n).toBe(1);

    // Already booked: a second resolution is refused.
    const again = await api().post(url).set('X-API-Key', N1_KEY).send({ roomId: fx.rooms.td3 });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('CONFLICT');

    const queue = await api().get('/api/v1/external/booking-series?hasUnresolved=true').set('X-API-Key', N1_KEY);
    expect(queue.body.data).toHaveLength(0);
  });

  it('an occurrence refused by arbitration becomes unresolved again and N1 reschedules it', async () => {
    const series = (await api().get(`/api/v1/external/booking-series/${seriesId}`).set('X-API-Key', R2_KEY)).body.data;
    const pending = occurrence(series, 3);
    const dean = await as(fx.users.dean.email);
    const decision = await dean.post(`/api/v1/bookings/${pending.booking?.id}/arbitrate`, {
      decision: 'keep_existing',
      note: 'Réunion pédagogique maintenue',
    });
    expect(decision.status).toBe(200);

    const after = (await api().get(`/api/v1/external/booking-series/${seriesId}`).set('X-API-Key', N1_KEY)).body.data;
    const refused = occurrence(after, 3);
    expect(refused.status).toBe('unresolved');
    expect(refused.booking?.status).toBe('refused');
    expect(refused.lastError).toMatchObject({ code: 'BOOKING_REFUSED', message: 'Réunion pédagogique maintenue' });
    expect(after.summary).toMatchObject({ confirmed: 4, pendingArbitration: 0, unresolved: 1 });

    // Same room, two hours later the same day.
    const later = week(3, 90, 2);
    const res = await api()
      .post(`/api/v1/external/booking-series/${seriesId}/occurrences/3/resolve`)
      .set('X-API-Key', N1_KEY)
      .send({ roomId: fx.rooms.td1, ...later });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'confirmed', startsAt: week(3).startsAt });
    expect(res.body.data.booking).toMatchObject({ startsAt: later.startsAt, endsAt: later.endsAt });
    expect(res.body.data.resolution).toMatchObject({ relocated: false, rescheduled: true });

    const final = (await api().get(`/api/v1/external/booking-series/${seriesId}`).set('X-API-Key', R2_KEY)).body.data;
    expect(final.summary).toMatchObject({ total: 5, confirmed: 5, unresolved: 0 });
  });

  it('validates the series definition and the resolution payload', async () => {
    const post = (key: string, body: Record<string, unknown>) =>
      api().post('/api/v1/external/booking-series').set('X-API-Key', key).send(seriesBody(body));

    const early = week(1, 90, -3); // 06:00 UTC = 07:00 local, before opening
    const closed = await post(R2_KEY, { seriesRef: 'EARLY', firstStartsAt: early.startsAt, firstEndsAt: early.endsAt });
    expect(closed.status).toBe(422);
    expect(closed.body.error.code).toBe('OUTSIDE_OPENING_HOURS');

    // The series must stay within its semester (recurrence boundaries).
    const tooLong = await post(R2_KEY, { seriesRef: 'LONG', until: new Date(base.getTime() + 400 * DAY).toISOString().slice(0, 10) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.details[0].path).toBe('until');

    const backwards = await post(R2_KEY, { seriesRef: 'BACK', until: new Date(base.getTime() - 7 * DAY).toISOString().slice(0, 10) });
    expect(backwards.status).toBe(400);

    const wrongType = await post(R6_KEY, { seriesRef: 'R6-CLASS' });
    expect(wrongType.status).toBe(403);
    expect(wrongType.body.error.code).toBe('BOOKING_TYPE_NOT_ALLOWED');

    expect((await post(R2_KEY, { seriesRef: 'bad ref with spaces' })).status).toBe(400);
    expect((await post(R2_KEY, { seriesRef: 'NO-ROOM', roomId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);

    const partial = await api()
      .post(`/api/v1/external/booking-series/${seriesId}/occurrences/2/resolve`)
      .set('X-API-Key', N1_KEY)
      .send({ roomId: fx.rooms.td2, startsAt: week(2).startsAt });
    expect(partial.status).toBe(400);
    expect((await api().post(`/api/v1/external/booking-series/${seriesId}/occurrences/99/resolve`).set('X-API-Key', N1_KEY).send({ roomId: fx.rooms.td2 })).status).toBe(404);
  });

  it('skips dates already in the past', async () => {
    const past = new Date(base.getTime() - 14 * DAY + 3 * 3_600_000); // 12:00 UTC, away from the slots used above
    const res = await api()
      .post('/api/v1/external/booking-series')
      .set('X-API-Key', R2_KEY)
      .send(
        seriesBody({
          seriesRef: 'MID-SEMESTER',
          roomId: fx.rooms.td2,
          firstStartsAt: past.toISOString(),
          firstEndsAt: new Date(past.getTime() + 90 * 60_000).toISOString(),
          until: localDate(2),
          excludeDates: [],
        }),
      );
    expect(res.status).toBe(201);
    expect(res.body.data.skipped.map((s: { reason: string }) => s.reason)).toEqual(['PAST', 'PAST']);
    expect(res.body.data.summary).toMatchObject({ total: 2, confirmed: 2 });
    expect(res.body.data.occurrences.map((o: { index: number }) => o.index)).toEqual([3, 4]);
  });

  it('processes each occurrence exactly once under concurrent identical submissions', async () => {
    const body = seriesBody({ seriesRef: 'CONCURRENT', roomId: fx.rooms.td3, departmentCode: 'MATH', excludeDates: [], until: localDate(4) });
    const results = await Promise.all(
      Array.from({ length: 4 }, () => api().post('/api/v1/external/booking-series').set('X-API-Key', R2_KEY).send(body)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 201]);
    const ids = new Set(results.map((r) => r.body.data.id));
    expect(ids.size).toBe(1);

    const final = (await api().get(`/api/v1/external/booking-series/${[...ids][0]}`).set('X-API-Key', R2_KEY)).body.data;
    expect(final.summary).toMatchObject({ total: 4, confirmed: 4, unresolved: 0, notProcessed: 0 });
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM bookings WHERE external_ref LIKE 'CONCURRENT#%'`);
    expect(rows[0].n).toBe(4);
  });
});
