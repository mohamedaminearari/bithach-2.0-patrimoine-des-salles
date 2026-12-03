import { Router } from 'express';
import {
  availabilityCheckSchema,
  availabilityQuerySchema,
  bookingSeriesCreateSchema,
  bookingSeriesListQuerySchema,
  externalBookingCreateSchema,
  seriesConflictsQuerySchema,
  seriesOccurrenceParamsSchema,
  seriesOccurrenceResolveSchema,
} from '@r13/shared';
import { authenticateClientOrUser } from '../../middleware/authenticate';
import { externalRateLimit } from '../../middleware/rate-limit';
import { idParam, validate } from '../../middleware/validate';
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

/**
 * Weekly booking series: R2 submits (partial success), R13 records unresolved occurrences,
 * N1 (scope `series:resolve`) lists them and books another room or slot.
 */
externalRouter.post('/booking-series', validate({ body: bookingSeriesCreateSchema }), controller.createSeries);
externalRouter.get('/booking-series', validate({ query: bookingSeriesListQuerySchema }), controller.listSeries);
externalRouter.get('/booking-series/:id', validate({ params: idParam }), controller.getSeries);
externalRouter.get(
  '/booking-series/:id/conflicts',
  validate({ params: idParam, query: seriesConflictsQuerySchema }),
  controller.getSeriesConflicts,
);
externalRouter.post(
  '/booking-series/:id/occurrences/:index/resolve',
  validate({ params: seriesOccurrenceParamsSchema, body: seriesOccurrenceResolveSchema }),
  controller.resolveSeriesOccurrence,
);
