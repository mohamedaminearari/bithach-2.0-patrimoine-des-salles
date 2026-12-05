'use client';

import { useId } from 'react';
import { ChevronDown, Globe } from 'lucide-react';
import { localeList, locales, type Locale } from '@/lib/i18n';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';

/** Accessible language selector — a native select keeps keyboard and mobile behaviour intact. */
export function LanguageSelect({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { locale, setLocale, m } = useI18n();
  const id = useId();
  return (
    <div className={cn('relative inline-flex items-center', className)}>
      <Globe className="pointer-events-none absolute start-2.5 size-4 text-muted" aria-hidden />
      <label className="sr-only" htmlFor={id}>
        {m.common.language}
      </label>
      <select
        id={id}
        value={locale}
        onChange={(e) => setLocale(e.target.value as Locale)}
        aria-label={m.common.language}
        className={cn(
          'h-8 appearance-none rounded-lg border border-line bg-surface ps-8 pe-7 text-[13px] font-medium text-ink-2 shadow-xs',
          'transition-colors hover:bg-subtle focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100',
          compact && 'w-[4.75rem] pe-6',
          !compact && 'w-full',
        )}
      >
        {localeList.map((value) => (
          <option key={value} value={value} lang={value} dir={locales[value].dir}>
            {compact ? locales[value].short : `${locales[value].nativeLabel} · ${locales[value].short}`}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute end-2 size-3.5 text-muted" aria-hidden />
    </div>
  );
}

/** Language block reused in the user menu. */
export function PreferencesPanel({ className }: { className?: string }) {
  const { m } = useI18n();
  return (
    <div className={cn('px-3 py-3', className)}>
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">{m.common.language}</p>
      <LanguageSelect />
    </div>
  );
}

/** Floating language picker on the unauthenticated pages. */
export function PublicPreferences() {
  return (
    <div className="fixed end-3 top-3 z-40 rounded-lg border border-line bg-surface/95 p-1.5 shadow-sm backdrop-blur sm:end-5 sm:top-5">
      <LanguageSelect compact />
    </div>
  );
}
