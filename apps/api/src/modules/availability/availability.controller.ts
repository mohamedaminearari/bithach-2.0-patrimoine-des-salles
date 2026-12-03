import type { Request, Response } from 'express';
import type {
  AvailabilityCheckInput,
  AvailabilityQuery,
  BookingSeriesCreateInput,
  BookingSeriesListQuery,
  ExternalBookingCreateInput,
  SeriesOccurrenceParams,
  SeriesOccurrenceResolveInput,
} from '@r13/shared';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as seriesService from './availability.series.service';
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

// ---------------------------------------------------------------------------
// Booking series (R2 → R13 → N1)
// ---------------------------------------------------------------------------
export async function createSeries(req: Request, res: Response) {
  const result = await seriesService.createSeries(
    currentUser(req),
    req.apiClient,
    validatedBody<BookingSeriesCreateInput>(req),
    clientIp(req),
  );
  return result.replayed ? ok(res, result) : created(res, result);
}

export async function listSeries(req: Request, res: Response) {
  const { rows, meta } = await seriesService.listSeries(req.apiClient, validatedQuery<BookingSeriesListQuery>(req));
  return ok(res, rows, meta);
}

export async function getSeries(req: Request, res: Response) {
  return ok(res, await seriesService.getSeries(req.apiClient, validatedParams<{ id: string }>(req).id));
}

export async function getSeriesConflicts(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  const { limit } = validatedQuery<{ limit: number }>(req);
  return ok(res, await seriesService.getConflicts(req.apiClient, id, limit));
}

export async function resolveSeriesOccurrence(req: Request, res: Response) {
  const { id, index } = validatedParams<SeriesOccurrenceParams>(req);
  const occurrence = await seriesService.resolveOccurrence(
    currentUser(req),
    req.apiClient,
    id,
    index,
    validatedBody<SeriesOccurrenceResolveInput>(req),
    clientIp(req),
  );
  return ok(res, occurrence);
}
