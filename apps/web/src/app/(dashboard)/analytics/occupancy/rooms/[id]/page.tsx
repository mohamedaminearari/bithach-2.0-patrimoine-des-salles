'use client';

import { Suspense, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { format } from 'date-fns';
import { CircleCheck } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useRoomMonthlyOccupancy } from '@/features/analytics/api';
import { ColumnChart, hours, percent } from '@/components/charts/charts';
import { RequireRole } from '@/components/layout/require-role';
import { Badge, BookingTypeTag } from '@/components/ui/badge';
import { Field, Input } from '@/components/ui/input';
import { Stat } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { m } from '@/lib/i18n';
import { formatDate, formatTime } from '@/lib/utils';

function RoomOccupancy() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const [month, setMonth] = useState(params.get('month') ?? format(new Date(), 'yyyy-MM'));
  const q = useRoomMonthlyOccupancy(id, month);
  const d = q.data;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Analyse mensuelle', href: `/analytics/occupancy` }, { label: d?.room.roomCode ?? 'Salle' }]}
        title={d ? `${d.room.roomCode} — ${d.room.roomName}` : 'Occupation de la salle'}
        meta={d && <span className="text-xs text-muted">{d.room.buildingName} · {m.roomType[d.room.roomType]} · {d.room.capacity} places</span>}
        actions={
          <Field label="Mois" className="w-44">
            {(p) => <Input {...p} type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />}
          </Field>
        }
      />
      {q.error ? (
        <Panel>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Panel>
      ) : q.isLoading || !d ? (
        <LoadingBlock />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Taux d’occupation" value={percent(d.room.occupancyRate, 1)} hint={d.room.underutilized ? 'Sous-utilisée' : undefined} tone={d.room.underutilized ? 'warning' : 'neutral'} />
            <Stat label="Heures réservées" value={hours(d.room.bookedHours)} hint={`sur ${hours(d.room.availableHours)} disponibles`} />
            <Stat label="Maintenance" value={hours(d.room.blockedHours)} hint="Heures bloquées" tone={d.room.blockedHours ? 'orange' : 'neutral'} />
            <Stat
              label="Usage constaté"
              value={percent(d.room.checkinRate)}
              hint={d.room.pastConfirmedBookings ? `${d.room.checkedInBookings} / ${d.room.pastConfirmedBookings} présence(s)` : 'Aucune séance passée'}
            />
          </div>
          <div className="grid gap-6 xl:grid-cols-2">
            <Panel title="Heures réservées par jour">
              <ColumnChart
                ariaLabel="Heures réservées par jour"
                data={d.byDay.map((x) => ({
                  key: x.date,
                  label: String(Number(x.date.slice(8))),
                  value: x.bookedHours,
                  muted: !x.open,
                  tooltip: (
                    <>
                      <div className="font-semibold">{formatDate(`${x.date}T12:00`, 'EEEE d MMMM')}</div>
                      <div><span className="font-medium tabular">{hours(x.bookedHours)}</span> <span className="text-muted">réservées</span></div>
                      {x.blockedHours > 0 && <div><span className="font-medium tabular">{hours(x.blockedHours)}</span> <span className="text-muted">bloquées</span></div>}
                    </>
                  ),
                }))}
                max={d.byHour.length}
                format={(v) => `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h`}
                labelEvery={2}
              />
            </Panel>
            <Panel title="Occupation par heure">
              <ColumnChart
                ariaLabel="Taux d’occupation par heure"
                data={d.byHour.map((h) => ({
                  key: String(h.hour),
                  label: `${h.hour} h`,
                  value: h.occupancyRate,
                  tooltip: (
                    <>
                      <div className="font-semibold">{h.hour} h – {h.hour + 1} h</div>
                      <div><span className="font-medium tabular">{percent(h.occupancyRate, 1)}</span> <span className="text-muted">d’occupation</span></div>
                    </>
                  ),
                }))}
                max={1}
                format={(v) => percent(v)}
              />
            </Panel>
          </div>
          <Panel title={`Réservations confirmées (${d.bookings.length})`} flush>
            {d.bookings.length ? (
              <ul className="divide-y divide-line">
                {d.bookings.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="w-36 font-medium text-ink">{formatDate(b.startsAt, 'EEE d MMM')}</span>
                    <span className="w-24 text-ink-2 tabular">
                      {formatTime(b.startsAt)}–{formatTime(b.endsAt)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ink-2">{b.title}</span>
                    <BookingTypeTag type={b.bookingType} />
                    {b.checkedIn ? (
                      <Badge tone="success">
                        <CircleCheck className="size-3" /> Présence
                      </Badge>
                    ) : new Date(b.endsAt).getTime() < Date.now() ? (
                      <Badge>Sans présence</Badge>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Aucune réservation confirmée ce mois-ci" />
            )}
          </Panel>
        </div>
      )}
    </>
  );
}

export default function RoomOccupancyPage() {
  return (
    <RequireRole allow={can.viewOccupancyAnalytics}>
      <Suspense fallback={<LoadingBlock />}>
        <RoomOccupancy />
      </Suspense>
    </RequireRole>
  );
}
