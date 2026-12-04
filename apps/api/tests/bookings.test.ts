import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, booking, resetDatabase, slot, type Fixture } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await resetDatabase();
});

describe('room search', () => {
  it('filters by capacity, equipment and availability window', async () => {
    const teacher = await as(fx.users.teacher.email);
    const head = await as(fx.users.headInfo.email);
    const s = slot(3, 8);
    // Confirmed by the department head (self-validated, RG-03); a pending request does not block the slot.
    expect((await head.post('/api/v1/bookings', booking(fx.rooms.td1, s))).status).toBe(201);

    const res = await teacher.get(
      `/api/v1/rooms?minCapacity=40&equipment=projector&availableFrom=${encodeURIComponent(s.startsAt)}&availableTo=${encodeURIComponent(s.endsAt)}&pageSize=50`,
    );
    expect(res.status).toBe(200);
    const byCode = Object.fromEntries(res.body.data.map((r: { code: string; isAvailable: boolean }) => [r.code, r.isAvailable]));
    expect(Object.keys(byCode).sort()).toEqual(['A-101', 'A-102', 'A-103', 'A-AMPHI', 'B-201', 'B-202', 'R-AUDI']);
    expect(byCode['A-101']).toBe(false);
    expect(byCode['A-102']).toBe(true);

    const onlyFree = await teacher.get(
      `/api/v1/rooms?minCapacity=40&equipment=projector,air_conditioning&availableFrom=${encodeURIComponent(s.startsAt)}&availableTo=${encodeURIComponent(s.endsAt)}&onlyAvailable=true`,
    );
    expect(onlyFree.body.data.map((r: { code: string }) => r.code)).toEqual(['B-202']);
  });
});

describe('booking validation rules', () => {
  it('confirms immediately when the requester is the room manager; otherwise waits for validation (RG-09)', async () => {
    const head = await as(fx.users.headInfo.email);
    const res = await head.post('/api/v1/bookings', booking(fx.rooms.td1, slot(2, 8), { requiredEquipment: ['projector'] }));
    expect(res.status).toBe(201);
    expect(res.body.data.outcome).toBe('confirmed');
    expect(res.body.data.booking.status).toBe('confirmed');

    const teacher = await as(fx.users.teacher.email);
    const pending = await teacher.post('/api/v1/bookings', booking(fx.rooms.td2, slot(2, 8), { bookingType: 'meeting' }));
    expect(pending.status).toBe(202);
    expect(pending.body.data.outcome).toBe('requested');
  });

  it('rejects headcount above the maximum capacity', async () => {
    const teacher = await as(fx.users.headInfo.email);
    const res = await teacher.post('/api/v1/bookings', booking(fx.rooms.td2, slot(2, 8), { headcount: 43 }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('CAPACITY_EXCEEDED');
    expect(res.body.error.details.alternatives.length).toBeGreaterThan(0);
    // Between nominal and maximum capacity: accepted with a warning.
    const ok = await teacher.post('/api/v1/bookings', booking(fx.rooms.td2, slot(2, 8), { headcount: 42 }));
    expect(ok.status).toBe(201);
    expect(ok.body.data.warnings).toContain('OVER_NOMINAL_CAPACITY');
  });

  it('rejects missing equipment and proposes equipped rooms', async () => {
    const teacher = await as(fx.users.headInfo.email);
    const res = await teacher.post('/api/v1/bookings', booking(fx.rooms.td2, slot(2, 8), { requiredEquipment: ['air_conditioning'] }));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('EQUIPMENT_MISSING');
    expect(res.body.error.details.missing).toEqual(['air_conditioning']);
    expect(res.body.error.details.rule).toBe('RG-06');
    for (const alt of res.body.error.details.alternatives.filter((a: { kind: string }) => a.kind === 'other_room')) {
      expect(['A-101', 'B-202']).toContain(alt.room.code);
    }
  });

  it('enforces booking types allowed per role, maximum duration and past dates', async () => {
    const student = await as(fx.users.student.email);
    const cls = await student.post('/api/v1/bookings', booking(fx.rooms.td1, slot(2, 8)));
    expect(cls.status).toBe(403);
    expect(cls.body.error.code).toBe('STUDENT_CANNOT_BOOK');
    const studentMeeting = await student.post('/api/v1/bookings', booking(fx.rooms.td1, slot(2, 8), { bookingType: 'free_use', headcount: 5 }));
    expect(studentMeeting.status).toBe(403);

    // The maintenance agent may book a meeting but not an exam (rule allowed roles).
    const ats = await as(fx.users.ats.email);
    const exam = await ats.post('/api/v1/bookings', booking(fx.rooms.td1, slot(2, 8), { bookingType: 'exam' }));
    expect(exam.status).toBe(403);
    expect(exam.body.error.code).toBe('BOOKING_TYPE_NOT_ALLOWED');

    const teacher = await as(fx.users.headInfo.email);
    const tooLong = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, slot(2, 7, 5 * 60)));
    expect(tooLong.status).toBe(422);
    expect(tooLong.body.error.code).toBe('DURATION_EXCEEDED');

    const past = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, slot(-1, 8)));
    expect(past.status).toBe(422);
    expect(past.body.error.code).toBe('BOOKING_IN_PAST');

    const invalid = await teacher.post('/api/v1/bookings', { ...booking(fx.rooms.td1, slot(2, 8)), endsAt: slot(2, 6).startsAt });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses rooms under maintenance or inactive', async () => {
    await pool.query(`UPDATE rooms SET status = 'maintenance' WHERE id = $1`, [fx.rooms.td1]);
    const teacher = await as(fx.users.teacher.email);
    const res = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, slot(2, 8)));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ROOM_UNAVAILABLE');
  });
});

