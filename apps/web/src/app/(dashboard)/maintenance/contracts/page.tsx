'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { addDays, format } from 'date-fns';
import { Coins, FileSignature, Plus, Search } from 'lucide-react';
import type { ContractState } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { useContracts, usePreventiveTasks } from '@/features/contracts/api';
import { ContractStateBadge, money, TaskStateBadge } from '@/components/property/property-ui';
import { RequireRole } from '@/components/layout/require-role';
import { ButtonLink } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { m } from '@/lib/i18n';
import { formatDate } from '@/lib/utils';

type Tab = 'all' | 'active' | 'upcoming' | 'expiring' | 'expired' | 'other';
const TAB_STATES: Record<Tab, ContractState[] | undefined> = {
  all: undefined,
  active: ['active', 'expiring'],
  upcoming: ['upcoming'],
  expiring: ['expiring'],
  expired: ['expired'],
  other: ['draft', 'suspended', 'terminated'],
};

function ContractsList() {
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const contracts = useContracts({ state: TAB_STATES[tab], q: q.trim() || undefined });
  const all = useContracts({});
  const today = format(new Date(), 'yyyy-MM-dd');
  const overdue = usePreventiveTasks({ state: ['overdue'], limit: 50 });
  const upcoming = usePreventiveTasks({ state: ['planned'], from: today, to: format(addDays(new Date(), 30), 'yyyy-MM-dd'), limit: 50 });
  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: 0, active: 0, upcoming: 0, expiring: 0, expired: 0, other: 0 };
    for (const x of all.data ?? []) {
      c.all += 1;
      (Object.keys(TAB_STATES) as Tab[]).forEach((t) => {
        if (t !== 'all' && TAB_STATES[t]!.includes(x.state)) c[t] += 1;
      });
    }
    return c;
  }, [all.data]);

  return (
    <>
      <PageHeader
        title="Contrats de maintenance préventive"
        description="Contrats prestataires, échéancier des visites, interventions liées au circuit de maintenance et dépenses."
        actions={
          <>
            <ButtonLink href="/maintenance/costs" icon={<Coins className="size-4" />}>
              Historique des coûts
            </ButtonLink>
            <ButtonLink href="/maintenance/contracts/new" variant="primary" icon={<Plus className="size-4" />}>
              Nouveau contrat
            </ButtonLink>
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <div className="overflow-x-auto scrollbar-thin">
              <Segmented
                ariaLabel="État des contrats"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'all', label: 'Tous', count: counts.all },
                  { value: 'active', label: 'En cours', count: counts.active },
                  { value: 'upcoming', label: 'À venir', count: counts.upcoming },
                  { value: 'expiring', label: 'Expirent bientôt', count: counts.expiring },
                  { value: 'expired', label: 'Expirés', count: counts.expired },
                  { value: 'other', label: 'Autres', count: counts.other },
                ]}
              />
            </div>
            <div className="relative ms-auto w-full max-w-xs">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Référence, prestataire…" className="ps-9" aria-label="Rechercher un contrat" />
            </div>
          </div>
          <Panel flush>
            {contracts.error ? (
              <ErrorState error={contracts.error} onRetry={() => contracts.refetch()} />
            ) : contracts.isLoading ? (
              <LoadingBlock />
            ) : !contracts.data?.length ? (
              <EmptyState
                icon={<FileSignature className="size-5" />}
                title="Aucun contrat"
                description="Enregistrez les contrats d’entretien (climatisation, ascenseurs, sécurité incendie…) pour planifier les visites préventives."
              />
            ) : (
              <ul className="divide-y divide-line">
                {contracts.data.map((c) => (
                  <li key={c.id}>
                    <Link href={`/maintenance/contracts/${c.id}`} className="grid gap-2 px-4 py-3 hover:bg-subtle/60 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] md:items-center">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{c.title}</p>
                        <p className="text-xs text-muted">
                          {c.reference} · {c.providerName} · {m.category[c.category]}
                        </p>
                        <p className="text-xs text-muted">Bâtiments : {c.buildings.map((b) => b.code).join(', ')}</p>
                      </div>
                      <div className="text-xs text-ink-2">
                        <p>
                          {formatDate(`${c.startsOn}T12:00`, 'd MMM yyyy')} → {formatDate(`${c.endsOn}T12:00`, 'd MMM yyyy')}
                        </p>
                        <p className="text-muted">
                          {m.contractFrequency[c.frequency]} · {money(c.annualAmount)}/an · dépensé {money(c.spentTotal)}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 md:justify-end">
                        {c.overdueTasks > 0 && <TaskStateBadge state="overdue" />}
                        {c.nextDueOn && <span className="text-xs text-muted">Prochaine : {formatDate(`${c.nextDueOn}T12:00`, 'd MMM')}</span>}
                        <ContractStateBadge state={c.state} />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Visites en retard" description="Planifiées et non réalisées" flush>
            {overdue.data?.length ? (
              <ul className="divide-y divide-line">
                {overdue.data.map((t) => (
                  <li key={t.id}>
                    <Link href={`/maintenance/contracts/${t.contract.id}`} className="block px-4 py-2.5 hover:bg-subtle/60">
                      <p className="truncate text-[13px] font-medium text-ink">{t.title}</p>
                      <p className="text-[11px] text-danger-700">Prévue le {formatDate(`${t.dueOn}T12:00`, 'd MMM yyyy')}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Aucune visite en retard" className="py-8" />
            )}
          </Panel>
          <Panel title="30 prochains jours" flush>
            {upcoming.data?.length ? (
              <ul className="divide-y divide-line">
                {upcoming.data.map((t) => (
                  <li key={t.id}>
                    <Link href={`/maintenance/contracts/${t.contract.id}`} className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-subtle/60">
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-medium text-ink">{t.title}</span>
                        <span className="text-[11px] text-muted">{formatDate(`${t.dueOn}T12:00`, 'EEE d MMM')}</span>
                      </span>
                      {t.ticket && <span className="text-[11px] text-brand-700">{t.ticket.ticketNumber}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Aucune visite planifiée" className="py-8" />
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

export default function ContractsPage() {
  return (
    <RequireRole allow={can.manageProperty}>
      <ContractsList />
    </RequireRole>
  );
}
