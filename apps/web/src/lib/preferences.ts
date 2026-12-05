import { defaultLocale, isLocale, type Locale } from './i18n';

export const LOCALE_COOKIE = 'r13_locale';
export const LOCALE_STORAGE_KEY = 'r13_locale';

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
