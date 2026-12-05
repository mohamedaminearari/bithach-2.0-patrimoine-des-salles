'use client';

import { useId } from 'react';
import { ChevronDown, Globe, Monitor, Moon, Sun } from 'lucide-react';
import { localeList, locales, type Locale } from '@/lib/i18n';
import type { ThemePreference } from '@/lib/preferences';
import { useI18n } from '@/providers/i18n-provider';
import { useTheme } from '@/providers/theme-provider';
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
          'h-8 appearance-none rounded-md border border-line bg-surface ps-8 pe-7 text-[13px] font-medium text-ink-2 shadow-xs',
          'transition-colors hover:bg-subtle focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100 dark:focus:ring-brand-500/30',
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

const themeOptions: { value: ThemePreference; icon: typeof Sun; key: 'themeLight' | 'themeDark' | 'themeSystem' }[] = [
  { value: 'light', icon: Sun, key: 'themeLight' },
  { value: 'dark', icon: Moon, key: 'themeDark' },
  { value: 'system', icon: Monitor, key: 'themeSystem' },
];

/** Light / Dark / System selector. */
export function ThemeSwitch({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const { m } = useI18n();
  return (
    <div
      role="group"
      aria-label={m.common.theme}
      className={cn('inline-flex rounded-md border border-line bg-subtle p-0.5', className)}
    >
      {themeOptions.map(({ value, icon: Icon, key }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            onClick={() => setTheme(value)}
            title={m.common[key]}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 text-[12px] font-medium transition-colors',
              active ? 'bg-surface text-ink shadow-xs' : 'text-muted hover:text-ink',
            )}
          >
            <Icon className={cn('size-3.5', active && (value === 'dark' ? 'text-brand-600' : value === 'light' ? 'text-warning-600' : 'text-muted'))} aria-hidden />
            <span className="hidden sm:inline">{m.common[key]}</span>
            <span className="sr-only sm:hidden">{m.common[key]}</span>
          </button>
        );
      })}
    </div>
  );
}

/** One-click theme toggle for the compact header control. */
export function ThemeToggleButton() {
  const { resolvedTheme, toggleTheme } = useTheme();
  const { m } = useI18n();
  const dark = resolvedTheme === 'dark';
  const label = dark
    ? // the button switches to light
      `${m.common.theme} · ${m.common.themeLight}`
    : `${m.common.theme} · ${m.common.themeDark}`;
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="rounded-md p-1.5 text-ink-2 transition-colors hover:bg-subtle hover:text-ink"
      aria-label={label}
      title={label}
    >
      {dark ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
    </button>
  );
}

/** Language + theme block reused in the user menu and on the sign-in pages. */
export function PreferencesPanel({ className }: { className?: string }) {
  const { m } = useI18n();
  return (
    <div className={cn('flex flex-col gap-3 px-3 py-3', className)}>
      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">{m.common.language}</p>
        <LanguageSelect />
      </div>
      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint">{m.common.theme}</p>
        <ThemeSwitch className="w-full justify-between" />
      </div>
    </div>
  );
}

/** Floating preferences used on the unauthenticated pages (language + theme always reachable). */
export function PublicPreferences() {
  return (
    <div className="fixed end-3 top-3 z-40 flex items-center gap-1.5 rounded-lg border border-line bg-surface/95 p-1.5 shadow-sm backdrop-blur sm:end-5 sm:top-5">
      <LanguageSelect compact />
      <ThemeToggleButton />
    </div>
  );
}
