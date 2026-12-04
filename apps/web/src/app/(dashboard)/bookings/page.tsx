'use client';

import { useMemo, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { useBookings, type BookingFilters } from '@/features/bookings/api';
import { BookingRow } from '@/components/bookings/booking-row';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { ButtonLink } from '@/components/ui/button';
import { Pagination, Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';

type Tab = 'upcoming' | 'pending' | 'history';

export default function MyBookingsPage() {
  const user = useCurrentUser();
  const [tab, setTab] = useState<Tab>('upcoming');
  const [page, setPage] = useState(1);
  const now = useMemo(() => new Date().toISOString(), []);

  const filters: BookingFilters =
    tab === 'upcoming'
      ? { from: now, status: ['confirmed', 'requested', 'pending_arbitration'], sort: 'startsAt', order: 'asc' }
      : tab === 'pending'
        ? { status: ['requested', 'pending_arbitration'], sort: 'startsAt', order: 'asc' }
        : { to: now, sort: 'startsAt', order: 'desc' };
  const list = useBookings({ ...filters, page, pageSize: 15 }, 'my');
  const pending = useBookings({ status: ['requested', 'pending_arbitration'], pageSize: 1 }, 'my');

  return (
    <>
      <PageHeader
        title="Mes réservations"
        description="Suivez vos demandes, leur statut et votre historique d’occupation."
        actions={
          can.book(user) ? (
            <ButtonLink href="/bookings/new" variant="primary" icon={<CalendarPlus className="size-4" />}>
              Réserver une salle
            </ButtonLink>
          ) : undefined
        }
      />
      <div className="mb-4">
        <Segmented
          value={tab}
          onChange={(t) => {
            setTab(t);
            setPage(1);
          }}
          ariaLabel="Filtrer mes réservations"
          options={[
            { value: 'upcoming', label: 'À venir' },
            { value: 'pending', label: 'En attente', count: pending.data?.meta.total },
            { value: 'history', label: 'Historique' },
          ]}
        />
      </div>
      <Panel flush>
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <LoadingBlock />
        ) : !list.data?.data.length ? (
          <EmptyState
            title={tab === 'history' ? 'Aucune réservation passée' : 'Aucune réservation'}
            action={tab !== 'history' && can.book(user) && <ButtonLink href="/bookings/new" size="sm" variant="primary">Réserver une salle</ButtonLink>}
          />
        ) : (
          <>
            <div className="divide-y divide-line">
              {list.data.data.map((b) => (
                <BookingRow key={b.id} booking={b} />
              ))}
            </div>
            <Pagination meta={list.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  );
}
