import { Router } from 'express';
import { availabilityCheckSchema, availabilityQuerySchema, externalBookingCreateSchema } from '@r13/shared';
import { authenticateClientOrUser } from '../../middleware/authenticate';
import { externalRateLimit } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';
import * as controller from './availability.controller';

/** /availability — usable by web users (bearer) and external modules (X-API-Key). */
export const availabilityRouter = Router();
availabilityRouter.use(externalRateLimit, authenticateClientOrUser());
availabilityRouter.get('/', validate({ query: availabilityQuerySchema }), controller.listAvailable);
availabilityRouter.post('/check', validate({ body: availabilityCheckSchema }), controller.check);

/** /external — machine-to-machine endpoints, API key only. */
export const externalRouter = Router();
externalRouter.use(externalRateLimit, authenticateClientOrUser({ apiKeyOnly: true }));
externalRouter.post('/bookings', validate({ body: externalBookingCreateSchema }), controller.createExternalBooking);
