import { env } from '../../config/env';

const dateFmt = new Intl.DateTimeFormat('fr-FR', {
  timeZone: env.APP_TIMEZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const timeFmt = new Intl.DateTimeFormat('fr-FR', { timeZone: env.APP_TIMEZONE, hour: '2-digit', minute: '2-digit' });

/** "mar. 8 déc., 10:00–11:30" in the university timezone (used in notifications). */
export function slotLabel(start: Date | string, end: Date | string): string {
  return `${dateFmt.format(new Date(start))}–${timeFmt.format(new Date(end))}`;
}

export function formatMinutes(m: number): string {
  return m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
