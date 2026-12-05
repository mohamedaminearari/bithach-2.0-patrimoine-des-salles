'use client';

import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Locale } from '@/lib/i18n';
import { ApiError } from '@/lib/api-client';
import { ToastProvider } from '@/components/ui/toast';
import { AuthProvider } from './auth-provider';
import { I18nProvider } from './i18n-provider';
import { SocketProvider } from './socket-provider';

export function AppProviders({
  children,
  locale = 'fr',
}: {
  children: ReactNode;
  locale?: Locale;
}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: true,
            retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <I18nProvider locale={locale}>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <AuthProvider>
              <SocketProvider>{children}</SocketProvider>
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </I18nProvider>
  );
}
