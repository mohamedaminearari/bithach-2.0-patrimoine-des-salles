'use client';

import type { SeriesOccurrenceStatus, SeriesPreviewStatus, SeriesSummary } from '@r13/shared';
import { Badge, type Tone } from '@/components/ui/badge';
import { useI18n } from '@/providers/i18n-provider';
import type { Messages } from '@/lib/i18n';

export const PREVIEW_TONE: Record<SeriesPreviewStatus, Tone> = {
  available: 'success',
  requires_approval: 'warning',
  arbitration: 'warning',
  conflict: 'danger',
  blocked: 'warning',
  closed: 'neutral',
  past: 'neutral',
  excluded: 'neutral',
};

export const OCCURRENCE_TONE: Record<SeriesOccurrenceStatus, Tone> = {
  not_processed: 'neutral',
  confirmed: 'success',
  requested: 'warning',
  pending_arbitration: 'warning',
  unresolved: 'danger',
  expired: 'neutral',
};

export function OccurrenceStatusBadge({ status }: { status: SeriesOccurrenceStatus }) {
  const { m } = useI18n();
  return (
    <Badge tone={OCCURRENCE_TONE[status]} dot>
      {m.seriesOccurrenceStatus[status]}
    </Badge>
  );
}

/** "Lun., Mer. · 10:00–11:30" */
export function slotLabel(m: Messages, weekdays: number[], startTime: string, endTime: string): string {
  return `${weekdays.map((d) => m.weekdayShort[d]).join(', ')} · ${startTime}–${endTime}`;
}

/** Proportional bar of occurrence outcomes (confirmed / to approve / arbitration / not booked). */
export function SummaryBar({ summary, className }: { summary: SeriesSummary; className?: string }) {
  const { t } = useI18n();
  const parts: { key: keyof SeriesSummary; label: string; color: string }[] = [
    { key: 'confirmed', label: t({ fr: 'Confirmées', en: 'Confirmed', ar: 'مؤكدة' }), color: 'var(--color-success-600)' },
    { key: 'requested', label: t({ fr: 'À valider', en: 'To approve', ar: 'بانتظار الموافقة' }), color: 'var(--color-warning-600)' },
    { key: 'pendingArbitration', label: t({ fr: 'En arbitrage', en: 'In arbitration', ar: 'قيد التحكيم' }), color: 'var(--color-warning-700)' },
    { key: 'unresolved', label: t({ fr: 'Non réservées', en: 'Not booked', ar: 'غير محجوزة' }), color: 'var(--color-danger-600)' },
    { key: 'expired', label: t({ fr: 'Passées sans réservation', en: 'Past without booking', ar: 'ماضية دون حجز' }), color: 'var(--color-faint)' },
  ];
  const total = summary.total || 1;
  return (
    <div className={className}>
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-subtle" aria-hidden>
        {parts.map((p) =>
          summary[p.key] > 0 ? <span key={p.key} style={{ width: `${(summary[p.key] / total) * 100}%`, background: p.color }} /> : null,
        )}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
        {parts
          .filter((p) => summary[p.key] > 0)
          .map((p) => (
            <li key={p.key} className="flex items-center gap-1">
              <span className="size-2 rounded-[2px]" style={{ background: p.color }} aria-hidden />
              <span className="font-medium text-ink-2 tabular">{summary[p.key]}</span> {p.label.toLowerCase()}
            </li>
          ))}
      </ul>
    </div>
  );
}
