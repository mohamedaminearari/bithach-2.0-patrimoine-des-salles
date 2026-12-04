import { Router, type Request, type Response } from 'express';
import { checkinTokenSchema, qrRevokeSchema } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import { clientIp, currentUser, ok, validatedBody, validatedParams } from '../../shared/utils/http';
import * as service from './checkin.service';

/**
 * Mounted on `/bookings` before the bookings router: confirmation, QR and manual check-in.
 * Middlewares are attached per route so other `/bookings` requests are not affected.
 */
export const bookingConfirmationRouter = Router();
const human = [authenticate, humanOnly];

const id = (req: Request) => validatedParams<{ id: string }>(req).id;

bookingConfirmationRouter.get('/:id/confirmation', ...human, validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getBookingConfirmation(currentUser(req), id(req)));
});

bookingConfirmationRouter.post('/:id/qr/revoke', ...human, validate({ params: idParam, body: qrRevokeSchema }), async (req: Request, res: Response) => {
  ok(res, await service.revokeBookingQr(currentUser(req), id(req), validatedBody<{ reason?: string }>(req).reason, clientIp(req)));
});

bookingConfirmationRouter.post('/:id/check-in', ...human, validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.manualCheckIn(currentUser(req), id(req), clientIp(req)));
});

/** `/check-in`: QR scan verification (read-only) and attendance recording. */
export const checkinRouter = Router();
checkinRouter.use(authenticate, humanOnly);

checkinRouter.post('/verify', validate({ body: checkinTokenSchema }), async (req: Request, res: Response) => {
  ok(res, await service.verifyToken(currentUser(req), validatedBody<{ token: string }>(req).token));
});

checkinRouter.post('/', validate({ body: checkinTokenSchema }), async (req: Request, res: Response) => {
  ok(res, await service.checkInWithToken(currentUser(req), validatedBody<{ token: string }>(req).token, clientIp(req)));
});
