import type { Request, Response } from 'express';
import type {
  ExternalRoomsQuery,
  OccupancyQuery,
  R2CallEventsInput,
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
import { AppError } from '../../shared/errors';
import { computeOccupancy } from '../occupancy/occupancy.service';

export async function listAvailable(req: Request, res: Response) {
  const q = validatedQuery<AvailabilityQuery>(req);
  const rooms = await service.listAvailableRooms(q);
  return ok(res, { startsAt: q.startsAt, endsAt: q.endsAt, count: rooms.length, rooms });
}

export async function check(req: Request, res: Response) {
  const results = await service.checkAvailability(validatedBody<AvailabilityCheckInput>(req));
  return ok(res, { results, availableCount: results.filter((r) => r.available).length, total: results.length });
}

const idempotencyKey = (req: Request) => req.header('idempotency-key')?.trim() || undefined;

export async function createExternalBooking(req: Request, res: Response) {
  const result = await service.createExternalBooking(
    currentUser(req),
    req.apiClient,
    validatedBody<ExternalBookingCreateInput>(req),
    clientIp(req),
    idempotencyKey(req),
  );
  if (result.warnings.includes('IDEMPOTENT_REPLAY')) return ok(res, result);
  return result.outcome === 'confirmed' ? created(res, result) : ok(res, result, undefined, 202);
}

// ---------------------------------------------------------------------------
// Booking series (R2 → R13 → N1)
// ---------------------------------------------------------------------------
export async function createSeries(req: Request, res: Response) {
  const body = validatedBody<BookingSeriesCreateInput>(req);
  const key = idempotencyKey(req);
  if (key && key !== body.seriesRef) {
    throw AppError.badRequest('Idempotency-Key doit être égale à seriesRef', [{ path: 'seriesRef', message: 'Clé différente' }]);
  }
  const result = await seriesService.createSeries(currentUser(req), req.apiClient, body, clientIp(req));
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

export async function cancelExternal(req: Request, res: Response) {
  const { ref } = req.params as { ref: string };
  const { reason } = validatedBody<{ reason?: string }>(req);
  const result = await service.cancelExternalBooking(currentUser(req), req.apiClient, ref, reason, clientIp(req));
  return ok(res, result);
}

export async function accessibleRooms(req: Request, res: Response) {
  return ok(res, await service.accessibleRooms(req.apiClient, validatedQuery<ExternalRoomsQuery>(req)));
}

export async function recordCalls(req: Request, res: Response) {
  return ok(res, await service.recordCallEvents(req.apiClient, validatedBody<R2CallEventsInput>(req)));
}

export async function occupancy(req: Request, res: Response) {
  const q = validatedQuery<OccupancyQuery>(req);
  if (req.apiClient?.allowedFacultyIds.length && !q.roomId && !q.departmentId && !q.facultyId) {
    return ok(res, await computeOccupancy(new Date(q.from), new Date(q.to), { roomSql: (p) => `b.faculty_id = ANY(${p.add(req.apiClient!.allowedFacultyIds)}::uuid[])` }));
  }
  return ok(res, await computeOccupancy(new Date(q.from), new Date(q.to), { roomId: q.roomId, buildingId: q.buildingId, departmentId: q.departmentId, facultyId: q.facultyId }));
}
