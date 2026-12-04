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
import { m } from '@/lib/i18n';
import { cn, formatDate } from '@/lib/utils';

function Delta({ current, previous }: { current: number; previous: number | undefined }) {
  if (previous === undefined) return null;
  const diff = Math.round((current - previous) * 1000) / 10;
  if (diff === 0) return <span className="text-muted">stable vs mois précédent</span>;
  return (
    <span className={diff > 0 ? 'text-success-700' : 'text-danger-700'}>
      {diff > 0 ? '+' : ''}
      {diff.toLocaleString('fr-FR')} pt vs mois précédent
    </span>
  );
}

function OccupancyAnalytics() {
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
    downloadCsv(
      `occupation-${r.month}.csv`,
      ['Bâtiment', 'Salle', 'Nom', 'Type', 'Heures disponibles', 'Heures bloquées (maintenance)', 'Heures réservées', "Taux d'occupation", 'Réservations confirmées', 'Réservations passées', 'Présences enregistrées', 'Taux de présence', 'Sous-utilisée'],
      r.byRoom.map((x) => [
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
        x.underutilized ? 'oui' : 'non',
      ]),
    );
  }

  return (
    <>
      <PageHeader
        title="Analyse mensuelle de l’occupation"
        description="Taux d’occupation réservé des salles de votre périmètre, heures de pointe, jours chargés et salles sous-utilisées."
        actions={
          r && (
            <>
              <Button icon={<Download className="size-4" />} onClick={exportCsv}>
                Exporter (CSV)
              </Button>
              <Button icon={<Printer className="size-4" />} onClick={() => window.print()} className="hidden sm:inline-flex">
                Imprimer
              </Button>
            </>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <Field label="Mois" className="w-44">
          {(p) => <Input {...p} type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />}
        </Field>
        {!!campuses.data?.length && (
          <Field label="Campus" className="w-56">
            {(p) => (
              <Select {...p} value={campusId} onChange={(e) => setCampusId(e.target.value)}>
                <option value="">Tous</option>
                {campuses.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <Field label="Bâtiment" className="w-64">
          {(p) => (
            <Select {...p} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
              <option value="">Tous les bâtiments de mon périmètre</option>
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
          className="mb-1 ms-auto inline-flex items-center gap-1.5 text-xs font-medium text-brand-600 hover:text-brand-700"
        >
          <Info className="size-3.5" /> Mode de calcul
          <ChevronDown className={cn('size-3.5 transition-transform', showDefinition && 'rotate-180')} />
        </button>
      </div>

      {showDefinition && r && (
        <div className="mb-4 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-[13px] text-brand-900">
          <p>
            <strong>Taux d’occupation</strong> = heures réservées ÷ heures disponibles, salle par salle, sur le mois.
          </p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5 text-brand-700">
            <li>
              Heures disponibles : {r.openingHour} h – {r.closingHour} h ({r.timezone}) les jours ouvrés
              {r.closedWeekdays.length ? ` (fermé le ${r.closedWeekdays.map((d) => m.weekday[d].toLowerCase()).join(', ')})` : ''}, moins les blocages de maintenance.
            </li>
            <li>Heures réservées : réservations confirmées comprises dans ces heures (une réservation hors horaires n’est comptée que pour sa partie ouverte).</li>
            <li>Une salle est « sous-utilisée » sous {percent(r.underutilizedThreshold)} d’occupation.</li>
            <li>
              Une réservation n’est pas une présence : l’<strong>usage constaté</strong> est mesuré séparément par les enregistrements de présence (QR ou saisie) des
              réservations passées.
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
          <EmptyState title="Aucune salle dans ce périmètre" description="Modifiez le filtre de bâtiment ou de campus." />
        </Panel>
      ) : (
        <div className={cn('space-y-6', report.isFetching && 'opacity-70 transition-opacity')}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <Stat
              label="Taux d’occupation"
              value={percent(r.totals.occupancyRate, 1)}
              hint={<Delta current={r.totals.occupancyRate} previous={r.previous?.occupancyRate} />}
            />
            <Stat label="Heures réservées" value={hours(r.totals.bookedHours)} hint={`${r.totals.bookingCount} réservation(s) confirmée(s)`} />
            <Stat
              label="Heures disponibles"
              value={hours(r.totals.availableHours)}
              hint={r.totals.blockedHours > 0 ? `${hours(r.totals.blockedHours)} bloquées (maintenance)` : `${r.totals.rooms} salle(s) · ${r.openDays} jour(s) ouvrés`}
            />
            <Stat label="Salles sous-utilisées" value={`${underutilized.length} / ${r.totals.rooms}`} hint={`Moins de ${percent(r.underutilizedThreshold)} d’occupation`} tone={underutilized.length ? 'warning' : 'neutral'} />
            <Stat
              label="Usage constaté (présences)"
              value={percent(r.totals.checkinRate)}
              hint={r.totals.pastConfirmedBookings ? `${r.totals.checkedInBookings} / ${r.totals.pastConfirmedBookings} réservation(s) passée(s)` : 'Aucune réservation passée ce mois-ci'}
            />
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Panel title="Heures de pointe" description={peakHour && peakHour.bookedHours > 0 ? `Pointe à ${peakHour.hour} h (${hours(peakHour.bookedHours)} réservées sur le mois)` : 'Heures réservées par tranche horaire'}>
              <ColumnChart
                ariaLabel="Heures réservées par tranche horaire"
                data={r.byHour.map((h) => ({
                  key: String(h.hour),
                  label: `${h.hour} h`,
                  value: h.bookedHours,
                  tooltip: (
                    <>
                      <div className="font-semibold">{h.hour} h – {h.hour + 1} h</div>
                      <div><span className="font-medium tabular">{hours(h.bookedHours)}</span> <span className="text-muted">réservées</span></div>
                      <div><span className="font-medium tabular">{percent(h.occupancyRate, 1)}</span> <span className="text-muted">d’occupation</span></div>
                    </>
                  ),
                }))}
                format={(v) => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}
                highlightKey={peakHour && peakHour.bookedHours > 0 ? String(peakHour.hour) : undefined}
              />
            </Panel>
            <Panel title="Occupation par jour de la semaine" description="Taux d’occupation moyen de chaque jour ouvré">
              <ColumnChart
                ariaLabel="Taux d’occupation par jour de la semaine"
                data={r.byWeekday.map((w) => ({
                  key: String(w.weekday),
                  label: m.weekdayShort[w.weekday],
                  value: w.occupancyRate,
                  tooltip: (
                    <>
                      <div className="font-semibold">{m.weekday[w.weekday]}</div>
                      <div><span className="font-medium tabular">{percent(w.occupancyRate, 1)}</span> <span className="text-muted">d’occupation</span></div>
                      <div><span className="font-medium tabular">{hours(w.bookedHours)}</span> <span className="text-muted">réservées</span></div>
                    </>
                  ),
                }))}
                format={(v) => percent(v)}
              />
            </Panel>
          </div>

          <Panel title="Carte de chaleur — jour × heure" description="Taux d’occupation de chaque créneau horaire sur le mois">
            <Heatmap
              ariaLabel="Taux d’occupation par jour et par heure"
              rows={r.byWeekday.map((w) => ({ key: w.weekday, label: m.weekdayShort[w.weekday] }))}
              cols={r.byHour.map((h) => ({ key: h.hour, label: `${h.hour}h` }))}
              cell={(weekday, hour) => {
                const c = r.heatmap.find((x) => x.weekday === weekday && x.hour === hour);
                return {
                  rate: c?.occupancyRate ?? 0,
                  tooltip: (
                    <>
                      <div className="font-semibold">
                        {m.weekday[weekday]} · {hour} h
                      </div>
                      <div><span className="font-medium tabular">{percent(c?.occupancyRate ?? 0, 1)}</span> <span className="text-muted">d’occupation</span></div>
                      <div><span className="font-medium tabular">{hours(c?.bookedHours ?? 0)}</span> <span className="text-muted">réservées</span></div>
                    </>
                  ),
                };
              }}
            />
          </Panel>

          <Panel title="Heures réservées par jour" description={busiestDays.length ? `Jours les plus chargés : ${busiestDays.slice(0, 3).map((d) => formatDate(`${d.date}T12:00`, 'EEE d')).join(', ')}` : 'Aucune réservation ce mois-ci'}>
            <ColumnChart
              ariaLabel="Heures réservées par jour du mois"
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
                        <div><span className="font-medium tabular">{hours(d.bookedHours)}</span> <span className="text-muted">réservées</span></div>
                        <div><span className="font-medium tabular">{percent(d.occupancyRate, 1)}</span> <span className="text-muted">d’occupation</span></div>
                      </>
                    ) : (
                      <div className="text-muted">Établissement fermé</div>
                    )}
                  </>
                ),
              }))}
              format={(v) => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}
              labelEvery={2}
            />
          </Panel>

          <div className="grid gap-6 xl:grid-cols-2">
            <Panel title="Comparaison des bâtiments" description="Taux d’occupation sur le mois">
              <BarList
                ariaLabel="Occupation par bâtiment"
                items={r.byBuilding.map((b) => ({
                  key: b.buildingId,
                  label: b.buildingName,
                  value: b.occupancyRate,
                  valueLabel: percent(b.occupancyRate, 1),
                  detail: `${hours(b.bookedHours)} / ${hours(b.availableHours)} · ${b.roomCount} salle(s) dont ${b.underutilizedRooms} sous-utilisée(s)${b.checkinRate !== null ? ` · présence ${percent(b.checkinRate)}` : ''}`,
                  href: `/property/buildings/${b.buildingId}`,
                }))}
              />
            </Panel>
            <Panel title="Répartition par type de réservation" description="Heures confirmées sur le mois (toutes heures)">
              {r.byType.length ? (
                <BarList
                  ariaLabel="Heures réservées par type"
                  items={r.byType.map((t) => ({
                    key: t.bookingType,
                    label: m.bookingType[t.bookingType],
                    value: t.bookedHours,
                    valueLabel: hours(t.bookedHours),
                    detail: `${t.count} réservation(s)`,
                  }))}
                />
              ) : (
                <EmptyState title="Aucune réservation confirmée" className="py-8" />
              )}
            </Panel>
          </div>

          <Panel title="Salles" description="Cliquez sur une salle pour le détail du mois" flush>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-subtle text-xs text-muted">
                  <tr>
                    <th className="px-4 py-2 text-start font-medium">Salle</th>
                    <th className="px-4 py-2 text-start font-medium">Occupation</th>
                    <th className="px-4 py-2 text-end font-medium">Réservées</th>
                    <th className="px-4 py-2 text-end font-medium">Disponibles</th>
                    <th className="px-4 py-2 text-end font-medium">Maintenance</th>
                    <th className="px-4 py-2 text-end font-medium">Présence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {r.byRoom.map((x) => (
                    <tr key={x.roomId} className="hover:bg-subtle/60">
                      <td className="px-4 py-2.5">
                        <Link href={`/analytics/occupancy/rooms/${x.roomId}?month=${r.month}`} className="font-medium text-ink hover:text-brand-700">
                          {x.roomCode}
                        </Link>
                        <div className="text-xs text-muted">
                          {x.buildingCode} · {m.roomType[x.roomType]}
                        </div>
                      </td>
                      <td className="min-w-44 px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-24 rounded-full bg-subtle">
                            <div className="h-1.5 rounded-full bg-brand-500" style={{ width: `${Math.min(100, x.occupancyRate * 100)}%` }} />
                          </div>
                          <span className="tabular">{percent(x.occupancyRate, 1)}</span>
                          {x.underutilized && <Badge tone="warning">Sous-utilisée</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-end tabular">{hours(x.bookedHours)}</td>
                      <td className="px-4 py-2.5 text-end tabular">{hours(x.availableHours)}</td>
                      <td className="px-4 py-2.5 text-end tabular text-muted">{x.blockedHours ? hours(x.blockedHours) : '—'}</td>
                      <td className="px-4 py-2.5 text-end tabular">
                        {x.checkinRate === null ? <span className="text-faint">—</span> : `${percent(x.checkinRate)} (${x.checkedInBookings}/${x.pastConfirmedBookings})`}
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
