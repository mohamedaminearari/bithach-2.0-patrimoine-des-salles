import { fr, type Messages } from './fr';
import { en } from './en';
import { ar } from './ar';

/**
 * Locale registry. French is the default locale; English and Arabic are bundled.
 * Layouts use logical CSS properties (ms-/me-/ps-/pe-/start/end) so RTL needs no rewrite.
 */
export type Locale = 'fr' | 'ar' | 'en';
export type Direction = 'ltr' | 'rtl';

/** A translatable string carried inline by a component (fr/en/ar). */
export interface Tri {
  fr: string;
  en: string;
  ar: string;
}

export type Translate = (entry: Tri, vars?: Record<string, string | number>) => string;

export interface LocaleConfig {
  messages: Messages;
  dir: Direction;
  intl: string;
  label: string;
  short: string;
  /** Name of the locale in its own language, for the selector. */
  nativeLabel: string;
}

export const locales: Record<Locale, LocaleConfig> = {
  fr: { messages: fr, dir: 'ltr', intl: 'fr-FR', label: 'Français', short: 'FR', nativeLabel: 'Français' },
  en: { messages: en, dir: 'ltr', intl: 'en-GB', label: 'English', short: 'EN', nativeLabel: 'English' },
  ar: { messages: ar, dir: 'rtl', intl: 'ar-DZ', label: 'العربية', short: 'AR', nativeLabel: 'العربية' },
};

export const localeList: Locale[] = ['fr', 'en', 'ar'];
export const defaultLocale: Locale = 'fr';

export function isLocale(value: unknown): value is Locale {
  return value === 'fr' || value === 'en' || value === 'ar';
}

export function getLocaleConfig(locale: Locale = defaultLocale): LocaleConfig {
  return locales[locale] ?? locales.fr;
}

/** Interpolates `{name}` placeholders in a translated string. */
export function interpolate(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

/** Translates an inline tri-lingual string (usable outside React). */
export function translate(entry: Tri, locale: Locale = defaultLocale, vars?: Record<string, string | number>): string {
  return interpolate(entry[locale] ?? entry.fr, vars);
}

/**
 * Messages of the default locale, kept for non-React code (permissions, formatters)
 * and as a safe fallback. Components should use `useI18n().m` so they re-render
 * when the language changes.
 */
export const m: Messages = fr;

export type { Messages };
