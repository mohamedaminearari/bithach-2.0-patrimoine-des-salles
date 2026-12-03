import type { Notification } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';

const COLUMNS = `id, type, title, body, link, data, read_at AS "readAt", created_at AS "createdAt"`;

export interface NewNotification {
  type: Notification['type'];
  title: string;
  body: string;
  link?: string | null;
  data?: Record<string, unknown>;
}

export async function insertForUsers(
  db: Queryable,
  userIds: string[],
  n: NewNotification,
): Promise<(Notification & { userId: string })[]> {
  if (!userIds.length) return [];
  return query(
    db,
    `INSERT INTO notifications (user_id, type, title, body, link, data)
     SELECT uid, $2, $3, $4, $5, $6 FROM unnest($1::uuid[]) AS uid
     RETURNING user_id AS "userId", ${COLUMNS}`,
    [Array.from(new Set(userIds)), n.type, n.title, n.body, n.link ?? null, JSON.stringify(n.data ?? {})],
  );
}

export async function listForUser(
  db: Queryable,
  userId: string,
  opts: { unread?: boolean; page: number; pageSize: number },
): Promise<{ rows: Notification[]; total: number; unread: number }> {
  const filter = opts.unread ? 'AND read_at IS NULL' : '';
  const counts = await queryOne<{ total: number; unread: number }>(
    db,
    `SELECT count(*) FILTER (WHERE TRUE ${filter}) AS total, count(*) FILTER (WHERE read_at IS NULL) AS unread
       FROM notifications WHERE user_id = $1`,
    [userId],
  );
  const rows = await query<Notification>(
    db,
    `SELECT ${COLUMNS} FROM notifications WHERE user_id = $1 ${filter}
      ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
    [userId, opts.pageSize, (opts.page - 1) * opts.pageSize],
  );
  return { rows, total: counts?.total ?? 0, unread: counts?.unread ?? 0 };
}

export async function markRead(db: Queryable, userId: string, id: string): Promise<boolean> {
  const res = await db.query('UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
  return (res.rowCount ?? 0) > 0;
}

export async function markAllRead(db: Queryable, userId: string): Promise<number> {
  const res = await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [userId]);
  return res.rowCount ?? 0;
}

export async function unreadCount(db: Queryable, userId: string): Promise<number> {
  const row = await queryOne<{ count: number }>(
    db,
    'SELECT count(*) AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL',
    [userId],
  );
  return row?.count ?? 0;
}

export async function existsWithKey(db: Queryable, userId: string, key: string): Promise<boolean> {
  const row = await queryOne(db, `SELECT 1 FROM notifications WHERE user_id = $1 AND data->>'dedupeKey' = $2 LIMIT 1`, [
    userId,
    key,
  ]);
  return !!row;
}
