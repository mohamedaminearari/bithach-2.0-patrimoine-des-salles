import type { Request, Response } from 'express';
import type { PaginationMeta } from '@r13/shared';
import { AppError } from '../errors';
import type { RequestUser } from '../types';

export function ok<T>(res: Response, data: T, meta?: PaginationMeta, status = 200): Response {
  return res.status(status).json(meta ? { data, meta } : { data });
}

export function created<T>(res: Response, data: T): Response {
  return res.status(201).json({ data });
}

export function noContent(res: Response): Response {
  return res.status(204).end();
}

export function paginationMeta(page: number, pageSize: number, total: number): PaginationMeta {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

/** Returns the authenticated user or throws 401 (for routes behind `authenticate`). */
export function currentUser(req: Request): RequestUser {
  if (!req.user) throw AppError.unauthenticated();
  return req.user;
}

export function validatedBody<T>(req: Request): T {
  return req.validated.body as T;
}
export function validatedQuery<T>(req: Request): T {
  return req.validated.query as T;
}
export function validatedParams<T>(req: Request): T {
  return req.validated.params as T;
}

export function clientIp(req: Request): string | null {
  return req.ip ?? req.socket.remoteAddress ?? null;
}
