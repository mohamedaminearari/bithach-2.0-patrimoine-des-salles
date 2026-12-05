'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { ChevronDown, Download, Info, Printer } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useMonthlyOccupancy } from '@/features/analytics/api';
import { useCampuses } from '@/features/property/api';
import { useBuildings } from '@/features/rooms/api';
import { BarList, ColumnChart, Heatmap, hours, percent } from '@/components/charts/charts';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { Stat } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { downloadCsv } from '@/lib/export';
import { useI18n } from '@/providers/i18n-provider';
import { cn, formatDate, formatNumber } from '@/lib/utils';

function Delta({ current, previous }: { current: number; previous: number | undefined }) {
  const { t } = useI18n();
  if (previous === undefined) return null;
  const diff = Math.round((current - previous) * 1000) / 10;
  if (diff === 0)
    return <span className="text-muted">{t({ fr: 'stable vs mois précédent', en: 'stable vs previous month', ar: 'مستقر مقارنة بالشهر السابق' })}</span>;
  return (
    <span className={diff > 0 ? 'text-success-700' : 'text-danger-700'}>
      {diff > 0 ? '+' : ''}
      <span dir="ltr">{formatNumber(diff, { maximumFractionDigits: 1 })}</span>{' '}
      {t({ fr: 'pt vs mois précédent', en: 'pt vs previous month', ar: 'نقطة مقارنة بالشهر السابق' })}
    </span>
  );
}

