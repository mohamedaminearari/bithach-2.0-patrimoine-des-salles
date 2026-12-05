import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { API_PREFIX } from '@r13/shared';
import { checkDatabase } from './config/database';
import { env, isTest } from './config/env';
import { isRedisReady } from './config/redis';
import { getStorage } from './config/storage';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { authenticate } from './middleware/authenticate';
import { apiRateLimit } from './middleware/rate-limit';
import { logger } from './shared/utils/logger';
import { buildOpenApiDocument } from './shared/utils/openapi';
import { authRouter } from './modules/auth/auth.routes';
import { usersRouter, adminUsersRouter } from './modules/users/users.routes';
import { buildingsRouter, organisationRouter } from './modules/buildings/buildings.routes';
import { roomsRouter, equipmentRouter } from './modules/rooms/rooms.routes';
import { bookingsRouter } from './modules/bookings/bookings.routes';
import { calendarRouter, reportsRouter } from './modules/calendar/calendar.routes';
import { maintenanceRouter } from './modules/maintenance/maintenance.routes';
import { notificationsRouter } from './modules/notifications/notifications.routes';
import { priorityRulesRouter, adminPriorityRulesRouter } from './modules/priorities/priorities.routes';
import { availabilityRouter, externalRouter } from './modules/availability/availability.routes';
import { semesterSeriesRouter } from './modules/series/series.routes';
import { bookingConfirmationRouter, checkinRouter } from './modules/checkin/checkin.routes';
import { analyticsRouter } from './modules/analytics/analytics.routes';
import { propertyRouter } from './modules/property/property.routes';
import { contractsRouter } from './modules/contracts/contracts.routes';
import { adminSettingsRouter, settingsRouter } from './modules/settings/settings.routes';
import { adminUniversityRouter, universityRouter } from './modules/university/university.routes';
import { assignmentsRouter } from './modules/assignments/assignments.routes';
import { inventoryRouter } from './modules/inventory/inventory.routes';
import { dashboardsRouter, occupancyRouter } from './modules/dashboards/dashboards.routes';
import { exportsRouter } from './modules/exports/exports.routes';
import { exchangesRouter } from './modules/exchanges/exchanges.routes';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  // Behind the Next.js proxy / Docker network: trust private-network proxies for client IPs.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');

  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));
  app.use(express.json({ limit: '200kb' }));
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(cookieParser());
  if (!isTest) {
    app.use(
      pinoHttp({
        logger,
        autoLogging: { ignore: (req) => req.url === '/health' || req.url === `${API_PREFIX}/health` },
        serializers: {
          req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url }),
          res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
        },
        customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      }),
    );
  }

  const health = async (_req: express.Request, res: express.Response) => {
    const db = await checkDatabase();
    res.status(db ? 200 : 503).json({
      status: db ? 'ok' : 'degraded',
      database: db ? 'up' : 'down',
      redis: isRedisReady() ? 'up' : 'unavailable',
      storage: getStorage().kind,
      time: new Date().toISOString(),
    });
  };
  app.get('/health', health);

  const api = Router();
  api.use(apiRateLimit);
  api.get('/health', health);

  // OpenAPI / Swagger
  const openapi = buildOpenApiDocument(API_PREFIX);
  api.get('/openapi.json', (_req, res) => res.json(openapi));
  api.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi, { customSiteTitle: 'R13 — API', swaggerOptions: { persistAuthorization: true } }));

  api.use('/auth', authRouter);
  api.use('/users', usersRouter);
  api.use('/buildings', buildingsRouter);
  api.use('/', organisationRouter);
  api.use('/rooms', roomsRouter);
  api.use('/equipment', equipmentRouter);
  api.use('/priority-rules', priorityRulesRouter);
  api.use('/bookings', bookingConfirmationRouter);
  api.use('/bookings', bookingsRouter);
  api.use('/booking-series', semesterSeriesRouter);
  api.use('/check-in', checkinRouter);
  api.use('/analytics', analyticsRouter);
  api.use('/property', propertyRouter);
  api.use('/maintenance-contracts', contractsRouter);
  api.use('/calendar', calendarRouter);
  api.use('/maintenance', maintenanceRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/availability', availabilityRouter);
  api.use('/external', externalRouter);
  api.use('/settings', settingsRouter);
  api.use('/university', universityRouter);
  api.use('/assignments', assignmentsRouter);
  api.use('/inventory', inventoryRouter);
  api.use('/dashboards', dashboardsRouter);
  api.use('/occupancy', occupancyRouter);
  api.use('/exports', exportsRouter);
  api.use('/exchanges', exchangesRouter);

  const admin = Router();
  admin.use(authenticate);
  admin.use('/', adminUsersRouter);
  admin.use('/priority-rules', adminPriorityRulesRouter);
  admin.use('/reports', reportsRouter);
  admin.use('/', adminSettingsRouter);
  admin.use('/', adminUniversityRouter);
  api.use('/admin', admin);

  app.use(API_PREFIX, api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
