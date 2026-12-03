import type { Notification, PaginationMeta } from '@r13/shared';
import { pool, type Tx } from '../../config/database';
import { AppError } from '../../shared/errors';
import { paginationMeta } from '../../shared/utils/http';
import * as repo from './notifications.repository';
import { emitNotifications } from './notifications.events';

/**
 * Persists in-app notifications inside the caller's transaction and pushes them
 * over Socket.IO once the transaction has committed.
 */
export async function notify(tx: Tx, userIds: (string | null | undefined)[], n: repo.NewNotification): Promise<void> {
  const ids = userIds.filter((id): id is string => !!id);
  if (!ids.length) return;
  const rows = await repo.insertForUsers(tx.client, ids, n);
  tx.afterCommit(() => emitNotifications(rows));
}

export async function list(
  userId: string,
  opts: { unread?: boolean; page: number; pageSize: number },
): Promise<{ rows: Notification[]; meta: PaginationMeta & { unread: number } }> {
  const { rows, total, unread } = await repo.listForUser(pool, userId, opts);
  return { rows, meta: { ...paginationMeta(opts.page, opts.pageSize, total), unread } };
}

export async function markRead(userId: string, id: string): Promise<void> {
  const updated = await repo.markRead(pool, userId, id);
  if (!updated) throw AppError.notFound('Notification');
}

export function markAllRead(userId: string): Promise<number> {
  return repo.markAllRead(pool, userId);
}

export function unreadCount(userId: string): Promise<number> {
  return repo.unreadCount(pool, userId);
}