function OccupancyAnalytics() {
  const { m, t } = useI18n();
  const unitHour = t({ fr: 'h', en: 'h', ar: 'س' });
  const [month, setMonth] = useState(() => format(new Date(), 'yyyy-MM'));
  const [buildingId, setBuildingId] = useState('');
  const [campusId, setCampusId] = useState('');
  const [showDefinition, setShowDefinition] = useState(false);
  const buildings = useBuildings();
  const campuses = useCampuses();
  const report = useMonthlyOccupancy({ month, buildingId: buildingId || undefined, campusId: campusId || undefined });
  const r = report.data;

  const peakHour = useMemo(() => (r ? [...r.byHour].sort((a, b) => b.bookedHours - a.bookedHours)[0] : null), [r]);
  const busiestDays = useMemo(() => (r ? [...r.byDay].filter((d) => d.bookedHours > 0).sort((a, b) => b.bookedHours - a.bookedHours).slice(0, 5) : []), [r]);
  const underutilized = r?.byRoom.filter((x) => x.underutilized) ?? [];

  function exportCsv() {
    if (!r) return;
    downloadCsv(`occupation-${r.month}.csv`, [
      t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' }),
      t({ fr: 'Salle', en: 'Room', ar: 'القاعة' }),
      t({ fr: 'Nom', en: 'Name', ar: 'الاسم' }),
      t({ fr: 'Type', en: 'Type', ar: 'النوع' }),
      t({ fr: 'Heures disponibles', en: 'Available hours', ar: 'الساعات المتاحة' }),
      t({ fr: 'Heures bloquées (maintenance)', en: 'Blocked hours (maintenance)', ar: 'الساعات المحجوبة (الصيانة)' }),
      t({ fr: 'Heures réservées', en: 'Booked hours', ar: 'الساعات المحجوزة' }),
      t({ fr: "Taux d'occupation", en: 'Occupancy rate', ar: 'نسبة الإشغال' }),
      t({ fr: 'Réservations confirmées', en: 'Confirmed bookings', ar: 'الحجوزات المؤكدة' }),
      t({ fr: 'Réservations passées', en: 'Past bookings', ar: 'الحجوزات السابقة' }),
      t({ fr: 'Présences enregistrées', en: 'Recorded attendances', ar: 'الحضور المسجّل' }),
      t({ fr: 'Taux de présence', en: 'Attendance rate', ar: 'نسبة الحضور' }),
      t({ fr: 'Sous-utilisée', en: 'Under-used', ar: 'قليلة الاستخدام' }),
    ], r.byRoom.map((x) => [
      x.buildingCode,
      x.roomCode,
      x.roomName,
      m.roomType[x.roomType],
      x.availableHours,
      x.blockedHours,
      x.bookedHours,
      Math.round(x.occupancyRate * 1000) / 10,
      x.bookingCount,
      x.pastConfirmedBookings,
      x.checkedInBookings,
      x.checkinRate === null ? null : Math.round(x.checkinRate * 1000) / 10,
      x.underutilized ? t({ fr: 'oui', en: 'yes', ar: 'نعم' }) : t({ fr: 'non', en: 'no', ar: 'لا' }),
    ]));
  }

  return (
    <>
      <PageHeader
        title={t({ fr: 'Analyse mensuelle de l’occupation', en: 'Monthly occupancy analysis', ar: 'التحليل الشهري للإشغال' })}
        description={t({
          fr: 'Taux d’occupation réservé des salles de votre périmètre, heures de pointe, jours chargés et salles sous-utilisées.',
          en: 'Booked occupancy rate of the rooms in your scope, peak hours, busy days and under-used rooms.',
          ar: 'نسبة الإشغال بالحجوزات لقاعات نطاقك، وساعات الذروة، والأيام المزدحمة، والقاعات قليلة الاستخدام.',
        })}
        actions={
          r && (
            <>
              <Button icon={<Download className="size-4" />} onClick={exportCsv}>
                {t({ fr: 'Exporter (CSV)', en: 'Export (CSV)', ar: 'تصدير (CSV)' })}
              </Button>
              <Button icon={<Printer className="size-4" />} onClick={() => window.print()} className="hidden sm:inline-flex">
                {t({ fr: 'Imprimer', en: 'Print', ar: 'طباعة' })}
              </Button>
            </>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <Field label={t({ fr: 'Mois', en: 'Month', ar: 'الشهر' })} className="w-44">
          {(p) => <Input {...p} type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />}
        </Field>
        {!!campuses.data?.length && (
          <Field label={t({ fr: 'Campus', en: 'Campus', ar: 'الحرم الجامعي' })} className="w-56">
            {(p) => (
              <Select {...p} value={campusId} onChange={(e) => setCampusId(e.target.value)}>
                <option value="">{m.common.all}</option>
                {campuses.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })} className="w-64">
          {(p) => (
            <Select {...p} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
              <option value="">{t({ fr: 'Tous les bâtiments de mon périmètre', en: 'All buildings in my scope', ar: 'كل مباني نطاقي' })}</option>
              {buildings.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <button
          type="button"
          onClick={() => setShowDefinition((v) => !v)}
          aria-expanded={showDefinition}
          className="mb-1 ms-auto inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:text-brand-800 dark:text-brand-300 dark:hover:text-brand-200"
        >
          <Info className="size-3.5" /> {t({ fr: 'Mode de calcul', en: 'How it is calculated', ar: 'طريقة الحساب' })}
          <ChevronDown className={cn('size-3.5 transition-transform', showDefinition && 'rotate-180')} />
        </button>
      </div>

      {showDefinition && r && (
        <div className="mb-4 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-[13px] text-brand-900 dark:text-brand-300">
          <p>
            <strong>{t({ fr: 'Taux d’occupation', en: 'Occupancy rate', ar: 'نسبة الإشغال' })}</strong>{' '}
            {t({
              fr: '= heures réservées ÷ heures disponibles, salle par salle, sur le mois.',
              en: '= booked hours ÷ available hours, room by room, over the month.',
              ar: '= الساعات المحجوزة ÷ الساعات المتاحة، قاعة بقاعة، على مدى الشهر.',
            })}
          </p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5 text-brand-700">
            <li>
              {t({ fr: 'Heures disponibles :', en: 'Available hours:', ar: 'الساعات المتاحة:' })} {r.openingHour} {unitHour} – {r.closingHour} {unitHour} ({r.timezone}){' '}
              {t({ fr: 'les jours ouvrés', en: 'on working days', ar: 'أيام العمل' })}
              {r.closedWeekdays.length
                ? ` (${t({ fr: 'fermé le', en: 'closed on', ar: 'مغلق يوم' })} ${r.closedWeekdays.map((d) => m.weekday[d].toLowerCase()).join(t({ fr: ', ', en: ', ', ar: '، ' }))})`
                : ''}
              {t({ fr: ', moins les blocages de maintenance.', en: ', minus maintenance blocks.', ar: '، مع خصم فترات انسداد الصيانة.' })}
            </li>
            <li>
              {t({
                fr: 'Heures réservées : réservations confirmées comprises dans ces heures (une réservation hors horaires n’est comptée que pour sa partie ouverte).',
                en: 'Booked hours: confirmed bookings falling within these hours (a booking outside opening hours counts only for its open part).',
                ar: 'الساعات المحجوزة: الحجوزات المؤكدة الواقعة ضمن هذه الساعات (الحجز خارج أوقات العمل يُحتسب فقط للجزء المفتوح منه).',
              })}
            </li>
            <li>
              {t({
                fr: `Une salle est « sous-utilisée » sous ${percent(r.underutilizedThreshold)} d’occupation.`,
                en: `A room is “under-used” below ${percent(r.underutilizedThreshold)} occupancy.`,
                ar: `تُعدّ القاعة «قليلة الاستخدام» إذا كانت نسبة إشغالها أقل من ${percent(r.underutilizedThreshold)}.`,
              })}
            </li>
            <li>
              {t({
                fr: 'Une réservation n’est pas une présence : l’',
                en: 'A booking is not a presence: ',
                ar: 'الحجز لا يعني الحضور: ',
              })}
              <strong>{t({ fr: 'usage constaté', en: 'actual use', ar: 'الاستخدام الفعلي' })}</strong>{' '}
              {t({
                fr: 'est mesuré séparément par les enregistrements de présence (QR ou saisie) des réservations passées.',
                en: 'is measured separately through attendance records (QR or manual entry) for past bookings.',
                ar: 'يُقاس بشكل منفصل عبر سجلات الحضور (رمز QR أو إدخال يدوي) للحجوزات السابقة.',
              })}
            </li>
          </ul>
        </div>
      )}

      {report.error ? (
        <Panel>
          <ErrorState error={report.error} onRetry={() => report.refetch()} />
        </Panel>
      ) : report.isLoading || !r ? (
        <LoadingBlock />
      ) : r.totals.rooms === 0 ? (
        <Panel>
          <EmptyState
            title={t({ fr: 'Aucune salle dans ce périmètre', en: 'No rooms in this scope', ar: 'لا توجد قاعات في هذا النطاق' })}
            description={t({
              fr: 'Modifiez le filtre de bâtiment ou de campus.',
              en: 'Change the building or campus filter.',
              ar: 'غيّر مرشّح المبنى أو الحرم الجامعي.',
            })}
          />
        </Panel>
      ) : (
        <div className={cn('space-y-6', report.isFetching && 'opacity-70 transition-opacity')}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <Stat
              label={t({ fr: 'Taux d’occupation', en: 'Occupancy rate', ar: 'نسبة الإشغال' })}
              value={percent(r.totals.occupancyRate, 1)}
              hint={<Delta current={r.totals.occupancyRate} previous={r.previous?.occupancyRate} />}
            />
            <Stat
              label={t({ fr: 'Heures réservées', en: 'Booked hours', ar: 'الساعات المحجوزة' })}
              value={hours(r.totals.bookedHours)}
              hint={t({
                fr: `${r.totals.bookingCount} réservation(s) confirmée(s)`,
                en: `${r.totals.bookingCount} confirmed booking(s)`,
                ar: `${r.totals.bookingCount} حجز مؤكد`,
              })}
            />
            <Stat
              label={t({ fr: 'Heures disponibles', en: 'Available hours', ar: 'الساعات المتاحة' })}
              value={hours(r.totals.availableHours)}
              hint={
                r.totals.blockedHours > 0
                  ? t({
                      fr: `${hours(r.totals.blockedHours)} bloquées (maintenance)`,
                      en: `${hours(r.totals.blockedHours)} blocked (maintenance)`,
                      ar: `${hours(r.totals.blockedHours)} محجوبة (صيانة)`,
                    })
                  : t({
                      fr: `${r.totals.rooms} salle(s) · ${r.openDays} jour(s) ouvrés`,
                      en: `${r.totals.rooms} room(s) · ${r.openDays} working day(s)`,
                      ar: `${r.totals.rooms} قاعة · ${r.openDays} يوم عمل`,
                    })
              }
            />
            <Stat
              label={t({ fr: 'Salles sous-utilisées', en: 'Under-used rooms', ar: 'قاعات قليلة الاستخدام' })}
              value={`${underutilized.length} / ${r.totals.rooms}`}
              hint={t({
                fr: `Moins de ${percent(r.underutilizedThreshold)} d’occupation`,
                en: `Less than ${percent(r.underutilizedThreshold)} occupancy`,
                ar: `أقل من ${percent(r.underutilizedThreshold)} إشغال`,
              })}
              tone={underutilized.length ? 'warning' : 'neutral'}
            />
            <Stat
              label={t({ fr: 'Usage constaté (présences)', en: 'Actual use (attendance)', ar: 'الاستخدام الفعلي (الحضور)' })}
              value={percent(r.totals.checkinRate)}
              hint={
                r.totals.pastConfirmedBookings
                  ? t({
                      fr: `${r.totals.checkedInBookings} / ${r.totals.pastConfirmedBookings} réservation(s) passée(s)`,
                      en: `${r.totals.checkedInBookings} / ${r.totals.pastConfirmedBookings} past booking(s)`,
                      ar: `${r.totals.checkedInBookings} / ${r.totals.pastConfirmedBookings} حجز سابق`,
                    })
                  : t({
                      fr: 'Aucune réservation passée ce mois-ci',
                      en: 'No past bookings this month',
                      ar: 'لا توجد حجوزات سابقة هذا الشهر',
                    })
              }
            />
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Panel
              title={t({ fr: 'Heures de pointe', en: 'Peak hours', ar: 'ساعات الذروة' })}
              description={
                peakHour && peakHour.bookedHours > 0
                  ? t({
                      fr: `Pointe à ${peakHour.hour} ${unitHour} (${hours(peakHour.bookedHours)} réservées sur le mois)`,
                      en: `Peak at ${peakHour.hour}:00 (${hours(peakHour.bookedHours)} booked over the month)`,
                      ar: `الذروة عند الساعة ${peakHour.hour} (${hours(peakHour.bookedHours)} محجوزة خلال الشهر)`,
                    })
                  : t({
                      fr: 'Heures réservées par tranche horaire',
                      en: 'Booked hours by time slot',
                      ar: 'الساعات المحجوزة حسب الفترة الزمنية',
                    })
              }
            >
              <ColumnChart
                ariaLabel={t({ fr: 'Heures réservées par tranche horaire', en: 'Booked hours by time slot', ar: 'الساعات المحجوزة حسب الفترة الزمنية' })}
                data={r.byHour.map((h) => ({
                  key: String(h.hour),
                  label: `${h.hour} ${unitHour}`,
                  value: h.bookedHours,
                  tooltip: (
                    <>
                      <div className="font-semibold">{h.hour} {unitHour} – {h.hour + 1} {unitHour}</div>
                      <div><span className="font-medium tabular">{hours(h.bookedHours)}</span> <span className="text-muted">{t({ fr: 'réservées', en: 'booked', ar: 'محجوزة' })}</span></div>
                      <div><span className="font-medium tabular">{percent(h.occupancyRate, 1)}</span> <span className="text-muted">{t({ fr: 'd’occupation', en: 'occupancy', ar: 'إشغال' })}</span></div>
                    </>
                  ),
                }))}
                format={(v) => formatNumber(v, { maximumFractionDigits: 1 })}
                highlightKey={peakHour && peakHour.bookedHours > 0 ? String(peakHour.hour) : undefined}
              />
            </Panel>
            <Panel
              title={t({ fr: 'Occupation par jour de la semaine', en: 'Occupancy by day of the week', ar: 'الإشغال حسب أيام الأسبوع' })}
              description={t({
                fr: 'Taux d’occupation moyen de chaque jour ouvré',
                en: 'Average occupancy rate for each working day',
                ar: 'متوسط نسبة الإشغال لكل يوم عمل',
              })}
            >
              <ColumnChart
                ariaLabel={t({ fr: 'Taux d’occupation par jour de la semaine', en: 'Occupancy rate by day of the week', ar: 'نسبة الإشغال حسب أيام الأسبوع' })}
                data={r.byWeekday.map((w) => ({
                  key: String(w.weekday),
                  label: m.weekdayShort[w.weekday],
                  value: w.occupancyRate,
                  tooltip: (
                    <>
                      <div className="font-semibold">{m.weekday[w.weekday]}</div>
                      <div><span className="font-medium tabular">{percent(w.occupancyRate, 1)}</span> <span className="text-muted">{t({ fr: 'd’occupation', en: 'occupancy', ar: 'إشغال' })}</span></div>
                      <div><span className="font-medium tabular">{hours(w.bookedHours)}</span> <span className="text-muted">{t({ fr: 'réservées', en: 'booked', ar: 'محجوزة' })}</span></div>
                    </>
                  ),
                }))}
                format={(v) => percent(v)}
              />
            </Panel>
          </div>

          <Panel
            title={t({ fr: 'Carte de chaleur — jour × heure', en: 'Heat map — day × hour', ar: 'خريطة حرارية — اليوم × الساعة' })}
            description={t({
              fr: 'Taux d’occupation de chaque créneau horaire sur le mois',
              en: 'Occupancy rate of each time slot over the month',
              ar: 'نسبة إشغال كل فترة زمنية خلال الشهر',
            })}
          >
            <Heatmap
              ariaLabel={t({ fr: 'Taux d’occupation par jour et par heure', en: 'Occupancy rate by day and hour', ar: 'نسبة الإشغال حسب اليوم والساعة' })}
              rows={r.byWeekday.map((w) => ({ key: w.weekday, label: m.weekdayShort[w.weekday] }))}
              cols={r.byHour.map((h) => ({ key: h.hour, label: `${h.hour}${unitHour}` }))}
              cell={(weekday, hour) => {
                const c = r.heatmap.find((x) => x.weekday === weekday && x.hour === hour);
                return {
                  rate: c?.occupancyRate ?? 0,
                  tooltip: (
                    <>
                      <div className="font-semibold">
                        {m.weekday[weekday]} · {hour} {unitHour}
                      </div>
                      <div><span className="font-medium tabular">{percent(c?.occupancyRate ?? 0, 1)}</span> <span className="text-muted">{t({ fr: 'd’occupation', en: 'occupancy', ar: 'إشغال' })}</span></div>
                      <div><span className="font-medium tabular">{hours(c?.bookedHours ?? 0)}</span> <span className="text-muted">{t({ fr: 'réservées', en: 'booked', ar: 'محجوزة' })}</span></div>
                    </>
                  ),
                };
              }}
            />
          </Panel>

          <Panel
            title={t({ fr: 'Heures réservées par jour', en: 'Booked hours per day', ar: 'الساعات المحجوزة يوميًا' })}
            description={
              busiestDays.length
                ? t({
                    fr: `Jours les plus chargés : ${busiestDays.slice(0, 3).map((d) => formatDate(`${d.date}T12:00`, 'EEE d')).join(', ')}`,
                    en: `Busiest days: ${busiestDays.slice(0, 3).map((d) => formatDate(`${d.date}T12:00`, 'EEE d')).join(', ')}`,
                    ar: `أكثر الأيام ازدحامًا: ${busiestDays.slice(0, 3).map((d) => formatDate(`${d.date}T12:00`, 'EEE d')).join('، ')}`,
                  })
                : t({ fr: 'Aucune réservation ce mois-ci', en: 'No bookings this month', ar: 'لا توجد حجوزات هذا الشهر' })
            }
          >
            <ColumnChart
              ariaLabel={t({ fr: 'Heures réservées par jour du mois', en: 'Booked hours per day of the month', ar: 'الساعات المحجوزة لكل يوم من الشهر' })}
              data={r.byDay.map((d) => ({
                key: d.date,
                label: String(Number(d.date.slice(8))),
                value: d.bookedHours,
                muted: !d.open,
                tooltip: (
                  <>
                    <div className="font-semibold">{formatDate(`${d.date}T12:00`, 'EEEE d MMMM')}</div>
                    {d.open ? (
                      <>
                        <div><span className="font-medium tabular">{hours(d.bookedHours)}</span> <span className="text-muted">{t({ fr: 'réservées', en: 'booked', ar: 'محجوزة' })}</span></div>
                        <div><span className="font-medium tabular">{percent(d.occupancyRate, 1)}</span> <span className="text-muted">{t({ fr: 'd’occupation', en: 'occupancy', ar: 'إشغال' })}</span></div>
                      </>
                    ) : (
                      <div className="text-muted">{t({ fr: 'Établissement fermé', en: 'Institution closed', ar: 'المؤسسة مغلقة' })}</div>
                    )}
                  </>
                ),
              }))}
              format={(v) => formatNumber(v, { maximumFractionDigits: 1 })}
              labelEvery={2}
            />
          </Panel>

          <div className="grid gap-6 xl:grid-cols-2">
            <Panel
              title={t({ fr: 'Comparaison des bâtiments', en: 'Building comparison', ar: 'مقارنة المباني' })}
              description={t({ fr: 'Taux d’occupation sur le mois', en: 'Occupancy rate over the month', ar: 'نسبة الإشغال خلال الشهر' })}
            >
              <BarList
                ariaLabel={t({ fr: 'Occupation par bâtiment', en: 'Occupancy by building', ar: 'الإشغال حسب المبنى' })}
                items={r.byBuilding.map((b) => ({
                  key: b.buildingId,
                  label: b.buildingName,
                  value: b.occupancyRate,
                  valueLabel: percent(b.occupancyRate, 1),
                  detail: t({
                    fr: `${hours(b.bookedHours)} / ${hours(b.availableHours)} · ${b.roomCount} salle(s) dont ${b.underutilizedRooms} sous-utilisée(s)${b.checkinRate !== null ? ` · présence ${percent(b.checkinRate)}` : ''}`,
                    en: `${hours(b.bookedHours)} / ${hours(b.availableHours)} · ${b.roomCount} room(s), ${b.underutilizedRooms} under-used${b.checkinRate !== null ? ` · attendance ${percent(b.checkinRate)}` : ''}`,
                    ar: `${hours(b.bookedHours)} / ${hours(b.availableHours)} · ${b.roomCount} قاعة، منها ${b.underutilizedRooms} قليلة الاستخدام${b.checkinRate !== null ? ` · حضور ${percent(b.checkinRate)}` : ''}`,
                  }),
                  href: `/property/buildings/${b.buildingId}`,
                }))}
              />
            </Panel>
            <Panel
              title={t({ fr: 'Répartition par type de réservation', en: 'Breakdown by booking type', ar: 'التوزيع حسب نوع الحجز' })}
              description={t({
                fr: 'Heures confirmées sur le mois (toutes heures)',
                en: 'Confirmed hours over the month (all hours)',
                ar: 'الساعات المؤكدة خلال الشهر (كل الساعات)',
              })}
            >
              {r.byType.length ? (
                <BarList
                  ariaLabel={t({ fr: 'Heures réservées par type', en: 'Booked hours by type', ar: 'الساعات المحجوزة حسب النوع' })}
                  items={r.byType.map((x) => ({
                    key: x.bookingType,
                    label: m.bookingType[x.bookingType],
                    value: x.bookedHours,
                    valueLabel: hours(x.bookedHours),
                    detail: t({
                      fr: `${x.count} réservation(s)`,
                      en: `${x.count} booking(s)`,
                      ar: `${x.count} حجز`,
                    }),
                  }))}
                />
              ) : (
                <EmptyState title={t({ fr: 'Aucune réservation confirmée', en: 'No confirmed bookings', ar: 'لا توجد حجوزات مؤكدة' })} className="py-8" />
              )}
            </Panel>
          </div>

          <Panel
            title={t({ fr: 'Salles', en: 'Rooms', ar: 'القاعات' })}
            description={t({
              fr: 'Cliquez sur une salle pour le détail du mois',
              en: "Select a room for the month's detail",
              ar: 'اختر قاعة لعرض تفاصيل الشهر',
            })}
            flush
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-subtle text-xs text-muted">
                  <tr>
                    <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}</th>
                    <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Occupation', en: 'Occupancy', ar: 'الإشغال' })}</th>
                    <th className="px-4 py-2 text-end font-medium">{t({ fr: 'Réservées', en: 'Booked', ar: 'المحجوزة' })}</th>
                    <th className="px-4 py-2 text-end font-medium">{t({ fr: 'Disponibles', en: 'Available', ar: 'المتاحة' })}</th>
                    <th className="px-4 py-2 text-end font-medium">{t({ fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' })}</th>
                    <th className="px-4 py-2 text-end font-medium">{t({ fr: 'Présence', en: 'Attendance', ar: 'الحضور' })}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {r.byRoom.map((x) => (
                    <tr key={x.roomId} className="hover:bg-subtle/60">
                      <td className="px-4 py-2.5">
                        <Link href={`/analytics/occupancy/rooms/${x.roomId}?month=${r.month}`} className="font-medium text-ink hover:text-brand-700" dir="ltr">
                          {x.roomCode}
                        </Link>
                        <div className="text-xs text-muted">
                          <span dir="ltr">{x.buildingCode}</span> · {m.roomType[x.roomType]}
                        </div>
                      </td>
                      <td className="min-w-44 px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-24 rounded-full bg-subtle">
                            <div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.min(100, x.occupancyRate * 100)}%` }} />
                          </div>
                          <span className="tabular" dir="ltr">{percent(x.occupancyRate, 1)}</span>
                          {x.underutilized && <Badge tone="warning">{t({ fr: 'Sous-utilisée', en: 'Under-used', ar: 'قليلة الاستخدام' })}</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-end tabular"><span dir="ltr">{hours(x.bookedHours)}</span></td>
                      <td className="px-4 py-2.5 text-end tabular"><span dir="ltr">{hours(x.availableHours)}</span></td>
                      <td className="px-4 py-2.5 text-end tabular text-muted"><span dir="ltr">{x.blockedHours ? hours(x.blockedHours) : '—'}</span></td>
                      <td className="px-4 py-2.5 text-end tabular">
                        {x.checkinRate === null ? (
                          <span className="text-faint">—</span>
                        ) : (
                          <span dir="ltr">{`${percent(x.checkinRate)} (${x.checkedInBookings}/${x.pastConfirmedBookings})`}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </>
  );
}

export default function OccupancyAnalyticsPage() {
  return (
    <RequireRole allow={can.viewOccupancyAnalytics}>
      <OccupancyAnalytics />
    </RequireRole>
  );
}
