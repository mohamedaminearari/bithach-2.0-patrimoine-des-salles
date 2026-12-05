'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CalendarEvent } from '@r13/shared';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';
import { GRID_END_HOUR, GRID_START_HOUR, HOUR_HEIGHT, layoutColumn } from './calendar-utils';
import { EventBlock } from './event-block';

export interface GridColumn {
  key: string;
  day: Date;
  header: ReactNode;
  events: CalendarEvent[];
  highlight?: boolean;
  muted?: boolean;
  roomId?: string;
}

/** Events lasting 10 hours or more are shown in the all-day band instead of the time grid. */
const isLongEvent = (e: CalendarEvent) => new Date(e.endsAt).getTime() - new Date(e.startsAt).getTime() >= 10 * 3600_000;

const HOURS = Array.from({ length: GRID_END_HOUR - GRID_START_HOUR }, (_, i) => GRID_START_HOUR + i);

/**
 * Time grid shared by the week view (one column per day) and the day/resource view
 * (one column per room). Clicking an empty slot proposes a booking at that time.
 */
export function TimeGrid({
  columns,
  flashIds,
  showRoom,
  minColumnWidth = 120,
  onEventClick,
  onSlotClick,
}: {
  columns: GridColumn[];
  flashIds?: Set<string>;
  showRoom?: boolean;
  minColumnWidth?: number;
  onEventClick?: (e: CalendarEvent) => void;
  onSlotClick?: (column: GridColumn, start: Date) => void;
}) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    // Start scrolled around 08:00.
    scrollRef.current?.scrollTo({ top: HOUR_HEIGHT * 0.6 });
  }, []);

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const nowTop = ((nowMinutes - GRID_START_HOUR * 60) / 60) * HOUR_HEIGHT;
  const showNow = nowTop >= 0 && nowTop <= HOURS.length * HOUR_HEIGHT;
  const template = `56px repeat(${columns.length}, minmax(${minColumnWidth}px, 1fr))`;

  return (
    <div ref={scrollRef} className="scrollbar-thin max-h-[70vh] overflow-auto rounded-b-lg">
      <div style={{ minWidth: 56 + columns.length * minColumnWidth }}>
        {/* Column headers */}
        <div className="sticky top-0 z-20 grid border-b border-line bg-surface" style={{ gridTemplateColumns: template }}>
          <div className="sticky start-0 z-10 bg-surface" />
          {columns.map((c) => (
            <div
              key={c.key}
              className={cn('border-s border-line px-2 py-2 text-center', c.highlight && 'bg-brand-50/60', c.muted && 'bg-subtle/60')}
            >
              {c.header}
            </div>
          ))}
        </div>

        {/* All-day band: long events (multi-day maintenance, full-day events) */}
        {columns.some((c) => c.events.some(isLongEvent)) && (
          <div className="sticky top-[49px] z-20 grid border-b border-line bg-surface" style={{ gridTemplateColumns: template }}>
            <div className="sticky start-0 z-10 flex items-center justify-end bg-surface pe-2 text-[10px] text-faint">
              {t({ fr: 'Jour', en: 'Day', ar: 'يوم' })}
            </div>
            {columns.map((c) => (
              <div key={c.key} className="flex min-h-7 flex-col gap-0.5 border-s border-line p-0.5">
                {c.events.filter(isLongEvent).map((e) => (
                  <button
                    key={`${e.kind}-${e.id}`}
                    type="button"
                    onClick={() => onEventClick?.(e)}
                    title={e.title}
                    className={cn(
                      'truncate rounded-[4px] border-s-[3px] px-1.5 py-0.5 text-start text-[10.5px] font-medium',
                      e.kind === 'maintenance' ? 'hatch border-warning-600 text-warning-700' : 'border-brand-500 bg-brand-50 text-brand-700',
                      flashIds?.has(e.id) && 'animate-flash',
                    )}
                  >
                    {showRoom || e.kind === 'maintenance' ? `${e.roomCode} · ` : ''}
                    {e.title}
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* Body */}
        <div className="relative grid" style={{ gridTemplateColumns: template }}>
          <div className="sticky start-0 z-10 bg-surface">
            {HOURS.map((h) => (
              <div key={h} className="relative border-b border-transparent" style={{ height: HOUR_HEIGHT }}>
                <span className="absolute -top-2 end-2 text-[10.5px] text-faint tabular" dir="ltr">
                  {String(h).padStart(2, '0')}:00
                </span>
              </div>
            ))}
          </div>
          {columns.map((c) => {
            const positioned = layoutColumn(c.events.filter((e) => !isLongEvent(e)), c.day);
            const isToday = c.day.toDateString() === now.toDateString();
            return (
              <div
                key={c.key}
                className={cn('relative border-s border-line', c.muted && 'bg-subtle/50')}
                style={{ height: HOURS.length * HOUR_HEIGHT }}
                onClick={(e) => {
                  if (!onSlotClick || e.target !== e.currentTarget) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const minutes = Math.floor(((e.clientY - rect.top) / HOUR_HEIGHT) * 2) * 30 + GRID_START_HOUR * 60;
                  const start = new Date(c.day);
                  start.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
                  onSlotClick(c, start);
                }}
              >
                {HOURS.map((h) => (
                  <div key={h} className="pointer-events-none border-b border-line/70" style={{ height: HOUR_HEIGHT }}>
                    <div className="h-1/2 border-b border-dashed border-line/50" />
                  </div>
                ))}
                {positioned.map((p) => (
                  <EventBlock
                    key={`${p.event.kind}-${p.event.id}`}
                    event={p.event}
                    showRoom={showRoom}
                    compact={p.height < 34}
                    flash={flashIds?.has(p.event.id)}
                    onClick={() => onEventClick?.(p.event)}
                    style={{
                      top: p.top,
                      height: p.height,
                      insetInlineStart: `calc(${(p.lane / p.lanes) * 100}% + 2px)`,
                      width: `calc(${100 / p.lanes}% - 4px)`,
                    }}
                  />
                ))}
                {isToday && showNow && (
                  <div className="pointer-events-none absolute inset-x-0 z-10 h-px bg-danger-600" style={{ top: nowTop }}>
                    <span className="absolute -start-1 -top-1 size-2 rounded-full bg-danger-600" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
