import {
  ERROR_CODES,
  type ClockState,
  type RuleSettings,
  type RuleSettingsUpdateInput,
} from '@r13/shared';
import { pool, query, queryOne, withTransaction, type Queryable } from '../../config/database';
import { demoClockEnabled } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { writeAudit } from '../../shared/utils/audit';

/**
 * Numeric business rules of the CDC (RG-04/05/07/10/12/13), stored in `rule_settings` and
 * adjustable by the rectorate. Defaults are the CDC values (migration 007).
 */
const KEYS: Record<keyof RuleSettings, string> = {
  bookingMinNoticeHours: 'booking.min_notice_hours',
  bookingMaxAdvanceDays: 'booking.max_advance_days',
  approvalReminderHours: 'booking.approval_reminder_hours',
  examCapacityRatio: 'rooms.exam_capacity_ratio',
  largeRoomMinCapacity: 'rooms.large_room_min_capacity',
  openingHoursDefault: 'opening_hours.default',
  maintenanceDeadlineHours: 'maintenance.deadline_hours',
  recurrence: 'maintenance.recurrence',
};

export const DEFAULT_SETTINGS: RuleSettings = {
  bookingMinNoticeHours: 24,
  bookingMaxAdvanceDays: 90,
  approvalReminderHours: 48,
  examCapacityRatio: 0.5,
  largeRoomMinCapacity: 80,
  openingHoursDefault: { weekdays: [0, 1, 2, 3, 4], open: '07:30', close: '18:30' },
  maintenanceDeadlineHours: { urgent: 24, important: 72, normal: 168 },
  recurrence: { count: 3, windowDays: 30 },
};

let cache: { at: number; value: RuleSettings } | null = null;
const CACHE_MS = 5_000;

export async function getSettings(db: Queryable = pool): Promise<RuleSettings> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const rows = await query<{ key: string; value: unknown }>(db, 'SELECT key, value FROM rule_settings');
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const value = { ...DEFAULT_SETTINGS };
  for (const [field, key] of Object.entries(KEYS) as [keyof RuleSettings, string][]) {
    if (byKey.has(key)) (value as Record<string, unknown>)[field] = byKey.get(key);
  }
  cache = { at: Date.now(), value };
  return value;
}

export function invalidateSettingsCache(): void {
  cache = null;
}

export async function updateSettings(user: RequestUser, input: RuleSettingsUpdateInput, ip: string | null): Promise<RuleSettings> {
  await withTransaction(async (tx) => {
    const before = await getSettings(tx.client);
    for (const [field, value] of Object.entries(input) as [keyof RuleSettings, unknown][]) {
      if (value === undefined) continue;
      await tx.client.query(
        `INSERT INTO rule_settings (key, value, description, updated_by_id, updated_at) VALUES ($1, $2, $1, $3, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by_id = EXCLUDED.updated_by_id, updated_at = now()`,
        [KEYS[field], JSON.stringify(value), user.id],
      );
    }
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'rule_settings.updated',
      entityType: 'rule_settings',
      before: Object.fromEntries(Object.keys(input).map((k) => [k, before[k as keyof RuleSettings]])),
      after: input,
      ipAddress: ip,
    });
    tx.afterCommit(invalidateSettingsCache);
  });
  invalidateSettingsCache();
  return getSettings();
}

// ---------------------------------------------------------------------------
// Application clock — the demo can advance it to trigger 48 h reminders and escalations.
// Business checks on new requests (24 h notice, past slots…) always use the real time.
// ---------------------------------------------------------------------------
export async function clockOffsetSeconds(db: Queryable = pool): Promise<number> {
  const row = await queryOne<{ offset: number }>(db, 'SELECT offset_seconds AS "offset" FROM app_clock WHERE id');
  return row?.offset ?? 0;
}

/** Current time of the application clock (real time + demo offset). */
export async function appNow(db: Queryable = pool): Promise<Date> {
  return new Date(Date.now() + (await clockOffsetSeconds(db)) * 1000);
}

export async function clockState(db: Queryable = pool): Promise<ClockState> {
  const offset = await clockOffsetSeconds(db);
  const real = Date.now();
  return {
    now: new Date(real + offset * 1000).toISOString(),
    realNow: new Date(real).toISOString(),
    offsetSeconds: offset,
    enabled: demoClockEnabled,
  };
}

function assertClockEnabled() {
  if (!demoClockEnabled) {
    throw new AppError(403, ERROR_CODES.DEMO_CLOCK_DISABLED, "L'horloge de démonstration est désactivée sur cet environnement");
  }
}

export async function advanceClock(user: RequestUser, hours: number, ip: string | null): Promise<ClockState> {
  assertClockEnabled();
  await withTransaction(async (tx) => {
    const before = await clockOffsetSeconds(tx.client);
    await tx.client.query(
      'UPDATE app_clock SET offset_seconds = offset_seconds + $1, updated_by_id = $2, updated_at = now() WHERE id',
      [Math.round(hours * 3600), user.id],
    );
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'clock.advanced',
      entityType: 'app_clock',
      reason: `Horloge avancée de ${hours} h (démonstration)`,
      before: { offsetSeconds: before },
      after: { offsetSeconds: before + Math.round(hours * 3600) },
      ipAddress: ip,
    });
  });
  return clockState();
}

export async function resetClock(user: RequestUser, ip: string | null): Promise<ClockState> {
  assertClockEnabled();
  await withTransaction(async (tx) => {
    const before = await clockOffsetSeconds(tx.client);
    await tx.client.query('UPDATE app_clock SET offset_seconds = 0, updated_by_id = $1, updated_at = now() WHERE id', [user.id]);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'clock.reset',
      entityType: 'app_clock',
      before: { offsetSeconds: before },
      after: { offsetSeconds: 0 },
      ipAddress: ip,
    });
  });
  return clockState();
}
