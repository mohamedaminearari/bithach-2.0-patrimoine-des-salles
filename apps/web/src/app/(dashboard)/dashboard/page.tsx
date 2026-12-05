'use client';

import Link from 'next/link';
import {
  CalendarDays,
  CalendarPlus,
  CircleCheck,
  ClipboardCheck,
  DoorOpen,
  Hourglass,
  Scale,
  Search,
  Wrench,
} from 'lucide-react';
import { useDashboard } from '@/hooks/use-admin';
import { useCurrentUser } from '@/providers/auth-provider';
import { can } from '@/features/auth/permissions';
import { BookingRow } from '@/components/bookings/booking-row';
import { ButtonLink } from '@/components/ui/button';
import { Stat } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { formatDate, formatRelative } from '@/lib/utils';
import { useI18n } from '@/providers/i18n-provider';

export default function DashboardPage() {
  const user = useCurrentUser();
  const { t, m } = useI18n();
  const { data, isLoading, error, refetch } = useDashboard();
  const manager = can.manageBookings(user);

  return (
    <>
      <PageHeader
        title={t({ fr: `Bonjour, ${user.firstName}`, en: `Hello, ${user.firstName}`, ar: `مرحبًا، ${user.firstName}` })}
        description={`${formatDate(new Date(), 'EEEE d MMMM yyyy')} · ${m.roles[user.role]}${user.departmentName ? ` — ${user.departmentName}` : ''}`}
        actions={
          <>
            <ButtonLink href="/rooms" icon={<Search className="size-4" />}>
              {t({ fr: 'Rechercher', en: 'Search', ar: 'بحث' })}
            </ButtonLink>
            <ButtonLink href="/maintenance/new" icon={<Wrench className="size-4" />}>
              {t({ fr: 'Signaler une panne', en: 'Report a fault', ar: 'الإبلاغ عن عطل' })}
            </ButtonLink>
            <ButtonLink href="/calendar" icon={<CalendarDays className="size-4" />} className="hidden sm:inline-flex">
              {t({ fr: 'Calendrier', en: 'Calendar', ar: 'التقويم' })}
            </ButtonLink>
            {can.book(user) && (
              <ButtonLink href="/bookings/new" variant="primary" icon={<CalendarPlus className="size-4" />}>
                {t({ fr: 'Réserver une salle', en: 'Book a room', ar: 'حجز قاعة' })}
              </ButtonLink>
            )}
          </>
        }
      />

      {error ? (
        <Panel>
          <ErrorState error={error} onRetry={() => refetch()} />
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {isLoading || !data ? (
              Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[104px]" />)
            ) : (
              <>
                <Stat
                  label={t({ fr: 'Salles', en: 'Rooms', ar: 'القاعات' })}
                  value={data.rooms.total}
                  hint={t({ fr: `${data.rooms.available} disponibles`, en: `${data.rooms.available} available`, ar: `${data.rooms.available} متاحة` })}
                  icon={<DoorOpen className="size-4" />}
                  href="/rooms"
                />
                <Stat
                  label={t({ fr: 'En maintenance', en: 'Under maintenance', ar: 'قيد الصيانة' })}
                  value={data.rooms.maintenance}
                  hint={
                    data.rooms.inactive
                      ? t({ fr: `${data.rooms.inactive} inactive(s)`, en: `${data.rooms.inactive} inactive`, ar: `${data.rooms.inactive} غير نشطة` })
                      : t({ fr: 'Salles indisponibles', en: 'Unavailable rooms', ar: 'قاعات غير متاحة' })
                  }
                  tone={data.rooms.maintenance ? 'warning' : 'neutral'}
                  icon={<Wrench className="size-4" />}
                  href="/rooms?status=maintenance"
                />
                <Stat
                  label={t({ fr: 'Réservations du jour', en: 'Bookings today', ar: 'حجوزات اليوم' })}
                  value={data.bookings.today}
                  hint={t({ fr: 'Confirmées, tous bâtiments', en: 'Confirmed, all buildings', ar: 'مؤكدة، في كل المباني' })}
                  icon={<CircleCheck className="size-4" />}
                  tone="success"
                  href="/calendar"
                />
                <Stat
                  label={t({ fr: 'Demandes en attente', en: 'Pending requests', ar: 'طلبات قيد الانتظار' })}
                  value={data.bookings.pendingRequests}
                  hint={data.scoped ? t({ fr: 'Dans votre périmètre', en: 'Within your scope', ar: 'ضمن نطاقك' }) : t({ fr: 'Vos demandes', en: 'Your requests', ar: 'طلباتك' })}
                  tone={data.bookings.pendingRequests ? 'warning' : 'neutral'}
                  icon={<Hourglass className="size-4" />}
                  href={manager ? '/bookings/manage' : '/bookings'}
                />
                <Stat
                  label={t({ fr: 'Arbitrages en attente', en: 'Pending arbitrations', ar: 'تحكيمات قيد الانتظار' })}
                  value={data.bookings.pendingArbitrations}
                  hint={data.scoped ? t({ fr: 'Conflits de priorité', en: 'Priority conflicts', ar: 'تعارضات الأولوية' }) : t({ fr: 'Vos demandes concernées', en: 'Your affected requests', ar: 'طلباتك المعنية' })}
                  tone={data.bookings.pendingArbitrations ? 'warning' : 'neutral'}
                  icon={<Scale className="size-4" />}
                  href={can.arbitrate(user) ? '/bookings/arbitration' : '/bookings'}
                />
                <Stat
                  label={t({ fr: 'Tickets ouverts', en: 'Open tickets', ar: 'تذاكر مفتوحة' })}
                  value={data.maintenance.open}
                  hint={
                    data.maintenance.critical
                      ? t({ fr: `dont ${data.maintenance.critical} critique(s)`, en: `including ${data.maintenance.critical} critical`, ar: `منها ${data.maintenance.critical} حرجة` })
                      : data.scoped
                        ? t({ fr: 'Dans votre périmètre', en: 'Within your scope', ar: 'ضمن نطاقك' })
                        : t({ fr: 'Vos signalements', en: 'Your reports', ar: 'إبلاغاتك' })
                  }
                  tone={data.maintenance.critical ? 'danger' : 'neutral'}
                  icon={<ClipboardCheck className="size-4" />}
                  href="/maintenance"
                />
              </>
            )}
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <div className="flex flex-col gap-6 xl:col-span-2">
              <Panel
                title={t({ fr: 'Mes prochaines réservations', en: 'My upcoming bookings', ar: 'حجوزاتي القادمة' })}
                actions={<Link href="/bookings" className="text-xs font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">{m.common.seeAll}</Link>}
                flush
              >
                {isLoading ? (
                  <div className="space-y-2 p-4">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
                ) : data?.myUpcomingBookings.length ? (
                  <div className="divide-y divide-line">{data.myUpcomingBookings.map((b) => <BookingRow key={b.id} booking={b} />)}</div>
                ) : (
                  <EmptyState
                    title={t({ fr: 'Aucune réservation à venir', en: 'No upcoming bookings', ar: 'لا حجوزات قادمة' })}
                    description={
                      can.book(user)
                        ? t({
                            fr: 'Trouvez une salle adaptée à votre effectif et à vos besoins en équipement.',
                            en: 'Find a room that fits your group size and equipment needs.',
                            ar: 'ابحث عن قاعة تناسب عددكم واحتياجاتكم من التجهيزات.',
                          })
                        : t({
                            fr: 'Consultez l’annuaire et le calendrier d’occupation des salles.',
                            en: 'Browse the directory and the room occupancy calendar.',
                            ar: 'تصفّح دليل القاعات وتقويم الإشغال.',
                          })
                    }
                    action={
                      can.book(user) ? (
                        <ButtonLink href="/bookings/new" variant="primary" size="sm">
                          {t({ fr: 'Réserver une salle', en: 'Book a room', ar: 'حجز قاعة' })}
                        </ButtonLink>
                      ) : undefined
                    }
                  />
                )}
              </Panel>

              {data?.scoped && (
                <Panel
                  title={t({ fr: 'Aujourd’hui dans votre périmètre', en: 'Today within your scope', ar: 'اليوم ضمن نطاقك' })}
                  description={t({ fr: 'Réservations confirmées restantes', en: 'Remaining confirmed bookings', ar: 'الحجوزات المؤكدة المتبقية' })}
                  flush
                >
                  {data.todayBookings.length ? (
                    <div className="divide-y divide-line">{data.todayBookings.map((b) => <BookingRow key={b.id} booking={b} showRequester />)}</div>
                  ) : (
                    <EmptyState title={t({ fr: 'Plus aucune réservation aujourd’hui', en: 'No more bookings today', ar: 'لا حجوزات أخرى اليوم' })} />
                  )}
                </Panel>
              )}
            </div>

            <Panel title={t({ fr: 'Activité récente', en: 'Recent activity', ar: 'النشاط الأخير' })} flush className="self-start">
              {isLoading ? (
                <div className="space-y-2 p-4">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10" />)}</div>
              ) : data?.recentActivity.length ? (
                <ol className="divide-y divide-line">
                  {data.recentActivity.map((a) => (
                    <li key={a.id}>
                      <Link
                        href={a.entityType === 'booking' ? `/bookings/${a.entityId}` : `/maintenance/${a.entityId}`}
                        className="flex gap-3 px-4 py-2.5 hover:bg-subtle/60"
                      >
                        <span
                          className={`mt-1.5 size-1.5 shrink-0 rounded-full ${a.entityType === 'booking' ? 'bg-brand-500' : 'bg-warning-500'}`}
                          aria-hidden
                        />
                        <div className="min-w-0">
                          <p className="line-clamp-2 text-[13px] text-ink">{activityLabel(a.action, t)} — {a.summary}</p>
                          <p className="mt-0.5 text-[11px] text-muted">
                            {a.actorName ?? t({ fr: 'Système', en: 'System', ar: 'النظام' })} · {formatRelative(a.createdAt)}
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ol>
              ) : (
                <EmptyState title={t({ fr: 'Pas encore d’activité', en: 'No activity yet', ar: 'لا نشاط بعد' })} />
              )}
            </Panel>
          </div>
        </>
      )}
    </>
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
