'use client';

import { ArrowRightLeft, Clock, DoorOpen } from 'lucide-react';
import type { BookingAlternative } from '@r13/shared';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/providers/i18n-provider';
import { formatSlot } from '@/lib/utils';

export function AlternativesList({
  alternatives,
  actionLabel,
  onPick,
  pendingKey,
  emptyText,
}: {
  alternatives: BookingAlternative[];
  actionLabel?: string;
  onPick?: (a: BookingAlternative) => void;
  pendingKey?: string | null;
  emptyText?: string;
}) {
  const { m, t } = useI18n();
  const label = actionLabel ?? t({ fr: 'Choisir', en: 'Choose', ar: 'اختيار' });
  if (!alternatives.length) {
    return (
      <p className="text-sm text-muted">
        {emptyText ?? t({ fr: 'Aucune alternative compatible trouvée sur ce créneau.', en: 'No compatible alternative found for this slot.', ar: 'لم يتم العثور على بديل متوافق لهذا الموعد.' })}
      </p>
    );
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {alternatives.map((a) => {
        const key = `${a.kind}-${a.room.id}-${a.startsAt}`;
        return (
          <li key={key} className="flex items-start justify-between gap-3 rounded-lg border border-line bg-surface p-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-medium text-ink">
                {a.kind === 'other_room' ? <DoorOpen className="size-4 text-brand-600" /> : <Clock className="size-4 text-warning-600" />}
                <span dir="ltr">{a.room.code}</span>
                <span className="font-normal text-muted">· {a.room.capacity} {t({ fr: 'pl.', en: 'seats', ar: 'مقعدًا' })}</span>
              </p>
              <p className="mt-0.5 text-xs text-ink-2">
                <span dir="ltr">{formatSlot(a.startsAt, a.endsAt)}</span>
              </p>
              <p className="mt-0.5 truncate text-xs text-muted">
                {m.roomType[a.room.type]} · {a.reason}
              </p>
            </div>
            {onPick && (
              <Button size="sm" variant="subtle" icon={<ArrowRightLeft className="size-3.5" />} loading={pendingKey === key} onClick={() => onPick(a)}>
                {label}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export const alternativeKey = (a: BookingAlternative) => `${a.kind}-${a.room.id}-${a.startsAt}`;
