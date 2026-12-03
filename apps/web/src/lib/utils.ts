import { clsx, type ClassValue } from 'clsx';
import { format, formatDistanceToNowStrict, isSameDay, isToday, isTomorrow } from 'date-fns';
import { fr } from 'date-fns/locale';

export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}

const toDate = (d: Date | string) => (typeof d === 'string' ? new Date(d) : d);

export const dateLocale = fr;

export function formatDate(d: Date | string, pattern = 'EEE d MMM yyyy'): string {
  return format(toDate(d), pattern, { locale: fr });
}

export function formatTime(d: Date | string): string {
  return format(toDate(d), 'HH:mm', { locale: fr });
}

export function formatDateTime(d: Date | string): string {
  return format(toDate(d), "EEE d MMM 'à' HH:mm", { locale: fr });
}

/** "Aujourd'hui · 10:00–11:30", "mar. 8 déc. · 10:00–11:30" */
export function formatSlot(start: Date | string, end: Date | string): string {
  const s = toDate(start);
  const e = toDate(end);
  const day = isToday(s) ? "Aujourd'hui" : isTomorrow(s) ? 'Demain' : format(s, 'EEE d MMM', { locale: fr });
  const endPart = isSameDay(s, e) ? formatTime(e) : format(e, 'd MMM HH:mm', { locale: fr });
  return `${day} · ${formatTime(s)}–${endPart}`;
}

export function formatRelative(d: Date | string): string {
  return formatDistanceToNowStrict(toDate(d), { addSuffix: true, locale: fr });
}

export function formatDuration(start: Date | string, end: Date | string): string {
  const minutes = Math.round((toDate(end).getTime() - toDate(start).getTime()) / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`) : `${m} min`;
}

export function formatMoney(amount: number | null | undefined, currency = 'DZD'): string {
  if (amount === null || amount === undefined) return '—';
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
}

export function initials(firstName?: string | null, lastName?: string | null): string {
  return `${firstName?.[0] ?? ''}${lastName?.[0] ?? ''}`.toUpperCase() || '?';
}

export function fullName(u?: { firstName: string; lastName: string } | null): string {
  return u ? `${u.firstName} ${u.lastName}` : '—';
}

export function floorLabel(floor: number): string {
  if (floor === 0) return 'RDC';
  if (floor < 0) return `Sous-sol ${-floor}`;
  return `${floor}${floor === 1 ? 'er' : 'e'} étage`;
}

/** `<input type="datetime-local">` value for a Date (local time). */
export function toLocalInput(d: Date): string {
  return format(d, "yyyy-MM-dd'T'HH:mm");
}

/** Local `datetime-local` value → ISO string with offset. */
export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}
