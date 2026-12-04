import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, booking, confirmedBooking, getApp, PNG_BYTES, resetDatabase, slot, type Fixture } from './helpers';

let fx: Fixture;
let ticketId: string;
let impactedBookingId: string;
const block = slot(6, 7, 8 * 60); // 07:00–15:00 UTC, six days ahead

beforeAll(async () => {
  fx = await resetDatabase();
  impactedBookingId = await confirmedBooking(
    fx.users.teacher.email,
    fx.users.headInfo.email,
    booking(fx.rooms.td1, slot(6, 9), { bookingType: 'makeup', headcount: 35, requiredEquipment: ['projector'] }),
  );
});

describe('maintenance workflow', () => {
  it('any user reports a fault with a photo (multipart)', async () => {
    const student = await as(fx.users.student.email);
    const res = await request(getApp())
      .post('/api/v1/maintenance/tickets')
      .set('Authorization', `Bearer ${student.token}`)
      .field('roomId', fx.rooms.td1)
      .field('title', 'Climatisation en panne')
      .field('description', "La climatisation souffle de l'air chaud")
      .field('urgency', 'high')
      .field('category', 'hvac')
      .field('equipmentCode', 'air_conditioning')
      .attach('photos', PNG_BYTES, { filename: 'clim.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.data.ticketNumber).toMatch(/^MT-\d{4}-\d{5}$/);
    expect(res.body.data.status).toBe('reported');
    expect(res.body.data.attachments).toHaveLength(1);
    expect(res.body.data.attachments[0]).not.toHaveProperty('objectKey');
    // Legacy urgency « high » is mapped to the V2 scale; RG-12 deadline = 72 h.
    expect(res.body.data.urgency).toBe('important');
    const due = new Date(res.body.data.dueAt).getTime() - new Date(res.body.data.createdAt).getTime();
    expect(Math.round(due / 3600_000)).toBe(72);
    ticketId = res.body.data.id;

    // M7 « Panne déclarée » → room manager (INFO head, RG-03) + maintenance manager.
    const managers = await pool.query(`SELECT user_id FROM notifications WHERE type = 'maintenance_reported'`);
    expect(managers.rows.map((r) => r.user_id).sort()).toEqual([fx.users.headInfo.id, fx.users.maintManager.id].sort());
  });

  it('rejects files whose content does not match their declared type', async () => {
    const student = await as(fx.users.student.email);
    const res = await request(getApp())
      .post(`/api/v1/maintenance/tickets/${ticketId}/attachments`)
      .set('Authorization', `Bearer ${student.token}`)
      .attach('photos', Buffer.from('MZ\x90\x00 definitely not a png file....'), { filename: 'evil.png', contentType: 'image/png' });
    expect(res.status).toBe(415);
    const disallowed = await request(getApp())
      .post(`/api/v1/maintenance/tickets/${ticketId}/attachments`)
      .set('Authorization', `Bearer ${student.token}`)
      .attach('photos', Buffer.from('#!/bin/sh'), { filename: 'run.sh', contentType: 'application/x-sh' });
    expect(disallowed.status).toBe(415);
  });

  it('serves attachments through short-lived signed URLs only', async () => {
    const student = await as(fx.users.student.email);
    const ticket = await student.get(`/api/v1/maintenance/tickets/${ticketId}`);
    const attachmentId = ticket.body.data.attachments[0].id;
    const signed = await student.get(`/api/v1/maintenance/attachments/${attachmentId}/url`);
    expect(signed.status).toBe(200);
    const url = new URL(signed.body.data.url);
    const download = await request(getApp()).get(url.pathname + url.search);
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toBe('image/png');
    const tampered = await request(getApp()).get(url.pathname + url.search.replace(/sig=[^&]+/, 'sig=AAAAAAAAAAAAAAAAAAAA'));
    expect(tampered.status).toBe(403);
    const outsider = await as(fx.users.teacher2.email);
    expect((await outsider.get(`/api/v1/maintenance/attachments/${attachmentId}/url`)).status).toBe(403);
  });

  it('only managers in scope can plan; planning blocks the room and flags impacted bookings', async () => {
    const student = await as(fx.users.student.email);
    expect((await student.post(`/api/v1/maintenance/tickets/${ticketId}/plan`, { scheduledStart: block.startsAt, scheduledEnd: block.endsAt })).status).toBe(403);
    // MA-02: the maintenance manager plans — agents execute, department heads only read.
    for (const email of [fx.users.atsB.email, fx.users.ats.email, fx.users.headInfo.email]) {
      expect((await (await as(email)).post(`/api/v1/maintenance/tickets/${ticketId}/plan`, { scheduledStart: block.startsAt, scheduledEnd: block.endsAt })).status).toBe(403);
    }

    const ats = await as(fx.users.maintManager.email);
    const res = await ats.post(`/api/v1/maintenance/tickets/${ticketId}/plan`, {
      scheduledStart: block.startsAt,
      scheduledEnd: block.endsAt,
      providerName: 'Froid Services',
      blockRoom: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('planned');
    expect(res.body.data.affectedBookings.map((a: { booking: { id: string } }) => a.booking.id)).toEqual([impactedBookingId]);
    expect(res.body.data.affectedBookings[0].alternatives.length).toBeGreaterThan(0);

    expect(res.body.data.isBlocking).toBe(true);
    // RG-14: holder and department head notified, with alternatives.
    const notified = await pool.query(`SELECT user_id, data FROM notifications WHERE type = 'booking_affected_by_maintenance'`);
    expect(notified.rows.map((r) => r.user_id).sort()).toEqual([fx.users.teacher.id, fx.users.headInfo.id].sort());
    expect(notified.rows[0].data.alternatives.length).toBeGreaterThan(0);
  });

  it('the room cannot be booked during the intervention', async () => {
    const teacher = await as(fx.users.teacher.email);
    const res = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, slot(6, 12, 60)));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ROOM_BLOCKED');
    expect(res.body.error.details.alternatives.length).toBeGreaterThan(0);
    expect(res.body.error.details.rule).toBe('RG-14');
    // Outside the blocked period it is still bookable (request awaiting validation).
    expect((await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, slot(6, 16, 60), { bookingType: 'meeting' }))).status).toBe(202);
  });

  it('impacted bookings can be relocated to a proposed alternative', async () => {
    const teacher = await as(fx.users.teacher.email);
    const alternatives = await teacher.get(`/api/v1/bookings/${impactedBookingId}/alternatives`);
    const target = alternatives.body.data.find((a: { kind: string }) => a.kind === 'other_room');
    const moved = await teacher.post(`/api/v1/bookings/${impactedBookingId}/relocate`, { roomId: target.room.id });
    expect(moved.status).toBe(200);
    expect(moved.body.data.flaggedTicketId).toBeNull();
  });

  it('start → in progress puts the room under maintenance; accept releases it', async () => {
    const ats = await as(fx.users.ats.email);
    const started = await ats.post(`/api/v1/maintenance/tickets/${ticketId}/start`, {});
    expect(started.body.data.status).toBe('in_progress');
    expect((await pool.query(`SELECT status FROM rooms WHERE id = $1`, [fx.rooms.td1])).rows[0].status).toBe('maintenance');

    const progress = await ats.patch(`/api/v1/maintenance/tickets/${ticketId}`, { progressPercent: 60, progressNote: 'Compresseur remplacé' });
    expect(progress.body.data.progressPercent).toBe(60);
    // The agent does not accept the works; the manager cannot accept before completion.
    expect((await ats.post(`/api/v1/maintenance/tickets/${ticketId}/accept`, {})).status).toBe(403);
    const manager = await as(fx.users.maintManager.email);
    expect((await manager.post(`/api/v1/maintenance/tickets/${ticketId}/accept`, {})).status).toBe(409);

    const completed = await ats.post(`/api/v1/maintenance/tickets/${ticketId}/complete`, { resolutionNotes: 'Recharge de gaz et compresseur neuf' });
    expect(completed.body.data.status).toBe('completed');
    expect(completed.body.data.progressPercent).toBe(100);

    const accepted = await manager.post(`/api/v1/maintenance/tickets/${ticketId}/accept`, { note: 'Contrôle OK', finalCost: 1250 });
    expect(accepted.body.data.status).toBe('accepted');
    expect(accepted.body.data.finalCost).toBe(1250);
    expect((await pool.query(`SELECT status FROM rooms WHERE id = $1`, [fx.rooms.td1])).rows[0].status).toBe('available');
    expect((await pool.query(`SELECT count(*)::int AS n FROM room_blocks WHERE released_at IS NULL`)).rows[0].n).toBe(0);

    const events = accepted.body.data.events.map((e: { toStatus: string | null }) => e.toStatus).filter(Boolean);
    expect(events).toEqual(['reported', 'planned', 'in_progress', 'completed', 'accepted']);
    const history = await ats.get(`/api/v1/maintenance/rooms/${fx.rooms.td1}/history`);
    expect(history.body.data).toHaveLength(1);
  });

  it('the reporter only sees their own tickets; managers see their scope', async () => {
    const student = await as(fx.users.student.email);
    const mine = await student.get('/api/v1/maintenance/tickets');
    expect(mine.body.data).toHaveLength(1);
    const other = await as(fx.users.student2.email);
    expect((await other.get('/api/v1/maintenance/tickets')).body.data).toHaveLength(0);
    expect((await other.get(`/api/v1/maintenance/tickets/${ticketId}`)).status).toBe(403);
  });
});
