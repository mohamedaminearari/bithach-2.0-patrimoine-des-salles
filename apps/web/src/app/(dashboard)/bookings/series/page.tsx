'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CalendarRange, Plus, ScanLine } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useSeriesList } from '@/features/series/api';
import { useCurrentUser } from '@/providers/auth-provider';
import { SummaryBar, slotLabel } from '@/components/series/series-ui';
import { Badge, BookingTypeTag } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/input';
import { Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { formatDate } from '@/lib/utils';

export default function SeriesListPage() {
  const user = useCurrentUser();
  const manager = can.manageBookings(user);
  const [scope, setScope] = useState<'mine' | 'manage'>('mine');
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const list = useSeriesList(scope, includeCancelled);

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Mes réservations', href: '/bookings' }, { label: 'Séries semestrielles' }]}
        title="Séries semestrielles"
        description="Réservations récurrentes sur un semestre : suivi des séances, validations, conflits et confirmations QR."
        actions={
          <>
            <ButtonLink href="/check-in" icon={<ScanLine className="size-4" />}>
              Contrôle de présence
            </ButtonLink>
            <ButtonLink href="/bookings/series/new" variant="primary" icon={<Plus className="size-4" />}>
              Nouvelle série
            </ButtonLink>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {manager ? (
          <Segmented
            ariaLabel="Périmètre"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'mine', label: 'Mes séries' },
              { value: 'manage', label: 'Séries de mon périmètre' },
            ]}
          />
        ) : (
          <span />
        )}
        <Checkbox checked={includeCancelled} onChange={setIncludeCancelled} label="Inclure les séries annulées" />
      </div>

      <Panel flush>
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <LoadingBlock />
        ) : !list.data?.length ? (
          <EmptyState
            icon={<CalendarRange className="size-5" />}
            title={scope === 'mine' ? 'Aucune série semestrielle' : 'Aucune série dans votre périmètre'}
            description="Créez une série pour réserver la même salle chaque semaine pendant un semestre."
            action={
              <ButtonLink href="/bookings/series/new" variant="primary" size="sm">
                Nouvelle série
              </ButtonLink>
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((s) => (
              <li key={s.id}>
                <Link href={`/bookings/series/${s.id}`} className="grid gap-3 px-4 py-3.5 hover:bg-subtle/60 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.2fr)] md:items-center">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 truncate font-medium text-ink">
                      {s.title}
                      {s.cancelledAt && <Badge>Annulée</Badge>}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      <BookingTypeTag type={s.bookingType} />
                      <span>
                        {s.room.code} · {s.room.buildingName.split(' — ')[0]}
                      </span>
                      {scope === 'manage' && (
                        <span>
                          · {s.requester.firstName} {s.requester.lastName}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="text-[13px] text-ink-2">
                    <p className="font-medium">{slotLabel(s.weekdays, s.startTime, s.endTime)}</p>
                    <p className="text-xs text-muted">
                      {formatDate(`${s.startsOn}T12:00`, 'd MMM')} → {formatDate(`${s.endsOn}T12:00`, 'd MMM yyyy')}
                    </p>
                  </div>
                  <div>
                    <SummaryBar summary={s.summary} />
                    {s.checkedIn > 0 && <p className="mt-0.5 text-[11px] text-muted">{s.checkedIn} présence(s) enregistrée(s)</p>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
