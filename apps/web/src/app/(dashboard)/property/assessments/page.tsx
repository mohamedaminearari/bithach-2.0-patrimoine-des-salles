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
import { downloadCsv } from '@/lib/export';
import { m } from '@/lib/i18n';
import { formatDate } from '@/lib/utils';

function AssessmentList() {
  const [year, setYear] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const buildings = useBuildings();
  const list = useAssessments({ year: year ? Number(year) : undefined, buildingId: buildingId || undefined });

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Patrimoine', href: '/property' }, { label: 'États des lieux' }]}
        title="États des lieux annuels"
        description="Inspections annuelles de l’état des bâtiments de votre périmètre : constats, risques, actions recommandées et tickets de maintenance associés."
        actions={
          !!list.data?.length && (
            <Button
              icon={<Download className="size-4" />}
              onClick={() =>
                downloadCsv(
                  `etats-des-lieux${year ? `-${year}` : ''}.csv`,
                  ['Année', 'Bâtiment', 'Date', 'Inspecteur', 'État général', 'Statut', 'Constats', 'Risque élevé', 'Tickets liés', 'Coût estimé (DZD)'],
                  list.data!.map((a) => [a.year, a.building.code, a.inspectionDate, a.inspectorName, m.conditionRating[a.overallRating], a.status === 'completed' ? 'clôturé' : 'brouillon', a.findingCount, a.highRiskFindingCount, a.linkedTicketCount, a.estimatedCost]),
                )
              }
            >
              Exporter (CSV)
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Année" className="w-32">{(p) => <Input {...p} type="number" min={2000} max={2200} value={year} onChange={(e) => setYear(e.target.value)} placeholder="Toutes" />}</Field>
        <Field label="Bâtiment" className="w-64">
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
      <Panel flush>
        {list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.isLoading ? (
          <LoadingBlock />
        ) : !list.data?.length ? (
          <EmptyState title="Aucun état des lieux" description="Créez-en un depuis la fiche d’un bâtiment (Patrimoine → bâtiment → État des lieux)." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-subtle text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 text-start font-medium">Année</th>
                  <th className="px-4 py-2 text-start font-medium">Bâtiment</th>
                  <th className="px-4 py-2 text-start font-medium">Inspection</th>
                  <th className="px-4 py-2 text-start font-medium">État</th>
                  <th className="px-4 py-2 text-end font-medium">Constats</th>
                  <th className="px-4 py-2 text-end font-medium">Coût estimé</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.data.map((a) => (
                  <tr key={a.id} className="hover:bg-subtle/60">
                    <td className="px-4 py-2.5">
                      <Link href={`/property/assessments/${a.id}`} className="font-medium text-ink hover:text-brand-700">
                        {a.year}
                      </Link>
                      {a.status === 'draft' && <Badge tone="warning" className="ms-2">Brouillon</Badge>}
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
                      {a.highRiskFindingCount > 0 && <span className="text-danger-700"> ({a.highRiskFindingCount} à risque)</span>}
                    </td>
                    <td className="px-4 py-2.5 text-end tabular">{a.estimatedCost ? money(a.estimatedCost) : '—'}</td>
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
