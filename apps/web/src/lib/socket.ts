import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@r13/shared';
import { getAccessToken, refreshSession } from './api-client';

export type R13Socket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: R13Socket | null = null;

/** Socket.IO endpoint: explicit env, or the API port on the current host. */
function socketUrl(): string {
  if (process.env.NEXT_PUBLIC_SOCKET_URL) return process.env.NEXT_PUBLIC_SOCKET_URL;
  if (typeof window === 'undefined') return 'http://localhost:4000';
  return `${window.location.protocol}//${window.location.hostname}:4000`;
}

/**
 * Lazily creates the singleton socket. The access token is read at every (re)connection,
 * and an expired token triggers a silent refresh before reconnecting.
 */
export function getSocket(): R13Socket {
  if (!socket) {
    socket = io(socketUrl(), {
      path: '/socket.io',
      autoConnect: false,
      transports: ['websocket', 'polling'],
      reconnectionDelayMax: 8_000,
      auth: (cb) => cb({ token: getAccessToken() }),
    });
    socket.on('connect_error', async (err) => {
      const code = (err as Error & { data?: { code?: string } }).data?.code ?? err.message;
      if (code === 'TOKEN_EXPIRED' || code === 'INVALID_TOKEN' || code === 'UNAUTHENTICATED') {
        const session = await refreshSession();
        if (session && socket && !socket.connected) socket.connect();
      }
    });
  }
  return socket;
}

export function disconnectSocket(): void {
  socket?.disconnect();
}
