import { Router, type Request, type Response } from 'express';
import {
  REPORT_VIEWER_ROLES,
  assignmentExportQuerySchema,
  inventoryExportQuerySchema,
  monthlyReportExportQuerySchema,
  weeklyPlanQuerySchema,
  type ExportFormat,
} from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import { currentUser, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './exports.service';

function send(res: Response, file: service.ExportFile) {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(file.body);
}

/**
 * `/exports` — M8 editions. D-01 (room sheet), D-02 (weekly plan) and D-03 (inventory) are readable
 * by every authenticated profile (the registry is « lecture par tous »; plans carry no personal
 * data). D-04 is limited to report viewers within their scope, D-05 to the assignment viewers.
 */
export const exportsRouter = Router();
exportsRouter.use(authenticate, humanOnly);

exportsRouter.get('/rooms/:id/fact-sheet', validate({ params: idParam }), async (req: Request, res: Response) => {
  send(res, await service.roomFactSheet(validatedParams<{ id: string }>(req).id));
});
exportsRouter.get('/rooms/:id/weekly-plan', validate({ params: idParam, query: weeklyPlanQuerySchema }), async (req: Request, res: Response) => {
  send(res, await service.weeklyPlan(currentUser(req), validatedParams<{ id: string }>(req).id, validatedQuery<{ week?: string }>(req).week));
});
exportsRouter.get('/inventory', validate({ query: inventoryExportQuerySchema }), async (req: Request, res: Response) => {
  const q = validatedQuery<{ format: ExportFormat; roomId?: string; buildingId?: string }>(req);
  send(res, await service.inventoryExport(q.format, q.roomId, q.buildingId));
});
exportsRouter.get('/occupancy/monthly', authorize(...REPORT_VIEWER_ROLES), validate({ query: monthlyReportExportQuerySchema }), async (req: Request, res: Response) => {
  const q = validatedQuery<{ format: ExportFormat; month: string; buildingId?: string; facultyId?: string }>(req);
  send(res, await service.monthlyReport(currentUser(req), q.format, q.month, { buildingId: q.buildingId, facultyId: q.facultyId }));
});
exportsRouter.get('/assignments/:id', validate({ params: idParam, query: assignmentExportQuerySchema }), async (req: Request, res: Response) => {
  send(res, await service.assignmentTable(currentUser(req), validatedParams<{ id: string }>(req).id, validatedQuery<{ format: ExportFormat }>(req).format));
});
