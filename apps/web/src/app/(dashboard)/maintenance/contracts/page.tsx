'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { addDays, format } from 'date-fns';
import { Coins, FileSignature, Plus, Search } from 'lucide-react';
import type { ContractState } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { useContracts, usePreventiveTasks } from '@/features/contracts/api';
import { useI18n } from '@/providers/i18n-provider';
import { ContractStateBadge, TaskStateBadge } from '@/components/property/property-ui';
import { RequireRole } from '@/components/layout/require-role';
import { ButtonLink } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { formatDate, formatMoney } from '@/lib/utils';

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
  const { m, t } = useI18n();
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
      (Object.keys(TAB_STATES) as Tab[]).forEach((tabKey) => {
        if (tabKey !== 'all' && TAB_STATES[tabKey]!.includes(x.state)) c[tabKey] += 1;
      });
    }
    return c;
  }, [all.data]);

  return (
    <>
      <PageHeader
        title={t({ fr: 'Contrats de maintenance préventive', en: 'Preventive maintenance contracts', ar: 'عقود الصيانة الوقائية' })}
        description={t({
          fr: 'Contrats prestataires, échéancier des visites, interventions liées au circuit de maintenance et dépenses.',
          en: 'Provider contracts, visit schedule, interventions linked to the maintenance workflow and expenses.',
          ar: 'عقود المزوّدين، وجدول الزيارات، والتدخلات المرتبطة بمسار الصيانة، والنفقات.',
        })}
        actions={
          <>
            <ButtonLink href="/maintenance/costs" icon={<Coins className="size-4" />}>
              {t({ fr: 'Historique des coûts', en: 'Cost history', ar: 'سجل التكاليف' })}
            </ButtonLink>
            <ButtonLink href="/maintenance/contracts/new" variant="primary" icon={<Plus className="size-4" />}>
              {t({ fr: 'Nouveau contrat', en: 'New contract', ar: 'عقد جديد' })}
            </ButtonLink>
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <div className="overflow-x-auto scrollbar-thin">
              <Segmented
                ariaLabel={t({ fr: 'État des contrats', en: 'Contract status', ar: 'حالة العقود' })}
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'all', label: t({ fr: 'Tous', en: 'All', ar: 'الكل' }), count: counts.all },
                  { value: 'active', label: t({ fr: 'En cours', en: 'Active', ar: 'السارية' }), count: counts.active },
                  { value: 'upcoming', label: t({ fr: 'À venir', en: 'Upcoming', ar: 'قادمة' }), count: counts.upcoming },
                  { value: 'expiring', label: t({ fr: 'Expirent bientôt', en: 'Expiring soon', ar: 'تنتهي قريبًا' }), count: counts.expiring },
                  { value: 'expired', label: t({ fr: 'Expirés', en: 'Expired', ar: 'منتهية' }), count: counts.expired },
                  { value: 'other', label: t({ fr: 'Autres', en: 'Other', ar: 'أخرى' }), count: counts.other },
                ]}
              />
            </div>
            <div className="relative ms-auto w-full max-w-xs">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t({ fr: 'Référence, prestataire…', en: 'Reference, provider…', ar: 'المرجع، المزوّد…' })}
                className="ps-9"
                aria-label={t({ fr: 'Rechercher un contrat', en: 'Search for a contract', ar: 'البحث عن عقد' })}
              />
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
                title={t({ fr: 'Aucun contrat', en: 'No contracts', ar: 'لا توجد عقود' })}
                description={t({
                  fr: 'Enregistrez les contrats d’entretien (climatisation, ascenseurs, sécurité incendie…) pour planifier les visites préventives.',
                  en: 'Record maintenance contracts (air conditioning, lifts, fire safety…) to schedule preventive visits.',
                  ar: 'سجّل عقود الصيانة (التكييف، المصاعد، السلامة من الحرائق…) لجدولة الزيارات الوقائية.',
                })}
              />
            ) : (
              <ul className="divide-y divide-line">
                {contracts.data.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/maintenance/contracts/${c.id}`}
                      className="grid gap-2 px-4 py-3 hover:bg-subtle/60 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] md:items-center"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{c.title}</p>
                        <p className="text-xs text-muted">
                          {c.reference} · {c.providerName} · {m.category[c.category]}
                        </p>
                        <p className="text-xs text-muted">
                          {t({ fr: 'Bâtiments :', en: 'Buildings:', ar: 'المباني:' })} {c.buildings.map((b) => b.code).join(', ')}
                        </p>
                      </div>
                      <div className="text-xs text-ink-2">
                        <p>
                          <span dir="ltr">
                            {formatDate(`${c.startsOn}T12:00`, 'd MMM yyyy')} → {formatDate(`${c.endsOn}T12:00`, 'd MMM yyyy')}
                          </span>
                        </p>
                        <p className="text-muted">
                          {m.contractFrequency[c.frequency]} ·{' '}
                          {t({ fr: '{amount}/an', en: '{amount}/year', ar: '{amount}/سنة' }, { amount: formatMoney(c.annualAmount) })} ·{' '}
                          {t({ fr: 'dépensé {amount}', en: 'spent {amount}', ar: 'المصروف {amount}' }, { amount: formatMoney(c.spentTotal) })}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 md:justify-end">
                        {c.overdueTasks > 0 && <TaskStateBadge state="overdue" />}
                        {c.nextDueOn && (
                          <span className="text-xs text-muted">
                            {t({ fr: 'Prochaine : {date}', en: 'Next: {date}', ar: 'القادمة: {date}' }, { date: formatDate(`${c.nextDueOn}T12:00`, 'd MMM') })}
                          </span>
                        )}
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
          <Panel
            title={t({ fr: 'Visites en retard', en: 'Overdue visits', ar: 'الزيارات المتأخرة' })}
            description={t({ fr: 'Planifiées et non réalisées', en: 'Planned and not carried out', ar: 'مخططة ولم تُنجز' })}
            flush
          >
            {overdue.data?.length ? (
              <ul className="divide-y divide-line">
                {overdue.data.map((task) => (
                  <li key={task.id}>
                    <Link href={`/maintenance/contracts/${task.contract.id}`} className="block px-4 py-2.5 hover:bg-subtle/60">
                      <p className="truncate text-[13px] font-medium text-ink">{task.title}</p>
                      <p className="text-[11px] text-danger-700">
                        {t({ fr: 'Prévue le {date}', en: 'Due on {date}', ar: 'مقررة في {date}' }, { date: formatDate(`${task.dueOn}T12:00`, 'd MMM yyyy') })}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={t({ fr: 'Aucune visite en retard', en: 'No overdue visits', ar: 'لا توجد زيارات متأخرة' })} className="py-8" />
            )}
          </Panel>
          <Panel title={t({ fr: '30 prochains jours', en: 'Next 30 days', ar: 'الأيام الثلاثون القادمة' })} flush>
            {upcoming.data?.length ? (
              <ul className="divide-y divide-line">
                {upcoming.data.map((task) => (
                  <li key={task.id}>
                    <Link
                      href={`/maintenance/contracts/${task.contract.id}`}
                      className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-subtle/60"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-medium text-ink">{task.title}</span>
                        <span className="text-[11px] text-muted">{formatDate(`${task.dueOn}T12:00`, 'EEE d MMM')}</span>
                      </span>
                      {task.ticket && <span className="text-[11px] text-brand-700">{task.ticket.ticketNumber}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={t({ fr: 'Aucune visite planifiée', en: 'No planned visits', ar: 'لا توجد زيارات مخططة' })} className="py-8" />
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
