import { clsx, type ClassValue } from 'clsx';
import {
  format,
  formatDistanceToNowStrict,
  isSameDay,
  isToday,
  isTomorrow,
  type Locale as DateFnsLocale,
} from 'date-fns';
import { arDZ, enGB, fr } from 'date-fns/locale';
import { getLocaleConfig, translate, type Locale } from './i18n';

export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}

const toDate = (d: Date | string) => (typeof d === 'string' ? new Date(d) : d);

const dateLocales: Record<Locale, DateFnsLocale> = { fr, en: enGB, ar: arDZ };

let activeLocale: Locale = 'fr';

/** Called by the i18n provider whenever the language changes. */
export function setFormattingLocale(locale: Locale): void {
  activeLocale = locale;
}

export function getFormattingLocale(): Locale {
  return activeLocale;
}

export function getDateLocale(): DateFnsLocale {
  return dateLocales[activeLocale];
}

/** @deprecated use `getDateLocale()` — kept for existing imports. */
export const dateLocale = fr;

const intlLocale = () => getLocaleConfig(activeLocale).intl;

export function formatDate(d: Date | string, pattern = 'EEE d MMM yyyy'): string {
  return format(toDate(d), pattern, { locale: getDateLocale() });
}

export function formatTime(d: Date | string): string {
  return format(toDate(d), 'HH:mm', { locale: getDateLocale() });
}

export function formatDateTime(d: Date | string): string {
  const pattern = activeLocale === 'fr' ? "EEE d MMM 'à' HH:mm" : activeLocale === 'ar' ? 'EEE d MMM، HH:mm' : 'EEE d MMM, HH:mm';
  return format(toDate(d), pattern, { locale: getDateLocale() });
}

/** "Aujourd'hui · 10:00–11:30", "mar. 8 déc. · 10:00–11:30" (localised). */
export function formatSlot(start: Date | string, end: Date | string): string {
  const s = toDate(start);
  const e = toDate(end);
  const day = isToday(s)
    ? translate({ fr: "Aujourd'hui", en: 'Today', ar: 'اليوم' }, activeLocale)
    : isTomorrow(s)
      ? translate({ fr: 'Demain', en: 'Tomorrow', ar: 'غدًا' }, activeLocale)
      : format(s, 'EEE d MMM', { locale: getDateLocale() });
  const endPart = isSameDay(s, e) ? formatTime(e) : format(e, 'd MMM HH:mm', { locale: getDateLocale() });
  return `${day} · ${formatTime(s)}–${endPart}`;
}

export function formatRelative(d: Date | string): string {
  return formatDistanceToNowStrict(toDate(d), { addSuffix: true, locale: getDateLocale() });
}

export function formatDuration(start: Date | string, end: Date | string): string {
  const minutes = Math.round((toDate(end).getTime() - toDate(start).getTime()) / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (activeLocale === 'ar') return h ? (m ? `${h} س ${String(m).padStart(2, '0')}` : `${h} س`) : `${m} د`;
  return h ? (m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`) : `${m} min`;
}

export function formatMoney(amount: number | null | undefined, currency = 'DZD'): string {
  if (amount === null || amount === undefined) return '—';
  return new Intl.NumberFormat(intlLocale(), { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(intlLocale(), options).format(value);
}

export function formatBytes(bytes: number): string {
  const units =
    activeLocale === 'ar'
      ? { b: 'بايت', kb: 'ك.ب', mb: 'م.ب' }
      : activeLocale === 'en'
        ? { b: 'B', kb: 'KB', mb: 'MB' }
        : { b: 'o', kb: 'Ko', mb: 'Mo' };
  if (bytes < 1024) return `${bytes} ${units.b}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} ${units.kb}`;
  return `${(bytes / 1024 / 1024).toFixed(1)} ${units.mb}`;
}

export function initials(firstName?: string | null, lastName?: string | null): string {
  return `${firstName?.[0] ?? ''}${lastName?.[0] ?? ''}`.toUpperCase() || '?';
}

export function fullName(u?: { firstName: string; lastName: string } | null): string {
  return u ? `${u.firstName} ${u.lastName}` : '—';
}

export function floorLabel(floor: number): string {
  if (floor === 0) return translate({ fr: 'RDC', en: 'Ground floor', ar: 'الطابق الأرضي' }, activeLocale);
  if (floor < 0)
    return translate(
      { fr: `Sous-sol ${-floor}`, en: `Basement ${-floor}`, ar: `الطابق السفلي ${-floor}` },
      activeLocale,
    );
  if (activeLocale === 'fr') return `${floor}${floor === 1 ? 'er' : 'e'} étage`;
  if (activeLocale === 'ar') return `الطابق ${floor}`;
  return `Floor ${floor}`;
}

/** `<input type="datetime-local">` value for a Date (local time). */
export function toLocalInput(d: Date): string {
  return format(d, "yyyy-MM-dd'T'HH:mm");
}

/** Local `datetime-local` value → ISO string with offset. */
export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}
