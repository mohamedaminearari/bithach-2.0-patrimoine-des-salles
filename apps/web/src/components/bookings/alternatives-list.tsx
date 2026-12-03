'use client';

import { ArrowRightLeft, Clock, DoorOpen } from 'lucide-react';
import type { BookingAlternative } from '@r13/shared';
import { Button } from '@/components/ui/button';
import { m } from '@/lib/i18n';
import { formatSlot } from '@/lib/utils';

export function AlternativesList({
  alternatives,
  actionLabel = 'Choisir',
  onPick,
  pendingKey,
  emptyText = 'Aucune alternative compatible trouvée sur ce créneau.',
}: {
  alternatives: BookingAlternative[];
  actionLabel?: string;
  onPick?: (a: BookingAlternative) => void;
  pendingKey?: string | null;
  emptyText?: string;
}) {
  if (!alternatives.length) return <p className="text-sm text-muted">{emptyText}</p>;
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {alternatives.map((a) => {
        const key = `${a.kind}-${a.room.id}-${a.startsAt}`;
        return (
          <li key={key} className="flex items-start justify-between gap-3 rounded-lg border border-line bg-surface p-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-medium text-ink">
                {a.kind === 'other_room' ? <DoorOpen className="size-4 text-brand-600" /> : <Clock className="size-4 text-violet-600" />}
                {a.room.code}
                <span className="font-normal text-muted">· {a.room.capacity} pl.</span>
              </p>
              <p className="mt-0.5 text-xs text-ink-2">{formatSlot(a.startsAt, a.endsAt)}</p>
              <p className="mt-0.5 truncate text-xs text-muted">
                {m.roomType[a.room.type]} · {a.reason}
              </p>
            </div>
            {onPick && (
              <Button size="sm" variant="subtle" icon={<ArrowRightLeft className="size-3.5" />} loading={pendingKey === key} onClick={() => onPick(a)}>
                {actionLabel}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export const alternativeKey = (a: BookingAlternative) => `${a.kind}-${a.room.id}-${a.startsAt}`;
