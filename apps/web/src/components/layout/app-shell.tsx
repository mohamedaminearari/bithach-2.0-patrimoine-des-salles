'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bell,
  BookOpen,
  CalendarClock,
  ChevronDown,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from 'lucide-react';
import { useAuth, useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { useSocket } from '@/providers/socket-provider';
import { useUnreadCount } from '@/features/notifications/api';
import { Avatar } from '@/components/ui/misc';
import { readStorage, writeStorage } from '@/lib/preferences';
import { cn } from '@/lib/utils';
import { ACCENTS, activeEntry, visibleNav, type NavGroup } from './nav-config';
import { LanguageSelect, PreferencesPanel } from './preferences';

const COLLAPSED_KEY = 'r13_sidebar_collapsed';

function BrandMark({ collapsed = false }: { collapsed?: boolean }) {
  const { m } = useI18n();
  return (
    <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-[13px] font-bold tracking-tight text-white shadow-md shadow-brand-600/25">
        R13
      </span>
      {!collapsed && (
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-sm font-semibold text-ink">{m.app.brand}</span>
          <span className="block truncate text-[11px] text-muted">{m.app.tagline}</span>
        </span>
      )}
    </Link>
  );
}

/** Coloured icon tile used for every top-level entry. */
function GroupIcon({ group, active }: { group: NavGroup; active: boolean }) {
  const Icon = group.icon;
  const accent = ACCENTS[group.accent];
  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-lg transition-all',
        active ? cn(accent.solid, 'text-white shadow-sm') : accent.tile,
      )}
    >
      <Icon className="size-[17px]" />
    </span>
  );
}

