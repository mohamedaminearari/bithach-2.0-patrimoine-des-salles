'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Download, Receipt } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useCostSummary } from '@/features/contracts/api';
import { useBuildings } from '@/features/rooms/api';
import { BarList, SERIES, StackedColumns } from '@/components/charts/charts';
import { ExpenseDialog } from '@/components/contracts/expense-dialog';
import { money } from '@/components/property/property-ui';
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
import { formatDate } from '@/lib/utils';

const compact = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M` : v >= 1000 ? `${Math.round(v / 1000)} k` : String(Math.round(v)));
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function Costs() {
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [buildingId, setBuildingId] = useState('');
  const [expense, setExpense] = useState(false);
  const buildings = useBuildings();
  const summary = useCostSummary({ from, to, buildingId: buildingId || undefined });
  const s = summary.data;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Contrats de maintenance', href: '/maintenance/contracts' }, { label: 'Historique des coûts' }]}
        title="Historique des coûts de maintenance"
        description="Dépenses enregistrées (contrats, interventions, fournitures) et devis approuvés des tickets réalisés sans dépense saisie — chaque ticket n’est compté qu’une fois."
        actions={
          <>
            {s && s.entries.length > 0 && (
              <Button
                icon={<Download className="size-4" />}
                onClick={() =>
                  downloadCsv(
                    `couts-maintenance-${from}-${to}.csv`,
                    ['Date', 'Source', 'Bâtiment', 'Catégorie', 'Nature', 'Libellé', 'Contrat', 'Ticket', 'Montant (DZD)'],
                    s.entries.map((e) => [e.date, e.source === 'expense' ? 'Dépense' : 'Devis approuvé', e.building.code, m.category[e.category], e.kind ? m.expenseKind[e.kind] : '', e.description, e.contract?.reference ?? '', e.ticket?.ticketNumber ?? '', e.amount]),
                  )
                }
              >
                Exporter (CSV)
              </Button>
            )}
            <Button variant="primary" icon={<Receipt className="size-4" />} onClick={() => setExpense(true)}>
              Enregistrer une dépense
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Du">{(p) => <Input {...p} type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />}</Field>
        <Field label="Au">{(p) => <Input {...p} type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />}</Field>
        <Field label="Bâtiment" className="w-64">
          {(p) => (
            <Select {...p} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
              <option value="">Tous les bâtiments de mon périmètre</option>
              {buildings.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          )}
        </Field>
      </div>

      {summary.error ? (
        <Panel>
          <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
        </Panel>
      ) : summary.isLoading || !s ? (
        <LoadingBlock />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Coût total" value={money(s.total)} hint={`${s.entries.length} écriture(s)`} />
            <Stat label="Dépenses enregistrées" value={money(s.expenseTotal)} hint="Factures, redevances, fournitures" />
            <Stat label="Devis approuvés (tickets)" value={money(s.quoteBasedTotal)} hint="Tickets réalisés sans dépense saisie" />
          </div>

          <Panel title="Coûts par mois">
            {s.total > 0 ? (
              <StackedColumns
                ariaLabel="Coûts de maintenance par mois"
                series={[
                  { label: 'Dépenses enregistrées', color: SERIES.primary },
                  { label: 'Devis approuvés (tickets)', color: SERIES.secondary },
                ]}
                data={s.byMonth.map((x) => ({ key: x.month, label: `${MONTHS[Number(x.month.slice(5)) - 1]}${s.byMonth.length > 12 ? ` ${x.month.slice(2, 4)}` : ''}`, values: [x.expenses, x.quotes] }))}
                format={compact}
              />
            ) : (
              <EmptyState title="Aucun coût sur la période" />
            )}
          </Panel>

          <div className="grid gap-6 xl:grid-cols-3">
            <Panel title="Par bâtiment">
              {s.byBuilding.length ? (
                <BarList ariaLabel="Coûts par bâtiment" items={s.byBuilding.map((b) => ({ key: b.buildingId, label: b.name, value: b.amount, valueLabel: money(b.amount), href: `/property/buildings/${b.buildingId}` }))} />
              ) : (
                <p className="text-sm text-muted">—</p>
              )}
            </Panel>
            <Panel title="Par catégorie">
              {s.byCategory.length ? (
                <BarList ariaLabel="Coûts par catégorie" items={s.byCategory.map((c) => ({ key: c.category, label: m.category[c.category], value: c.amount, valueLabel: money(c.amount) }))} />
              ) : (
                <p className="text-sm text-muted">—</p>
              )}
            </Panel>
            <Panel title="Par contrat">
              {s.byContract.length ? (
                <BarList
                  ariaLabel="Coûts par contrat"
                  items={s.byContract.map((c) => ({ key: c.contractId, label: c.reference, value: c.amount, valueLabel: money(c.amount), detail: `${c.title} · ${money(c.annualAmount)}/an prévus`, href: `/maintenance/contracts/${c.contractId}` }))}
                />
              ) : (
                <p className="text-sm text-muted">Aucun coût rattaché à un contrat.</p>
              )}
            </Panel>
          </div>

          <Panel title="Écritures" description="200 plus récentes" flush>
            {s.entries.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-subtle text-xs text-muted">
                    <tr>
                      <th className="px-4 py-2 text-start font-medium">Date</th>
                      <th className="px-4 py-2 text-start font-medium">Libellé</th>
                      <th className="px-4 py-2 text-start font-medium">Bâtiment</th>
                      <th className="px-4 py-2 text-start font-medium">Source</th>
                      <th className="px-4 py-2 text-end font-medium">Montant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {s.entries.map((e) => (
                      <tr key={`${e.source}-${e.id}`}>
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted">{formatDate(`${e.date}T12:00`, 'd MMM yyyy')}</td>
                        <td className="px-4 py-2.5">
                          <span className="text-ink">{e.description}</span>
                          <div className="text-[11px] text-muted">
                            {m.category[e.category]}
                            {e.contract && (
                              <>
                                {' · '}
                                <Link href={`/maintenance/contracts/${e.contract.id}`} className="hover:text-brand-700">{e.contract.reference}</Link>
                              </>
                            )}
                            {e.ticket && (
                              <>
                                {' · '}
                                <Link href={`/maintenance/${e.ticket.id}`} className="hover:text-brand-700">{e.ticket.ticketNumber}</Link>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-ink-2">{e.building.code}</td>
                        <td className="px-4 py-2.5">{e.source === 'expense' ? <Badge tone="brand">{e.kind ? m.expenseKind[e.kind] : 'Dépense'}</Badge> : <Badge>Devis approuvé</Badge>}</td>
                        <td className="px-4 py-2.5 text-end font-medium tabular">{money(e.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="Aucune écriture sur la période" />
            )}
          </Panel>
        </div>
      )}
      {expense && <ExpenseDialog open={expense} onClose={() => setExpense(false)} />}
    </>
  );
}

export default function CostsPage() {
  return (
    <RequireRole allow={can.manageProperty}>
      <Costs />
    </RequireRole>
  );
}
