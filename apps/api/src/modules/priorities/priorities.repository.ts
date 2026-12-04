import type { BookingType, PriorityRule, PriorityRulesUpdateInput } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';

const COLUMNS = `id, booking_type AS "bookingType", priority, COALESCE(exam_period_priority, priority) AS "examPeriodPriority", label, description,
  requires_approval AS "requiresApproval", can_trigger_arbitration AS "canTriggerArbitration",
  allowed_roles::text[] AS "allowedRoles", max_duration_minutes AS "maxDurationMinutes",
  min_notice_minutes AS "minNoticeMinutes", updated_at AS "updatedAt"`;

export async function listRules(db: Queryable): Promise<PriorityRule[]> {
  return query<PriorityRule>(db, `SELECT ${COLUMNS} FROM priority_rules ORDER BY priority, booking_type`);
}

export async function findRule(db: Queryable, type: BookingType): Promise<PriorityRule | null> {
  return queryOne<PriorityRule>(db, `SELECT ${COLUMNS} FROM priority_rules WHERE booking_type = $1`, [type]);
}

export async function replaceRules(db: Queryable, input: PriorityRulesUpdateInput, actorId: string): Promise<void> {
  for (const r of input.rules) {
    await db.query(
      `INSERT INTO priority_rules (booking_type, priority, label, description, requires_approval, can_trigger_arbitration,
                                   allowed_roles, max_duration_minutes, min_notice_minutes, updated_by_id, exam_period_priority)
       VALUES ($1, $2, $3, $4, $5, $6, $7::user_role[], $8, $9, $10, $11)
       ON CONFLICT (booking_type) DO UPDATE SET
         priority = EXCLUDED.priority, exam_period_priority = EXCLUDED.exam_period_priority, label = EXCLUDED.label, description = EXCLUDED.description,
         requires_approval = EXCLUDED.requires_approval, can_trigger_arbitration = EXCLUDED.can_trigger_arbitration,
         allowed_roles = EXCLUDED.allowed_roles, max_duration_minutes = EXCLUDED.max_duration_minutes,
         min_notice_minutes = EXCLUDED.min_notice_minutes, updated_by_id = EXCLUDED.updated_by_id`,
      [
        r.bookingType,
        r.priority,
        r.label,
        r.description ?? null,
        r.requiresApproval,
        r.canTriggerArbitration,
        r.allowedRoles,
        r.maxDurationMinutes,
        r.minNoticeMinutes,
        actorId,
        r.examPeriodPriority ?? r.priority,
      ],
    );
  }
}
