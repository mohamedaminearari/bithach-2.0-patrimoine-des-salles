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
import { useI18n } from '@/providers/i18n-provider';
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
  const { m, t } = useI18n();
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
      toast({ title: t({ fr: '{room} enregistrée', en: '{room} saved', ar: 'تم حفظ {room}' }, { room: assignment.room.code }), tone: 'success' });
    } catch (err) {
      toast({ title: t({ fr: '{room} : modification refusée', en: '{room}: change refused', ar: '{room}: تم رفض التعديل' }, { room: assignment.room.code }), description: errorMessage(err, m), tone: 'error' });
    }
  };

  return (
    <TR>
      <TD className="align-top">
        <div className="font-medium text-ink" dir="ltr">{assignment.room.code}</div>
        <div className="text-xs text-muted">
          {m.roomType[assignment.room.type]} · {t({ fr: '{count} pl.', en: '{count} seats', ar: '{count} مقعدًا' }, { count: assignment.room.capacity })} · {t({ fr: 'examen {count}', en: 'exam {count}', ar: 'امتحان {count}' }, { count: assignment.room.examCapacity })}
        </div>
      </TD>
      <TD className="align-top">
        {editable ? (
          <div className="flex flex-col gap-2">
            <Select
              aria-label={t({ fr: 'Attribution de {room}', en: 'Allocation for {room}', ar: 'تخصيص {room}' }, { room: assignment.room.code })}
              value={draft.mode}
              onChange={(e) => setDraft({ ...draft, mode: e.target.value as AssignmentMode, slots: e.target.value === 'shared' && !draft.slots.length ? [{ departmentId: plan.departments[0]?.id ?? '', weekday: 0, start: '08:00', end: '12:50' }] : draft.slots })}
            >
              <option value="faculty">{m.assignmentMode.faculty}</option>
              <option value="department">{m.assignmentMode.department}</option>
              {isAmphi && <option value="shared">{m.assignmentMode.shared}</option>}
            </Select>
            {draft.mode === 'department' && (
              <Select aria-label={t({ fr: 'Département attributaire', en: 'Allocated department', ar: 'القسم المخصص له' })} value={draft.departmentId} onChange={(e) => setDraft({ ...draft, departmentId: e.target.value })}>
                <option value="">{t({ fr: '— Choisir —', en: '— Choose —', ar: '— اختر —' })}</option>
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
                  <Select aria-label={t({ fr: 'Département du créneau', en: 'Slot department', ar: 'قسم الفترة' })} className="w-36" value={s.departmentId} onChange={(e) => setDraft({ ...draft, slots: draft.slots.map((x, j) => (j === i ? { ...x, departmentId: e.target.value } : x)) })}>
                    {plan.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code}
                      </option>
                    ))}
                  </Select>
                  <Select aria-label={t({ fr: 'Jour', en: 'Day', ar: 'اليوم' })} className="w-32" value={s.weekday} onChange={(e) => setDraft({ ...draft, slots: draft.slots.map((x, j) => (j === i ? { ...x, weekday: Number(e.target.value) } : x)) })}>
                    {[0, 1, 2, 3, 4].map((w) => (
                      <option key={w} value={w}>
                        {m.weekdays[w]}
                      </option>
                    ))}
                  </Select>
                  <Input aria-label={t({ fr: 'Début', en: 'Start', ar: 'البداية' })} dir="ltr" type="time" className="w-28" value={s.start} onChange={(e) => setDraft({ ...draft, slots: draft.slots.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                  <Input aria-label={t({ fr: 'Fin', en: 'End', ar: 'النهاية' })} dir="ltr" type="time" className="w-28" value={s.end} onChange={(e) => setDraft({ ...draft, slots: draft.slots.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
                  <Button size="icon" variant="ghost" aria-label={t({ fr: 'Retirer le créneau', en: 'Remove the slot', ar: 'إزالة الفترة' })} icon={<Trash2 className="size-4" />} onClick={() => setDraft({ ...draft, slots: draft.slots.filter((_, j) => j !== i) })} />
                </div>
              ) : (
                <span key={i} className="text-xs">
                  {plan.departments.find((d) => d.id === s.departmentId)?.code} · {m.weekdays[s.weekday]} <span dir="ltr">{s.start}–{s.end}</span>
                </span>
              ),
            )}
            {editable && (
              <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setDraft({ ...draft, slots: [...draft.slots, { departmentId: plan.departments[0]?.id ?? '', weekday: 1, start: '13:00', end: '17:50' }] })}>
                {t({ fr: 'Ajouter un créneau', en: 'Add a slot', ar: 'إضافة فترة' })}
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
                <Input aria-label={t({ fr: 'Motif de la modification (obligatoire après publication)', en: 'Reason for the change (required after publication)', ar: 'سبب التعديل (إلزامي بعد النشر)' })} placeholder={t({ fr: 'Motif (tracé, RG-16)', en: 'Reason (logged, RG-16)', ar: 'السبب (مسجل، RG-16)' })} value={reason} onChange={(e) => setReason(e.target.value)} />
              )}
              <Button size="sm" variant="primary" loading={update.isPending} disabled={plan.status === 'published' && reason.trim().length < 3} onClick={save}>
                {t({ fr: 'Enregistrer', en: 'Save', ar: 'حفظ' })}
              </Button>
            </div>
          )}
        </TD>
      )}
    </TR>
  );
}

