import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { ERROR_CODES } from '@r13/shared';
import { AppError } from '../shared/errors';
import { logger } from '../shared/utils/logger';
import { formatZodIssues } from './validate';

interface PgError extends Error {
  code?: string;
  constraint?: string;
  detail?: string;
}

/** Maps PostgreSQL constraint errors to business errors (also used for per-item batch results). */
export function fromPg(err: PgError): AppError | null {
  switch (err.code) {
    case '23P01': // exclusion_violation
      if (err.constraint === 'bookings_no_overlap') {
        return AppError.conflict(
          'Ce créneau vient d’être réservé par une autre demande. Choisissez une alternative.',
          { constraint: err.constraint },
          ERROR_CODES.BOOKING_CONFLICT,
        );
      }
      if (err.constraint === 'room_assignment_slots_no_overlap') {
        return AppError.conflict('Créneau déjà attribué à un autre département sur cet amphi (AT-02)', { constraint: err.constraint, rule: 'RG-02' });
      }
      if (err.constraint === 'semesters_no_overlap') {
        return AppError.conflict('Ce semestre chevauche un semestre existant', { constraint: err.constraint });
      }
      return AppError.conflict('Chevauchement détecté', { constraint: err.constraint });
    case '23505': // unique_violation
      return AppError.conflict('Cette valeur existe déjà', { constraint: err.constraint });
    case '23503': // foreign_key_violation
      return AppError.badRequest('Référence invalide', { constraint: err.constraint });
    case '23514': // check_violation
      return AppError.badRequest('Contrainte de validation non respectée', { constraint: err.constraint });
    case '40P01': // deadlock_detected
    case '40001': // serialization_failure
      return AppError.conflict('Opération concurrente détectée, veuillez réessayer');
    case '22P02': // invalid_text_representation
    case '22007':
    case '22008':
      return AppError.badRequest('Format de donnée invalide');
    default:
      return null;
  }
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(new AppError(404, ERROR_CODES.NOT_FOUND, `Route introuvable : ${req.method} ${req.path}`));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let appError: AppError | null = null;

  if (err instanceof AppError) appError = err;
  else if (err instanceof ZodError) appError = AppError.badRequest('Données invalides', formatZodIssues(err));
  else if (err instanceof multer.MulterError) {
    appError =
      err.code === 'LIMIT_FILE_SIZE'
        ? new AppError(413, ERROR_CODES.PAYLOAD_TOO_LARGE, 'Fichier trop volumineux')
        : AppError.badRequest(`Envoi de fichier invalide (${err.code})`);
  } else if (err && typeof err === 'object' && 'type' in err) {
    const type = (err as { type?: string }).type;
    if (type === 'entity.parse.failed') appError = AppError.badRequest('Corps JSON invalide');
    else if (type === 'entity.too.large')
      appError = new AppError(413, ERROR_CODES.PAYLOAD_TOO_LARGE, 'Requête trop volumineuse');
  }
  if (!appError && err instanceof Error && 'code' in err) appError = fromPg(err as PgError);

  if (!appError) {
    logger.error({ err, method: req.method, path: req.path }, 'Unhandled error');
    return res.status(500).json({
      error: { code: ERROR_CODES.INTERNAL_ERROR, message: 'Une erreur interne est survenue' },
    });
  }

  if (appError.status >= 500) logger.error({ err }, appError.message);
  return res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined ? { details: appError.details } : {}),
    },
  });
}
