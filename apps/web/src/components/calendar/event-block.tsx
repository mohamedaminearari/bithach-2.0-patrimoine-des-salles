'use client';

import type { CSSProperties } from 'react';
import { TriangleAlert, Wrench } from 'lucide-react';
import type { CalendarEvent } from '@r13/shared';
import { useI18n } from '@/providers/i18n-provider';
import { cn, formatTime } from '@/lib/utils';
import { eventColor } from './calendar-utils';

/** Visual rules: solid = confirmed, dashed = awaiting validation, warning outline = arbitration, hatched = maintenance. */
export function eventStyle(e: CalendarEvent): CSSProperties {
  const color = eventColor(e);
  if (e.kind === 'maintenance') return { borderInlineStartColor: color };
  const pending = e.status === 'requested';
  return {
    borderInlineStartColor: color,
    background: `color-mix(in srgb, ${color} ${pending ? 6 : 13}%, var(--color-surface))`,
    ...(pending ? { outline: `1px dashed color-mix(in srgb, ${color} 55%, var(--color-surface))`, outlineOffset: '-1px' } : {}),
    ...(e.status === 'pending_arbitration' ? { outline: '1.5px dashed var(--color-warning-600)', outlineOffset: '-1.5px' } : {}),
  };
}

export function EventBlock({
  event,
  compact,
  showRoom,
  flash,
  onClick,
  style,
}: {
  event: CalendarEvent;
  compact?: boolean;
  showRoom?: boolean;
  flash?: boolean;
  onClick?: () => void;
  style?: CSSProperties;
}) {
  const { m } = useI18n();
  const maintenance = event.kind === 'maintenance';
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'absolute overflow-hidden rounded-[5px] border-s-[3px] px-1.5 py-1 text-start text-[11px] leading-tight shadow-xs transition-shadow hover:z-10 hover:shadow-md focus-visible:z-10',
        maintenance ? 'hatch bg-warning-50 text-warning-700' : 'text-ink',
        event.isMine && !maintenance && 'ring-1 ring-brand-500/40',
        flash && 'animate-flash',
      )}
      style={{ ...eventStyle(event), ...style }}
      title={`${event.title} — ${formatTime(event.startsAt)}–${formatTime(event.endsAt)} · ${event.roomCode}`}
    >
      <span className="flex items-center gap-1 font-semibold">
        {maintenance && <Wrench className="size-3 shrink-0" />}
        {event.flagged && <TriangleAlert className="size-3 shrink-0 text-warning-700" />}
        <span className="truncate">{event.title}</span>
      </span>
      {!compact && (
        <span className="mt-0.5 block truncate text-[10.5px] text-muted tabular">
          {formatTime(event.startsAt)}–{formatTime(event.endsAt)}
          {showRoom && ` · ${event.roomCode}`}
          {event.status && event.status !== 'confirmed' && ` · ${m.bookingStatusShort[event.status]}`}
        </span>
      )}
    </button>
  );
}
