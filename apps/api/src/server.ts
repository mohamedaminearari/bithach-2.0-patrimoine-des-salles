import { createServer } from 'node:http';
import { createApp } from './app';
import { pool } from './config/database';
import { env } from './config/env';
import { closeRedis, getRedis } from './config/redis';
import { initStorage } from './config/storage';
import { startMaintenanceReminderJob, stopMaintenanceReminderJob } from './jobs/maintenance-reminders';
import { createSocketServer } from './realtime/socket-server';
import { logger } from './shared/utils/logger';

async function main() {
  getRedis(); // connects in the background; the API works without Redis
  await initStorage();

  const app = createApp();
  const httpServer = createServer(app);
  const io = createSocketServer(httpServer);
  startMaintenanceReminderJob();

  httpServer.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, `R13 API listening on :${env.PORT} (docs: /api/v1/docs)`);
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    stopMaintenanceReminderJob();
    io.close();
    httpServer.close();
    await Promise.allSettled([pool.end(), closeRedis()]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start API');
  process.exit(1);
});
