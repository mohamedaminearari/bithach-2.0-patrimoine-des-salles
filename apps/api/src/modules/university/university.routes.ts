import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  calendarImportSchema,
  derogationCreateSchema,
  localDateSchema,
  openingHoursUpdateSchema,
  timetableGridUpdateSchema,
  type CalendarImportInput,
  type DerogationCreateInput,
  type OpeningHoursUpdateInput,
} from '@r13/shared';
import { authenticate, authenticateClientOrUser } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './university.service';

const rangeQuery = z.object({ from: localDateSchema.optional(), to: localDateSchema.optional() });

/**
 * `/university`: calendar (RG-04, common with R2 — readable with an API key), semesters,
 * N2 derogations, building opening hours (RG-05), department timetable grids (Ramadan).
 */
export const universityRouter = Router();
universityRouter.get('/calendar', authenticateClientOrUser(), validate({ query: rangeQuery }), async (req: Request, res: Response) => {
  const q = validatedQuery<{ from?: string; to?: string }>(req);
  ok(res, await service.getCalendar(q.from, q.to));
});
universityRouter.get('/semesters', authenticateClientOrUser(), async (_req: Request, res: Response) => {
  ok(res, await service.listSemesters());
});

universityRouter.use(authenticate);
universityRouter.get('/derogations', validate({ query: rangeQuery }), async (req: Request, res: Response) => {
  const q = validatedQuery<{ from?: string; to?: string }>(req);
  ok(res, await service.listDerogations(q.from ?? '2000-01-01', q.to ?? '2200-12-31'));
});
universityRouter.post('/derogations', humanOnly, authorize('faculty_head', 'rectorate'), validate({ body: derogationCreateSchema }), async (req: Request, res: Response) => {
  created(res, await service.createDerogation(currentUser(req), validatedBody<DerogationCreateInput>(req), clientIp(req)));
});
universityRouter.get('/buildings/:id/opening-hours', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getOpeningHours(validatedParams<{ id: string }>(req).id));
});
universityRouter.put(
  '/buildings/:id/opening-hours',
  humanOnly,
  validate({ params: idParam, body: openingHoursUpdateSchema }),
  async (req: Request, res: Response) => {
    ok(res, await service.setOpeningHours(currentUser(req), validatedParams<{ id: string }>(req).id, validatedBody<OpeningHoursUpdateInput>(req), clientIp(req)));
  },
);
universityRouter.get('/departments/:id/timetable-grids', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getGrids(validatedParams<{ id: string }>(req).id));
});
universityRouter.put(
  '/departments/:id/timetable-grids',
  humanOnly,
  validate({ params: idParam, body: timetableGridUpdateSchema }),
  async (req: Request, res: Response) => {
    ok(res, await service.setGrid(currentUser(req), validatedParams<{ id: string }>(req).id, validatedBody<z.infer<typeof timetableGridUpdateSchema>>(req), clientIp(req)));
  },
);

/** `/admin/university-calendar`: the rectorate imports the calendar file (kit format). */
export const adminUniversityRouter = Router();
adminUniversityRouter.put('/university-calendar', humanOnly, authorize('rectorate'), validate({ body: calendarImportSchema }), async (req: Request, res: Response) => {
  ok(res, await service.importCalendarFile(currentUser(req), validatedBody<CalendarImportInput>(req), clientIp(req)));
});
