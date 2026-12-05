'use client';

import { useMemo, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { useBookings, type BookingFilters } from '@/features/bookings/api';
import { BookingRow } from '@/components/bookings/booking-row';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { ButtonLink } from '@/components/ui/button';
import { Pagination, Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';

type Tab = 'upcoming' | 'pending' | 'history';

export default function MyBookingsPage() {
  const { t } = useI18n();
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

  const bookLabel = t({ fr: 'Réserver une salle', en: 'Book a room', ar: 'حجز قاعة' });

  return (
    <>
      <PageHeader
        title={t({ fr: 'Mes réservations', en: 'My bookings', ar: 'حجوزاتي' })}
        description={t({
          fr: 'Suivez vos demandes, leur statut et votre historique d’occupation.',
          en: 'Track your requests, their status and your occupancy history.',
          ar: 'تابع طلباتك وحالتها وسجلّ إشغال القاعات الخاص بك.',
        })}
        actions={
          can.book(user) ? (
            <ButtonLink href="/bookings/new" variant="primary" icon={<CalendarPlus className="size-4" />}>
              {bookLabel}
            </ButtonLink>
          ) : undefined
        }
      />
      <div className="mb-4">
        <Segmented
          value={tab}
          onChange={(value) => {
            setTab(value);
            setPage(1);
          }}
          ariaLabel={t({ fr: 'Filtrer mes réservations', en: 'Filter my bookings', ar: 'تصفية حجوزاتي' })}
          options={[
            { value: 'upcoming', label: t({ fr: 'À venir', en: 'Upcoming', ar: 'القادمة' }) },
            { value: 'pending', label: t({ fr: 'En attente', en: 'Pending', ar: 'قيد الانتظار' }), count: pending.data?.meta.total },
            { value: 'history', label: t({ fr: 'Historique', en: 'History', ar: 'السجل' }) },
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
            title={
              tab === 'history'
                ? t({ fr: 'Aucune réservation passée', en: 'No past bookings', ar: 'لا توجد حجوزات سابقة' })
                : t({ fr: 'Aucune réservation', en: 'No bookings', ar: 'لا توجد حجوزات' })
            }
            action={tab !== 'history' && can.book(user) && <ButtonLink href="/bookings/new" size="sm" variant="primary">{bookLabel}</ButtonLink>}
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
