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
import { m } from '@/lib/i18n';

export default function DashboardPage() {
  const user = useCurrentUser();
  const { data, isLoading, error, refetch } = useDashboard();
  const manager = can.manageBookings(user);

  return (
    <>
      <PageHeader
        title={`Bonjour, ${user.firstName}`}
        description={`${formatDate(new Date(), 'EEEE d MMMM yyyy')} · ${m.roles[user.role]}${user.departmentName ? ` — ${user.departmentName}` : ''}`}
        actions={
          <>
            <ButtonLink href="/rooms" icon={<Search className="size-4" />}>
              Rechercher
            </ButtonLink>
            <ButtonLink href="/maintenance/new" icon={<Wrench className="size-4" />}>
              Signaler une panne
            </ButtonLink>
            <ButtonLink href="/calendar" icon={<CalendarDays className="size-4" />} className="hidden sm:inline-flex">
              Calendrier
            </ButtonLink>
            {can.book(user) && (
              <ButtonLink href="/bookings/new" variant="primary" icon={<CalendarPlus className="size-4" />}>
                Réserver une salle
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
                <Stat label="Salles" value={data.rooms.total} hint={`${data.rooms.available} disponibles`} icon={<DoorOpen className="size-4" />} href="/rooms" />
                <Stat
                  label="En maintenance"
                  value={data.rooms.maintenance}
                  hint={data.rooms.inactive ? `${data.rooms.inactive} inactive(s)` : 'Salles indisponibles'}
                  tone={data.rooms.maintenance ? 'orange' : 'neutral'}
                  icon={<Wrench className="size-4" />}
                  href="/rooms?status=maintenance"
                />
                <Stat label="Réservations du jour" value={data.bookings.today} hint="Confirmées, tous bâtiments" icon={<CircleCheck className="size-4" />} tone="success" href="/calendar" />
                <Stat
                  label="Demandes en attente"
                  value={data.bookings.pendingRequests}
                  hint={data.scoped ? 'Dans votre périmètre' : 'Vos demandes'}
                  tone={data.bookings.pendingRequests ? 'warning' : 'neutral'}
                  icon={<Hourglass className="size-4" />}
                  href={manager ? '/bookings/manage' : '/bookings'}
                />
                <Stat
                  label="Arbitrages en attente"
                  value={data.bookings.pendingArbitrations}
                  hint={data.scoped ? 'Conflits de priorité' : 'Vos demandes concernées'}
                  tone={data.bookings.pendingArbitrations ? 'violet' : 'neutral'}
                  icon={<Scale className="size-4" />}
                  href={can.arbitrate(user) ? '/bookings/arbitration' : '/bookings'}
                />
                <Stat
                  label="Tickets ouverts"
                  value={data.maintenance.open}
                  hint={data.maintenance.critical ? `dont ${data.maintenance.critical} critique(s)` : data.scoped ? 'Dans votre périmètre' : 'Vos signalements'}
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
                title="Mes prochaines réservations"
                actions={<Link href="/bookings" className="text-xs font-medium text-brand-600 hover:text-brand-700">{m.common.seeAll}</Link>}
                flush
              >
                {isLoading ? (
                  <div className="space-y-2 p-4">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
                ) : data?.myUpcomingBookings.length ? (
                  <div className="divide-y divide-line">{data.myUpcomingBookings.map((b) => <BookingRow key={b.id} booking={b} />)}</div>
                ) : (
                  <EmptyState
                    title="Aucune réservation à venir"
                    description={can.book(user) ? 'Trouvez une salle adaptée à votre effectif et à vos besoins en équipement.' : 'Consultez l’annuaire et le calendrier d’occupation des salles.'}
                    action={can.book(user) ? <ButtonLink href="/bookings/new" variant="primary" size="sm">Réserver une salle</ButtonLink> : undefined}
                  />
                )}
              </Panel>

              {data?.scoped && (
                <Panel title="Aujourd’hui dans votre périmètre" description="Réservations confirmées restantes" flush>
                  {data.todayBookings.length ? (
                    <div className="divide-y divide-line">{data.todayBookings.map((b) => <BookingRow key={b.id} booking={b} showRequester />)}</div>
                  ) : (
                    <EmptyState title="Plus aucune réservation aujourd’hui" />
                  )}
                </Panel>
              )}
            </div>

            <Panel title="Activité récente" flush className="self-start">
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
                          className={`mt-1.5 size-1.5 shrink-0 rounded-full ${a.entityType === 'booking' ? 'bg-brand-500' : 'bg-orange-600'}`}
                          aria-hidden
                        />
                        <div className="min-w-0">
                          <p className="line-clamp-2 text-[13px] text-ink">{activityLabel(a.action)} — {a.summary}</p>
                          <p className="mt-0.5 text-[11px] text-muted">
                            {a.actorName ?? 'Système'} · {formatRelative(a.createdAt)}
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ol>
              ) : (
                <EmptyState title="Pas encore d’activité" />
              )}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}

function activityLabel(action: string): string {
  const [kind, value] = action.split('.');
  if (kind === 'booking') {
    return (
      { requested: 'Demande', confirmed: 'Confirmation', refused: 'Refus', cancelled: 'Annulation', pending_arbitration: 'Arbitrage' } as Record<string, string>
    )[value] ?? 'Réservation';
  }
  return (
    { status_change: 'Maintenance', progress: 'Avancement', comment: 'Commentaire', assignment: 'Assignation', quote: 'Devis', attachment: 'Pièce jointe', provider: 'Prestataire' } as Record<string, string>
  )[value] ?? 'Maintenance';
}
