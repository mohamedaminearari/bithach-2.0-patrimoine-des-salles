import { Router } from 'express';
import { REPORT_VIEWER_ROLES } from '@r13/shared';
import { calendarQuerySchema, occupancyReportQuerySchema } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import * as controller from './calendar.controller';

export const calendarRouter = Router();
calendarRouter.use(authenticate);
calendarRouter.get('/', validate({ query: calendarQuerySchema }), controller.getCalendar);
calendarRouter.get('/rooms/:id', validate({ params: idParam, query: calendarQuerySchema }), controller.getRoomCalendar);
calendarRouter.get('/buildings/:id', validate({ params: idParam, query: calendarQuerySchema }), controller.getBuildingCalendar);

/** Mounted under /admin/reports. */
export const reportsRouter = Router();
reportsRouter.get(
  '/occupancy',
  authorize(...REPORT_VIEWER_ROLES),
  validate({ query: occupancyReportQuerySchema }),
  controller.occupancyReport,
);