function PlanEditor({ id }: { id: string }) {
  const { m, t } = useI18n();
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
        breadcrumbs={[
          { label: m.nav.assignments, href: '/assignments' },
          { label: `${p.faculty.code} — ${p.semester.code}` },
        ]}
        title={t({ fr: 'Attribution {semester}', en: 'Allocation {semester}', ar: 'تخصيص {semester}' }, { semester: p.semester.label })}
        description={t({
          fr: '{faculty} — {assigned} salle(s) attribuée(s), {shared} amphi(s) partagé(s), {unassigned} gardée(s) par la faculté.',
          en: '{faculty} — {assigned} room(s) allocated, {shared} shared lecture hall(s), {unassigned} kept by the faculty.',
          ar: '{faculty} — {assigned} قاعة مخصصة، {shared} مدرج مشترك، {unassigned} محفوظة للكلية.',
        }, { faculty: p.faculty.name, assigned, shared, unassigned: p.unassignedRoomCount })}
        meta={
          <>
            <Badge tone={p.status === 'published' ? 'success' : 'warning'} dot>
              {p.status === 'published'
                ? t({ fr: 'Publiée — version {version}', en: 'Published — version {version}', ar: 'منشورة — الإصدار {version}' }, { version: p.version })
                : t({ fr: 'Brouillon modifiable', en: 'Editable draft', ar: 'مسودة قابلة للتعديل' })}
            </Badge>
            {p.copiedFrom && <Badge tone="brand">{t({ fr: 'Copie de {semester}', en: 'Copy of {semester}', ar: 'نسخة من {semester}' }, { semester: p.copiedFrom.semesterCode })}</Badge>}
            {p.publishedAt && (
              <span className="text-xs text-muted">
                {p.publishedBy
                  ? t({ fr: 'Publiée le {date} par {user}', en: 'Published on {date} by {user}', ar: 'نُشرت في {date} بواسطة {user}' }, { date: formatDate(p.publishedAt, 'd MMM yyyy, HH:mm'), user: p.publishedBy })
                  : t({ fr: 'Publiée le {date}', en: 'Published on {date}', ar: 'نُشرت في {date}' }, { date: formatDate(p.publishedAt, 'd MMM yyyy, HH:mm') })}
              </span>
            )}
          </>
        }
        actions={
          <>
            <ExportButton path={`/exports/assignments/${p.id}`} query={{ format: 'pdf' }} label={t({ fr: 'Tableau PDF', en: 'PDF table', ar: 'جدول PDF' })} />
            <ExportButton path={`/exports/assignments/${p.id}`} query={{ format: 'csv' }} label="CSV" />
            {p.permissions.canPublish && (
              <Button
                variant="primary"
                icon={<Send className="size-4" />}
                loading={publish.isPending}
                onClick={async () => {
                  try {
                    await publish.mutateAsync({ planId: p.id });
                    toast({
                      title: t({ fr: 'Attribution publiée', en: 'Allocation published', ar: 'تم نشر التخصيص' }),
                      description: t({ fr: 'Les chefs de département sont notifiés ; leurs salles sont visibles dans R2.', en: 'Department heads are notified; their rooms are visible in R2.', ar: 'يتم إعلام رؤساء الأقسام؛ وتظهر قاعاتهم في R2.' }),
                      tone: 'success',
                    });
                  } catch (err) {
                    toast({ title: t({ fr: 'Publication impossible', en: 'Unable to publish', ar: 'تعذّر النشر' }), description: errorMessage(err, m), tone: 'error' });
                  }
                }}
              >
                {t({ fr: 'Valider et publier', en: 'Validate and publish', ar: 'اعتماد ونشر' })}
              </Button>
            )}
          </>
        }
      />
      <Panel className="mb-4" title={t({ fr: 'W1 — Attribution des salles pour le semestre', en: 'W1 — Room allocation for the semester', ar: 'W1 — تخصيص القاعات للسداسي' })}>
        <WorkflowTimeline steps={p.timeline} />
      </Panel>
      {p.status === 'published' && p.permissions.canEdit && (
        <div className="mb-4">
          <Alert tone="info" title={t({ fr: 'Attribution publiée', en: 'Allocation published', ar: 'تم نشر التخصيص' })}>
            {t({ fr: 'Toute modification est versionnée, tracée avec son motif (RG-16) et notifiée aux chefs de département (AT-04).', en: 'Every change is versioned, logged with its reason (RG-16) and notified to department heads (AT-04).', ar: 'كل تعديل يُحفظ بإصداره ويُسجَّل مع سببه (RG-16) ويُبلَّغ إلى رؤساء الأقسام (AT-04).' })}
          </Alert>
        </div>
      )}
      <Panel flush title={t({ fr: 'Salles de la faculté', en: 'Faculty rooms', ar: 'قاعات الكلية' })} description={t({ fr: 'Un département ne peut pas recevoir un créneau déjà attribué à un autre sur le même amphi (AT-02).', en: 'A department cannot receive a slot already allocated to another on the same lecture hall (AT-02).', ar: 'لا يمكن أن يحصل قسم على فترة مخصصة بالفعل لقسم آخر في المدرج نفسه (AT-02).' })}>
        <div className="overflow-x-auto">
          <Table>
            <THead>
              <TR>
                <TH>{t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}</TH>
                <TH>{t({ fr: 'Attribution', en: 'Allocation', ar: 'التخصيص' })}</TH>
                <TH>{t({ fr: 'Créneaux hebdomadaires partagés', en: 'Shared weekly slots', ar: 'الفترات الأسبوعية المشتركة' })}</TH>
                {p.permissions.canEdit && <TH className="w-48">{t({ fr: 'Action', en: 'Action', ar: 'الإجراء' })}</TH>}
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
