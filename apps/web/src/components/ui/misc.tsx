'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PaginationMeta } from '@r13/shared';
import { useI18n } from '@/providers/i18n-provider';
import { cn, initials } from '@/lib/utils';
import { Button } from './button';

export function Avatar({ firstName, lastName, size = 'md' }: { firstName?: string; lastName?: string; size?: 'sm' | 'md' }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700',
        size === 'sm' ? 'size-6 text-[10px]' : 'size-8 text-xs',
      )}
      aria-hidden
    >
      {initials(firstName, lastName)}
    </span>
  );
}

/** Segmented control (views, tabs). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; count?: number }[];
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cn('inline-flex rounded-md border border-line bg-subtle p-0.5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          type="button"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-[13px] font-medium transition-colors',
            value === o.value ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink',
          )}
        >
          {o.label}
          {o.count !== undefined && (
            <span className={cn('rounded-full px-1.5 text-[11px] tabular', value === o.value ? 'bg-brand-50 text-brand-700' : 'bg-line text-ink-2')}>
              {o.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ meta, onPage }: { meta?: PaginationMeta; onPage: (page: number) => void }) {
  const { t } = useI18n();
  if (!meta || meta.totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-xs text-muted">
      <span className="tabular">
        {(meta.page - 1) * meta.pageSize + 1}–{Math.min(meta.page * meta.pageSize, meta.total)}{' '}
        {t({ fr: 'sur', en: 'of', ar: 'من' })} {meta.total}
      </span>
      <div className="flex gap-1">
        <Button
          size="sm"
          variant="ghost"
          disabled={meta.page <= 1}
          onClick={() => onPage(meta.page - 1)}
          aria-label={t({ fr: 'Page précédente', en: 'Previous page', ar: 'الصفحة السابقة' })}
        >
          <ChevronLeft className="size-4 rtl:rotate-180" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={meta.page >= meta.totalPages}
          onClick={() => onPage(meta.page + 1)}
          aria-label={t({ fr: 'Page suivante', en: 'Next page', ar: 'الصفحة التالية' })}
        >
          <ChevronRight className="size-4 rtl:rotate-180" />
        </Button>
      </div>
    </div>
  );
}

/** KPI tile fed by real API data. */
export function Stat({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: 'neutral' | 'warning' | 'danger' | 'success';
  href?: string;
}) {
  const accent = {
    neutral: 'text-muted bg-subtle',
    warning: 'text-warning-700 bg-warning-50',
    danger: 'text-danger-700 bg-danger-50',
    success: 'text-success-700 bg-success-50',
  }[tone];
  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">{label}</span>
        {icon && <span className={cn('flex size-7 items-center justify-center rounded-md', accent)}>{icon}</span>}
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-ink tabular">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="block rounded-xl border border-line bg-surface p-4 shadow-xs transition-all hover:-translate-y-0.5 hover:border-line-strong hover:shadow-md">
      {content}
    </Link>
  ) : (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-xs">{content}</div>
  );
}
