import type { Request, Response } from 'express';
import type { CalendarQuery } from '@r13/shared';
import { currentUser, ok, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './calendar.service';

export async function getCalendar(req: Request, res: Response) {
  return ok(res, await service.getCalendar(currentUser(req), validatedQuery<CalendarQuery>(req)));
}

export async function getRoomCalendar(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  return ok(res, await service.getRoomCalendar(currentUser(req), id, validatedQuery<CalendarQuery>(req)));
}

export async function getBuildingCalendar(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  return ok(res, await service.getBuildingCalendar(currentUser(req), id, validatedQuery<CalendarQuery>(req)));
}

export async function occupancyReport(req: Request, res: Response) {
  return ok(res, await service.occupancyReport(currentUser(req), validatedQuery<{ from: string; to: string; buildingId?: string }>(req)));
}
