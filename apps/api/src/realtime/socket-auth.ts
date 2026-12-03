import type { Socket } from 'socket.io';
import { resolveAccessToken } from '../middleware/authenticate';
import { AppError } from '../shared/errors';

/**
 * Socket.IO handshake authentication: the client sends its JWT access token in
 * `auth.token`. The user is re-loaded from PostgreSQL, exactly like HTTP requests.
 */
export async function socketAuthMiddleware(socket: Socket, next: (err?: Error) => void) {
  try {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof token !== 'string' || !token) throw AppError.unauthenticated();
    socket.data.user = await resolveAccessToken(token);
    next();
  } catch (err) {
    const error = new Error(err instanceof AppError ? err.code : 'UNAUTHENTICATED') as Error & { data?: unknown };
    error.data = { code: err instanceof AppError ? err.code : 'UNAUTHENTICATED' };
    next(error);
  }
}
