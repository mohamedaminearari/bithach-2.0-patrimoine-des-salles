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
import { useI18n } from '@/providers/i18n-provider';
import { formatDate, formatTime } from '@/lib/utils';

function RoomOccupancy() {
  const { m, t } = useI18n();
  const unitHour = t({ fr: 'h', en: 'h', ar: 'س' });
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const [month, setMonth] = useState(params.get('month') ?? format(new Date(), 'yyyy-MM'));
  const q = useRoomMonthlyOccupancy(id, month);
  const d = q.data;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Analyse mensuelle', en: 'Monthly analysis', ar: 'التحليل الشهري' }), href: `/analytics/occupancy` },
          { label: d?.room.roomCode ?? t({ fr: 'Salle', en: 'Room', ar: 'القاعة' }) },
        ]}
        title={d ? `${d.room.roomCode} — ${d.room.roomName}` : t({ fr: 'Occupation de la salle', en: 'Room occupancy', ar: 'إشغال القاعة' })}
        meta={
          d && (
            <span className="text-xs text-muted">
              {d.room.buildingName} · {m.roomType[d.room.roomType]} · {d.room.capacity} {m.common.seats}
            </span>
          )
        }
        actions={
          <Field label={t({ fr: 'Mois', en: 'Month', ar: 'الشهر' })} className="w-44">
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
            <Stat
              label={t({ fr: 'Taux d’occupation', en: 'Occupancy rate', ar: 'نسبة الإشغال' })}
              value={percent(d.room.occupancyRate, 1)}
              hint={d.room.underutilized ? t({ fr: 'Sous-utilisée', en: 'Under-used', ar: 'قليلة الاستخدام' }) : undefined}
              tone={d.room.underutilized ? 'warning' : 'neutral'}
            />
            <Stat
              label={t({ fr: 'Heures réservées', en: 'Booked hours', ar: 'الساعات المحجوزة' })}
              value={hours(d.room.bookedHours)}
              hint={t({
                fr: `sur ${hours(d.room.availableHours)} disponibles`,
                en: `out of ${hours(d.room.availableHours)} available`,
                ar: `من أصل ${hours(d.room.availableHours)} متاحة`,
              })}
            />
            <Stat
              label={t({ fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' })}
              value={hours(d.room.blockedHours)}
              hint={t({ fr: 'Heures bloquées', en: 'Blocked hours', ar: 'ساعات محجوبة' })}
              tone={d.room.blockedHours ? 'warning' : 'neutral'}
            />
            <Stat
              label={t({ fr: 'Usage constaté', en: 'Actual use', ar: 'الاستخدام الفعلي' })}
              value={percent(d.room.checkinRate)}
              hint={
                d.room.pastConfirmedBookings
                  ? t({
                      fr: `${d.room.checkedInBookings} / ${d.room.pastConfirmedBookings} présence(s)`,
                      en: `${d.room.checkedInBookings} / ${d.room.pastConfirmedBookings} attended`,
                      ar: `${d.room.checkedInBookings} / ${d.room.pastConfirmedBookings} حضور`,
                    })
                  : t({ fr: 'Aucune séance passée', en: 'No past session', ar: 'لا توجد حصص سابقة' })
              }
            />
          </div>
          <div className="grid gap-6 xl:grid-cols-2">
            <Panel title={t({ fr: 'Heures réservées par jour', en: 'Booked hours per day', ar: 'الساعات المحجوزة يوميًا' })}>
              <ColumnChart
                ariaLabel={t({ fr: 'Heures réservées par jour', en: 'Booked hours per day', ar: 'الساعات المحجوزة يوميًا' })}
                data={d.byDay.map((x) => ({
                  key: x.date,
                  label: String(Number(x.date.slice(8))),
                  value: x.bookedHours,
                  muted: !x.open,
                  tooltip: (
                    <>
                      <div className="font-semibold">{formatDate(`${x.date}T12:00`, 'EEEE d MMMM')}</div>
                      <div><span className="font-medium tabular">{hours(x.bookedHours)}</span> <span className="text-muted">{t({ fr: 'réservées', en: 'booked', ar: 'محجوزة' })}</span></div>
                      {x.blockedHours > 0 && <div><span className="font-medium tabular">{hours(x.blockedHours)}</span> <span className="text-muted">{t({ fr: 'bloquées', en: 'blocked', ar: 'محجوبة' })}</span></div>}
                    </>
                  ),
                }))}
                max={d.byHour.length}
                format={(v) => hours(v)}
                labelEvery={2}
              />
            </Panel>
            <Panel title={t({ fr: 'Occupation par heure', en: 'Occupancy by hour', ar: 'الإشغال حسب الساعة' })}>
              <ColumnChart
                ariaLabel={t({ fr: 'Taux d’occupation par heure', en: 'Occupancy rate by hour', ar: 'نسبة الإشغال حسب الساعة' })}
                data={d.byHour.map((h) => ({
                  key: String(h.hour),
                  label: `${h.hour} ${unitHour}`,
                  value: h.occupancyRate,
                  tooltip: (
                    <>
                      <div className="font-semibold">{h.hour} {unitHour} – {h.hour + 1} {unitHour}</div>
                      <div><span className="font-medium tabular">{percent(h.occupancyRate, 1)}</span> <span className="text-muted">{t({ fr: 'd’occupation', en: 'occupancy', ar: 'إشغال' })}</span></div>
                    </>
                  ),
                }))}
                max={1}
                format={(v) => percent(v)}
              />
            </Panel>
          </div>
          <Panel
            title={t({
              fr: `Réservations confirmées (${d.bookings.length})`,
              en: `Confirmed bookings (${d.bookings.length})`,
              ar: `الحجوزات المؤكدة (${d.bookings.length})`,
            })}
            flush
          >
            {d.bookings.length ? (
              <ul className="divide-y divide-line">
                {d.bookings.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="w-36 font-medium text-ink">{formatDate(b.startsAt, 'EEE d MMM')}</span>
                    <span className="w-24 text-ink-2 tabular" dir="ltr">
                      {formatTime(b.startsAt)}–{formatTime(b.endsAt)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ink-2">{b.title}</span>
                    <BookingTypeTag type={b.bookingType} />
                    {b.checkedIn ? (
                      <Badge tone="success">
                        <CircleCheck className="size-3" /> {t({ fr: 'Présence', en: 'Attended', ar: 'حضر' })}
                      </Badge>
                    ) : new Date(b.endsAt).getTime() < Date.now() ? (
                      <Badge>{t({ fr: 'Sans présence', en: 'No attendance', ar: 'لم يحضر' })}</Badge>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={t({ fr: 'Aucune réservation confirmée ce mois-ci', en: 'No confirmed bookings this month', ar: 'لا توجد حجوزات مؤكدة هذا الشهر' })} />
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
