'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowRight,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  ClipboardCheck,
  Hourglass,
  Scale,
  Search,
  Sparkles,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { useDashboard } from '@/hooks/use-admin';
import { useCurrentUser } from '@/providers/auth-provider';
import { can } from '@/features/auth/permissions';
import { BookingRow } from '@/components/bookings/booking-row';
import { ButtonLink } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { cn, formatDate, formatRelative } from '@/lib/utils';
import { useI18n } from '@/providers/i18n-provider';

export default function DashboardPage() {
  const user = useCurrentUser();
  const { t, m } = useI18n();
  const { data, isLoading, error, refetch } = useDashboard();
  const manager = can.manageBookings(user);

  // Most important actions first: what the user came to do.
  const actions: QuickAction[] = [
    ...(can.book(user)
      ? [{ href: '/bookings/new', label: t({ fr: 'Réserver une salle', en: 'Book a room', ar: 'حجز قاعة' }), hint: t({ fr: 'En 3 étapes', en: 'In 3 steps', ar: 'في 3 خطوات' }), icon: CalendarPlus, tone: 'blue' as const }]
      : []),
    { href: '/rooms', label: t({ fr: 'Trouver une salle', en: 'Find a room', ar: 'البحث عن قاعة' }), hint: t({ fr: 'Libres maintenant', en: 'Free right now', ar: 'المتاحة الآن' }), icon: Search, tone: 'teal' },
    { href: '/calendar', label: t({ fr: 'Calendrier', en: 'Calendar', ar: 'التقويم' }), hint: t({ fr: 'Qui occupe quoi', en: 'Who uses what', ar: 'من يشغل ماذا' }), icon: CalendarDays, tone: 'violet' },
    { href: '/maintenance/new', label: t({ fr: 'Signaler une panne', en: 'Report a fault', ar: 'الإبلاغ عن عطل' }), hint: t({ fr: 'Suivi en direct', en: 'Tracked live', ar: 'متابعة مباشرة' }), icon: Wrench, tone: 'amber' },
  ];

  // What is waiting for the user, most urgent first.
  const todo = data
    ? [
        data.maintenance.critical > 0
          ? { href: '/maintenance', count: data.maintenance.critical, label: t({ fr: 'Pannes critiques', en: 'Critical faults', ar: 'أعطال حرجة' }), icon: TriangleAlert, tone: 'rose' as const }
          : null,
        manager && data.bookings.pendingRequests > 0
          ? { href: '/bookings/manage', count: data.bookings.pendingRequests, label: t({ fr: 'Demandes à traiter', en: 'Requests to review', ar: 'طلبات للمعالجة' }), icon: Hourglass, tone: 'amber' as const }
          : null,
        can.arbitrate(user) && data.bookings.pendingArbitrations > 0
          ? { href: '/bookings/arbitration', count: data.bookings.pendingArbitrations, label: t({ fr: 'Arbitrages', en: 'Arbitrations', ar: 'التحكيمات' }), icon: Scale, tone: 'violet' as const }
          : null,
      ].filter((x): x is NonNullable<typeof x> => x !== null)
    : [];

  const hour = new Date().getHours();
  const greeting =
    hour < 12
      ? t({ fr: 'Bonjour', en: 'Good morning', ar: 'صباح الخير' })
      : hour < 18
        ? t({ fr: 'Bon après-midi', en: 'Good afternoon', ar: 'مساء الخير' })
        : t({ fr: 'Bonsoir', en: 'Good evening', ar: 'مساء الخير' });

  return (
    <div className="flex flex-col gap-6">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl bg-[#0b1b4d] px-6 py-7 text-white shadow-xl shadow-brand-900/20 sm:px-10 sm:py-9">
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="absolute -start-24 -top-32 size-[420px] rounded-full bg-brand-500/60 blur-[100px]" />
          <div className="absolute -bottom-40 end-0 size-[420px] rounded-full bg-indigo-500/50 blur-[110px]" />
          <div className="absolute end-1/3 top-0 size-64 rounded-full bg-cyan-400/25 blur-[90px]" />
          <div
            className="absolute inset-0 opacity-[0.07]"
            style={{
              backgroundImage: 'linear-gradient(white 1px, transparent 1px), linear-gradient(90deg, white 1px, transparent 1px)',
              backgroundSize: '36px 36px',
              maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
            }}
          />
        </div>

        <div className="relative grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/85 ring-1 ring-white/15 backdrop-blur">
              <Sparkles className="size-3.5" />
              <span className="capitalize">{formatDate(new Date(), 'EEEE d MMMM')}</span>
            </span>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">
              {greeting},{' '}
              <span className="bg-gradient-to-r from-sky-300 via-blue-200 to-indigo-200 bg-clip-text text-transparent">{user.firstName}</span>
            </h1>
            <p className="mt-2 text-sm text-white/65">{m.roles[user.role]}</p>
            <HeroSearch />
          </div>

          <AvailabilityCard
            loading={isLoading || !data}
            available={data?.rooms.available ?? 0}
            total={data?.rooms.total ?? 0}
            today={data?.bookings.today ?? 0}
          />
        </div>
      </section>

      {/* Waiting for you */}
      {todo.length > 0 && (
        <section aria-label={t({ fr: 'À traiter', en: 'To do', ar: 'للمعالجة' })} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {todo.map((item) => (
            <TodoCard key={item.href} {...item} />
          ))}
        </section>
      )}

      {/* Quick actions */}
      <section aria-label={m.nav.quickActions}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {actions.map((a) => (
            <QuickActionCard key={a.href} action={a} />
          ))}
        </div>
      </section>

      {error ? (
        <Card>
          <ErrorState error={error} onRetry={() => refetch()} />
        </Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-3">
          <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
            {/* KPIs */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {isLoading || !data ? (
                Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[92px] rounded-2xl" />)
              ) : (
                <>
                  <Kpi href="/calendar" icon={CalendarCheck} tone="blue" value={data.bookings.today} label={t({ fr: 'Aujourd’hui', en: 'Today', ar: 'اليوم' })} />
                  <Kpi
                    href={manager ? '/bookings/manage' : '/bookings'}
                    icon={Hourglass}
                    tone="amber"
                    value={data.bookings.pendingRequests}
                    label={t({ fr: 'En attente', en: 'Pending', ar: 'قيد الانتظار' })}
                  />
                  <Kpi
                    href={can.arbitrate(user) ? '/bookings/arbitration' : '/bookings'}
                    icon={Scale}
                    tone="violet"
                    value={data.bookings.pendingArbitrations}
                    label={t({ fr: 'Arbitrages', en: 'Arbitrations', ar: 'التحكيمات' })}
                  />
                  <Kpi
                    href="/maintenance"
                    icon={ClipboardCheck}
                    tone={data.maintenance.critical ? 'rose' : 'teal'}
                    value={data.maintenance.open}
                    label={t({ fr: 'Tickets ouverts', en: 'Open tickets', ar: 'تذاكر مفتوحة' })}
                  />
                </>
              )}
            </div>

            <Card
              title={t({ fr: 'Mes prochaines réservations', en: 'My next bookings', ar: 'حجوزاتي القادمة' })}
              action={
                <Link href="/bookings" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700">
                  {m.common.seeAll} <ArrowRight className="size-3.5 rtl:-scale-x-100" />
                </Link>
              }
            >
              {isLoading ? (
                <div className="space-y-2 p-4">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
              ) : data?.myUpcomingBookings.length ? (
                <div className="divide-y divide-line">{data.myUpcomingBookings.map((b) => <BookingRow key={b.id} booking={b} />)}</div>
              ) : (
                <EmptyState
                  title={t({ fr: 'Aucune réservation à venir', en: 'No upcoming bookings', ar: 'لا حجوزات قادمة' })}
                  action={
                    can.book(user) ? (
                      <ButtonLink href="/bookings/new" variant="primary" size="sm">
                        {t({ fr: 'Réserver une salle', en: 'Book a room', ar: 'حجز قاعة' })}
                      </ButtonLink>
                    ) : undefined
                  }
                />
              )}
            </Card>

            {data?.scoped && (
              <Card title={t({ fr: 'Aujourd’hui', en: 'Today', ar: 'اليوم' })}>
                {data.todayBookings.length ? (
                  <div className="divide-y divide-line">{data.todayBookings.map((b) => <BookingRow key={b.id} booking={b} showRequester />)}</div>
                ) : (
                  <EmptyState title={t({ fr: 'Plus aucune réservation aujourd’hui', en: 'No more bookings today', ar: 'لا حجوزات أخرى اليوم' })} />
                )}
              </Card>
            )}
          </div>

          <Card title={t({ fr: 'Activité récente', en: 'Recent activity', ar: 'النشاط الأخير' })} className="min-w-0 self-start">
            {isLoading ? (
              <div className="space-y-2 p-4">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div>
            ) : data?.recentActivity.length ? (
              <ol className="relative px-4 py-3">
                <span className="absolute inset-y-5 start-[27px] w-px bg-line" aria-hidden />
                {data.recentActivity.map((a) => {
                  const booking = a.entityType === 'booking';
                  const Icon = booking ? CalendarCheck : Wrench;
                  return (
                    <li key={a.id}>
                      <Link
                        href={booking ? `/bookings/${a.entityId}` : `/maintenance/${a.entityId}`}
                        className="relative flex gap-3 rounded-xl px-1 py-2 transition-colors hover:bg-subtle"
                      >
                        <span
                          className={cn(
                            'relative flex size-7 shrink-0 items-center justify-center rounded-full ring-4 ring-surface',
                            booking ? 'bg-brand-100 text-brand-700' : 'bg-amber-100 text-amber-700',
                          )}
                        >
                          <Icon className="size-3.5" />
                        </span>
                        <div className="min-w-0">
                          <p className="line-clamp-2 text-[13px] text-ink">
                            <span className="font-semibold">{activityLabel(a.action, t)}</span> · {a.summary}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted">
                            {a.actorName ?? t({ fr: 'Système', en: 'System', ar: 'النظام' })} · {formatRelative(a.createdAt)}
                          </p>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <EmptyState title={t({ fr: 'Pas encore d’activité', en: 'No activity yet', ar: 'لا نشاط بعد' })} />
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------- */

function HeroSearch() {
  const { t } = useI18n();
  const router = useRouter();
  const [q, setQ] = useState('');
  return (
    <form
      role="search"
      className="mt-6 flex max-w-xl items-center gap-2 rounded-2xl bg-white p-1.5 shadow-lg shadow-black/10"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(`/rooms${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      }}
    >
      <Search className="ms-3 size-5 shrink-0 text-faint" aria-hidden />
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t({ fr: 'Une salle, un amphi, un bâtiment…', en: 'A room, a hall, a building…', ar: 'قاعة، مدرج، مبنى…' })}
        aria-label={t({ fr: 'Rechercher une salle', en: 'Search a room', ar: 'البحث عن قاعة' })}
        className="h-10 min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-faint focus:outline-none"
      />
      <button
        type="submit"
        className="h-10 shrink-0 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-700"
      >
        {t({ fr: 'Rechercher', en: 'Search', ar: 'بحث' })}
      </button>
    </form>
  );
}

/** Glass card with a ring showing how many rooms are free right now. */
function AvailabilityCard({ loading, available, total, today }: { loading: boolean; available: number; total: number; today: number }) {
  const { t } = useI18n();
  const ratio = total ? available / total : 0;
  const r = 42;
  const c = 2 * Math.PI * r;
  return (
    <Link
      href="/rooms"
      className="flex items-center gap-5 rounded-2xl bg-white/10 p-5 ring-1 ring-white/15 backdrop-blur-md transition-colors hover:bg-white/15 lg:w-72"
    >
      <div className="relative size-24 shrink-0">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90">
          <circle cx="50" cy="50" r={r} fill="none" stroke="rgb(255 255 255 / 0.15)" strokeWidth="9" />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke="url(#ring)"
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={loading ? c : c * (1 - ratio)}
            className="transition-[stroke-dashoffset] duration-700 ease-out"
          />
          <defs>
            <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#67e8f9" />
              <stop offset="100%" stopColor="#a5b4fc" />
            </linearGradient>
          </defs>
        </svg>
        <span className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold tabular">{loading ? '–' : available}</span>
          <span className="text-[10px] text-white/60 tabular">/ {loading ? '–' : total}</span>
        </span>
      </div>
      <div>
        <p className="text-sm font-semibold">{t({ fr: 'Salles libres', en: 'Free rooms', ar: 'قاعات متاحة' })}</p>
        <p className="mt-1 text-xs text-white/65">
          {loading ? '…' : t({ fr: `${today} réservation(s) aujourd’hui`, en: `${today} booking(s) today`, ar: `${today} حجز اليوم` })}
        </p>
        <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-sky-200">
          {t({ fr: 'Voir les salles', en: 'See rooms', ar: 'عرض القاعات' })} <ArrowRight className="size-3.5 rtl:-scale-x-100" />
        </span>
      </div>
    </Link>
  );
}

type Tone = 'blue' | 'teal' | 'violet' | 'amber' | 'rose';

const TONES: Record<Tone, { icon: string; soft: string; text: string; glow: string }> = {
  blue: { icon: 'from-blue-500 to-indigo-600 shadow-blue-500/30', soft: 'bg-blue-50', text: 'text-blue-700', glow: 'group-hover:shadow-blue-500/15' },
  teal: { icon: 'from-teal-400 to-cyan-600 shadow-teal-500/30', soft: 'bg-teal-50', text: 'text-teal-700', glow: 'group-hover:shadow-teal-500/15' },
  violet: { icon: 'from-violet-500 to-fuchsia-600 shadow-violet-500/30', soft: 'bg-violet-50', text: 'text-violet-700', glow: 'group-hover:shadow-violet-500/15' },
  amber: { icon: 'from-amber-400 to-orange-500 shadow-orange-500/30', soft: 'bg-amber-50', text: 'text-amber-700', glow: 'group-hover:shadow-orange-500/15' },
  rose: { icon: 'from-rose-500 to-red-600 shadow-rose-500/30', soft: 'bg-rose-50', text: 'text-rose-700', glow: 'group-hover:shadow-rose-500/15' },
};

type QuickAction = { href: string; label: string; hint: string; icon: LucideIcon; tone: Tone };

function QuickActionCard({ action }: { action: QuickAction }) {
  const Icon = action.icon;
  const tone = TONES[action.tone];
  return (
    <Link
      href={action.href}
      className={cn(
        'group relative flex items-center gap-4 overflow-hidden rounded-2xl border border-line bg-surface p-4 shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-transparent hover:shadow-xl',
        tone.glow,
      )}
    >
      <span className={cn('pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100', tone.soft)} aria-hidden />
      <span className={cn('relative flex size-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-lg', tone.icon)}>
        <Icon className="size-[22px]" />
      </span>
      <span className="relative min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-tight text-ink">{action.label}</span>
        <span className="mt-0.5 block truncate text-xs text-muted">{action.hint}</span>
      </span>
      <ArrowRight className={cn('relative size-4 shrink-0 -translate-x-1 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100 rtl:-scale-x-100', tone.text)} />
    </Link>
  );
}

function TodoCard({ href, count, label, icon: Icon, tone }: { href: string; count: number; label: string; icon: LucideIcon; tone: Tone }) {
  const s = TONES[tone];
  return (
    <Link href={href} className={cn('group flex items-center gap-3 rounded-2xl p-3.5 ring-1 ring-inset ring-black/5 transition-all hover:shadow-md', s.soft)}>
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md', s.icon)}>
        <Icon className="size-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-2xl font-bold leading-none tabular', s.text)}>{count}</span>
        <span className="mt-1 block truncate text-xs font-medium text-ink-2">{label}</span>
      </span>
      <ArrowRight className={cn('size-4 shrink-0 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100', s.text)} />
    </Link>
  );
}

function Kpi({ href, icon: Icon, tone, value, label }: { href: string; icon: LucideIcon; tone: Tone; value: number; label: string }) {
  const s = TONES[tone];
  return (
    <Link href={href} className="group rounded-2xl border border-line bg-surface p-4 shadow-xs transition-all hover:-translate-y-0.5 hover:shadow-md">
      <span className={cn('flex size-8 items-center justify-center rounded-lg', s.soft, s.text)}>
        <Icon className="size-4" />
      </span>
      <span className="mt-3 block text-2xl font-bold tracking-tight text-ink tabular">{value}</span>
      <span className="block truncate text-xs font-medium text-muted">{label}</span>
    </Link>
  );
}

function Card({ title, action, className, children }: { title?: string; action?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn('overflow-hidden rounded-2xl border border-line bg-surface shadow-xs', className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

function activityLabel(action: string, t: ReturnType<typeof useI18n>['t']): string {
  const [kind, value] = action.split('.');
  const booking = {
    requested: { fr: 'Demande', en: 'Request', ar: 'طلب' },
    confirmed: { fr: 'Confirmation', en: 'Confirmation', ar: 'تأكيد' },
    refused: { fr: 'Refus', en: 'Refusal', ar: 'رفض' },
    cancelled: { fr: 'Annulation', en: 'Cancellation', ar: 'إلغاء' },
    pending_arbitration: { fr: 'Arbitrage', en: 'Arbitration', ar: 'تحكيم' },
  } as const;
  if (kind === 'booking') {
    const entry = booking[value as keyof typeof booking];
    return entry ? t(entry) : t({ fr: 'Réservation', en: 'Booking', ar: 'حجز' });
  }
  const maintenance = {
    status_change: { fr: 'Maintenance', en: 'Maintenance', ar: 'صيانة' },
    progress: { fr: 'Avancement', en: 'Progress', ar: 'تقدّم' },
    comment: { fr: 'Commentaire', en: 'Comment', ar: 'تعليق' },
    assignment: { fr: 'Assignation', en: 'Assignment', ar: 'إسناد' },
    quote: { fr: 'Devis', en: 'Quote', ar: 'عرض سعر' },
    attachment: { fr: 'Pièce jointe', en: 'Attachment', ar: 'مرفق' },
    provider: { fr: 'Prestataire', en: 'Provider', ar: 'مزوّد الخدمة' },
  } as const;
  const entry = maintenance[value as keyof typeof maintenance];
  return entry ? t(entry) : t({ fr: 'Maintenance', en: 'Maintenance', ar: 'صيانة' });
}

