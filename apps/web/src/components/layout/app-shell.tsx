'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, LogOut, Menu, Search, X } from 'lucide-react';
import { useAuth, useCurrentUser } from '@/providers/auth-provider';
import { useSocket } from '@/providers/socket-provider';
import { useUnreadCount } from '@/features/notifications/api';
import { Avatar } from '@/components/ui/misc';
import { m } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { activeHref, NAV } from './nav-config';

function BrandMark() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-2">
      <span className="flex size-8 items-center justify-center rounded-md bg-brand-600 text-[13px] font-bold tracking-tight text-white shadow-xs">
        R13
      </span>
      <span className="leading-tight">
        <span className="block text-sm font-semibold text-ink">Patrimoine & salles</span>
        <span className="block text-[11px] text-muted">Plateforme universitaire</span>
      </span>
    </Link>
  );
}

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const user = useCurrentUser();
  const pathname = usePathname();
  const active = activeHref(pathname);
  const unread = useUnreadCount().data?.unread ?? 0;

  return (
    <nav className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4 scrollbar-thin" aria-label="Navigation principale">
      {NAV.map((section) => {
        const items = section.items.filter((i) => !i.visible || i.visible(user));
        if (!items.length) return null;
        return (
          <div key={section.label}>
            <p className="mb-1.5 px-2 text-[11px] font-medium uppercase tracking-wider text-faint">{section.label}</p>
            <ul className="flex flex-col gap-0.5">
              {items.map((item) => {
                const isActive = active === item.href;
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn(
                        'group flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] font-medium transition-colors',
                        isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-2 hover:bg-subtle hover:text-ink',
                      )}
                    >
                      <Icon className={cn('size-4 shrink-0', isActive ? 'text-brand-600' : 'text-faint group-hover:text-muted')} />
                      <span className="flex-1 truncate">{item.label}</span>
                      {item.badgeKey === 'notifications' && unread > 0 && (
                        <span className="rounded-full bg-brand-600 px-1.5 text-[10px] font-semibold text-white tabular">{unread}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function UserCard() {
  const user = useCurrentUser();
  return (
    <div className="flex items-center gap-2.5 border-t border-line px-4 py-3">
      <Avatar firstName={user.firstName} lastName={user.lastName} />
      <div className="min-w-0 leading-tight">
        <p className="truncate text-[13px] font-medium text-ink">
          {user.firstName} {user.lastName}
        </p>
        <p className="truncate text-[11px] text-muted">
          {m.roles[user.role]}
          {user.departmentName ? ` · ${user.departmentName.replace(/^Département (d'|de )/, '')}` : ''}
        </p>
      </div>
    </div>
  );
}

function LiveIndicator() {
  const { connected } = useSocket();
  return (
    <span
      className={cn(
        'hidden items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium sm:inline-flex',
        connected ? 'border-success-600/20 bg-success-50 text-success-700' : 'border-line bg-subtle text-muted',
      )}
      title={connected ? 'Mises à jour en temps réel actives' : 'Connexion temps réel interrompue'}
    >
      <span className={cn('size-1.5 rounded-full', connected ? 'animate-pulse bg-success-600' : 'bg-faint')} />
      {connected ? m.common.live : m.common.offline}
    </span>
  );
}

function QuickSearch() {
  const router = useRouter();
  const [q, setQ] = useState('');
  return (
    <form
      role="search"
      className="relative hidden w-full max-w-xs md:block"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(`/rooms${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      }}
    >
      <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Rechercher une salle (code, nom, bâtiment)…"
        aria-label="Rechercher une salle"
        className="h-8 w-full rounded-md border border-line bg-subtle ps-8 pe-3 text-[13px] placeholder:text-faint focus:border-brand-500 focus:bg-surface focus:outline-none focus:ring-3 focus:ring-brand-100"
      />
    </form>
  );
}

function UserMenu() {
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
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center rounded-full p-0.5 hover:ring-2 hover:ring-line"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Menu utilisateur"
      >
        <Avatar firstName={user.firstName} lastName={user.lastName} />
      </button>
      {open && (
        <div role="menu" className="absolute end-0 top-10 z-40 w-64 animate-fade-in rounded-lg border border-line bg-surface py-1 shadow-md">
          <div className="border-b border-line px-3 py-2.5">
            <p className="text-sm font-medium text-ink">
              {user.firstName} {user.lastName}
            </p>
            <p className="truncate text-xs text-muted">{user.email}</p>
            <p className="mt-1 text-xs text-brand-700">{m.roles[user.role]}</p>
          </div>
          <button
            role="menuitem"
            onClick={async () => {
              await logout();
              router.replace('/login');
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm text-ink-2 hover:bg-subtle"
          >
            <LogOut className="size-4" /> {m.common.logout}
          </button>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const unread = useUnreadCount().data?.unread ?? 0;

  useEffect(() => setMobileOpen(false), [pathname]);

  return (
    <div className="flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-e border-line bg-surface lg:flex">
        <div className="flex h-14 items-center border-b border-line px-3">
          <BrandMark />
        </div>
        <SidebarNav />
        <UserCard />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-ink/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 start-0 flex w-72 max-w-[85%] animate-slide-in flex-col bg-surface shadow-lg">
            <div className="flex h-14 items-center justify-between border-b border-line px-3">
              <BrandMark />
              <button onClick={() => setMobileOpen(false)} className="rounded-md p-1.5 text-muted hover:bg-subtle" aria-label="Fermer le menu">
                <X className="size-4" />
              </button>
            </div>
            <SidebarNav onNavigate={() => setMobileOpen(false)} />
            <UserCard />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur sm:px-6">
          <button
            onClick={() => setMobileOpen(true)}
            className="-ms-1 rounded-md p-1.5 text-ink-2 hover:bg-subtle lg:hidden"
            aria-label="Ouvrir le menu"
          >
            <Menu className="size-5" />
          </button>
          <span className="text-sm font-semibold lg:hidden">R13</span>
          <QuickSearch />
          <div className="ms-auto flex items-center gap-3">
            <LiveIndicator />
            <Link
              href="/notifications"
              className="relative rounded-md p-1.5 text-ink-2 hover:bg-subtle"
              aria-label={`Notifications${unread ? ` (${unread} non lues)` : ''}`}
            >
              <Bell className="size-[18px]" />
              {unread > 0 && (
                <span className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger-600 px-1 text-[10px] font-semibold text-white tabular">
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
