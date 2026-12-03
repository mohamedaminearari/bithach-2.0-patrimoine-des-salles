import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { ERROR_CODES, type AuthUser, type LoginInput, type RegisterInput } from '@r13/shared';
import { pool, withTransaction } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { signAccessToken } from '../../middleware/authenticate';
import * as usersRepo from '../users/users.repository';
import * as repo from './auth.repository';
import type { ClientMeta, IssuedSession } from './auth.types';

export const BCRYPT_ROUNDS = 12;
/** Pre-computed hash used to keep login timing constant when the e-mail does not exist. */
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-not-a-password', 10);
/** Concurrent refreshes (several tabs) reusing a just-rotated token are tolerated for this long. */
const ROTATION_GRACE_MS = 15_000;

export function toAuthUser(user: RequestUser): AuthUser {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
    departmentId: user.departmentId,
    departmentName: user.departmentName,
    facultyId: user.facultyId,
    buildingIds: user.buildingIds,
  };
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

async function issueSession(
  db: Parameters<typeof repo.insertRefreshToken>[0],
  user: RequestUser,
  familyId: string,
  meta: ClientMeta,
): Promise<IssuedSession & { refreshTokenId: string }> {
  const refreshToken = randomBytes(48).toString('base64url');
  const refreshExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000);
  const { id } = await repo.insertRefreshToken(db, {
    userId: user.id,
    familyId,
    tokenHash: hashToken(refreshToken),
    expiresAt: refreshExpiresAt,
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
    ipAddress: meta.ipAddress,
  });
  return {
    accessToken: signAccessToken(user),
    expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    refreshToken,
    refreshExpiresAt,
    refreshTokenId: id,
    user: toAuthUser(user),
  };
}

export async function login(input: LoginInput, meta: ClientMeta): Promise<IssuedSession> {
  const user = await usersRepo.findUserByEmail(pool, input.email);
  const valid = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid || user.isServiceAccount) {
    throw new AppError(401, ERROR_CODES.INVALID_CREDENTIALS, 'E-mail ou mot de passe incorrect');
  }
  if (!user.isActive) throw AppError.forbidden('Ce compte est désactivé');
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { passwordHash, isActive, ...requestUser } = user;
  await usersRepo.touchLastLogin(pool, user.id);
  return issueSession(pool, requestUser, randomUUID(), meta);
}

/**
 * Refresh token rotation with reuse detection:
 * every refresh revokes the presented token and issues a new one in the same family.
 * Presenting an already-rotated token outside the grace window revokes the whole family.
 */
export async function refresh(rawToken: string | undefined, meta: ClientMeta): Promise<IssuedSession> {
  if (!rawToken) throw AppError.unauthenticated('Session absente');
  const outcome = await withTransaction(async ({ client }) => {
    const token = await repo.findRefreshTokenForUpdate(client, hashToken(rawToken));
    if (!token) return { kind: 'invalid' as const };
    if (token.expiresAt.getTime() < Date.now()) return { kind: 'expired' as const };
    if (token.revokedAt) {
      const withinGrace = token.replacedById && Date.now() - token.revokedAt.getTime() < ROTATION_GRACE_MS;
      if (!withinGrace) return { kind: 'reused' as const, familyId: token.familyId };
    }
    const user = await usersRepo.findAuthUserById(client, token.userId);
    if (!user || !user.isActive) return { kind: 'inactive' as const, familyId: token.familyId };
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { isActive, ...requestUser } = user;
    const session = await issueSession(client, requestUser, token.familyId, meta);
    if (!token.revokedAt) await repo.markRotated(client, token.id, session.refreshTokenId);
    return { kind: 'ok' as const, session };
  });

  switch (outcome.kind) {
    case 'ok':
      return outcome.session;
    case 'reused':
    case 'inactive':
      // Committed outside the read transaction so the revocation is never rolled back.
      await repo.revokeFamily(pool, outcome.familyId);
      throw AppError.unauthenticated(
        outcome.kind === 'reused' ? 'Session révoquée' : 'Compte inactif',
        ERROR_CODES.INVALID_TOKEN,
      );
    case 'expired':
      throw AppError.unauthenticated('Session expirée', ERROR_CODES.TOKEN_EXPIRED);
    default:
      throw AppError.unauthenticated('Session invalide', ERROR_CODES.INVALID_TOKEN);
  }
}

export async function logout(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await repo.revokeByHash(pool, hashToken(rawToken));
}

/** Self-registration creates student accounts only; elevated roles are granted by administrators. */
export async function register(input: RegisterInput, meta: ClientMeta): Promise<IssuedSession> {
  if (!env.REGISTRATION_ENABLED) throw AppError.forbidden("L'inscription en ligne est désactivée");
  const domain = env.REGISTRATION_EMAIL_DOMAIN.trim().toLowerCase();
  if (domain && !input.email.endsWith(`@${domain}`)) {
    throw AppError.badRequest(`Utilisez votre adresse universitaire (@${domain})`, [
      { path: 'email', message: `Adresse @${domain} requise` },
    ]);
  }
  const existing = await usersRepo.findUserByEmail(pool, input.email);
  if (existing) throw AppError.conflict('Un compte existe déjà avec cette adresse', undefined, ERROR_CODES.EMAIL_TAKEN);
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  return withTransaction(async ({ client }) => {
    const { id } = await usersRepo.createUser(client, {
      email: input.email,
      passwordHash,
      firstName: input.firstName,
      lastName: input.lastName,
      role: 'student',
      departmentId: input.departmentId ?? null,
    });
    const user = await usersRepo.findAuthUserById(client, id);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { isActive, ...requestUser } = user!;
    return issueSession(client, requestUser, randomUUID(), meta);
  });
}
