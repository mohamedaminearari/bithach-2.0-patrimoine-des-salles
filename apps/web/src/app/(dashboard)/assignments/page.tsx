'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CopyPlus, FilePlus2 } from 'lucide-react';
import { can } from '@/features/auth/permissions';
import { useAssignmentActions, useAssignmentPlans, usePreviousSemester, useSemesters } from '@/features/v2/api';
import { RequireRole } from '@/components/layout/require-role';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState, errorMessage } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { useCurrentUser } from '@/providers/auth-provider';
import { formatDate } from '@/lib/utils';

/** M2 / W1 — semester room assignment of the faculty (list of plans per semester). */
function Assignments() {
  const user = useCurrentUser();
  const router = useRouter();
  const toast = useToast();
  const semesters = useSemesters();
  const [semesterId, setSemesterId] = useState('');
  useEffect(() => {
    if (!semesterId && semesters.data?.length) {
      const today = new Date().toISOString().slice(0, 10);
      const next = semesters.data.find((s) => s.startsOn > today) ?? semesters.data[semesters.data.length - 1];
      setSemesterId(next.id);
    }
  }, [semesters.data, semesterId]);
  const plans = useAssignmentPlans(semesterId || undefined);
  const previous = usePreviousSemester(semesterId || undefined);
  const { create } = useAssignmentActions();
  const canPrepare = ['room_manager', 'faculty_head', 'rectorate'].includes(user.role) && !!user.facultyId;
  const mine = plans.data?.find((p) => p.facultyId === user.facultyId);

  const prepare = async (copy: boolean) => {
    try {
      const plan = await create.mutateAsync({ semesterId, copyFromSemesterId: copy ? previous.data?.id : undefined });
      toast({ title: copy ? 'Attribution copiée du semestre précédent' : 'Brouillon créé', description: 'La copie reste modifiable avant publication (AT-03).', tone: 'success' });
      router.push(`/assignments/${plan.id}`);
    } catch (err) {
      toast({ title: 'Préparation impossible', description: errorMessage(err), tone: 'error' });
    }
  };

  return (
    <>
      <PageHeader
        title="Attribution des salles par semestre"
        description="La faculté attribue chaque salle à un département ou la garde ; un amphi peut être partagé par créneaux hebdomadaires. Après publication, l'EDT (R2) n'utilise que les salles du département."
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Semestre" className="w-72">
          {(p) => (
            <Select {...p} value={semesterId} onChange={(e) => setSemesterId(e.target.value)}>
              {semesters.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({formatDate(s.startsOn, 'd MMM yyyy')} → {formatDate(s.endsOn, 'd MMM yyyy')})
                </option>
              ))}
            </Select>
          )}
        </Field>
        {canPrepare && semesterId && !mine && (
          <>
            {previous.data && (
              <Button variant="primary" icon={<CopyPlus className="size-4" />} loading={create.isPending} onClick={() => prepare(true)}>
                Copier l&apos;attribution de {previous.data.label}
              </Button>
            )}
            <Button icon={<FilePlus2 className="size-4" />} loading={create.isPending} onClick={() => prepare(false)}>
              Brouillon vide
            </Button>
          </>
        )}
      </div>
      <Panel flush title="Plans d'attribution">
        {plans.error ? (
          <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
        ) : plans.isLoading ? (
          <LoadingBlock />
        ) : !plans.data?.length ? (
          <EmptyState title="Aucune attribution pour ce semestre" description={canPrepare ? 'Préparez-la en copiant le semestre précédent.' : 'La faculté n’a pas encore publié d’attribution.'} />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Faculté</TH>
                <TH>Semestre</TH>
                <TH>Statut</TH>
                <TH className="text-end">Salles attribuées / partagées</TH>
                <TH>Publication</TH>
              </TR>
            </THead>
            <tbody>
              {plans.data.map((p) => (
                <TR key={p.id} interactive>
                  <TD>
                    <Link href={`/assignments/${p.id}`} className="font-medium text-brand-700 hover:underline">
                      {p.facultyCode}
                    </Link>
                  </TD>
                  <TD>{p.semesterLabel}</TD>
                  <TD>
                    <Badge tone={p.status === 'published' ? 'success' : 'warning'} dot>
                      {p.status === 'published' ? `Publiée (v${p.version})` : 'Brouillon'}
                    </Badge>
                  </TD>
                  <TD className="text-end tabular">{p.assignmentCount}</TD>
                  <TD>{p.publishedAt ? formatDate(p.publishedAt, 'd MMM yyyy, HH:mm') : '—'}</TD>
                </TR>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  );
}

export default function AssignmentsPage() {
  return (
    <RequireRole allow={can.viewAssignments}>
      <Assignments />
    </RequireRole>
  );
}
