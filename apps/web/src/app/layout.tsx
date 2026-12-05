import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { getLocaleConfig, defaultLocale, isLocale } from '@/lib/i18n';
import { LOCALE_COOKIE } from '@/lib/preferences';
import { AppProviders } from '@/providers/app-providers';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const store = await cookies();
  const raw = store.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(raw) ? raw : defaultLocale;
  const titles = {
    fr: { title: 'R13 · Patrimoine & salles', description: "Gestion du patrimoine immobilier universitaire et de l'occupation des salles." },
    en: { title: 'R13 · Property & rooms', description: 'University property and room occupancy management.' },
    ar: { title: 'R13 · العقار والقاعات', description: 'إدارة العقار الجامعي وإشغال القاعات.' },
  }[locale];
  return {
    title: { default: titles.title, template: '%s · R13' },
    description: titles.description,
    icons: { icon: '/favicon.svg' },
  };
}

export const viewport: Viewport = {
  themeColor: '#F5F7FB',
  colorScheme: 'light',
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const store = await cookies();
  const rawLocale = store.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(rawLocale) ? rawLocale : defaultLocale;
  const { dir } = getLocaleConfig(locale);

  return (
    <html
      lang={locale}
      dir={dir}
      suppressHydrationWarning
      className={`${GeistSans.variable} ${GeistMono.variable}`}
    >
      <body className="min-h-dvh font-sans">
        <AppProviders locale={locale}>
          {children}
        </AppProviders>
      </body>
    </html>
  );
}
