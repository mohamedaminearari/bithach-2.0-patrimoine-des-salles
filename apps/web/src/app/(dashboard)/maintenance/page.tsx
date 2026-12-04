'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Search } from 'lucide-react';
import { MAINTENANCE_STATUSES, MAINTENANCE_URGENCIES, type MaintenanceStatus, type MaintenanceUrgency } from '@r13/shared';
import { useTickets } from '@/features/maintenance/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { Badge, MaintenanceStatusBadge, UrgencyBadge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Pagination, Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { m } from '@/lib/i18n';
import { formatDate, formatRelative, fullName } from '@/lib/utils';

type Scope = 'open' | 'overdue' | 'interventions' | 'mine' | 'all';

const OPEN: MaintenanceStatus[] = ['reported', 'qualified', 'planned', 'in_progress', 'completed'];

export default function MaintenanceListPage() {
  const user = useCurrentUser();
  const router = useRouter();
  const manager = can.manageMaintenance(user);
  const [scope, setScope] = useState<Scope>(manager ? 'open' : 'mine');
  const [status, setStatus] = useState<MaintenanceStatus | ''>('');
  const [urgency, setUrgency] = useState<MaintenanceUrgency | ''>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [scope, status, urgency, q]);

  const statusFilter: MaintenanceStatus[] | undefined = status
    ? [status]
    : scope === 'open' || scope === 'overdue'
      ? OPEN
      : scope === 'interventions'
        ? ['planned', 'in_progress', 'completed']
        : undefined;
  const tickets = useTickets({
    status: statusFilter,
    urgency: urgency ? [urgency] : undefined,
    mine: scope === 'mine' || undefined,
    overdue: scope === 'overdue' || undefined,
    q: q || undefined,
    sort: scope === 'open' ? 'urgency' : scope === 'overdue' ? 'dueAt' : 'createdAt',
    order: scope === 'overdue' ? 'asc' : undefined,
    page,
    pageSize: 20,
  });

  return (
    <>
      <PageHeader
        title="Maintenance"
        description={
          manager
            ? 'Signalements, interventions et réception des travaux pour les salles de votre périmètre.'
            : 'Signalez une panne et suivez le traitement de vos signalements.'
        }
        actions={
          <ButtonLink href="/maintenance/new" variant="primary" icon={<Plus className="size-4" />}>
            Signaler une panne
          </ButtonLink>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={scope}
          onChange={setScope}
          options={
            manager
              ? [
                  { value: 'open', label: 'À traiter' },
                  { value: 'overdue', label: 'En retard (RG-12)' },
                  { value: 'interventions', label: 'Interventions' },
                  { value: 'mine', label: 'Mes signalements' },
                  { value: 'all', label: 'Historique' },
                ]
              : [
                  { value: 'mine', label: 'Mes signalements' },
                  { value: 'all', label: 'Tous mes tickets' },
                ]
          }
        />
        <div className="flex flex-wrap gap-2">
          <div className="relative w-52">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="N° ticket, salle, titre…" className="ps-8" aria-label="Rechercher" />
          </div>
          <div className="w-40">
            <Select value={status} onChange={(e) => setStatus(e.target.value as MaintenanceStatus | '')} aria-label="Statut">
              <option value="">Tous statuts</option>
              {MAINTENANCE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {m.maintenanceStatus[s]}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-36">
            <Select value={urgency} onChange={(e) => setUrgency(e.target.value as MaintenanceUrgency | '')} aria-label="Urgence">
              <option value="">Toute urgence</option>
              {MAINTENANCE_URGENCIES.map((u) => (
                <option key={u} value={u}>
                  {m.urgency[u]}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      <Panel flush>
        {tickets.error ? (
          <ErrorState error={tickets.error} onRetry={() => tickets.refetch()} />
        ) : tickets.isLoading ? (
          <LoadingBlock />
        ) : !tickets.data?.data.length ? (
          <EmptyState
            title="Aucun ticket"
            description="Une panne dans une salle ? Signalez-la en moins d’une minute, photo à l’appui."
            action={<ButtonLink href="/maintenance/new" size="sm" variant="primary">Signaler une panne</ButtonLink>}
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <THead>
                  <tr>
                    <TH>Ticket</TH>
                    <TH>Salle</TH>
                    <TH>Urgence</TH>
                    <TH>Statut</TH>
                    <TH>Délai</TH>
                    <TH>Intervention</TH>
                    <TH>Signalé</TH>
                  </tr>
                </THead>
                <tbody>
                  {tickets.data.data.map((t) => (
                    <TR key={t.id} interactive onClick={() => router.push(`/maintenance/${t.id}`)}>
                      <TD className="max-w-sm">
                        <Link href={`/maintenance/${t.id}`} className="block truncate font-medium text-ink hover:text-brand-700" onClick={(e) => e.stopPropagation()}>
                          {t.title}
                        </Link>
                        <div className="text-xs text-muted">
                          {t.ticketNumber} · {m.category[t.category]}
                          {t.attachmentCount > 0 && ` · ${t.attachmentCount} photo(s)`}
                        </div>
                      </TD>
                      <TD className="text-[13px]">
                        <span className="font-medium">{t.room.code}</span>
                        <div className="text-xs text-muted">{t.room.buildingName.split(' — ')[0]}</div>
                      </TD>
                      <TD>
                        <div className="flex flex-col items-start gap-1">
                          <UrgencyBadge urgency={t.urgency} />
                          {t.isRecurrent && <Badge tone="orange">Récurrente</Badge>}
                        </div>
                      </TD>
                      <TD>
                        <div className="flex flex-col gap-1">
                          <MaintenanceStatusBadge status={t.status} />
                          {t.status === 'in_progress' && (
                            <div className="h-1 w-24 overflow-hidden rounded-full bg-line" aria-label={`Avancement ${t.progressPercent} %`}>
                              <div className="h-full bg-orange-600" style={{ width: `${t.progressPercent}%` }} />
                            </div>
                          )}
                        </div>
                      </TD>
                      <TD className="text-[13px]">
                        {t.status === 'accepted' || t.status === 'cancelled' ? (
                          <span className="text-muted">—</span>
                        ) : (
                          <div className="flex flex-col items-start gap-1">
                            <span className={t.overdue ? 'font-medium text-danger-700' : 'text-ink-2'}>{formatDate(t.dueAt, "d MMM 'à' HH:mm")}</span>
                            {t.escalationLevel > 0 && <Badge tone="danger">Escalade N{t.escalationLevel}</Badge>}
                          </div>
                        )}
                      </TD>
                      <TD className="text-[13px] text-ink-2">{t.nextInterventionStart ? formatDate(t.nextInterventionStart, "d MMM 'à' HH:mm") : '—'}</TD>
                      <TD className="text-[13px] text-ink-2">
                        {formatRelative(t.createdAt)}
                        <div className="text-xs text-muted">{fullName(t.reporter)}</div>
                      </TD>
                    </TR>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="divide-y divide-line md:hidden">
              {tickets.data.data.map((t) => (
                <li key={t.id}>
                  <Link href={`/maintenance/${t.id}`} className="block px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-ink">{t.title}</p>
                      <MaintenanceStatusBadge status={t.status} />
                    </div>
                    <p className="mt-1 flex items-center gap-2 text-xs text-muted">
                      {t.ticketNumber} · {t.room.code} <UrgencyBadge urgency={t.urgency} />
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
            <Pagination meta={tickets.data.meta} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  );
}
