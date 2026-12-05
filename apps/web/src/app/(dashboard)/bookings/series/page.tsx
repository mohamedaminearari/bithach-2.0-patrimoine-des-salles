'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CalendarRange, Plus, ScanLine } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useSeriesList } from '@/features/series/api';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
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
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const manager = can.manageBookings(user);
  const [scope, setScope] = useState<'mine' | 'manage'>('mine');
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const list = useSeriesList(scope, includeCancelled);

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Mes réservations', en: 'My bookings', ar: 'حجوزاتي' }), href: '/bookings' },
          { label: t({ fr: 'Séries semestrielles', en: 'Semester series', ar: 'السلاسل الفصلية' }) },
        ]}
        title={t({ fr: 'Séries semestrielles', en: 'Semester series', ar: 'السلاسل الفصلية' })}
        description={t({
          fr: 'Réservations récurrentes sur un semestre : suivi des séances, validations, conflits et confirmations QR.',
          en: 'Recurring bookings over a semester: session tracking, approvals, conflicts and QR confirmations.',
          ar: 'حجوزات متكررة على مدى فصل دراسي: متابعة الحصص والموافقات والتعارضات وتأكيدات رمز QR.',
        })}
        actions={
          <>
            <ButtonLink href="/check-in" icon={<ScanLine className="size-4" />}>
              {t({ fr: 'Contrôle de présence', en: 'Attendance check', ar: 'مراقبة الحضور' })}
            </ButtonLink>
            <ButtonLink href="/bookings/series/new" variant="primary" icon={<Plus className="size-4" />}>
              {t({ fr: 'Nouvelle série', en: 'New series', ar: 'سلسلة جديدة' })}
            </ButtonLink>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {manager ? (
          <Segmented
            ariaLabel={t({ fr: 'Périmètre', en: 'Scope', ar: 'النطاق' })}
            value={scope}
            onChange={setScope}
            options={[
              { value: 'mine', label: t({ fr: 'Mes séries', en: 'My series', ar: 'سلاسلي' }) },
              { value: 'manage', label: t({ fr: 'Séries de mon périmètre', en: 'Series in my scope', ar: 'سلاسل نطاقي' }) },
            ]}
          />
        ) : (
          <span />
        )}
        <Checkbox checked={includeCancelled} onChange={setIncludeCancelled} label={t({ fr: 'Inclure les séries annulées', en: 'Include cancelled series', ar: 'تضمين السلاسل الملغاة' })} />
      </div>

      <Panel flush>
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <LoadingBlock />
        ) : !list.data?.length ? (
          <EmptyState
            icon={<CalendarRange className="size-5" />}
            title={
              scope === 'mine'
                ? t({ fr: 'Aucune série semestrielle', en: 'No semester series', ar: 'لا توجد سلاسل فصلية' })
                : t({ fr: 'Aucune série dans votre périmètre', en: 'No series in your scope', ar: 'لا توجد سلاسل ضمن نطاقك' })
            }
            description={t({
              fr: 'Créez une série pour réserver la même salle chaque semaine pendant un semestre.',
              en: 'Create a series to book the same room every week for a semester.',
              ar: 'أنشئ سلسلة لحجز القاعة نفسها كل أسبوع طوال فصل دراسي.',
            })}
            action={
              <ButtonLink href="/bookings/series/new" variant="primary" size="sm">
                {t({ fr: 'Nouvelle série', en: 'New series', ar: 'سلسلة جديدة' })}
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
                      {s.cancelledAt && <Badge>{t({ fr: 'Annulée', en: 'Cancelled', ar: 'ملغاة' })}</Badge>}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      <BookingTypeTag type={s.bookingType} />
                      <span>
                        <span dir="ltr">{s.room.code}</span> · {s.room.buildingName.split(' — ')[0]}
                      </span>
                      {scope === 'manage' && (
                        <span>
                          · {s.requester.firstName} {s.requester.lastName}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="text-[13px] text-ink-2">
                    <p className="font-medium" dir="ltr">{slotLabel(m, s.weekdays, s.startTime, s.endTime)}</p>
                    <p className="text-xs text-muted">
                      {formatDate(`${s.startsOn}T12:00`, 'd MMM')}{' '}
                      <span className="inline-block rtl:rotate-180" aria-hidden>
                        →
                      </span>{' '}
                      <span dir="ltr">{formatDate(`${s.endsOn}T12:00`, 'd MMM yyyy')}</span>
                    </p>
                  </div>
                  <div>
                    <SummaryBar summary={s.summary} />
                    {s.checkedIn > 0 && (
                      <p className="mt-0.5 text-[11px] text-muted">
                        {t({ fr: '{count} présence(s) enregistrée(s)', en: '{count} attendance(s) recorded', ar: '{count} حضور مسجّل' }, { count: s.checkedIn })}
                      </p>
                    )}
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
