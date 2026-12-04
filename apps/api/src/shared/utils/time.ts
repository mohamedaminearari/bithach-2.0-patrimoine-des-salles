/**
 * Local wall-clock helpers (institution timezone). Pure functions: no environment access,
 * so they can be reused by seed and import scripts.
 */
const partsCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partsCache.set(tz, f);
  }
  return f;
}

const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface LocalParts {
  /** YYYY-MM-DD */
  date: string;
  weekday: number;
  /** Minutes since local midnight. */
  minute: number;
  year: number;
  month: number;
  day: number;
}

export function localParts(instant: Date | string, tz: string): LocalParts {
  const parts = formatter(tz).formatToParts(new Date(instant));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: DOW[get('weekday')],
    minute: Number(get('hour')) * 60 + Number(get('minute')),
    year,
    month,
    day,
  };
}

/** Offset (ms) of a timezone at a given instant. */
function tzOffsetMs(instant: number, tz: string): number {
  const p = localParts(new Date(instant), tz);
  const parts = formatter(tz).formatToParts(new Date(instant));
  const sec = Number(parts.find((x) => x.type === 'second')?.value ?? 0);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, Math.floor(p.minute / 60), p.minute % 60, sec);
  return asUtc - instant;
}

/** Local date (YYYY-MM-DD) + minutes since midnight → UTC instant (DST-safe). */
export function zonedInstant(date: string, minute: number, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, Math.floor(minute / 60), minute % 60);
  const first = guess - tzOffsetMs(guess, tz);
  // Second pass handles instants close to a DST transition.
  return new Date(guess - tzOffsetMs(first, tz));
}

/** Adds days to a YYYY-MM-DD date. */
export function addDaysToDate(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Weekday (0 = Sunday) of a YYYY-MM-DD date. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const toMinute = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};

/** Inclusive list of dates between two YYYY-MM-DD dates. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysToDate(d, 1)) out.push(d);
  return out;
}

const DAY_SHORT = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
export const weekdayShortFr = (d: number) => DAY_SHORT[d];

/** "dim.–jeu." style label for a set of weekdays. */
export function weekdaysLabel(days: number[]): string {
  const sorted = [...days].sort();
  const contiguous = sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1);
  if (contiguous && sorted.length > 2) return `${DAY_SHORT[sorted[0]]}–${DAY_SHORT[sorted[sorted.length - 1]]}`;
  return sorted.map((d) => DAY_SHORT[d]).join(', ');
}
