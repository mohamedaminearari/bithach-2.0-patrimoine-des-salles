import type { Request, Response } from 'express';
import type { ExchangeCreateInput, ExchangeListQuery, ExchangeResponseInput } from '@r13/shared';
import {
  clientIp,
  created,
  currentUser,
  ok,
  validatedBody,
  validatedParams,
  validatedQuery,
} from '../../shared/utils/http';
import * as service from './exchanges.service';

export async function list(req: Request, res: Response) {
  const query = validatedQuery<ExchangeListQuery>(req);
  const { rows, meta } = await service.list(currentUser(req), query);
  return ok(res, rows, meta);
}

export async function create(req: Request, res: Response) {
  const exchange = await service.create(
    currentUser(req),
    validatedBody<ExchangeCreateInput>(req),
    clientIp(req),
  );
  return created(res, exchange);
}

export async function respond(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  const exchange = await service.respond(
    currentUser(req),
    id,
    validatedBody<ExchangeResponseInput>(req),
    clientIp(req),
  );
  return ok(res, exchange);
}
