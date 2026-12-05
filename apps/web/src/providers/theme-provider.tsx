'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  THEME_COOKIE,
  THEME_STORAGE_KEY,
  isThemePreference,
  readStorage,
  resolveDark,
  writeCookie,
  writeStorage,
  type ThemePreference,
} from '@/lib/preferences';

interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  setTheme: (theme: ThemePreference) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'system',
  resolvedTheme: 'light',
  setTheme: () => undefined,
  toggleTheme: () => undefined,
});

function applyTheme(dark: boolean) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.dataset.theme = dark ? 'dark' : 'light';
}

export function ThemeProvider({
  theme: initialTheme = 'system',
  resolvedTheme: initialResolved = 'light',
  children,
}: {
  theme?: ThemePreference;
  resolvedTheme?: 'light' | 'dark';
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState<ThemePreference>(initialTheme);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(initialResolved);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const commit = useCallback((next: ThemePreference) => {
    const dark = resolveDark(next);
    setThemeState(next);
    setResolvedTheme(dark ? 'dark' : 'light');
    applyTheme(dark);
    writeCookie(THEME_COOKIE, next);
    writeStorage(THEME_STORAGE_KEY, next);
  }, []);

  const setTheme = useCallback((next: ThemePreference) => commit(next), [commit]);

  const toggleTheme = useCallback(() => {
    commit(resolvedTheme === 'dark' ? 'light' : 'dark');
  }, [commit, resolvedTheme]);

  // Reconcile the server cookie with localStorage once (the cookie may be unavailable),
  // then keep "System" in sync with the device preference.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const stored = readStorage(THEME_STORAGE_KEY);
    const effective = isThemePreference(stored) ? stored : initialTheme;
    if (effective !== themeRef.current) setThemeState(effective);

    const dark = resolveDark(effective);
    setResolvedTheme(dark ? 'dark' : 'light');
    applyTheme(dark);

    const onChange = () => {
      if (themeRef.current !== 'system') return;
      const nextDark = media.matches;
      setResolvedTheme(nextDark ? 'dark' : 'light');
      applyTheme(nextDark);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [initialTheme]);

  const value = useMemo(() => ({ theme, resolvedTheme, setTheme, toggleTheme }), [theme, resolvedTheme, setTheme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
