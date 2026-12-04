'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Plus, Send, Trash2 } from 'lucide-react';
import type { AssignmentMode, AssignmentPlan, RoomAssignment } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { useAssignmentActions, useAssignmentPlan } from '@/features/v2/api';
import { RequireRole } from '@/components/layout/require-role';
import { ExportButton, WorkflowTimeline } from '@/components/v2/workflow';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, ErrorState, errorMessage } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { m } from '@/lib/i18n';
import { formatDate } from '@/lib/utils';

interface SlotDraft {
  departmentId: string;
  weekday: number;
  start: string;
  end: string;
}

interface Draft {
  mode: AssignmentMode;
  departmentId: string;
  slots: SlotDraft[];
}

const toDraft = (a: RoomAssignment): Draft => ({
  mode: a.mode,
  departmentId: a.departmentId ?? '',
  slots: a.slots.map((s) => ({ departmentId: s.departmentId, weekday: s.weekday, start: s.start, end: s.end })),
});

function AssignmentRow({ plan, assignment }: { plan: AssignmentPlan; assignment: RoomAssignment }) {
  const toast = useToast();
  const { update } = useAssignmentActions();
  const [draft, setDraft] = useState<Draft>(() => toDraft(assignment));
  const [reason, setReason] = useState('');
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(assignment));
  const editable = plan.permissions.canEdit;
  const isAmphi = assignment.room.type === 'lecture_hall';

  const save = async () => {
    try {
      await update.mutateAsync({
        planId: plan.id,
        roomId: assignment.room.id,
        mode: draft.mode,
        departmentId: draft.mode === 'department' ? draft.departmentId : null,
        slots: draft.mode === 'shared' ? draft.slots.map((s) => ({ ...s, weekday: Number(s.weekday) })) : [],
        reason: plan.status === 'published' ? reason : undefined,
      });
      setReason('');
      toast({ title: `${assignment.room.code} enregistrée`, tone: 'success' });
    } catch (err) {
      toast({ title: `${assignment.room.code} : modification refusée`, description: errorMessage(err), tone: 'error' });
    }
  };

  return (
    <TR>
      <TD className="align-top">
        <div className="font-medium text-ink">{assignment.room.code}</div>
        <div className="text-xs text-muted">
          {m.roomType[assignment.room.type]} · {assignment.room.capacity} pl. · examen {assignment.room.examCapacity}
        </div>
      </TD>
      <TD className="align-top">
        {editable ? (
          <div className="flex flex-col gap-2">
            <Select
              aria-label={`Attribution de ${assignment.room.code}`}
              value={draft.mode}
              onChange={(e) => setDraft({ ...draft, mode: e.target.value as AssignmentMode, slots: e.target.value === 'shared' && !draft.slots.length ? [{ departmentId: plan.departments[0]?.id ?? '', weekday: 0, start: '08:00', end: '12:50' }] : draft.slots })}
            >
              <option value="faculty">{m.assignmentMode.faculty}</option>
              <option value="department">{m.assignmentMode.department}</option>
              {isAmphi && <option value="shared">{m.assignmentMode.shared}</option>}
            </Select>
            {draft.mode === 'department' && (
              <Select aria-label="Département attributaire" value={draft.departmentId} onChange={(e) => setDraft({ ...draft, departmentId: e.target.value })}>
                <option value="">— Choisir —</option>
                {plan.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        ) : (
          <span className="text-sm">{assignment.mode === 'department' ? assignment.departmentName : m.assignmentMode[assignment.mode]}</span>
        )}
      </TD>
      <TD className="align-top">
        {draft.mode === 'shared' ? (
          <div className="flex flex-col gap-1.5">
            {draft.slots.map((s, i) =>
              editable ? (
                <div key={i} className="flex flex-wrap items-center gap-1.5">
                  <Select aria-label="Département du créneau" className="w-36" value={s.departmentId} onChange={(e) => setDraft({ ...draft, slots: draft.slots.map((x, j) => (j === i ? { ...x, departmentId: e.target.value } : x)) })}>
                    {plan.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code}
                      </option>
                    ))}
                  </Select>
                  <Select aria-label="Jour" className="w-32" value={s.weekday} onChange={(e) => setDraft({ ...draft, slots: draft.slots.map((x, j) => (j === i ? { ...x, weekday: Number(e.target.value) } : x)) })}>
                    {[0, 1, 2, 3, 4].map((w) => (
                      <option key={w} value={w}>
                        {m.weekdays[w]}
                      </option>
                    ))}
                  </Select>
                  <Input aria-label="Début" type="time" className="w-28" value={s.start} onChange={(e) => setDraft({ ...draft, slots: draft.slots.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                  <Input aria-label="Fin" type="time" className="w-28" value={s.end} onChange={(e) => setDraft({ ...draft, slots: draft.slots.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
                  <Button size="icon" variant="ghost" aria-label="Retirer le créneau" icon={<Trash2 className="size-4" />} onClick={() => setDraft({ ...draft, slots: draft.slots.filter((_, j) => j !== i) })} />
                </div>
              ) : (
                <span key={i} className="text-xs">
                  {plan.departments.find((d) => d.id === s.departmentId)?.code} · {m.weekdays[s.weekday]} {s.start}–{s.end}
                </span>
              ),
            )}
            {editable && (
              <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setDraft({ ...draft, slots: [...draft.slots, { departmentId: plan.departments[0]?.id ?? '', weekday: 1, start: '13:00', end: '17:50' }] })}>
                Ajouter un créneau
              </Button>
            )}
          </div>
        ) : (
          <span className="text-xs text-faint">—</span>
        )}
      </TD>
      {editable && (
        <TD className="align-top">
          {dirty && (
            <div className="flex flex-col gap-1.5">
              {plan.status === 'published' && (
                <Input aria-label="Motif de la modification (obligatoire après publication)" placeholder="Motif (tracé, RG-16)" value={reason} onChange={(e) => setReason(e.target.value)} />
              )}
              <Button size="sm" variant="primary" loading={update.isPending} disabled={plan.status === 'published' && reason.trim().length < 3} onClick={save}>
                Enregistrer
              </Button>
            </div>
          )}
        </TD>
      )}
    </TR>
  );
}

function PlanEditor({ id }: { id: string }) {
  const toast = useToast();
  const plan = useAssignmentPlan(id);
  const { publish } = useAssignmentActions();
  if (plan.error) return <ErrorState error={plan.error} onRetry={() => plan.refetch()} />;
  if (!plan.data) return <LoadingBlock />;
  const p = plan.data;
  const shared = p.assignments.filter((a) => a.mode === 'shared').length;
  const assigned = p.assignments.filter((a) => a.mode === 'department').length;
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Attribution des salles', href: '/assignments' }, { label: `${p.faculty.code} — ${p.semester.code}` }]}
        title={`Attribution ${p.semester.label}`}
        description={`${p.faculty.name} — ${assigned} salle(s) attribuée(s), ${shared} amphi(s) partagé(s), ${p.unassignedRoomCount} gardée(s) par la faculté.`}
        meta={
          <>
            <Badge tone={p.status === 'published' ? 'success' : 'warning'} dot>
              {p.status === 'published' ? `Publiée — version ${p.version}` : 'Brouillon modifiable'}
            </Badge>
            {p.copiedFrom && <Badge tone="brand">Copie de {p.copiedFrom.semesterCode}</Badge>}
            {p.publishedAt && <span className="text-xs text-muted">Publiée le {formatDate(p.publishedAt, 'd MMM yyyy à HH:mm')}{p.publishedBy ? ` par ${p.publishedBy}` : ''}</span>}
          </>
        }
        actions={
          <>
            <ExportButton path={`/exports/assignments/${p.id}`} query={{ format: 'pdf' }} label="Tableau PDF" />
            <ExportButton path={`/exports/assignments/${p.id}`} query={{ format: 'csv' }} label="CSV" />
            {p.permissions.canPublish && (
              <Button
                variant="primary"
                icon={<Send className="size-4" />}
                loading={publish.isPending}
                onClick={async () => {
                  try {
                    await publish.mutateAsync({ planId: p.id });
                    toast({ title: 'Attribution publiée', description: 'Les chefs de département sont notifiés ; leurs salles sont visibles dans R2.', tone: 'success' });
                  } catch (err) {
                    toast({ title: 'Publication impossible', description: errorMessage(err), tone: 'error' });
                  }
                }}
              >
                Valider et publier
              </Button>
            )}
          </>
        }
      />
      <Panel className="mb-4" title="W1 — Attribution des salles pour le semestre">
        <WorkflowTimeline steps={p.timeline} />
      </Panel>
      {p.status === 'published' && p.permissions.canEdit && (
        <div className="mb-4">
          <Alert tone="info" title="Attribution publiée">
            Toute modification est versionnée, tracée avec son motif (RG-16) et notifiée aux chefs de département (AT-04).
          </Alert>
        </div>
      )}
      <Panel flush title="Salles de la faculté" description="Un département ne peut pas recevoir un créneau déjà attribué à un autre sur le même amphi (AT-02).">
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <TR>
                <TH>Salle</TH>
                <TH>Attribution</TH>
                <TH>Créneaux hebdomadaires partagés</TH>
                {p.permissions.canEdit && <TH className="w-48">Action</TH>}
              </TR>
            </THead>
            <tbody>
              {p.assignments.map((a) => (
                <AssignmentRow key={`${a.room.id}-${p.version}-${a.mode}-${a.departmentId}-${a.slots.length}`} plan={p} assignment={a} />
              ))}
            </tbody>
          </Table>
        </div>
      </Panel>
    </>
  );
}

export default function AssignmentPlanPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <RequireRole allow={can.viewAssignments}>
      <PlanEditor id={id} />
    </RequireRole>
  );
}
