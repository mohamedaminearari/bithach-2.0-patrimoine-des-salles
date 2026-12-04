import type { Queryable } from '../../config/database';
import { logger } from './logger';

export interface AuditEntry {
  actorId: string | null;
  actorLabel?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
  /** RG-16: reason given by the author. */
  reason?: string | null;
  /** RG-16: relevant state before / after the change. */
  before?: unknown;
  after?: unknown;
}

/**
 * Writes an audit log row. Pass the transaction client so the audit trail is atomic
 * with the change it describes.
 */
export async function writeAudit(db: Queryable, entry: AuditEntry): Promise<void> {
  try {
    await db.query(
      `INSERT INTO audit_logs (actor_id, actor_label, action, entity_type, entity_id, details, ip_address, reason, before_state, after_state)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        entry.actorId,
        entry.actorLabel ?? null,
        entry.action,
        entry.entityType,
        entry.entityId ?? null,
        JSON.stringify(entry.details ?? {}),
        entry.ipAddress ?? null,
        entry.reason ?? null,
        entry.before === undefined ? null : JSON.stringify(entry.before),
        entry.after === undefined ? null : JSON.stringify(entry.after),
      ],
    );
  } catch (err) {
    // Inside a transaction a failed insert aborts it: rethrow so the caller rolls back.
    logger.error({ err, action: entry.action }, 'Failed to write audit log');
    throw err;
  }
}
