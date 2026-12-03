import type { CookieOptions, Request, Response } from 'express';
import type { LoginInput, LoginResponse, RegisterInput } from '@r13/shared';
import { env } from '../../config/env';
import { AUTH_COOKIES, REFRESH_COOKIE_PATH } from '../../shared/constants';
import { clientIp, currentUser, created, noContent, ok, validatedBody } from '../../shared/utils/http';
import * as service from './auth.service';
import type { ClientMeta, IssuedSession } from './auth.types';

const meta = (req: Request): ClientMeta => ({ userAgent: req.header('user-agent') ?? null, ipAddress: clientIp(req) });

function refreshCookieOptions(expires?: Date): CookieOptions {
  return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict', path: REFRESH_COOKIE_PATH, expires };
}
function sessionCookieOptions(expires?: Date): CookieOptions {
  return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax', path: '/', expires };
}

function sendSession(res: Response, session: IssuedSession, status = 200) {
  res.cookie(AUTH_COOKIES.refresh, session.refreshToken, refreshCookieOptions(session.refreshExpiresAt));
  res.cookie(AUTH_COOKIES.session, '1', sessionCookieOptions(session.refreshExpiresAt));
  const body: LoginResponse = { accessToken: session.accessToken, expiresIn: session.expiresIn, user: session.user };
  return status === 201 ? created(res, body) : ok(res, body);
}

function clearSession(res: Response) {
  res.clearCookie(AUTH_COOKIES.refresh, refreshCookieOptions());
  res.clearCookie(AUTH_COOKIES.session, sessionCookieOptions());
}

export async function login(req: Request, res: Response) {
  const session = await service.login(validatedBody<LoginInput>(req), meta(req));
  return sendSession(res, session);
}

export async function register(req: Request, res: Response) {
  const session = await service.register(validatedBody<RegisterInput>(req), meta(req));
  return sendSession(res, session, 201);
}

export async function refresh(req: Request, res: Response) {
  try {
    const session = await service.refresh(req.cookies?.[AUTH_COOKIES.refresh], meta(req));
    return sendSession(res, session);
  } catch (err) {
    clearSession(res);
    throw err;
  }
}

export async function logout(req: Request, res: Response) {
  await service.logout(req.cookies?.[AUTH_COOKIES.refresh]);
  clearSession(res);
  return noContent(res);
}

export async function me(req: Request, res: Response) {
  return ok(res, service.toAuthUser(currentUser(req)));
}
