import type { Request, Response } from 'express';
import type { AvailabilityCheckInput, AvailabilityQuery, ExternalBookingCreateInput } from '@r13/shared';
import { clientIp, created, currentUser, ok, validatedBody, validatedQuery } from '../../shared/utils/http';
import * as service from './availability.service';

export async function listAvailable(req: Request, res: Response) {
  const q = validatedQuery<AvailabilityQuery>(req);
  const rooms = await service.listAvailableRooms(q);
  return ok(res, { startsAt: q.startsAt, endsAt: q.endsAt, count: rooms.length, rooms });
}

export async function check(req: Request, res: Response) {
  const results = await service.checkAvailability(validatedBody<AvailabilityCheckInput>(req));
  return ok(res, { results, availableCount: results.filter((r) => r.available).length, total: results.length });
}

export async function createExternalBooking(req: Request, res: Response) {
  const result = await service.createExternalBooking(
    currentUser(req),
    req.apiClient,
    validatedBody<ExternalBookingCreateInput>(req),
    clientIp(req),
  );
  if (result.warnings.includes('IDEMPOTENT_REPLAY')) return ok(res, result);
  return result.outcome === 'confirmed' ? created(res, result) : ok(res, result, undefined, 202);
}
