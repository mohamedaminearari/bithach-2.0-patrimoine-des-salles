import { Router, type NextFunction, type Request, type Response } from 'express';
import { ERROR_CODES } from '@r13/shared';
import { AppError } from '../../shared/errors';
import {
  MANAGER_ROLES,
  occurrenceRebookSchema,
  qrRevokeSchema,
  semesterSeriesListQuerySchema,
  semesterSeriesSchema,
  seriesApproveSchema,
  seriesCancelSchema,
  seriesOccurrenceParamsSchema,
  seriesRefuseSchema,
  seriesRelocateSchema,
  type OccurrenceRebookInput,
  type SemesterSeriesInput,
  type SemesterSeriesListQuery,
  type SeriesCancelInput,
  type SeriesRelocateInput,
} from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import { getSeriesQr, revokeSeriesQr } from '../checkin/checkin.service';
import * as service from './series.service';

/** Semester series created from the web UI (`/api/v1/booking-series`). */
/** RG-09: students never book (also enforced by the booking engine for each occurrence). */
function rejectStudents(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role === 'student') {
    return next(new AppError(403, ERROR_CODES.STUDENT_CANNOT_BOOK, 'Les étudiants ne réservent pas de salle (RG-09)', { rule: 'RG-09' }));
  }
  next();
}

export const semesterSeriesRouter = Router();
semesterSeriesRouter.use(authenticate, humanOnly);

const id = (req: Request) => validatedParams<{ id: string }>(req).id;

semesterSeriesRouter.post('/preview', validate({ body: semesterSeriesSchema }), async (req: Request, res: Response) => {
  ok(res, await service.previewSeries(currentUser(req), validatedBody<SemesterSeriesInput>(req)));
});

semesterSeriesRouter.post('/', rejectStudents, validate({ body: semesterSeriesSchema }), async (req: Request, res: Response) => {
  created(res, await service.createSemesterSeries(currentUser(req), validatedBody<SemesterSeriesInput>(req), clientIp(req)));
});

semesterSeriesRouter.get('/', validate({ query: semesterSeriesListQuerySchema }), async (req: Request, res: Response) => {
  ok(res, await service.listSeries(currentUser(req), validatedQuery<SemesterSeriesListQuery>(req)));
});

semesterSeriesRouter.get('/:id', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getSeries(currentUser(req), id(req)));
});

semesterSeriesRouter.post(
  '/:id/approve',
  authorize(...MANAGER_ROLES),
  validate({ params: idParam, body: seriesApproveSchema }),
  async (req: Request, res: Response) => {
    ok(res, await service.approveSeries(currentUser(req), id(req), validatedBody<{ note?: string }>(req).note, clientIp(req)));
  },
);

semesterSeriesRouter.post(
  '/:id/refuse',
  authorize(...MANAGER_ROLES),
  validate({ params: idParam, body: seriesRefuseSchema }),
  async (req: Request, res: Response) => {
    ok(res, await service.refuseSeries(currentUser(req), id(req), validatedBody<{ note: string }>(req).note, clientIp(req)));
  },
);

semesterSeriesRouter.post('/:id/cancel', validate({ params: idParam, body: seriesCancelSchema }), async (req: Request, res: Response) => {
  ok(res, await service.cancelSeries(currentUser(req), id(req), validatedBody<SeriesCancelInput>(req), clientIp(req)));
});

semesterSeriesRouter.post('/:id/relocate', validate({ params: idParam, body: seriesRelocateSchema }), async (req: Request, res: Response) => {
  ok(res, await service.relocateSeries(currentUser(req), id(req), validatedBody<SeriesRelocateInput>(req), clientIp(req)));
});

semesterSeriesRouter.post(
  '/:id/occurrences/:index/rebook',
  validate({ params: seriesOccurrenceParamsSchema, body: occurrenceRebookSchema }),
  async (req: Request, res: Response) => {
    const { id: seriesId, index } = validatedParams<{ id: string; index: number }>(req);
    ok(res, await service.rebookOccurrence(currentUser(req), seriesId, index, validatedBody<OccurrenceRebookInput>(req), clientIp(req)));
  },
);

semesterSeriesRouter.get('/:id/qr', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await getSeriesQr(currentUser(req), id(req)));
});

semesterSeriesRouter.post('/:id/qr/revoke', validate({ params: idParam, body: qrRevokeSchema }), async (req: Request, res: Response) => {
  ok(res, await revokeSeriesQr(currentUser(req), id(req), validatedBody<{ reason?: string }>(req).reason, clientIp(req)));
});
