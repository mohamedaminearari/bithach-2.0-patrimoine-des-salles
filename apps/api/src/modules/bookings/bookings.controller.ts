import type { Request, Response } from 'express';
import type { BookingArbitrateInput, BookingCreateInput, BookingListQuery } from '@r13/shared';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './bookings.service';
import type { ArbitrationListStatus } from './bookings.types';

type IdParams = { id: string };

export async function list(req: Request, res: Response) {
  const { rows, meta } = await service.listBookings(currentUser(req), validatedQuery<BookingListQuery & { scope?: 'all' | 'manage' }>(req));
  return ok(res, rows, meta);
}

export async function listMine(req: Request, res: Response) {
  const { rows, meta } = await service.listMyBookings(currentUser(req), validatedQuery<BookingListQuery>(req));
  return ok(res, rows, meta);
}

export async function getById(req: Request, res: Response) {
  return ok(res, await service.getBooking(currentUser(req), validatedParams<IdParams>(req).id));
}

export async function create(req: Request, res: Response) {
  const result = await service.createBooking(currentUser(req), validatedBody<BookingCreateInput>(req), {
    source: 'web',
    ip: clientIp(req),
  });
  // 202 Accepted when the booking still needs a decision (approval or arbitration).
  return result.outcome === 'confirmed' ? created(res, result) : ok(res, result, undefined, 202);
}

export async function cancel(req: Request, res: Response) {
  const { reason } = validatedBody<{ reason?: string }>(req);
  return ok(res, await service.cancelBooking(currentUser(req), validatedParams<IdParams>(req).id, reason, clientIp(req)));
}

export async function approve(req: Request, res: Response) {
  const { note } = validatedBody<{ note?: string }>(req);
  return ok(res, await service.approveBooking(currentUser(req), validatedParams<IdParams>(req).id, note, clientIp(req)));
}

export async function refuse(req: Request, res: Response) {
  const { note } = validatedBody<{ note: string }>(req);
  return ok(res, await service.refuseBooking(currentUser(req), validatedParams<IdParams>(req).id, note, clientIp(req)));
}

export async function arbitrate(req: Request, res: Response) {
  return ok(
    res,
    await service.arbitrate(currentUser(req), validatedParams<IdParams>(req).id, validatedBody<BookingArbitrateInput>(req), clientIp(req)),
  );
}

export async function relocate(req: Request, res: Response) {
  return ok(
    res,
    await service.relocateBooking(
      currentUser(req),
      validatedParams<IdParams>(req).id,
      validatedBody<{ roomId: string; note?: string }>(req),
      clientIp(req),
    ),
  );
}

export async function alternatives(req: Request, res: Response) {
  const { limit } = validatedQuery<{ limit: number }>(req);
  return ok(res, await service.getAlternatives(currentUser(req), validatedParams<IdParams>(req).id, limit));
}

export async function suggest(req: Request, res: Response) {
  return ok(
    res,
    await service.searchAlternatives(
      currentUser(req),
      validatedQuery<{ roomId?: string; startsAt: string; endsAt: string; headcount: number; requiredEquipment?: string[]; limit: number }>(req),
    ),
  );
}

export async function listArbitrations(req: Request, res: Response) {
  const { status } = validatedQuery<{ status: ArbitrationListStatus }>(req);
  return ok(res, await service.listArbitrations(currentUser(req), status));
}

export async function getArbitration(req: Request, res: Response) {
  return ok(res, await service.getArbitration(currentUser(req), validatedParams<IdParams>(req).id));
}

export async function declareUsage(req: Request, res: Response) {
  const { used } = validatedBody<{ used: boolean }>(req);
  return ok(res, await service.declareUsage(currentUser(req), validatedParams<IdParams>(req).id, used, clientIp(req)));
}
