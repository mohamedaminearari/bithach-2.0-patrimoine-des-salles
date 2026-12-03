import type { Request, Response } from 'express';
import { currentUser, noContent, ok, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './notifications.service';

export async function list(req: Request, res: Response) {
  const q = validatedQuery<{ unread?: boolean; page: number; pageSize: number }>(req);
  const { rows, meta } = await service.list(currentUser(req).id, q);
  return res.json({ data: rows, meta });
}

export async function unreadCount(req: Request, res: Response) {
  return ok(res, { unread: await service.unreadCount(currentUser(req).id) });
}

export async function markRead(req: Request, res: Response) {
  const { id } = validatedParams<{ id: string }>(req);
  await service.markRead(currentUser(req).id, id);
  return noContent(res);
}

export async function markAllRead(req: Request, res: Response) {
  return ok(res, { updated: await service.markAllRead(currentUser(req).id) });
}
