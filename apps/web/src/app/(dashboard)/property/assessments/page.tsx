'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Download } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useAssessments } from '@/features/property/api';
import { useBuildings } from '@/features/rooms/api';
import { ConditionBadge, money } from '@/components/property/property-ui';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useI18n } from '@/providers/i18n-provider';
import { downloadCsv } from '@/lib/export';
import { formatDate } from '@/lib/utils';

function AssessmentList() {
  const { m, t } = useI18n();
  const [year, setYear] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const buildings = useBuildings();
  const list = useAssessments({ year: year ? Number(year) : undefined, buildingId: buildingId || undefined });

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Patrimoine', en: 'Property', ar: 'الممتلكات' }), href: '/property' },
          { label: t({ fr: 'États des lieux', en: 'Condition assessments', ar: 'تقييمات الحالة' }) },
        ]}
        title={t({ fr: 'États des lieux annuels', en: 'Annual condition assessments', ar: 'تقييمات الحالة السنوية' })}
        description={t({
          fr: 'Inspections annuelles de l’état des bâtiments de votre périmètre : constats, risques, actions recommandées et tickets de maintenance associés.',
          en: 'Annual inspections of the condition of buildings in your scope: findings, risks, recommended actions and linked maintenance tickets.',
          ar: 'معاينات سنوية لحالة المباني ضمن نطاقك: الملاحظات والمخاطر والإجراءات الموصى بها وتذاكر الصيانة المرتبطة.',
        })}
        actions={
          !!list.data?.length && (
            <Button
              icon={<Download className="size-4" />}
              onClick={() =>
                downloadCsv(
                  `etats-des-lieux${year ? `-${year}` : ''}.csv`,
                  [
                    t({ fr: 'Année', en: 'Year', ar: 'السنة' }),
                    t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' }),
                    t({ fr: 'Date', en: 'Date', ar: 'التاريخ' }),
                    t({ fr: 'Inspecteur', en: 'Inspector', ar: 'المفتش' }),
                    t({ fr: 'État général', en: 'Overall condition', ar: 'الحالة العامة' }),
                    t({ fr: 'Statut', en: 'Status', ar: 'الوضع' }),
                    t({ fr: 'Constats', en: 'Findings', ar: 'الملاحظات' }),
                    t({ fr: 'Risque élevé', en: 'High risk', ar: 'خطورة عالية' }),
                    t({ fr: 'Tickets liés', en: 'Linked tickets', ar: 'التذاكر المرتبطة' }),
                    t({ fr: 'Coût estimé (DZD)', en: 'Estimated cost (DZD)', ar: 'التكلفة المقدرة (دج)' }),
                  ],
                  list.data!.map((a) => [a.year, a.building.code, a.inspectionDate, a.inspectorName, m.conditionRating[a.overallRating], a.status === 'completed' ? t({ fr: 'clôturé', en: 'closed', ar: 'مغلق' }) : t({ fr: 'brouillon', en: 'draft', ar: 'مسودة' }), a.findingCount, a.highRiskFindingCount, a.linkedTicketCount, a.estimatedCost]),
                )
              }
            >
              {t({ fr: 'Exporter (CSV)', en: 'Export (CSV)', ar: 'تصدير (CSV)' })}
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label={t({ fr: 'Année', en: 'Year', ar: 'السنة' })} className="w-32">{(p) => <Input {...p} dir="ltr" type="number" min={2000} max={2200} value={year} onChange={(e) => setYear(e.target.value)} placeholder={t({ fr: 'Toutes', en: 'All', ar: 'الكل' })} />}</Field>
        <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })} className="w-64">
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
      <Panel flush>
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <LoadingBlock />
        ) : !list.data?.length ? (
          <EmptyState
            title={t({ fr: 'Aucun état des lieux', en: 'No condition assessment', ar: 'لا يوجد تقييم للحالة' })}
            description={t({
              fr: 'Créez-en un depuis la fiche d’un bâtiment (Patrimoine → bâtiment → État des lieux).',
              en: 'Create one from a building record (Property → building → Condition assessment).',
              ar: 'أنشئ واحدًا من بطاقة المبنى (الممتلكات ← المبنى ← تقييم الحالة).',
            })}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-subtle text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Année', en: 'Year', ar: 'السنة' })}</th>
                  <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })}</th>
                  <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Inspection', en: 'Inspection', ar: 'المعاينة' })}</th>
                  <th className="px-4 py-2 text-start font-medium">{t({ fr: 'État', en: 'Condition', ar: 'الحالة' })}</th>
                  <th className="px-4 py-2 text-end font-medium">{t({ fr: 'Constats', en: 'Findings', ar: 'الملاحظات' })}</th>
                  <th className="px-4 py-2 text-end font-medium">{t({ fr: 'Coût estimé', en: 'Estimated cost', ar: 'التكلفة المقدرة' })}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.map((a) => (
                  <tr key={a.id} className="hover:bg-subtle/60">
                    <td className="px-4 py-2.5">
                      <Link href={`/property/assessments/${a.id}`} className="font-medium text-ink hover:text-brand-700">
                        {a.year}
                      </Link>
                      {a.status === 'draft' && <Badge tone="warning" className="ms-2">{t({ fr: 'Brouillon', en: 'Draft', ar: 'مسودة' })}</Badge>}
                    </td>
                    <td className="px-4 py-2.5 text-ink-2">{a.building.name}</td>
                    <td className="px-4 py-2.5 text-xs text-ink-2">
                      {formatDate(`${a.inspectionDate}T12:00`, 'd MMM yyyy')}
                      <div className="text-muted">{a.inspectorName}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <ConditionBadge rating={a.overallRating} />
                    </td>
                    <td className="px-4 py-2.5 text-end tabular">
                      {a.findingCount}
                      {a.highRiskFindingCount > 0 && <span className="text-danger-700"> {t({ fr: '({count} à risque)', en: '({count} at risk)', ar: '({count} عالية الخطورة)' }, { count: a.highRiskFindingCount })}</span>}
                    </td>
                    <td className="px-4 py-2.5 text-end tabular"><span dir="ltr">{a.estimatedCost ? money(a.estimatedCost) : '—'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}

export default function AssessmentListPage() {
  return (
    <RequireRole allow={can.viewAssessments}>
      <AssessmentList />
    </RequireRole>
  );
}
