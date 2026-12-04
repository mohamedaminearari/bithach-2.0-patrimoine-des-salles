'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AlertTriangle, Building2, Clock3, Gauge, Repeat, Wrench } from 'lucide-react';
import type { MaintenanceStats, OccupancyFigures, OccupancyResult } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { useDepartmentDashboard, useFacultyDashboard, useMaintenanceDashboard, useRectorateDashboard } from '@/features/v2/api';
import { RequireRole } from '@/components/layout/require-role';
import { ExportButton } from '@/components/v2/workflow';
import { Badge, UrgencyBadge, MaintenanceStatusBadge } from '@/components/ui/badge';
import { Segmented, Stat } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useCurrentUser } from '@/providers/auth-provider';
import { m } from '@/lib/i18n';
import { formatDate } from '@/lib/utils';

const pct = (n: number) => `${(n * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
const h = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h`;
const money = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} DA`;
const currentMonth = () => new Date().toISOString().slice(0, 7);

function OccupancyStats({ f }: { f: OccupancyFigures }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Taux réservé" value={pct(f.reservedRate)} hint={`${h(f.reservedHours)} / ${h(f.availableHours)} ouvertes`} icon={<Gauge className="size-4" />} />
      <Stat label="Taux réel (RG-11)" value={pct(f.actualRate)} hint={`${h(f.usedHours)} utilisées`} icon={<Gauge className="size-4" />} tone="success" />
      <Stat label="Utilisation inconnue" value={h(f.unknownHours)} hint="Non encore déclarée / à venir" icon={<Clock3 className="size-4" />} tone="warning" />
      <Stat label="Réservations confirmées" value={f.bookingCount} icon={<Building2 className="size-4" />} />
    </div>
  );
}

function RoomOccupancyTable({ occupancy }: { occupancy: OccupancyResult }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <THead>
          <TR>
            <TH>Salle</TH>
            <TH>Type</TH>
            <TH className="text-end">Ouvert</TH>
            <TH className="text-end">Réservé</TH>
            <TH className="text-end">Taux réservé</TH>
            <TH className="text-end">Taux réel</TH>
          </TR>
        </THead>
        <tbody>
          {occupancy.rooms.map((r) => (
            <TR key={r.roomId}>
              <TD>
                <Link className="font-medium text-brand-700 hover:underline" href={`/rooms/${r.roomId}`}>
                  {r.roomCode}
                </Link>{' '}
                {r.underused && <Badge tone="orange">Sous-utilisée</Badge>}
              </TD>
              <TD>{m.roomType[r.roomType]}</TD>
              <TD className="text-end tabular">{h(r.availableHours)}</TD>
              <TD className="text-end tabular">{h(r.reservedHours)}</TD>
              <TD className="text-end tabular">{pct(r.reservedRate)}</TD>
              <TD className="text-end tabular">{pct(r.actualRate)}</TD>
            </TR>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

function MaintenanceStatsRow({ s }: { s: MaintenanceStats }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat label="Tickets ouverts" value={s.open} hint={`${s.byUrgency.urgent} urgent · ${s.byUrgency.important} important · ${s.byUrgency.normal} normal`} icon={<Wrench className="size-4" />} />
      <Stat label="En retard (RG-12)" value={s.overdue} icon={<AlertTriangle className="size-4" />} tone={s.overdue ? 'danger' : 'neutral'} />
      <Stat label="Pannes récurrentes" value={s.recurrent} icon={<Repeat className="size-4" />} tone={s.recurrent ? 'orange' : 'neutral'} />
      <Stat label="Coût cumulé" value={money(s.totalCost)} icon={<Building2 className="size-4" />} />
    </div>
  );
}

function DepartmentView({ departmentId }: { departmentId?: string }) {
  const d = useDepartmentDashboard(true, departmentId);
  if (d.error) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <LoadingBlock />;
  return (
    <div className="flex flex-col gap-4">
      <Panel title={`${d.data.department.name} — occupation du mois`} description={d.data.occupancy.definition}>
        <OccupancyStats f={d.data.occupancy.totals} />
      </Panel>
      <Panel flush title={`Réservations en attente de ma validation (${d.data.pendingValidations.length})`}>
        {d.data.pendingValidations.length ? (
          <Table>
            <THead>
              <TR>
                <TH>Demande</TH>
                <TH>Salle</TH>
                <TH>Créneau</TH>
                <TH>Demandeur</TH>
                <TH className="text-end">Attente</TH>
              </TR>
            </THead>
            <tbody>
              {d.data.pendingValidations.map((p) => (
                <TR key={p.id}>
                  <TD>
                    <Link className="text-brand-700 hover:underline" href={`/bookings/${p.id}`}>{p.title}</Link>
                  </TD>
                  <TD>{p.roomCode}</TD>
                  <TD>{formatDate(p.startsAt, 'EEE d MMM, HH:mm')}</TD>
                  <TD>{p.requester}</TD>
                  <TD className="text-end tabular">{p.waitingHours >= 48 ? <Badge tone="danger">{p.waitingHours} h</Badge> : `${p.waitingHours} h`}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState title="Aucune demande en attente" />
        )}
      </Panel>
      <Panel flush title="Salles attribuées au département">
        <RoomOccupancyTable occupancy={d.data.occupancy} />
      </Panel>
    </div>
  );
}

function MaintenanceView() {
  const d = useMaintenanceDashboard(true);
  if (d.error) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <LoadingBlock />;
  return (
    <div className="flex flex-col gap-4">
      <Panel title={`Maintenance — ${d.data.scope.label}`}>
        <MaintenanceStatsRow s={d.data.stats} />
      </Panel>
      <Panel flush title="File des tickets" description="Les tickets en retard sont en tête (TB-02), puis par urgence et échéance.">
        {d.data.queue.length ? (
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <TR>
                  <TH>Ticket</TH>
                  <TH>Local</TH>
                  <TH>Urgence</TH>
                  <TH>Statut</TH>
                  <TH>Échéance</TH>
                  <TH>Escalade</TH>
                </TR>
              </THead>
              <tbody>
                {d.data.queue.map((t) => (
                  <TR key={t.id}>
                    <TD>
                      <Link className="text-brand-700 hover:underline" href={`/maintenance/${t.id}`}>{t.ticketNumber}</Link>
                      <div className="text-xs text-muted">{t.title}</div>
                    </TD>
                    <TD>{t.roomCode} {t.isRecurrent && <Badge tone="orange">Récurrente</Badge>}</TD>
                    <TD><UrgencyBadge urgency={t.urgency} /></TD>
                    <TD><MaintenanceStatusBadge status={t.status} /></TD>
                    <TD>{t.overdue ? <Badge tone="danger">En retard — {formatDate(t.dueAt, 'd MMM HH:mm')}</Badge> : formatDate(t.dueAt, 'd MMM HH:mm')}</TD>
                    <TD>{t.escalationLevel ? <Badge tone={t.escalationLevel > 1 ? 'danger' : 'warning'}>Niveau {t.escalationLevel}</Badge> : '—'}</TD>
                  </TR>
                ))}
              </tbody>
            </Table>
          </div>
        ) : (
          <EmptyState title="Aucun ticket ouvert" />
        )}
      </Panel>
      <Panel flush title="Coûts cumulés par local (MA-07)">
        <Table>
          <THead>
            <TR>
              <TH>Local</TH>
              <TH className="text-end">Tickets</TH>
              <TH className="text-end">Coût</TH>
            </TR>
          </THead>
          <tbody>
            {d.data.costByRoom.map((r) => (
              <TR key={r.roomId}>
                <TD><Link className="text-brand-700 hover:underline" href={`/rooms/${r.roomId}`}>{r.roomCode}</Link></TD>
                <TD className="text-end tabular">{r.tickets}</TD>
                <TD className="text-end tabular">{money(r.cost)}</TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Panel>
    </div>
  );
}

function FacultyView({ facultyId }: { facultyId?: string }) {
  const d = useFacultyDashboard(true, facultyId);
  if (d.error) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <LoadingBlock />;
  const f = d.data;
  return (
    <div className="flex flex-col gap-4">
      <Panel title={`${f.faculty.name} — occupation du mois`} description={f.occupancy.definition}>
        <OccupancyStats f={f.occupancy.totals} />
      </Panel>
      <Panel flush title="Occupation par département attributaire">
        <Table>
          <THead>
            <TR>
              <TH>Département</TH>
              <TH className="text-end">Réservé</TH>
              <TH className="text-end">Taux réservé</TH>
              <TH className="text-end">Taux réel</TH>
            </TR>
          </THead>
          <tbody>
            {f.byDepartment.map((x) => (
              <TR key={x.departmentId ?? 'faculty'}>
                <TD>{x.departmentName}</TD>
                <TD className="text-end tabular">{h(x.reservedHours)}</TD>
                <TD className="text-end tabular">{pct(x.reservedRate)}</TD>
                <TD className="text-end tabular">{pct(x.actualRate)}</TD>
              </TR>
            ))}
          </tbody>
        </Table>
      </Panel>
      <Panel title="Maintenance de la faculté">
        <MaintenanceStatsRow s={f.maintenance} />
      </Panel>
      <Panel title="État du patrimoine">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Salles" value={f.property.rooms} hint={`${f.property.available} disponibles · ${f.property.maintenance} en maintenance`} />
          <Stat label="Biens inventoriés" value={f.property.assets} />
          {Object.entries(f.property.assetsByCondition).map(([c, n]) => (
            <Stat key={c} label={`Biens — ${m.assetCondition[c as keyof typeof m.assetCondition]}`} value={n ?? 0} />
          ))}
        </div>
      </Panel>
      <Panel flush title="Occupation par salle">
        <RoomOccupancyTable occupancy={f.occupancy} />
      </Panel>
    </div>
  );
}

function RectorateView() {
  const d = useRectorateDashboard(true);
  if (d.error) return <ErrorState error={d.error} onRetry={() => d.refetch()} />;
  if (!d.data) return <LoadingBlock />;
  const r = d.data;
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Université — totaux (8 facultés + salles centrales)">
        <OccupancyStats f={r.totals} />
        <div className="mt-3">
          <MaintenanceStatsRow s={r.totals.maintenance} />
        </div>
      </Panel>
      <Panel flush title="Comparaison entre facultés" description="Les totaux sont la somme exacte des tableaux de bord des facultés (TB-04).">
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <TR>
                <TH>Faculté</TH>
                <TH className="text-end">Salles</TH>
                <TH className="text-end">Taux réservé</TH>
                <TH className="text-end">Taux réel</TH>
                <TH className="text-end">Tickets ouverts</TH>
                <TH className="text-end">En retard</TH>
                <TH className="text-end">Coût</TH>
              </TR>
            </THead>
            <tbody>
              {[...r.faculties, { facultyId: 'central', code: 'Rectorat', name: 'Salles centrales', ...r.central }].map((f) => (
                <TR key={f.facultyId}>
                  <TD>
                    <span className="font-medium">{f.code}</span> <span className="text-xs text-muted">{f.name}</span>
                  </TD>
                  <TD className="text-end tabular">{f.rooms}</TD>
                  <TD className="text-end tabular">{pct(f.reservedRate)}</TD>
                  <TD className="text-end tabular">{pct(f.actualRate)}</TD>
                  <TD className="text-end tabular">{f.maintenance.open}</TD>
                  <TD className="text-end tabular">{f.maintenance.overdue}</TD>
                  <TD className="text-end tabular">{money(f.maintenance.totalCost)}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        </div>
      </Panel>
    </div>
  );
}

type View = 'department' | 'maintenance' | 'faculty' | 'rectorate';

function Dashboards() {
  const user = useCurrentUser();
  const views: { value: View; label: string }[] = [];
  if (user.role === 'department_head') views.push({ value: 'department', label: 'Mon département' });
  if (['faculty_head', 'room_manager'].includes(user.role)) views.push({ value: 'faculty', label: 'Ma faculté' });
  if (user.role === 'rectorate') views.push({ value: 'rectorate', label: 'Rectorat' });
  if (['maintenance_manager', 'ats', 'faculty_head', 'rectorate'].includes(user.role)) views.push({ value: 'maintenance', label: 'Maintenance' });
  const [view, setView] = useState<View>(views[0]?.value ?? 'maintenance');
  const reports = can.viewReports(user);
  return (
    <>
      <PageHeader
        title="Tableaux de bord"
        description="Périmètre contrôlé côté serveur : le chef ne voit que son département, le doyen sa faculté, le rectorat les 8 facultés et les salles centrales."
        actions={
          reports ? (
            <>
              <ExportButton path="/exports/occupancy/monthly" query={{ format: 'pdf', month: currentMonth() }} label="Rapport mensuel (PDF)" />
              <ExportButton path="/exports/occupancy/monthly" query={{ format: 'csv', month: currentMonth() }} label="CSV" />
            </>
          ) : undefined
        }
      />
      {views.length > 1 && <Segmented className="mb-4" ariaLabel="Tableau de bord" value={view} onChange={setView} options={views} />}
      {view === 'department' && <DepartmentView />}
      {view === 'maintenance' && <MaintenanceView />}
      {view === 'faculty' && <FacultyView />}
      {view === 'rectorate' && <RectorateView />}
    </>
  );
}

export default function DashboardsPage() {
  return (
    <RequireRole allow={can.viewDashboards}>
      <Dashboards />
    </RequireRole>
  );
}