describe('conflicts and alternatives', () => {
  it('detects a conflict and suggests at least 3 compatible alternatives', async () => {
    const head = await as(fx.users.headInfo.email);
    const teacher = await as(fx.users.teacher.email);
    const s = slot(4, 8);
    expect((await head.post('/api/v1/bookings', booking(fx.rooms.td1, s, { headcount: 40, requiredEquipment: ['projector'] }))).status).toBe(201);

    const res = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'meeting', headcount: 10, title: 'Réunion pédagogique' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BOOKING_CONFLICT');
    expect(res.body.error.details.conflicts).toHaveLength(1);
    expect(res.body.error.details.conflicts[0]).not.toHaveProperty('requesterId');
    const alternatives = res.body.error.details.alternatives;
    expect(alternatives.length).toBeGreaterThanOrEqual(3);
    expect(alternatives.some((a: { kind: string }) => a.kind === 'other_room')).toBe(true);
    expect(alternatives.some((a: { kind: string }) => a.kind === 'other_time')).toBe(true);
    for (const a of alternatives.filter((x: { kind: string }) => x.kind === 'other_room')) {
      expect(a.room.id).not.toBe(fx.rooms.td1);
      expect(a.room.capacity).toBeGreaterThanOrEqual(10);
    }
    // RE-03: rooms of the requester's department come first.
    expect(alternatives[0].inRequesterScope).toBe(true);
  });

  it('allows back-to-back bookings (half-open intervals)', async () => {
    const teacher = await as(fx.users.headInfo.email);
    const first = slot(5, 8);
    const second = { startsAt: first.endsAt, endsAt: new Date(new Date(first.endsAt).getTime() + 3600_000).toISOString() };
    expect((await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, first))).status).toBe(201);
    expect((await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, second))).status).toBe(201);
  });

  it('PostgreSQL exclusion constraint forbids overlapping confirmed bookings even without the API', async () => {
    const s = slot(6, 8);
    const insert = (status: string) =>
      pool.query(
        `INSERT INTO bookings (room_id, requester_id, title, booking_type, priority, status, headcount, starts_at, ends_at)
         VALUES ($1, $2, 'direct', 'class', 1, $3, 10, $4, $5)`,
        [fx.rooms.td2, fx.users.teacher.id, status, s.startsAt, s.endsAt],
      );
    await insert('confirmed');
    await expect(insert('confirmed')).rejects.toMatchObject({ code: '23P01' });
    // Non-confirmed requests may coexist (they are resolved by approval/arbitration).
    await expect(insert('requested')).resolves.toBeTruthy();
  });
});

