import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { ERROR_CODES } from '@r13/shared';
import { pool, queryOne } from '../config/database';
import { env } from '../config/env';
import { AppError } from '../shared/errors';
import { API_KEY_HEADER } from '../shared/constants';
import type { RequestUser } from '../shared/types';
import { findAuthUserById } from '../modules/users/users.repository';

export const JWT_ISSUER = 'r13-api';
export const JWT_AUDIENCE = 'r13';

export interface AccessTokenPayload {
  sub: string;
  role: string;
  typ: 'access';
}

export function signAccessToken(user: Pick<RequestUser, 'id' | 'role'>): string {
  return jwt.sign({ role: user.role, typ: 'access' }, env.JWT_ACCESS_SECRET, {
    subject: user.id,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    algorithm: 'HS256',
  });
}

/** Verifies an access token and loads the *current* user from PostgreSQL (role changes apply immediately). */
export async function resolveAccessToken(token: string): Promise<RequestUser> {
  let payload: AccessTokenPayload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['HS256'],
    }) as unknown as AccessTokenPayload;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      throw AppError.unauthenticated('Session expirée', ERROR_CODES.TOKEN_EXPIRED);
    }
    throw AppError.unauthenticated('Jeton invalide', ERROR_CODES.INVALID_TOKEN);
  }
  if (payload.typ !== 'access' || !payload.sub) {
    throw AppError.unauthenticated('Jeton invalide', ERROR_CODES.INVALID_TOKEN);
  }
  const user = await findAuthUserById(pool, payload.sub);
  if (!user || !user.isActive) throw AppError.unauthenticated('Compte inactif ou introuvable');
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { isActive, ...rest } = user;
  return rest;
}

function bearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

/** Requires a valid JWT access token. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = bearerToken(req);
    if (!token) throw AppError.unauthenticated();
    req.user = await resolveAccessToken(token);
    next();
  } catch (err) {
    next(err);
  }
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** API keys look like `r13_<8-char prefix>_<secret>`; the prefix is used for lookup. */
export function apiKeyPrefix(key: string): string | null {
  const match = /^(r13_[A-Za-z0-9]{8})_[A-Za-z0-9_-]{16,}$/.exec(key);
  return match ? match[1] : null;
}

interface ApiClientRow {
  id: string;
  code: string;
  name: string;
  keyHash: string;
  serviceUserId: string;
  allowedBookingTypes: string[];
  scopes: string[];
  channel: 'edt' | 'events' | 'other';
  allowedFacultyIds: string[];
}

/**
 * For integration endpoints: accepts either an `X-API-Key` (external modules such as R2/R6)
 * or a regular bearer token. API clients act through their dedicated service account.
 */
export function authenticateClientOrUser(options: { apiKeyOnly?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const apiKey = req.header(API_KEY_HEADER);
      if (apiKey) {
        const prefix = apiKeyPrefix(apiKey);
        if (!prefix) throw AppError.unauthenticated('Clé API invalide', ERROR_CODES.INVALID_TOKEN);
        const client = await queryOne<ApiClientRow>(
          pool,
          `SELECT id, code, name, key_hash AS "keyHash", service_user_id AS "serviceUserId",
                  allowed_booking_types::text[] AS "allowedBookingTypes", scopes, channel,
                  allowed_faculty_ids AS "allowedFacultyIds"
             FROM api_clients WHERE key_prefix = $1 AND is_active`,
          [prefix],
        );
        const expected = client ? Buffer.from(client.keyHash, 'hex') : Buffer.alloc(32);
        const given = Buffer.from(hashApiKey(apiKey), 'hex');
        if (!client || expected.length !== given.length || !timingSafeEqual(expected, given)) {
          throw AppError.unauthenticated('Clé API invalide', ERROR_CODES.INVALID_TOKEN);
        }
        const user = await findAuthUserById(pool, client.serviceUserId);
        if (!user || !user.isActive) throw AppError.unauthenticated('Compte de service inactif');
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { isActive, ...rest } = user;
        req.user = rest;
        req.apiClient = {
          id: client.id,
          code: client.code,
          name: client.name,
          allowedBookingTypes: client.allowedBookingTypes,
          scopes: client.scopes,
          channel: client.channel,
          allowedFacultyIds: client.allowedFacultyIds,
        };
        void pool.query('UPDATE api_clients SET last_used_at = now() WHERE id = $1', [client.id]).catch(() => undefined);
        return next();
      }
      if (options.apiKeyOnly) throw AppError.unauthenticated('En-tête X-API-Key requis');
      return authenticate(req, _res, next);
    } catch (err) {
      next(err);
    }
  };
}
