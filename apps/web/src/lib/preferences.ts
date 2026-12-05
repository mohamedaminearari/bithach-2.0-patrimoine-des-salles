import { defaultLocale, isLocale, type Locale } from './i18n';

export type ThemePreference = 'light' | 'dark' | 'system';

export const LOCALE_COOKIE = 'r13_locale';
export const THEME_COOKIE = 'r13_theme';
export const LOCALE_STORAGE_KEY = 'r13_locale';
export const THEME_STORAGE_KEY = 'r13_theme';

const ONE_YEAR = 60 * 60 * 24 * 365;

/** Reads a cookie on the client (returns null when unavailable). */
export function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

/** Writes a lightweight preference cookie (no backend change). */
export function writeCookie(name: string, value: string): void {
  if (typeof document === 'undefined') return;
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${ONE_YEAR}; samesite=lax${secure}`;
}

export function readStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage may be full or disabled — the cookie still carries the preference */
  }
}

export function resolveLocale(cookieValue?: string | null, storageValue?: string | null): Locale {
  if (isLocale(cookieValue)) return cookieValue;
  if (isLocale(storageValue)) return storageValue;
  return defaultLocale;
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function resolveTheme(cookieValue?: string | null, storageValue?: string | null): ThemePreference {
  if (isThemePreference(cookieValue)) return cookieValue;
  if (isThemePreference(storageValue)) return storageValue;
  return 'system';
}

/** Resolves a theme preference to the concrete theme currently in effect. */
export function resolveDark(theme: ThemePreference): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}
