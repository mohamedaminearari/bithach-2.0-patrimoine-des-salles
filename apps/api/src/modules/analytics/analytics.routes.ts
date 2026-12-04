import { Router, type Request, type Response } from 'express';
import { monthlyOccupancyQuerySchema, REPORT_VIEWER_ROLES, roomMonthlyOccupancyQuerySchema, type MonthlyOccupancyQuery } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import { currentUser, ok, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './analytics.service';

/** `/analytics`: monthly occupancy, restricted to report viewers and scoped to their rooms. */
export const analyticsRouter = Router();
analyticsRouter.use(authenticate, authorize(...REPORT_VIEWER_ROLES));

analyticsRouter.get('/occupancy/monthly', validate({ query: monthlyOccupancyQuerySchema }), async (req: Request, res: Response) => {
  ok(res, await service.monthlyOccupancy(currentUser(req), validatedQuery<MonthlyOccupancyQuery>(req)));
});

analyticsRouter.get(
  '/occupancy/monthly/rooms/:id',
  validate({ params: idParam, query: roomMonthlyOccupancyQuerySchema }),
  async (req: Request, res: Response) => {
    ok(res, await service.roomMonthlyOccupancy(currentUser(req), validatedParams<{ id: string }>(req).id, validatedQuery<{ month: string }>(req).month));
  },
);
