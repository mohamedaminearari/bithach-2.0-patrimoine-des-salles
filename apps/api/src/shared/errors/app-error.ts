import { ERROR_CODES, type ErrorCode } from '@r13/shared';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(message: string, details?: unknown) {
    return new AppError(400, ERROR_CODES.VALIDATION_ERROR, message, details);
  }
  static unauthenticated(message = 'Authentification requise', code: ErrorCode = ERROR_CODES.UNAUTHENTICATED) {
    return new AppError(401, code, message);
  }
  static forbidden(message = "Vous n'avez pas les droits nécessaires pour cette action") {
    return new AppError(403, ERROR_CODES.FORBIDDEN, message);
  }
  static notFound(entity = 'Ressource') {
    return new AppError(404, ERROR_CODES.NOT_FOUND, `${entity} introuvable`);
  }
  static conflict(message: string, details?: unknown, code: ErrorCode = ERROR_CODES.CONFLICT) {
    return new AppError(409, code, message, details);
  }
  static unprocessable(code: ErrorCode, message: string, details?: unknown) {
    return new AppError(422, code, message, details);
  }
  static invalidTransition(from: string, to: string) {
    return new AppError(409, ERROR_CODES.INVALID_TRANSITION, `Transition impossible de « ${from} » vers « ${to} »`, {
      from,
      to,
    });
  }
}
