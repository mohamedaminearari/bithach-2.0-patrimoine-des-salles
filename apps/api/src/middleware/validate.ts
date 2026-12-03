import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';
import { z } from 'zod';
import { AppError } from '../shared/errors';

interface Schemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

export function formatZodIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

/**
 * Validates and normalizes request input with Zod. Parsed values are exposed on `req.validated`
 * (Express 5 makes `req.query` read-only, so the original objects are left untouched).
 */
export function validate(schemas: Schemas) {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.validated ??= {};
    for (const key of ['params', 'query', 'body'] as const) {
      const schema = schemas[key];
      if (!schema) continue;
      const result = schema.safeParse(req[key] ?? {});
      if (!result.success) {
        return next(AppError.badRequest('Données invalides', formatZodIssues(result.error)));
      }
      req.validated[key] = result.data;
    }
    next();
  };
}

export const idParam = z.object({ id: z.uuid({ message: 'Identifiant invalide' }) });
