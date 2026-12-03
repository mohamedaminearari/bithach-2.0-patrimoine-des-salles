'use client';

import { useMemo, useState } from 'react';
import { addDays, format, startOfWeek } from 'date-fns';
import { useOccupancyReport } from '@/hooks/use-admin';
import { useBuildings } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { AdminTabs } from '@/components/layout/admin-tabs';
import { RequireRole } from '@/components/layout/require-role';
import { BOOKING_TYPE_COLORS } from '@/components/ui/badge';
import { Field, Input, Select } from '@/components/ui/input';
import { Stat } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { m } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)} %`);

export default function OccupancyReportPage() {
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
  const totalMinutes = data?.byType.reduce((s, t) => s + t.minutes, 0) ?? 0;

  return (
    <RequireRole allow={can.viewReports}>
      <PageHeader title="Rapport d’occupation" description="Taux d’occupation des salles de votre périmètre sur les heures d’ouverture, calculé à partir des réservations confirmées." />
      <AdminTabs />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Du">{(p) => <Input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
        <Field label="Au">{(p) => <Input {...p} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        <Field label="Bâtiment" className="w-60">
          {(p) => (
            <Select {...p} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
              <option value="">Tous</option>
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
            <Stat label="Taux d’occupation global" value={pct(data.overallOccupancyRate)} hint={`${data.rows.length} salle(s)`} />
            <Stat label="Réservations confirmées" value={data.rows.reduce((s, r) => s + r.bookingCount, 0)} />
            <Stat label="Heures réservées" value={Math.round(totalMinutes / 60)} hint="sur la période" />
            <Stat
              label="Salles inutilisées"
              value={data.rows.filter((r) => r.bookingCount === 0).length}
              tone={data.rows.some((r) => r.bookingCount === 0) ? 'warning' : 'neutral'}
              hint="Aucune réservation confirmée"
            />
          </div>

          <Panel title="Répartition par type de réservation">
            {totalMinutes === 0 ? (
              <p className="text-sm text-muted">Aucune réservation confirmée sur la période.</p>
            ) : (
              <>
                <div className="flex h-3 overflow-hidden rounded-full bg-subtle" role="img" aria-label="Répartition des heures réservées par type">
                  {data.byType.map((t) => (
                    <div key={t.bookingType} style={{ width: `${(t.minutes / totalMinutes) * 100}%`, background: BOOKING_TYPE_COLORS[t.bookingType] }} title={m.bookingType[t.bookingType]} />
                  ))}
                </div>
                <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
                  {data.byType.map((t) => (
                    <li key={t.bookingType} className="flex items-center gap-2">
                      <span className="size-2.5 rounded-[3px]" style={{ background: BOOKING_TYPE_COLORS[t.bookingType] }} />
                      <span className="text-ink-2">{m.bookingType[t.bookingType]}</span>
                      <span className="text-muted tabular">
                        {Math.round(t.minutes / 60)} h · {t.count} rés. · {Math.round((t.minutes / totalMinutes) * 100)} %
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>

          <Panel title="Occupation par salle" description={`Base : ${data.openingMinutesPerDay / 60} h d’ouverture par jour ouvré`} flush>
            {!data.rows.length ? (
              <EmptyState title="Aucune salle dans votre périmètre" />
            ) : (
              <Table>
                <THead>
                  <tr>
                    <TH>Salle</TH>
                    <TH>Type</TH>
                    <TH className="text-end">Réservations</TH>
                    <TH className="text-end">Heures</TH>
                    <TH className="w-56">Taux d’occupation</TH>
                    <TH className="text-end">Remplissage moyen</TH>
                  </tr>
                </THead>
                <tbody>
                  {data.rows.map((r) => (
                    <TR key={r.roomId}>
                      <TD>
                        <span className="font-medium">{r.roomCode}</span>
                        <div className="text-xs text-muted">{r.buildingName.split(' — ')[0]}</div>
                      </TD>
                      <TD className="text-[13px] text-ink-2">{m.roomType[r.roomType]}</TD>
                      <TD className="text-end tabular">{r.bookingCount}</TD>
                      <TD className="text-end tabular">{Math.round(r.bookedMinutes / 60)}</TD>
                      <TD>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-subtle">
                            <div
                              className={cn('h-full rounded-full', r.occupancyRate > 0.75 ? 'bg-danger-600' : r.occupancyRate > 0.4 ? 'bg-brand-500' : 'bg-faint')}
                              style={{ width: `${Math.round(r.occupancyRate * 100)}%` }}
                            />
                          </div>
                          <span className="w-10 text-end text-xs tabular">{pct(r.occupancyRate)}</span>
                        </div>
                      </TD>
                      <TD className="text-end text-[13px] tabular">{pct(r.fillRate)}</TD>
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
