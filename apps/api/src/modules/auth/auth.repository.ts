import { queryOne, type Queryable } from '../../config/database';

export interface RefreshTokenRow {
  id: string;
  userId: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
}

export async function insertRefreshToken(
  db: Queryable,
  input: { userId: string; familyId: string; tokenHash: string; expiresAt: Date; userAgent: string | null; ipAddress: string | null },
): Promise<{ id: string }> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.userId, input.familyId, input.tokenHash, input.expiresAt, input.userAgent, input.ipAddress],
  );
  return row!;
}

/** Locks the token row so concurrent refreshes with the same token are serialized. */
export async function findRefreshTokenForUpdate(db: Queryable, tokenHash: string): Promise<RefreshTokenRow | null> {
  return queryOne<RefreshTokenRow>(
    db,
    `SELECT id, user_id AS "userId", family_id AS "familyId", expires_at AS "expiresAt",
            revoked_at AS "revokedAt", replaced_by_id AS "replacedById"
       FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
    [tokenHash],
  );
}

export async function markRotated(db: Queryable, id: string, replacedById: string): Promise<void> {
  await db.query('UPDATE refresh_tokens SET revoked_at = now(), replaced_by_id = $2 WHERE id = $1', [id, replacedById]);
}

export async function revokeFamily(db: Queryable, familyId: string): Promise<void> {
  await db.query('UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = $1', [familyId]);
}

export async function revokeByHash(db: Queryable, tokenHash: string): Promise<void> {
  await db.query('UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE token_hash = $1', [tokenHash]);
}

export async function purgeExpiredTokens(db: Queryable): Promise<void> {
  await db.query(`DELETE FROM refresh_tokens WHERE expires_at < now() - interval '1 day'`);
}
