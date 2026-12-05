'use client';

import { addDays, format, isSameMonth, isToday } from 'date-fns';
import type { CalendarEvent } from '@r13/shared';
import { useI18n } from '@/providers/i18n-provider';
import { cn, formatTime, getDateLocale } from '@/lib/utils';
import { eventColor, overlapsDay } from './calendar-utils';

export function MonthGrid({
  from,
  to,
  anchor,
  events,
  flashIds,
  onDayClick,
  onEventClick,
}: {
  from: Date;
  to: Date;
  anchor: Date;
  events: CalendarEvent[];
  flashIds?: Set<string>;
  onDayClick: (day: Date) => void;
  onEventClick: (e: CalendarEvent) => void;
}) {
  const { m, t } = useI18n();
  const dateLocale = getDateLocale();
  const days: Date[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) days.push(d);
  return (
    <div>
      <div className="grid grid-cols-7 border-b border-line bg-subtle/60 text-center text-[11px] font-medium uppercase text-muted">
        {days.slice(0, 7).map((d) => (
          <div key={d.toISOString()} className="py-2">
            {m.weekdayShort[d.getDay()]}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {days.map((day) => {
          const dayEvents = events
            .filter((e) => overlapsDay(e, day))
            .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
          const visible = dayEvents.slice(0, 3);
          return (
            <div
              key={day.toISOString()}
              className={cn(
                'min-h-[104px] border-b border-s border-line p-1.5 first:border-s-0 [&:nth-child(7n+1)]:border-s-0',
                !isSameMonth(day, anchor) && 'bg-subtle/50',
              )}
            >
              <button
                type="button"
                onClick={() => onDayClick(day)}
                className={cn(
                  'mb-1 flex size-6 items-center justify-center rounded-full text-xs tabular hover:bg-subtle',
                  isToday(day)
                    ? 'bg-brand-600 font-semibold text-white hover:bg-brand-700 dark:bg-brand-500 dark:text-brand-950'
                    : isSameMonth(day, anchor)
                      ? 'text-ink'
                      : 'text-faint',
                )}
                aria-label={format(day, 'EEEE d MMMM', { locale: dateLocale })}
              >
                {format(day, 'd')}
              </button>
              <ul className="space-y-0.5">
                {visible.map((e) => (
                  <li key={`${e.kind}-${e.id}`}>
                    <button
                      type="button"
                      onClick={() => onEventClick(e)}
                      className={cn(
                        'flex w-full items-center gap-1 truncate rounded px-1 py-0.5 text-start text-[11px] hover:bg-subtle',
                        flashIds?.has(e.id) && 'animate-flash',
                        e.kind === 'maintenance' && 'hatch',
                      )}
                    >
                      <span className="size-1.5 shrink-0 rounded-full" style={{ background: eventColor(e) }} />
                      <span className="text-muted tabular" dir="ltr">
                        {formatTime(e.startsAt)}
                      </span>
                      <span className={cn('truncate', e.status === 'requested' && 'italic text-ink-2')}>
                        {e.roomCode} · {e.title}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {dayEvents.length > 3 && (
                <button type="button" onClick={() => onDayClick(day)} className="mt-0.5 px-1 text-[11px] font-medium text-brand-700 hover:underline dark:text-brand-300">
                  {t({ fr: '+{count} autres', en: '+{count} more', ar: '+{count} أخرى' }, { count: dayEvents.length - 3 })}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
