import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { getLocaleConfig, defaultLocale, isLocale } from '@/lib/i18n';
import { LOCALE_COOKIE, THEME_COOKIE, resolveTheme } from '@/lib/preferences';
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
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F7F9F8' },
    { media: '(prefers-color-scheme: dark)', color: '#0E1612' },
  ],
  width: 'device-width',
  initialScale: 1,
};

/** Applies the stored theme before first paint to avoid a flash of the wrong theme. */
const themeScript = `(function(){try{
  var stored=null;
  try{stored=localStorage.getItem('r13_theme');}catch(e){}
  if(!stored){var m=document.cookie.match(/(?:^|;\\s*)r13_theme=([^;]*)/);if(m){stored=decodeURIComponent(m[1]);}}
  var dark=stored==='dark'||(stored!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark',dark);
  document.documentElement.style.colorScheme=dark?'dark':'light';
}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const store = await cookies();
  const rawLocale = store.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(rawLocale) ? rawLocale : defaultLocale;
  const { dir } = getLocaleConfig(locale);
  const theme = resolveTheme(store.get(THEME_COOKIE)?.value);
  const serverDark = theme === 'dark';

  return (
    <html
      lang={locale}
      dir={dir}
      suppressHydrationWarning
      className={`${GeistSans.variable} ${GeistMono.variable}${serverDark ? ' dark' : ''}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh font-sans">
        <AppProviders locale={locale} theme={theme} resolvedTheme={serverDark ? 'dark' : 'light'}>
          {children}
        </AppProviders>
      </body>
    </html>
  );
}
