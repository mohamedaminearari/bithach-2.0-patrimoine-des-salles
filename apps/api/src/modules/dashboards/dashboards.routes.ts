import { Router, type Request, type Response } from 'express';
import {
  DASHBOARD_ROLES,
  REPORT_VIEWER_ROLES,
  dashboardQuerySchema,
  occupancyQuerySchema,
  type DashboardQuery,
  type OccupancyQuery,
} from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { validate } from '../../middleware/validate';
import { roomScopeSql } from '../../shared/utils/access';
import { currentUser, ok, validatedQuery } from '../../shared/utils/http';
import { computeOccupancy } from '../occupancy/occupancy.service';
import * as service from './dashboards.service';

/** `/dashboards` — M9 (matrix « Tableaux de bord »: A1, A2, N4 ✗). */
export const dashboardsRouter = Router();
dashboardsRouter.use(authenticate, humanOnly, authorize(...DASHBOARD_ROLES), validate({ query: dashboardQuerySchema }));
dashboardsRouter.get('/department', authorize('department_head', 'faculty_head', 'rectorate'), async (req: Request, res: Response) => {
  ok(res, await service.departmentDashboard(currentUser(req), validatedQuery<DashboardQuery>(req)));
});
dashboardsRouter.get('/maintenance', authorize('maintenance_manager', 'ats', 'faculty_head', 'rectorate'), async (req: Request, res: Response) => {
  ok(res, await service.maintenanceDashboard(currentUser(req), validatedQuery<DashboardQuery>(req)));
});
dashboardsRouter.get('/faculty', authorize('faculty_head', 'room_manager', 'rectorate'), async (req: Request, res: Response) => {
  ok(res, await service.facultyDashboard(currentUser(req), validatedQuery<DashboardQuery>(req)));
});
dashboardsRouter.get('/rectorate', authorize('rectorate'), async (req: Request, res: Response) => {
  ok(res, await service.rectorateDashboard(currentUser(req), validatedQuery<DashboardQuery>(req)));
});

/** `/occupancy` — reserved vs actual occupancy (CA-04), restricted to the user's room scope. */
export const occupancyRouter = Router();
occupancyRouter.use(authenticate, humanOnly, authorize(...REPORT_VIEWER_ROLES));
occupancyRouter.get('/', validate({ query: occupancyQuerySchema }), async (req: Request, res: Response) => {
  const user = currentUser(req);
  const q = validatedQuery<OccupancyQuery>(req);
  ok(
    res,
    await computeOccupancy(new Date(q.from), new Date(q.to), {
      roomSql: (p) => roomScopeSql(user, p, 'r'),
      roomId: q.roomId,
      buildingId: q.buildingId,
      departmentId: q.departmentId,
      facultyId: q.facultyId,
    }),
  );
});
