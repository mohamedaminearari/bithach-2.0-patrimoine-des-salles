'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  defaultLocale,
  getLocaleConfig,
  interpolate,
  isLocale,
  translate,
  type Locale,
  type Messages,
  type Translate,
  type Tri,
} from '@/lib/i18n';
import { LOCALE_COOKIE, LOCALE_STORAGE_KEY, readCookie, readStorage, writeCookie, writeStorage } from '@/lib/preferences';
import { setFormattingLocale } from '@/lib/utils';

interface I18nContextValue {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  m: Messages;
  t: Translate;
  setLocale: (locale: Locale) => void;
}

const fallbackConfig = getLocaleConfig(defaultLocale);

const I18nContext = createContext<I18nContextValue>({
  locale: defaultLocale,
  dir: fallbackConfig.dir,
  m: fallbackConfig.messages,
  t: (entry: Tri, vars) => translate(entry, defaultLocale, vars),
  setLocale: () => undefined,
});

export function I18nProvider({
  locale: initialLocale = defaultLocale,
  children,
}: {
  locale?: Locale;
  children: ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const config = getLocaleConfig(locale);

  // Formatters (dates, numbers, currency) follow the selected language.
  setFormattingLocale(locale);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    writeCookie(LOCALE_COOKIE, next);
    writeStorage(LOCALE_STORAGE_KEY, next);
  }, []);

  const t = useCallback<Translate>((entry, vars) => translate(entry, locale, vars), [locale]);

  // If cookies are unavailable, fall back to the lightweight client-side copy of the preference.
  useEffect(() => {
    if (readCookie(LOCALE_COOKIE)) return;
    const stored = readStorage(LOCALE_STORAGE_KEY);
    if (isLocale(stored) && stored !== locale) setLocaleState(stored);
    // Run once: later changes are driven by the selector.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = config.dir;
    root.dataset.locale = locale;
    setFormattingLocale(locale);
  }, [locale, config.dir]);

  const value = useMemo<I18nContextValue>(
    () => ({ locale, dir: config.dir, m: config.messages, t, setLocale }),
    [locale, config.dir, config.messages, t, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

/** Convenience hook when only the translate function is needed. */
export function useT(): Translate {
  return useContext(I18nContext).t;
}

/** Interpolates values into a string (exported for components that build labels). */
export { interpolate };
