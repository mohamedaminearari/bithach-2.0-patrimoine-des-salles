'use client';

import type { ReactNode } from 'react';
import { CircleAlert, Inbox } from 'lucide-react';
import { ApiError } from '@/lib/api-client';
import { m as fallbackMessages, type Messages } from '@/lib/i18n';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';
import { Button } from './button';

export function EmptyState({
  title,
  description,
  action,
  icon,
  className,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-subtle text-muted">
        {icon ?? <Inbox className="size-5" />}
      </div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function errorMessage(error: unknown, messages: Messages = fallbackMessages): string {
  if (error instanceof ApiError) {
    // Prefer the localized dictionary for known codes: backend messages are French-only.
    const localized = messages.errors[error.code];
    if (localized && error.code !== 'VALIDATION_ERROR') return localized;
    return error.message || messages.common.errorTitle;
  }
  return error instanceof Error ? error.message : messages.common.errorTitle;
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const { m } = useI18n();
  const forbidden = error instanceof ApiError && error.status === 403;
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)} role="alert">
      <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-danger-50 text-danger-700">
        <CircleAlert className="size-5" />
      </div>
      <p className="text-sm font-medium text-ink">{forbidden ? m.common.forbidden : m.common.errorTitle}</p>
      <p className="mt-1 max-w-sm text-sm text-muted">{errorMessage(error, m)}</p>
      {onRetry && !forbidden && (
        <Button size="sm" className="mt-4" onClick={onRetry}>
          {m.common.retry}
        </Button>
      )}
    </div>
  );
}

/** Inline alert box. */
export function Alert({
  tone = 'warning',
  title,
  children,
  icon,
}: {
  tone?: 'warning' | 'danger' | 'info' | 'success';
  title?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  const styles = {
    warning: 'border-warning-600/25 bg-warning-50 text-warning-700',
    danger: 'border-danger-600/25 bg-danger-50 text-danger-700',
    info: 'border-brand-200 bg-brand-50 text-brand-700 dark:text-brand-300',
    success: 'border-success-600/25 bg-success-50 text-success-700',
  }[tone];
  return (
    <div className={cn('flex gap-3 rounded-lg border px-3.5 py-3 text-sm', styles)} role="status">
      {icon && <div className="mt-0.5 shrink-0">{icon}</div>}
      <div className="min-w-0">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5', 'text-[13px] opacity-90')}>{children}</div>}
      </div>
    </div>
  );
}