describe('approval workflow, cancellation and history', () => {
  it('a teacher request is validated by the room manager of RG-03 only', async () => {
    const teacher = await as(fx.users.teacher.email);
    const s = slot(3, 13);
    const created = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, s, { bookingType: 'defense', headcount: 8, title: 'Soutenance M2' }));
    expect(created.status).toBe(202);
    expect(created.body.data.outcome).toBe('requested');
    const id = created.body.data.booking.id;
    // RG-03: A-101 is assigned to INFO → only its department head (or N2 / N3) validates.
    const notified = await pool.query(`SELECT user_id FROM notifications WHERE type = 'booking_requested' AND data->>'bookingId' = $1`, [id]);
    expect(notified.rows.map((r) => r.user_id)).toEqual([fx.users.headInfo.id]);

    for (const email of [fx.users.ats.email, fx.users.labDirector.email, fx.users.headMath.email, fx.users.roomManager.email]) {
      expect((await (await as(email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(403);
    }
    const head = await as(fx.users.headInfo.email);
    const approved = await head.post(`/api/v1/bookings/${id}/approve`, { note: 'OK' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('confirmed');

    const notifications = await pool.query(`SELECT type FROM notifications WHERE user_id = $1`, [fx.users.teacher.id]);
    expect(notifications.rows.map((r) => r.type)).toContain('booking_confirmed');
    const audit = await pool.query(`SELECT actor_id, reason, before_state, after_state FROM audit_logs WHERE action = 'booking.approved' AND entity_id = $1`, [id]);
    expect(audit.rows[0]).toMatchObject({ actor_id: fx.users.headInfo.id, reason: 'OK', before_state: { status: 'requested' }, after_state: { status: 'confirmed' } });

    const detail = await teacher.get(`/api/v1/bookings/${id}`);
    expect(detail.body.data.history.map((h: { toStatus: string }) => h.toStatus)).toEqual(['requested', 'confirmed']);
  });

  it('an unassigned faculty room is validated by the faculty room manager (RG-03)', async () => {
    const teacher = await as(fx.users.teacher.email);
    const created = await teacher.post('/api/v1/bookings', booking(fx.rooms.td5, slot(3, 13), { bookingType: 'meeting', headcount: 8 }));
    expect(created.status).toBe(202);
    const id = created.body.data.booking.id;
    expect((await (await as(fx.users.headInfo.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(403);
    expect((await (await as(fx.users.otherRoomManager.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(403);
    const approved = await (await as(fx.users.roomManager.email)).post(`/api/v1/bookings/${id}/approve`, {});
    expect(approved.status).toBe(200);
  });

  it('refusal requires a reason and notifies the requester', async () => {
    const student = await as(fx.users.teacher.email);
    const created = await student.post('/api/v1/bookings', booking(fx.rooms.td1, slot(3, 14), { bookingType: 'meeting', headcount: 8 }));
    const id = created.body.data.booking.id;
    const headInfo = await as(fx.users.headInfo.email);
    expect((await headInfo.post(`/api/v1/bookings/${id}/refuse`, {})).status).toBe(400);
    const refused = await headInfo.post(`/api/v1/bookings/${id}/refuse`, { note: 'Salle réservée aux examens' });
    expect(refused.body.data.status).toBe('refused');
  });

  it('owners and managers can cancel; others cannot', async () => {
    const teacher = await as(fx.users.teacher.email);
    const created = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, slot(3, 9)));
    const id = created.body.data.booking.id;
    const other = await as(fx.users.teacher2.email);
    expect((await other.patch(`/api/v1/bookings/${id}/cancel`, {})).status).toBe(403);
    expect((await other.get(`/api/v1/bookings/${id}`)).status).toBe(403);
    const cancelled = await teacher.patch(`/api/v1/bookings/${id}/cancel`, { reason: 'Cours déplacé' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('cancelled');
    // RE-06: the slot is free again immediately.
    expect((await (await as(fx.users.headInfo.email)).post('/api/v1/bookings', booking(fx.rooms.td1, slot(3, 9)))).status).toBe(201);
  });

  it('relocates a booking to a compatible free room (status « déplacée »)', async () => {
    const teacher = await as(fx.users.headInfo.email);
    const s = slot(3, 10);
    const created = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, s, { requiredEquipment: ['projector'] }));
    const id = created.body.data.booking.id;
    const blocked = await teacher.post(`/api/v1/bookings/${id}/relocate`, { roomId: fx.rooms.small });
    expect(blocked.status).toBe(422); // capacity / equipment
    const moved = await teacher.post(`/api/v1/bookings/${id}/relocate`, { roomId: fx.rooms.td2 });
    expect(moved.status).toBe(200);
    expect(moved.body.data.room.code).toBe('A-102');
    expect(moved.body.data.lifecycleStatus).toBe('moved');
    expect(moved.body.data.movedFromRoomCode).toBe('A-101');
  });
});
