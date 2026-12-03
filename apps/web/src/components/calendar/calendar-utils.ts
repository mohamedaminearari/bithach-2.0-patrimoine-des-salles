import { addDays, endOfMonth, endOfWeek, startOfDay, startOfMonth, startOfWeek } from 'date-fns';
import type { CalendarEvent } from '@r13/shared';
import { BOOKING_TYPE_COLORS } from '@/components/ui/badge';

export type CalendarView = 'day' | 'week' | 'month';

/** The faculty week starts on Sunday (Sunday → Thursday teaching days). */
export const WEEK_STARTS_ON = 0 as const;
export const GRID_START_HOUR = 7;
export const GRID_END_HOUR = 20;
export const HOUR_HEIGHT = 46;

export function viewRange(view: CalendarView, anchor: Date): { from: Date; to: Date } {
  if (view === 'day') {
    const from = startOfDay(anchor);
    return { from, to: addDays(from, 1) };
  }
  if (view === 'week') {
    const from = startOfWeek(anchor, { weekStartsOn: WEEK_STARTS_ON });
    return { from, to: addDays(from, 7) };
  }
  const from = startOfWeek(startOfMonth(anchor), { weekStartsOn: WEEK_STARTS_ON });
  const to = addDays(endOfWeek(endOfMonth(anchor), { weekStartsOn: WEEK_STARTS_ON }), 1);
  return { from: startOfDay(from), to: startOfDay(to) };
}

export function eventColor(e: Pick<CalendarEvent, 'kind' | 'bookingType'>): string {
  if (e.kind === 'maintenance' || !e.bookingType) return 'var(--color-type-maintenance)';
  return BOOKING_TYPE_COLORS[e.bookingType];
}

export interface PositionedEvent {
  event: CalendarEvent;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

/**
 * Lays out events of one column: vertical position from times, and side-by-side lanes for
 * overlapping events (greedy interval partitioning per overlap cluster).
 */
export function layoutColumn(events: CalendarEvent[], day: Date): PositionedEvent[] {
  const dayStart = startOfDay(day).getTime() + GRID_START_HOUR * 3600_000;
  const dayEnd = startOfDay(day).getTime() + GRID_END_HOUR * 3600_000;
  const pxPerMs = HOUR_HEIGHT / 3600_000;
  const items = events
    .map((event) => ({
      event,
      start: Math.max(new Date(event.startsAt).getTime(), dayStart),
      end: Math.min(new Date(event.endsAt).getTime(), dayEnd),
    }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const result: PositionedEvent[] = [];
  let cluster: { item: (typeof items)[number]; lane: number }[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) {
      result.push({
        event: c.item.event,
        top: (c.item.start - dayStart) * pxPerMs,
        height: Math.max(20, (c.item.end - c.item.start) * pxPerMs - 2),
        lane: c.lane,
        lanes,
      });
    }
    cluster = [];
  };
  for (const item of items) {
    if (item.start >= clusterEnd) {
      flush();
      clusterEnd = -Infinity;
    }
    const laneEnds: number[] = [];
    for (const c of cluster) laneEnds[c.lane] = Math.max(laneEnds[c.lane] ?? -Infinity, c.item.end);
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) lane = laneEnds.length;
    cluster.push({ item, lane });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flush();
  return result;
}

export function overlapsDay(e: CalendarEvent, day: Date): boolean {
  const s = startOfDay(day).getTime();
  return new Date(e.startsAt).getTime() < s + 86400_000 && new Date(e.endsAt).getTime() > s;
}
