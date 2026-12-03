import { Router } from 'express';
import { ARBITRATOR_ROLES, MANAGER_ROLES } from '@r13/shared';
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
bookingsRouter.post('/', humanOnly, validate({ body: bookingCreateSchema }), controller.create);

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
