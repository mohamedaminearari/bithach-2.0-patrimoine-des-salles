import { Router, type NextFunction, type Request, type Response } from 'express';
import { ERROR_CODES } from '@r13/shared';
import { AppError } from '../../shared/errors';
import { ARBITRATOR_ROLES, BOOKING_ROLES, MANAGER_ROLES, bookingUsageSchema } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import * as controller from './bookings.controller';
import {
  alternativesQuerySchema,
  alternativesSearchSchema,
  arbitrationListQuerySchema,
  bookingApproveSchema,
  bookingArbitrateSchema,
  bookingCancelSchema,
  bookingCreateSchema,
  bookingListQuerySchema,
  bookingRefuseSchema,
  bookingRelocateSchema,
} from './bookings.validation';

function rejectStudents(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role === 'student') {
    return next(new AppError(403, ERROR_CODES.STUDENT_CANNOT_BOOK, 'Les étudiants ne réservent pas de salle (RG-09)', { rule: 'RG-09' }));
  }
  next();
}

export const bookingsRouter = Router();
bookingsRouter.use(authenticate);

// Static paths first (before /:id).
bookingsRouter.get('/', validate({ query: bookingListQuerySchema }), controller.list);
bookingsRouter.get('/my', validate({ query: bookingListQuerySchema }), controller.listMine);
bookingsRouter.get('/suggestions', validate({ query: alternativesSearchSchema }), controller.suggest);
bookingsRouter.get(
  '/arbitrations',
  authorize(...ARBITRATOR_ROLES),
  validate({ query: arbitrationListQuerySchema }),
  controller.listArbitrations,
);
bookingsRouter.get(
  '/arbitrations/:id',
  authorize(...ARBITRATOR_ROLES),
  validate({ params: idParam }),
  controller.getArbitration,
);
// RG-09 / RE-01: students never book (the service also enforces it for every channel).
bookingsRouter.post('/', humanOnly, rejectStudents, authorize(...BOOKING_ROLES), validate({ body: bookingCreateSchema }), controller.create);

bookingsRouter.get('/:id', validate({ params: idParam }), controller.getById);
bookingsRouter.get('/:id/alternatives', validate({ params: idParam, query: alternativesQuerySchema }), controller.alternatives);
bookingsRouter.patch('/:id/cancel', validate({ params: idParam, body: bookingCancelSchema }), controller.cancel);
bookingsRouter.post(
  '/:id/approve',
  authorize(...MANAGER_ROLES),
  validate({ params: idParam, body: bookingApproveSchema }),
  controller.approve,
);
bookingsRouter.post(
  '/:id/refuse',
  authorize(...MANAGER_ROLES),
  validate({ params: idParam, body: bookingRefuseSchema }),
  controller.refuse,
);
bookingsRouter.post(
  '/:id/arbitrate',
  authorize(...ARBITRATOR_ROLES),
  validate({ params: idParam, body: bookingArbitrateSchema }),
  controller.arbitrate,
);
bookingsRouter.post('/:id/relocate', validate({ params: idParam, body: bookingRelocateSchema }), controller.relocate);
bookingsRouter.post('/:id/usage', humanOnly, validate({ params: idParam, body: bookingUsageSchema }), controller.declareUsage);
