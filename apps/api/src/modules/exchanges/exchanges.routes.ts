import { Router } from 'express';
import {
  DEPARTMENT_EXCHANGE_AUTHOR_ROLES,
  DEPARTMENT_EXCHANGE_RESPONDER_ROLES,
  DEPARTMENT_EXCHANGE_VIEWER_ROLES,
  exchangeCreateSchema,
  exchangeListQuerySchema,
  exchangeResponseSchema,
} from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import * as controller from './exchanges.controller';

/** `/exchanges`: official department ↔ faculty exchange channel. */
export const exchangesRouter = Router();
exchangesRouter.use(authenticate, humanOnly, authorize(...DEPARTMENT_EXCHANGE_VIEWER_ROLES));

exchangesRouter.get('/', validate({ query: exchangeListQuerySchema }), controller.list);
exchangesRouter.post(
  '/',
  authorize(...DEPARTMENT_EXCHANGE_AUTHOR_ROLES),
  validate({ body: exchangeCreateSchema }),
  controller.create,
);
exchangesRouter.patch(
  '/:id/response',
  authorize(...DEPARTMENT_EXCHANGE_RESPONDER_ROLES),
  validate({ params: idParam, body: exchangeResponseSchema }),
  controller.respond,
);
