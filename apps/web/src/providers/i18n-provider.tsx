'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { defaultLocale, getLocaleConfig, type Locale, type Messages } from '@/lib/i18n';

const I18nContext = createContext<{ locale: Locale; dir: 'ltr' | 'rtl'; m: Messages }>({
  locale: defaultLocale,
  ...getLocaleConfig(defaultLocale),
  m: getLocaleConfig(defaultLocale).messages,
});

export function I18nProvider({ locale = defaultLocale, children }: { locale?: Locale; children: ReactNode }) {
  const config = getLocaleConfig(locale);
  return <I18nContext.Provider value={{ locale, dir: config.dir, m: config.messages }}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
