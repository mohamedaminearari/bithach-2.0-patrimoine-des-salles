import { fr, type Messages } from './fr';

/**
 * Locale registry. French is the default and only bundled locale today; Arabic (RTL)
 * and English can be added by providing dictionaries of type `Messages`.
 * Layout uses logical CSS properties (ms-/me-/ps-/pe-/start/end) so RTL works without rewrites.
 */
export type Locale = 'fr' | 'ar' | 'en';

export const locales: Partial<Record<Locale, { messages: Messages; dir: 'ltr' | 'rtl'; intl: string }>> = {
  fr: { messages: fr, dir: 'ltr', intl: 'fr-FR' },
};

export const defaultLocale: Locale = 'fr';

export function getLocaleConfig(locale: Locale = defaultLocale) {
  return locales[locale] ?? locales.fr!;
}

/** Messages of the default locale, usable outside React (formatters, error mapping). */
export const m: Messages = getLocaleConfig().messages;
export type { Messages };
