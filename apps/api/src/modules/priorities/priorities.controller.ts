import type { Request, Response } from 'express';
import type { PriorityRulesUpdateInput } from '@r13/shared';
import { clientIp, currentUser, ok, validatedBody } from '../../shared/utils/http';
import * as service from './priorities.service';

export async function list(_req: Request, res: Response) {
  return ok(res, await service.listRules());
}

export async function replace(req: Request, res: Response) {
  return ok(res, await service.replaceRules(currentUser(req), validatedBody<PriorityRulesUpdateInput>(req), clientIp(req)));
}
