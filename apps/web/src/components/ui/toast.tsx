'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { CircleCheck, CircleAlert, Info, X } from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';

type ToastTone = 'success' | 'error' | 'info';

interface Toast {
  id: number;
  title: string;
  description?: string;
  tone: ToastTone;
  href?: string;
}

const ToastContext = createContext<{ toast: (t: Omit<Toast, 'id' | 'tone'> & { tone?: ToastTone }) => void } | null>(null);

let counter = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const { m } = useI18n();
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);

  const toast = useCallback(
    (t: Omit<Toast, 'id' | 'tone'> & { tone?: ToastTone }) => {
      const id = ++counter;
      setToasts((all) => [...all.slice(-3), { ...t, tone: t.tone ?? 'info', id }]);
      setTimeout(() => dismiss(id), t.tone === 'error' ? 7000 : 5000);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 sm:items-end"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((t) => {
          const Icon = t.tone === 'success' ? CircleCheck : t.tone === 'error' ? CircleAlert : Info;
          const body = (
            <>
              <Icon
                className={cn(
                  'mt-0.5 size-4 shrink-0',
                  t.tone === 'success' && 'text-success-700',
                  t.tone === 'error' && 'text-danger-700',
                  t.tone === 'info' && 'text-brand-600 dark:text-brand-300',
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{t.title}</p>
                {t.description && <p className="mt-0.5 line-clamp-3 text-[13px] text-muted">{t.description}</p>}
              </div>
            </>
          );
          return (
            <div
              key={t.id}
              className="pointer-events-auto flex w-full max-w-sm animate-slide-in items-start gap-3 rounded-lg border border-line bg-surface p-3 shadow-md"
            >
              {t.href ? (
                <Link href={t.href} className="flex min-w-0 flex-1 items-start gap-3" onClick={() => dismiss(t.id)}>
                  {body}
                </Link>
              ) : (
                body
              )}
              <button onClick={() => dismiss(t.id)} className="rounded p-0.5 text-faint hover:text-ink" aria-label={m.common.close}>
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx.toast;
}
