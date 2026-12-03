import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { getLocaleConfig, defaultLocale } from '@/lib/i18n';
import { AppProviders } from '@/providers/app-providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'R13 · Patrimoine & salles', template: '%s · R13' },
  description: "Gestion du patrimoine immobilier universitaire et de l'occupation des salles.",
  icons: { icon: '/favicon.svg' },
};

export const viewport: Viewport = {
  themeColor: '#f5f6f8',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const { dir } = getLocaleConfig(defaultLocale);
  return (
    <html lang={defaultLocale} dir={dir} className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-dvh font-sans">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
