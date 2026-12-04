import type { BookingType, PriorityRule, PriorityRulesUpdateInput } from '@r13/shared';
import { pool, withTransaction, type Queryable } from '../../config/database';
import { CACHE_KEYS, cached, cacheInvalidate } from '../../config/redis';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { writeAudit } from '../../shared/utils/audit';
import * as repo from './priorities.repository';

export function listRules(): Promise<PriorityRule[]> {
  return cached(CACHE_KEYS.priorityRules, 300, () => repo.listRules(pool));
}

/** Always read inside the booking transaction: the rule applied is the one stored in PostgreSQL. */
export async function getRule(db: Queryable, type: BookingType): Promise<PriorityRule> {
  const rule = await repo.findRule(db, type);
  if (!rule) throw new AppError(500, 'INTERNAL_ERROR', `Règle de priorité manquante pour ${type}`);
  return rule;
}

export async function replaceRules(user: RequestUser, input: PriorityRulesUpdateInput, ip: string | null): Promise<PriorityRule[]> {
  await withTransaction(async (tx) => {
    const before = await repo.listRules(tx.client);
    await repo.replaceRules(tx.client, input, user.id);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'priority_rules.updated',
      entityType: 'priority_rules',
      details: {
        before: before.map(({ bookingType, priority, examPeriodPriority, requiresApproval, canTriggerArbitration, allowedRoles }) => ({
          bookingType,
          priority,
          examPeriodPriority,
          requiresApproval,
          canTriggerArbitration,
          allowedRoles,
        })),
        after: input.rules,
      },
      ipAddress: ip,
    });
    tx.afterCommit(() => cacheInvalidate(CACHE_KEYS.priorityRules));
  });
  return repo.listRules(pool);
}
