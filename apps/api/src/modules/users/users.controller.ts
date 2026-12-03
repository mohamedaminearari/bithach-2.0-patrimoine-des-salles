import type { Request, Response } from 'express';
import type { UserRole, UserRoleUpdateInput } from '@r13/shared';
import { clientIp, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './users.service';

export async function dashboard(req: Request, res: Response) {
  return ok(res, await service.dashboard(currentUser(req)));
}

export async function assignable(req: Request, res: Response) {
  const { roomId } = validatedQuery<{ roomId: string }>(req);
  return ok(res, await service.assignableAgents(currentUser(req), roomId));
}

export async function list(req: Request, res: Response) {
  const { rows, meta } = await service.listUsers(validatedQuery<{ q?: string; role?: UserRole[]; page: number; pageSize: number }>(req));
  return ok(res, rows, meta);
}

export async function updateRole(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  return ok(res, await service.updateRole(currentUser(req), id, validatedBody<UserRoleUpdateInput>(req), clientIp(req)));
}

export async function auditLogs(req: Request, res: Response) {
  const { rows, meta } = await service.listAuditLogs(
    validatedQuery<{ entityType?: string; action?: string; actorId?: string; page: number; pageSize: number }>(req),
  );
  return ok(res, rows, meta);
}
