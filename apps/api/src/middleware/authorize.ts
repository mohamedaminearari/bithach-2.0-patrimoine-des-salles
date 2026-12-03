import type { NextFunction, Request, Response } from 'express';
import type { UserRole } from '@r13/shared';
import { AppError } from '../shared/errors';

/**
 * Coarse role gate. Fine-grained scope checks (building, department, faculty, lab)
 * are enforced in services because they depend on the targeted resource.
 */
export function authorize(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(AppError.unauthenticated());
    if (!roles.includes(req.user.role)) return next(AppError.forbidden());
    next();
  };
}

/** Rejects API-key service accounts on human-only endpoints. */
export function humanOnly(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.isServiceAccount) return next(AppError.forbidden('Action réservée aux utilisateurs'));
  next();
}
