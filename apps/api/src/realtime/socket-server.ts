import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { env } from '../config/env';
import { getRedis } from '../config/redis';
import { logger } from '../shared/utils/logger';
import { socketAuthMiddleware } from './socket-auth';
import { setIO, type TypedServer } from './socket-events';
import { registerSocketHandlers } from './socket-rooms';

/**
 * Creates the Socket.IO server. With SOCKET_REDIS_ADAPTER=true, events are propagated
 * across API instances through Redis pub/sub (horizontal scaling).
 */
export function createSocketServer(httpServer: HttpServer): TypedServer {
  const io: TypedServer = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: env.CORS_ORIGINS, credentials: true },
    serveClient: false,
    pingInterval: 20_000,
    pingTimeout: 20_000,
  });

  if (env.SOCKET_REDIS_ADAPTER) {
    const redis = getRedis();
    if (redis) {
      io.adapter(createAdapter(redis.duplicate(), redis.duplicate()));
      logger.info('Socket.IO Redis adapter enabled');
    }
  }

  io.use(socketAuthMiddleware);
  io.on('connection', (socket) => {
    registerSocketHandlers(socket);
    logger.debug({ userId: socket.data.user.id }, 'socket connected');
  });

  setIO(io);
  return io;
}
