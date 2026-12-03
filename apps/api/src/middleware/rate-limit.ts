import type { Request, Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { ERROR_CODES } from '@r13/shared';
import { env } from '../config/env';

const handler = (_req: Request, res: Response) =>
  res.status(429).json({
    error: { code: ERROR_CODES.RATE_LIMITED, message: 'Trop de requêtes, réessayez dans un instant' },
  });

const skip = () => !env.RATE_LIMIT_ENABLED;

/** Brute-force protection on credential endpoints: 10 attempts / 5 min per IP + e-mail. */
export const loginRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip,
  handler,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase() : '';
    return `${ipKeyGenerator(req.ip ?? 'unknown')}:${email}`;
  },
});

/** Generic API protection. */
export const apiRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip,
  handler,
});

/** External integrations (R2, R6): per API key when present. */
export const externalRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip,
  handler,
  keyGenerator: (req) => {
    const key = req.header('x-api-key');
    return key ? `key:${key.slice(0, 16)}` : ipKeyGenerator(req.ip ?? 'unknown');
  },
});