/** Expanded sidebar: top-level groups that open to reveal their pages. */
function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const { m } = useI18n();
  const user = useCurrentUser();
  const pathname = usePathname();
  const { href: activeHref, groupId: activeGroup } = activeEntry(pathname);
  const groups = visibleNav(user);
  const [open, setOpen] = useState<Set<string>>(() => new Set(activeGroup ? [activeGroup] : ['bookings']));

  // Always reveal the group of the page being viewed.
  useEffect(() => {
    if (activeGroup) setOpen((prev) => (prev.has(activeGroup) ? prev : new Set(prev).add(activeGroup)));
  }, [activeGroup]);

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-4 scrollbar-thin" aria-label={m.common.mainNavigation}>
      {groups.map((group) => {
        const isActiveGroup = activeGroup === group.id;
        const accent = ACCENTS[group.accent];

        if (group.href) {
          return (
            <Link
              key={group.id}
              href={group.href}
              onClick={onNavigate}
              aria-current={activeHref === group.href ? 'page' : undefined}
              className={cn(
                'flex h-11 items-center gap-3 rounded-xl px-1.5 text-[14px] font-semibold transition-colors',
                isActiveGroup ? cn(accent.soft, accent.text) : 'text-ink-2 hover:bg-subtle hover:text-ink',
              )}
            >
              <GroupIcon group={group} active={isActiveGroup} />
              <span className="truncate">{m.nav[group.labelKey]}</span>
            </Link>
          );
        }

        const isOpen = open.has(group.id);
        const panelId = `nav-group-${group.id}`;
        return (
          <div key={group.id}>
            <button
              type="button"
              onClick={() => toggle(group.id)}
              aria-expanded={isOpen}
              aria-controls={panelId}
              className={cn(
                'flex h-11 w-full items-center gap-3 rounded-xl px-1.5 text-start text-[14px] font-semibold transition-colors',
                isActiveGroup ? accent.text : 'text-ink-2 hover:bg-subtle hover:text-ink',
              )}
            >
              <GroupIcon group={group} active={isActiveGroup} />
              <span className="flex-1 truncate">{m.nav[group.labelKey]}</span>
              <ChevronDown className={cn('me-1 size-4 text-faint transition-transform duration-200', isOpen && 'rotate-180')} />
            </button>
            <div
              id={panelId}
              className={cn(
                'grid transition-[grid-template-rows,opacity] duration-200 ease-out',
                isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
              )}
            >
              <ul className="ms-[22px] flex flex-col gap-0.5 overflow-hidden border-s-2 border-line ps-3" inert={!isOpen}>
                {group.items!.map((item, idx) => {
                  const isActive = activeHref === item.href;
                  return (
                    <li key={item.href} className={cn(idx === 0 && 'mt-1', idx === group.items!.length - 1 && 'mb-2')}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'relative flex h-8 items-center rounded-lg px-2.5 text-[13px] font-medium transition-colors',
                          isActive ? cn(accent.soft, accent.text, 'font-semibold') : 'text-muted hover:bg-subtle hover:text-ink',
                        )}
                      >
                        {isActive && <span className={cn('absolute -start-[15px] top-1.5 h-5 w-[3px] rounded-full', accent.solid)} aria-hidden />}
                        <span className="truncate">{m.nav[item.labelKey]}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

/** Collapsed sidebar: an icon rail; hovering (or focusing) a group shows its pages in a flyout. */
function SidebarRail() {
  const { m } = useI18n();
  const user = useCurrentUser();
  const pathname = usePathname();
  const { href: activeHref, groupId: activeGroup } = activeEntry(pathname);
  const groups = visibleNav(user);

  return (
    <nav className="flex flex-1 flex-col items-center gap-1.5 px-2 py-4" aria-label={m.common.mainNavigation}>
      {groups.map((group) => {
        const isActiveGroup = activeGroup === group.id;
        const accent = ACCENTS[group.accent];
        const target = group.href ?? group.items![0].href;
        return (
          <div key={group.id} className="group/rail relative">
            <Link
              href={target}
              aria-label={m.nav[group.labelKey]}
              aria-current={isActiveGroup ? 'true' : undefined}
              className={cn('flex size-11 items-center justify-center rounded-xl transition-colors', isActiveGroup ? accent.soft : 'hover:bg-subtle')}
            >
              <GroupIcon group={group} active={isActiveGroup} />
            </Link>
            {/* Flyout */}
            <div className="invisible absolute start-full top-0 z-50 ps-2 opacity-0 transition-opacity duration-150 group-focus-within/rail:visible group-focus-within/rail:opacity-100 group-hover/rail:visible group-hover/rail:opacity-100">
              <div className="w-52 overflow-hidden rounded-xl border border-line bg-surface py-1.5 shadow-lg">
                <p className={cn('px-3 pb-1 pt-1 text-[12px] font-semibold uppercase tracking-wider', accent.text)}>{m.nav[group.labelKey]}</p>
                {group.items ? (
                  group.items.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={activeHref === item.href ? 'page' : undefined}
                      className={cn(
                        'mx-1.5 flex h-8 items-center rounded-lg px-2 text-[13px] font-medium',
                        activeHref === item.href ? cn(accent.soft, accent.text) : 'text-ink-2 hover:bg-subtle',
                      )}
                    >
                      {m.nav[item.labelKey]}
                    </Link>
                  ))
                ) : null}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

function UserCard({ collapsed = false }: { collapsed?: boolean }) {
  const { m } = useI18n();
  const user = useCurrentUser();
  return (
    <div className={cn('flex items-center gap-2.5 border-t border-line py-3', collapsed ? 'justify-center px-2' : 'px-4')}>
      <Avatar firstName={user.firstName} lastName={user.lastName} />
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <p className="truncate text-[13px] font-medium text-ink">
            {user.firstName} {user.lastName}
          </p>
          <p className="truncate text-[11px] text-muted">{m.roles[user.role]}</p>
        </div>
      )}
    </div>
  );
}

function LiveIndicator() {
  const { m } = useI18n();
  const { connected } = useSocket();
  return (
    <span
      className={cn(
        'hidden items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium sm:inline-flex',
        connected ? 'border-success-600/25 bg-success-50 text-success-700' : 'border-line bg-subtle text-muted',
      )}
      title={connected ? m.common.live : m.common.offline}
    >
      <span className={cn('size-1.5 rounded-full', connected ? 'animate-pulse bg-success-500' : 'bg-faint')} />
      {connected ? m.common.live : m.common.offline}
    </span>
  );
}

function QuickSearch() {
  const { m, t } = useI18n();
  const router = useRouter();
  const [q, setQ] = useState('');
  const placeholder = t({ fr: 'Rechercher une salle…', en: 'Search a room…', ar: 'ابحث عن قاعة…' });
  return (
    <form
      role="search"
      className="relative hidden w-full max-w-sm md:block"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(`/rooms${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      }}
    >
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        aria-label={m.nav.rooms}
        className="h-9 w-full rounded-full border border-line bg-subtle ps-9 pe-4 text-[13px] placeholder:text-faint focus:border-brand-500 focus:bg-surface focus:outline-none focus:ring-3 focus:ring-brand-100"
      />
    </form>
  );
}

function UserMenu() {
  const { m } = useI18n();
  const user = useCurrentUser();
  const { logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const itemClass = 'flex w-full items-center gap-2 px-3 py-2 text-start text-sm text-ink-2 hover:bg-subtle';
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center rounded-full p-0.5 hover:ring-2 hover:ring-line"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={m.common.userMenu}
      >
        <Avatar firstName={user.firstName} lastName={user.lastName} />
      </button>
      {open && (
        <div role="menu" className="absolute end-0 top-11 z-40 w-64 animate-fade-in overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-lg">
          <div className="border-b border-line px-3 py-2.5">
            <p className="text-sm font-medium text-ink">
              {user.firstName} {user.lastName}
            </p>
            <p className="truncate text-xs text-muted">{user.email}</p>
            <p className="mt-1 text-xs font-medium text-brand-700">{m.roles[user.role]}</p>
          </div>
          <PreferencesPanel />
          <div className="border-t border-line py-1">
            <Link role="menuitem" href="/guide" onClick={() => setOpen(false)} className={itemClass}>
              <BookOpen className="size-4" /> {m.nav.guide}
            </Link>
            <Link role="menuitem" href="/administration/clock" onClick={() => setOpen(false)} className={itemClass}>
              <CalendarClock className="size-4" /> {m.nav.demoClock}
            </Link>
            <button
              role="menuitem"
              onClick={async () => {
                await logout();
                router.replace('/login');
              }}
              className={cn(itemClass, 'text-danger-600')}
            >
              <LogOut className="size-4" /> {m.common.logout}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { m } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();
  const unread = useUnreadCount().data?.unread ?? 0;

  // Remember the desktop sidebar state on this device.
  useEffect(() => {
    if (readStorage(COLLAPSED_KEY) === '1') setCollapsed(true);
  }, []);
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      writeStorage(COLLAPSED_KEY, c ? '0' : '1');
      return !c;
    });

  // Ctrl/⌘ + B toggles the sidebar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleCollapsed();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => setMobileOpen(false), [pathname]);

  // Mobile navigation behaves like a modal: Escape closes it and the page underneath does not scroll.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [mobileOpen]);

  const toggleLabel = collapsed ? m.nav.expandMenu : m.nav.collapseMenu;

  return (
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'sticky top-0 z-40 hidden h-dvh shrink-0 flex-col border-e border-line bg-gradient-to-b from-surface via-surface to-brand-50/60 transition-[width] duration-200 ease-out lg:flex',
          collapsed ? 'w-[76px]' : 'w-[260px]',
        )}
      >
        <div className={cn('flex h-16 items-center', collapsed ? 'justify-center px-2' : 'px-4')}>
          <BrandMark collapsed={collapsed} />
        </div>
        {collapsed ? <SidebarRail /> : <SidebarNav />}
        <div className={cn('px-3 pb-2', collapsed && 'flex justify-center px-2')}>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={toggleLabel}
            title={`${toggleLabel} (Ctrl+B)`}
            className={cn(
              'flex h-9 items-center gap-2 rounded-lg text-[13px] font-medium text-muted transition-colors hover:bg-subtle hover:text-ink',
              collapsed ? 'w-11 justify-center' : 'w-full px-2.5',
            )}
          >
            {collapsed ? <PanelLeftOpen className="size-[18px] rtl:-scale-x-100" /> : <PanelLeftClose className="size-[18px] rtl:-scale-x-100" />}
            {!collapsed && <span>{m.nav.collapseMenu}</span>}
          </button>
        </div>
        <UserCard collapsed={collapsed} />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={m.common.menu}>
          <div className="absolute inset-0 animate-fade-in bg-black/40 backdrop-blur-[2px]" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 start-0 flex w-72 max-w-[85%] animate-slide-in flex-col bg-surface shadow-lg">
            <div className="flex h-16 items-center justify-between px-4">
              <BrandMark />
              <button
                onClick={() => setMobileOpen(false)}
                autoFocus
                className="rounded-lg p-1.5 text-muted hover:bg-subtle"
                aria-label={m.common.closeMenu}
              >
                <X className="size-5" />
              </button>
            </div>
            <SidebarNav onNavigate={() => setMobileOpen(false)} />
            <UserCard />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/85 px-4 backdrop-blur-md sm:px-6">
          <button
            onClick={() => setMobileOpen(true)}
            className="-ms-1 rounded-lg p-1.5 text-ink-2 hover:bg-subtle lg:hidden"
            aria-label={m.common.openMenu}
          >
            <Menu className="size-5" />
          </button>
          <span className="text-sm font-semibold lg:hidden">R13</span>
          <QuickSearch />
          <div className="ms-auto flex items-center gap-2 sm:gap-3">
            <LiveIndicator />
            <LanguageSelect compact className="hidden sm:inline-flex" />
            <Link
              href="/notifications"
              className="relative rounded-full p-2 text-ink-2 hover:bg-subtle"
              aria-label={`${m.nav.notifications}${unread ? ` · ${unread}` : ''}`}
            >
              <Bell className="size-[18px]" />
              {unread > 0 && (
                <span className="absolute end-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-semibold text-white tabular ring-2 ring-surface">
                  {unread > 9 ? '9+' : unread}
                </span>
              )}
            </Link>
            <UserMenu />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
