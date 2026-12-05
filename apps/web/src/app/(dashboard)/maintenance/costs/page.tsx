'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Download, Receipt } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useCostSummary } from '@/features/contracts/api';
import { useBuildings } from '@/features/rooms/api';
import { useI18n } from '@/providers/i18n-provider';
import { BarList, SERIES, StackedColumns } from '@/components/charts/charts';
import { ExpenseDialog } from '@/components/contracts/expense-dialog';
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
import { formatDate, formatMoney, formatNumber } from '@/lib/utils';

const compact = (v: number) =>
  v >= 1_000_000
    ? `${formatNumber(v / 1_000_000, { maximumFractionDigits: 1 })} M`
    : v >= 1000
      ? `${Math.round(v / 1000)} k`
      : String(Math.round(v));

function Costs() {
  const { m, t } = useI18n();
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
        breadcrumbs={[
          { label: t({ fr: 'Contrats de maintenance', en: 'Maintenance contracts', ar: 'عقود الصيانة' }), href: '/maintenance/contracts' },
          { label: t({ fr: 'Historique des coûts', en: 'Cost history', ar: 'سجل التكاليف' }) },
        ]}
        title={t({ fr: 'Historique des coûts de maintenance', en: 'Maintenance cost history', ar: 'سجل تكاليف الصيانة' })}
        description={t({
          fr: 'Dépenses enregistrées (contrats, interventions, fournitures) et devis approuvés des tickets réalisés sans dépense saisie — chaque ticket n’est compté qu’une fois.',
          en: 'Recorded expenses (contracts, interventions, supplies) and approved quotes for completed tickets with no expense entered — each ticket is counted only once.',
          ar: 'النفقات المسجّلة (العقود والتدخلات واللوازم) وعروض الأسعار المعتمدة للتذاكر المنجزة دون تسجيل نفقة — تُحتسب كل تذكرة مرة واحدة فقط.',
        })}
        actions={
          <>
            {s && s.entries.length > 0 && (
              <Button
                icon={<Download className="size-4" />}
                onClick={() =>
                  downloadCsv(
                    `couts-maintenance-${from}-${to}.csv`,
                    [
                      t({ fr: 'Date', en: 'Date', ar: 'التاريخ' }),
                      t({ fr: 'Source', en: 'Source', ar: 'المصدر' }),
                      t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' }),
                      t({ fr: 'Catégorie', en: 'Category', ar: 'الفئة' }),
                      t({ fr: 'Nature', en: 'Type', ar: 'الطبيعة' }),
                      t({ fr: 'Libellé', en: 'Description', ar: 'البيان' }),
                      t({ fr: 'Contrat', en: 'Contract', ar: 'العقد' }),
                      t({ fr: 'Ticket', en: 'Ticket', ar: 'التذكرة' }),
                      t({ fr: 'Montant (DZD)', en: 'Amount (DZD)', ar: 'المبلغ (دج)' }),
                    ],
                    s.entries.map((entry) => [
                      entry.date,
                      entry.source === 'expense'
                        ? t({ fr: 'Dépense', en: 'Expense', ar: 'نفقة' })
                        : t({ fr: 'Devis approuvé', en: 'Approved quote', ar: 'عرض سعر معتمد' }),
                      entry.building.code,
                      m.category[entry.category],
                      entry.kind ? m.expenseKind[entry.kind] : '',
                      entry.description,
                      entry.contract?.reference ?? '',
                      entry.ticket?.ticketNumber ?? '',
                      entry.amount,
                    ]),
                  )
                }
              >
                {t({ fr: 'Exporter (CSV)', en: 'Export (CSV)', ar: 'تصدير (CSV)' })}
              </Button>
            )}
            <Button variant="primary" icon={<Receipt className="size-4" />} onClick={() => setExpense(true)}>
              {t({ fr: 'Enregistrer une dépense', en: 'Record an expense', ar: 'تسجيل نفقة' })}
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t({ fr: 'Du', en: 'From', ar: 'من' })}>
          {(p) => <Input {...p} dir="ltr" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />}
        </Field>
        <Field label={t({ fr: 'Au', en: 'To', ar: 'إلى' })}>
          {(p) => <Input {...p} dir="ltr" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />}
        </Field>
        <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })} className="w-64">
          {(p) => (
            <Select {...p} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
              <option value="">{t({ fr: 'Tous les bâtiments de mon périmètre', en: 'All buildings in my scope', ar: 'كل المباني ضمن نطاقي' })}</option>
              {buildings.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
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
            <Stat
              label={t({ fr: 'Coût total', en: 'Total cost', ar: 'التكلفة الإجمالية' })}
              value={formatMoney(s.total)}
              hint={t({ fr: '{count} écriture(s)', en: 'Entries: {count}', ar: 'القيود: {count}' }, { count: s.entries.length })}
            />
            <Stat
              label={t({ fr: 'Dépenses enregistrées', en: 'Recorded expenses', ar: 'النفقات المسجّلة' })}
              value={formatMoney(s.expenseTotal)}
              hint={t({ fr: 'Factures, redevances, fournitures', en: 'Invoices, fees, supplies', ar: 'فواتير، رسوم، لوازم' })}
            />
            <Stat
              label={t({ fr: 'Devis approuvés (tickets)', en: 'Approved quotes (tickets)', ar: 'عروض أسعار معتمدة (تذاكر)' })}
              value={formatMoney(s.quoteBasedTotal)}
              hint={t({ fr: 'Tickets réalisés sans dépense saisie', en: 'Completed tickets with no expense entered', ar: 'تذاكر منجزة دون تسجيل نفقة' })}
            />
          </div>

          <Panel title={t({ fr: 'Coûts par mois', en: 'Costs by month', ar: 'التكاليف حسب الشهر' })}>
            {s.total > 0 ? (
              <StackedColumns
                ariaLabel={t({ fr: 'Coûts de maintenance par mois', en: 'Maintenance costs by month', ar: 'تكاليف الصيانة حسب الشهر' })}
                series={[
                  { label: t({ fr: 'Dépenses enregistrées', en: 'Recorded expenses', ar: 'النفقات المسجّلة' }), color: SERIES.primary },
                  { label: t({ fr: 'Devis approuvés (tickets)', en: 'Approved quotes (tickets)', ar: 'عروض أسعار معتمدة (تذاكر)' }), color: SERIES.secondary },
                ]}
                data={s.byMonth.map((x) => ({
                  key: x.month,
                  label: `${formatDate(`${x.month}-01`, 'MMM')}${s.byMonth.length > 12 ? ` ${x.month.slice(2, 4)}` : ''}`,
                  values: [x.expenses, x.quotes],
                }))}
                format={compact}
              />
            ) : (
              <EmptyState title={t({ fr: 'Aucun coût sur la période', en: 'No costs in this period', ar: 'لا توجد تكاليف في هذه الفترة' })} />
            )}
          </Panel>

          <div className="grid gap-6 xl:grid-cols-3">
            <Panel title={t({ fr: 'Par bâtiment', en: 'By building', ar: 'حسب المبنى' })}>
              {s.byBuilding.length ? (
                <BarList
                  ariaLabel={t({ fr: 'Coûts par bâtiment', en: 'Costs by building', ar: 'التكاليف حسب المبنى' })}
                  items={s.byBuilding.map((b) => ({
                    key: b.buildingId,
                    label: b.name,
                    value: b.amount,
                    valueLabel: formatMoney(b.amount),
                    href: `/property/buildings/${b.buildingId}`,
                  }))}
                />
              ) : (
                <p className="text-sm text-muted">—</p>
              )}
            </Panel>
            <Panel title={t({ fr: 'Par catégorie', en: 'By category', ar: 'حسب الفئة' })}>
              {s.byCategory.length ? (
                <BarList
                  ariaLabel={t({ fr: 'Coûts par catégorie', en: 'Costs by category', ar: 'التكاليف حسب الفئة' })}
                  items={s.byCategory.map((c) => ({ key: c.category, label: m.category[c.category], value: c.amount, valueLabel: formatMoney(c.amount) }))}
                />
              ) : (
                <p className="text-sm text-muted">—</p>
              )}
            </Panel>
            <Panel title={t({ fr: 'Par contrat', en: 'By contract', ar: 'حسب العقد' })}>
              {s.byContract.length ? (
                <BarList
                  ariaLabel={t({ fr: 'Coûts par contrat', en: 'Costs by contract', ar: 'التكاليف حسب العقد' })}
                  items={s.byContract.map((c) => ({
                    key: c.contractId,
                    label: c.reference,
                    value: c.amount,
                    valueLabel: formatMoney(c.amount),
                    detail: t(
                      { fr: '{title} · {amount}/an prévus', en: '{title} · {amount}/year planned', ar: '{title} · {amount}/سنة مخططة' },
                      { title: c.title, amount: formatMoney(c.annualAmount) },
                    ),
                    href: `/maintenance/contracts/${c.contractId}`,
                  }))}
                />
              ) : (
                <p className="text-sm text-muted">{t({ fr: 'Aucun coût rattaché à un contrat.', en: 'No cost linked to a contract.', ar: 'لا توجد تكلفة مرتبطة بعقد.' })}</p>
              )}
            </Panel>
          </div>

          <Panel
            title={t({ fr: 'Écritures', en: 'Entries', ar: 'القيود' })}
            description={t({ fr: '200 plus récentes', en: '200 most recent', ar: 'أحدث 200' })}
            flush
          >
            {s.entries.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-subtle text-xs text-muted">
                    <tr>
                      <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Date', en: 'Date', ar: 'التاريخ' })}</th>
                      <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Libellé', en: 'Description', ar: 'البيان' })}</th>
                      <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })}</th>
                      <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Source', en: 'Source', ar: 'المصدر' })}</th>
                      <th className="px-4 py-2 text-end font-medium">{t({ fr: 'Montant', en: 'Amount', ar: 'المبلغ' })}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {s.entries.map((e) => (
                      <tr key={`${e.source}-${e.id}`}>
                        <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted">
                          <span dir="ltr">{formatDate(`${e.date}T12:00`, 'd MMM yyyy')}</span>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="text-ink">{e.description}</span>
                          <div className="text-[11px] text-muted">
                            {m.category[e.category]}
                            {e.contract && (
                              <>
                                {' · '}
                                <Link href={`/maintenance/contracts/${e.contract.id}`} className="hover:text-brand-700">
                                  {e.contract.reference}
                                </Link>
                              </>
                            )}
                            {e.ticket && (
                              <>
                                {' · '}
                                <Link href={`/maintenance/${e.ticket.id}`} className="hover:text-brand-700">
                                  {e.ticket.ticketNumber}
                                </Link>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-xs text-ink-2">{e.building.code}</td>
                        <td className="px-4 py-2.5">
                          {e.source === 'expense' ? (
                            <Badge tone="brand">
                              {e.kind ? m.expenseKind[e.kind] : t({ fr: 'Dépense', en: 'Expense', ar: 'نفقة' })}
                            </Badge>
                          ) : (
                            <Badge>{t({ fr: 'Devis approuvé', en: 'Approved quote', ar: 'عرض سعر معتمد' })}</Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-end font-medium tabular">
                          <span dir="ltr">{formatMoney(e.amount)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title={t({ fr: 'Aucune écriture sur la période', en: 'No entries in this period', ar: 'لا توجد قيود في هذه الفترة' })} />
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
