import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BookingSocketPayload, ClientToServerEvents, ServerToClientEvents, SocketAck } from '@r13/shared';
import { createSocketServer } from '../src/realtime/socket-server';
import { setIO } from '../src/realtime/socket-events';
import { as, booking, getApp, resetDatabase, slot, type Fixture } from './helpers';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let fx: Fixture;
let server: Server;
let url: string;
let ioServer: ReturnType<typeof createSocketServer>;
const sockets: ClientSocket[] = [];

async function open(token?: string): Promise<ClientSocket> {
  const socket: ClientSocket = connect(url, { transports: ['websocket'], auth: token ? { token } : {}, reconnection: false, forceNew: true });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', (err) => reject(err));
  });
  return socket;
}

const emitAck = (socket: ClientSocket, event: 'calendar:subscribe' | 'booking:watch', payload: never) =>
  new Promise<SocketAck>((resolve) => (socket.emit as (e: string, p: unknown, cb: (r: SocketAck) => void) => void)(event, payload, resolve));

beforeAll(async () => {
  fx = await resetDatabase();
  server = createServer(getApp());
  const io = createSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  url = `http://localhost:${(server.address() as AddressInfo).port}`;
  ioServer = io;
});

afterAll(async () => {
  sockets.forEach((s) => s.disconnect());
  setIO(null);
  // Closing Socket.IO also closes the underlying HTTP server.
  await new Promise<void>((resolve) => ioServer.close(() => resolve()));
});

describe('Socket.IO real-time updates', () => {
  it('rejects unauthenticated connections', async () => {
    await expect(open()).rejects.toThrow();
    await expect(open('forged.token.value')).rejects.toThrow();
  });

  it('validates subscriptions and enforces department access', async () => {
    const student = await as(fx.users.student.email);
    const socket = await open(student.token);
    expect(await emitAck(socket, 'calendar:subscribe', { scope: 'room', id: 'not-a-uuid' } as never)).toMatchObject({ ok: false });
    expect(await emitAck(socket, 'calendar:subscribe', { scope: 'building', id: fx.buildings.a } as never)).toEqual({ ok: true });
    expect(await emitAck(socket, 'calendar:subscribe', { scope: 'department', id: fx.departments.math } as never)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    expect(await emitAck(socket, 'calendar:subscribe', { scope: 'department', id: fx.departments.info } as never)).toEqual({ ok: true });
  });

  it('a booking made in one session appears in another session watching the calendar', async () => {
    const viewer = await as(fx.users.student2.email);
    const viewerSocket = await open(viewer.token);
    expect(await emitAck(viewerSocket, 'calendar:subscribe', { scope: 'room', id: fx.rooms.td2 } as never)).toEqual({ ok: true });

    const received = new Promise<BookingSocketPayload>((resolve) => viewerSocket.once('booking:created', resolve));
    const teacher = await as(fx.users.headInfo.email);
    const res = await teacher.post('/api/v1/bookings', booking(fx.rooms.td2, slot(3, 8), { reason: 'Motif confidentiel' }));
    expect(res.status).toBe(201);

    const payload = await received;
    expect(payload.event.id).toBe(res.body.data.booking.id);
    expect(payload.event).toMatchObject({ roomId: fx.rooms.td2, status: 'confirmed', bookingType: 'class' });
    // Sanitized: no reason, no requester identity, no e-mail.
    const raw = JSON.stringify(payload);
    expect(raw).not.toContain('Motif confidentiel');
    expect(raw).not.toContain(fx.users.headInfo.email);
    expect(payload.event.organizerName).toBeNull();
  });

  it('pushes in-app notifications to the concerned user only', async () => {
    const student = await as(fx.users.teacher.email);
    const studentSocket = await open(student.token);
    const outsider = await open((await as(fx.users.teacher2.email)).token);
    let outsiderGotIt = false;
    outsider.on('notification:new', () => (outsiderGotIt = true));

    const created = await student.post('/api/v1/bookings', booking(fx.rooms.td1, slot(4, 13), { bookingType: 'meeting', headcount: 6 }));
    const notification = new Promise<{ type: string }>((resolve) => studentSocket.once('notification:new', resolve));
    const head = await as(fx.users.headInfo.email);
    await head.post(`/api/v1/bookings/${created.body.data.booking.id}/approve`, {});
    expect((await notification).type).toBe('booking_confirmed');
    await new Promise((r) => setTimeout(r, 100));
    expect(outsiderGotIt).toBe(false);
  });

  it('only the owner or a manager can watch a booking channel', async () => {
    const teacher = await as(fx.users.teacher.email);
    const created = await teacher.post('/api/v1/bookings', booking(fx.rooms.td1, slot(5, 8)));
    const id = created.body.data.booking.id;
    const owner = await open(teacher.token);
    expect(await emitAck(owner, 'booking:watch', { bookingId: id } as never)).toEqual({ ok: true });
    const stranger = await open((await as(fx.users.student2.email)).token);
    expect(await emitAck(stranger, 'booking:watch', { bookingId: id } as never)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});
