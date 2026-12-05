'use client';

import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn('size-4 animate-spin text-current', className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-subtle', className)} />;
}

export function LoadingBlock({ label, className }: { label?: string; className?: string }) {
  const { m } = useI18n();
  return (
    <div className={cn('flex items-center justify-center gap-2 py-16 text-sm text-muted', className)} role="status">
      <Spinner /> {label ?? m.common.loading}
    </div>
  );
}
