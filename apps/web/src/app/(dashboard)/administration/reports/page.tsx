'use client';

import { useMemo, useState } from 'react';
import { addDays, format, startOfWeek } from 'date-fns';
import { useOccupancyReport } from '@/hooks/use-admin';
import { useBuildings } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { useI18n } from '@/providers/i18n-provider';
import { AdminTabs } from '@/components/layout/admin-tabs';
import { RequireRole } from '@/components/layout/require-role';
import { BOOKING_TYPE_COLORS } from '@/components/ui/badge';
import { hours, percent } from '@/components/charts/charts';
import { Field, Input, Select } from '@/components/ui/input';
import { Stat } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export default function OccupancyReportPage() {
  const { m, t } = useI18n();
  const buildings = useBuildings();
  const [from, setFrom] = useState(() => format(startOfWeek(new Date(), { weekStartsOn: 0 }), 'yyyy-MM-dd'));
  const [to, setTo] = useState(() => format(addDays(startOfWeek(new Date(), { weekStartsOn: 0 }), 14), 'yyyy-MM-dd'));
  const [buildingId, setBuildingId] = useState('');
  const params = useMemo(
    () => ({ from: new Date(`${from}T00:00`).toISOString(), to: new Date(`${to}T00:00`).toISOString(), buildingId: buildingId || undefined }),
    [from, to, buildingId],
  );
  const report = useOccupancyReport(params);
  const data = report.data;
  const totalMinutes = data?.byType.reduce((s, x) => s + x.minutes, 0) ?? 0;

  return (
    <RequireRole allow={can.viewReports}>
      <PageHeader
        title={t({ fr: 'Rapport d’occupation', en: 'Occupancy report', ar: 'تقرير الإشغال' })}
        description={t({
          fr: 'Taux d’occupation des salles de votre périmètre sur les heures d’ouverture, calculé à partir des réservations confirmées.',
          en: 'Occupancy rate of the rooms in your scope during opening hours, calculated from confirmed bookings.',
          ar: 'نسبة إشغال قاعات نطاقك خلال أوقات العمل، محسوبة من الحجوزات المؤكدة.',
        })}
      />
      <AdminTabs />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t({ fr: 'Du', en: 'From', ar: 'من' })}>{(p) => <Input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label={t({ fr: 'Au', en: 'To', ar: 'إلى' })}>{(p) => <Input {...p} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })} className="w-60">
          {(p) => (
            <Select {...p} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
              <option value="">{m.common.all}</option>
              {buildings.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {report.error ? (
        <Panel><ErrorState error={report.error} onRetry={() => report.refetch()} /></Panel>
      ) : report.isLoading || !data ? (
        <LoadingBlock />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label={t({ fr: 'Taux d’occupation global', en: 'Overall occupancy rate', ar: 'نسبة الإشغال الإجمالية' })}
              value={percent(data.overallOccupancyRate)}
              hint={t({
                fr: `${data.rows.length} salle(s)`,
                en: `${data.rows.length} room(s)`,
                ar: `${data.rows.length} قاعة`,
              })}
            />
            <Stat
              label={t({ fr: 'Réservations confirmées', en: 'Confirmed bookings', ar: 'الحجوزات المؤكدة' })}
              value={data.rows.reduce((s, x) => s + x.bookingCount, 0)}
            />
            <Stat
              label={t({ fr: 'Heures réservées', en: 'Booked hours', ar: 'الساعات المحجوزة' })}
              value={hours(Math.round(totalMinutes / 60))}
              hint={t({ fr: 'sur la période', en: 'over the period', ar: 'خلال الفترة' })}
            />
            <Stat
              label={t({ fr: 'Salles inutilisées', en: 'Unused rooms', ar: 'قاعات غير مستخدمة' })}
              value={data.rows.filter((r) => r.bookingCount === 0).length}
              tone={data.rows.some((r) => r.bookingCount === 0) ? 'warning' : 'neutral'}
              hint={t({ fr: 'Aucune réservation confirmée', en: 'No confirmed bookings', ar: 'لا توجد حجوزات مؤكدة' })}
            />
          </div>

          <Panel title={t({ fr: 'Répartition par type de réservation', en: 'Breakdown by booking type', ar: 'التوزيع حسب نوع الحجز' })}>
            {totalMinutes === 0 ? (
              <p className="text-sm text-muted">
                {t({ fr: 'Aucune réservation confirmée sur la période.', en: 'No confirmed bookings over the period.', ar: 'لا توجد حجوزات مؤكدة خلال الفترة.' })}
              </p>
            ) : (
              <>
                <div
                  className="flex h-3 overflow-hidden rounded-full bg-subtle"
                  role="img"
                  aria-label={t({ fr: 'Répartition des heures réservées par type', en: 'Breakdown of booked hours by type', ar: 'توزيع الساعات المحجوزة حسب النوع' })}
                >
                  {data.byType.map((x) => (
                    <div key={x.bookingType} style={{ width: `${(x.minutes / totalMinutes) * 100}%`, background: BOOKING_TYPE_COLORS[x.bookingType] }} title={m.bookingType[x.bookingType]} />
                  ))}
                </div>
                <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
                  {data.byType.map((x) => (
                    <li key={x.bookingType} className="flex items-center gap-2">
                      <span className="size-2.5 rounded-[3px]" style={{ background: BOOKING_TYPE_COLORS[x.bookingType] }} />
                      <span className="text-ink-2">{m.bookingType[x.bookingType]}</span>
                      <span className="text-muted tabular">
                        <span dir="ltr">
                          {hours(Math.round(x.minutes / 60))} · {x.count} {t({ fr: 'rés.', en: 'bkg', ar: 'حجز' })} · {Math.round((x.minutes / totalMinutes) * 100)} %
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>

          <Panel
            title={t({ fr: 'Occupation par salle', en: 'Occupancy by room', ar: 'الإشغال حسب القاعة' })}
            description={t({
              fr: `Base : ${data.openingMinutesPerDay / 60} h d’ouverture par jour ouvré`,
              en: `Basis: ${data.openingMinutesPerDay / 60} h of opening per working day`,
              ar: `الأساس: ${data.openingMinutesPerDay / 60} س من أوقات العمل لكل يوم عمل`,
            })}
            flush
          >
            {!data.rows.length ? (
              <EmptyState title={t({ fr: 'Aucune salle dans votre périmètre', en: 'No rooms in your scope', ar: 'لا توجد قاعات في نطاقك' })} />
            ) : (
              <Table>
                <THead>
                  <tr>
                    <TH>{t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}</TH>
                    <TH>{t({ fr: 'Type', en: 'Type', ar: 'النوع' })}</TH>
                    <TH className="text-end">{t({ fr: 'Réservations', en: 'Bookings', ar: 'الحجوزات' })}</TH>
                    <TH className="text-end">{t({ fr: 'Heures', en: 'Hours', ar: 'الساعات' })}</TH>
                    <TH className="w-56">{t({ fr: 'Taux d’occupation', en: 'Occupancy rate', ar: 'نسبة الإشغال' })}</TH>
                    <TH className="text-end">{t({ fr: 'Remplissage moyen', en: 'Average fill rate', ar: 'متوسط نسبة الامتلاء' })}</TH>
                  </tr>
                </THead>
                <tbody>
                  {data.rows.map((r) => (
                    <TR key={r.roomId}>
                      <TD>
                        <span className="font-medium" dir="ltr">{r.roomCode}</span>
                        <div className="text-xs text-muted">{r.buildingName.split(' — ')[0]}</div>
                      </TD>
                      <TD className="text-[13px] text-ink-2">{m.roomType[r.roomType]}</TD>
                      <TD className="text-end tabular"><span dir="ltr">{r.bookingCount}</span></TD>
                      <TD className="text-end tabular"><span dir="ltr">{hours(Math.round(r.bookedMinutes / 60))}</span></TD>
                      <TD>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle">
                            <div
                              className={cn('h-full rounded-full', r.occupancyRate > 0.75 ? 'bg-danger-600' : r.occupancyRate > 0.4 ? 'bg-brand-500' : 'bg-faint')}
                              style={{ width: `${Math.round(r.occupancyRate * 100)}%` }}
                            />
                          </div>
                          <span className="w-10 text-end text-xs tabular" dir="ltr">{percent(r.occupancyRate)}</span>
                        </div>
                      </TD>
                      <TD className="text-end text-[13px] tabular"><span dir="ltr">{percent(r.fillRate)}</span></TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            )}
          </Panel>
        </div>
      )}
    </RequireRole>
  );
}
