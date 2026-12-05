'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { Download, Lock, Plus, Printer, Ticket, Trash2 } from 'lucide-react';
import {
  CONDITION_RATINGS,
  MAINTENANCE_CATEGORIES,
  MAINTENANCE_URGENCIES,
  LEGACY_URGENCY_MAP,
  RISK_LEVELS,
  type RiskLevel,
  type AssessmentFinding,
  type ConditionRating,
  type MaintenanceCategory,
  type MaintenanceUrgency,
} from '@r13/shared';
import { useAssessment, useAssessmentActions, usePropertyBuilding } from '@/features/property/api';
import { ConditionBadge, money } from '@/components/property/property-ui';
import { MaintenanceStatusBadge, RiskBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/providers/i18n-provider';
import { ApiError } from '@/lib/api-client';
import { downloadCsv } from '@/lib/export';
import { floorLabel, formatDate, formatDateTime } from '@/lib/utils';

const emptyFinding = { roomId: '', category: 'other', rating: 'fair', risk: 'medium', description: '', recommendedAction: '', estimatedCost: '' };

export default function AssessmentPage() {
  const { m, t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const assessment = useAssessment(id);
  const a = assessment.data;
  const building = usePropertyBuilding(a?.building.id);
  const actions = useAssessmentActions(id);
  const toast = useToast();
  const [findingForm, setFindingForm] = useState<typeof emptyFinding | null>(null);
  const [ticketFor, setTicketFor] = useState<AssessmentFinding | null>(null);
  const [ticketRoom, setTicketRoom] = useState('');
  const [ticketUrgency, setTicketUrgency] = useState<MaintenanceUrgency>('normal');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const rooms = building.data?.floors.flatMap((f) => f.rooms.map((r) => ({ ...r, level: f.level }))) ?? [];

  const onError = (err: unknown) => {
    if (err instanceof ApiError) setErrors(err.fieldErrors);
    toast({ title: t({ fr: 'Action impossible', en: 'Action failed', ar: 'تعذّر تنفيذ الإجراء' }), description: err instanceof Error ? err.message : undefined, tone: 'error' });
  };

  if (assessment.isLoading) return <LoadingBlock />;
  if (assessment.error || !a) return <ErrorState error={assessment.error} onRetry={() => assessment.refetch()} />;
  const editable = a.canEdit && a.status === 'draft';

  function exportFindings() {
    downloadCsv(
      `etat-des-lieux-${a!.building.code}-${a!.year}.csv`,
      [
        t({ fr: 'Salle', en: 'Room', ar: 'القاعة' }),
        t({ fr: 'Niveau', en: 'Floor', ar: 'الطابق' }),
        t({ fr: 'Catégorie', en: 'Category', ar: 'الفئة' }),
        t({ fr: 'État', en: 'Condition', ar: 'الحالة' }),
        t({ fr: 'Risque', en: 'Risk', ar: 'الخطر' }),
        t({ fr: 'Constat', en: 'Finding', ar: 'الملاحظة' }),
        t({ fr: 'Action recommandée', en: 'Recommended action', ar: 'الإجراء الموصى به' }),
        t({ fr: 'Coût estimé (DZD)', en: 'Estimated cost (DZD)', ar: 'التكلفة المقدرة (دج)' }),
        t({ fr: 'Ticket', en: 'Ticket', ar: 'التذكرة' }),
      ],
      a!.findings.map((f) => [
        f.room?.code ?? '',
        f.floorLevel === null ? '' : floorLabel(f.floorLevel),
        m.category[f.category],
        m.conditionRating[f.rating],
        m.risk[f.risk],
        f.description,
        f.recommendedAction ?? '',
        f.estimatedCost,
        f.ticket?.ticketNumber ?? '',
      ]),
    );
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Patrimoine', en: 'Property', ar: 'الممتلكات' }), href: '/property' },
          { label: a.building.name, href: `/property/buildings/${a.building.id}` },
          { label: t({ fr: 'État des lieux {year}', en: 'Condition assessment {year}', ar: 'تقييم الحالة {year}' }, { year: a.year }) },
        ]}
        title={t({ fr: 'État des lieux {year} — {building}', en: 'Condition assessment {year} — {building}', ar: 'تقييم الحالة {year} — {building}' }, { year: a.year, building: a.building.name })}
        meta={
          <>
            <ConditionBadge rating={a.overallRating} />
            <span className="text-xs text-muted">
              {a.status === 'completed'
                ? t({ fr: 'Clôturé le {date}', en: 'Closed on {date}', ar: 'أُغلق في {date}' }, { date: formatDateTime(a.completedAt!) })
                : t({ fr: 'Brouillon', en: 'Draft', ar: 'مسودة' })}
            </span>
          </>
        }
        actions={
          <>
            <Button icon={<Download className="size-4" />} onClick={exportFindings}>
              CSV
            </Button>
            <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
              {t({ fr: 'Imprimer le rapport', en: 'Print report', ar: 'طباعة التقرير' })}
            </Button>
            {editable && (
              <Button
                variant="primary"
                icon={<Lock className="size-4" />}
                loading={actions.complete.isPending}
                onClick={() => {
                  if (window.confirm(t({ fr: 'Clôturer cet état des lieux ? Il ne pourra plus être modifié (les tickets restent possibles).', en: 'Close this condition assessment? It can no longer be edited (tickets remain possible).', ar: 'هل تريد إغلاق تقييم الحالة هذا؟ لن يكون قابلًا للتعديل بعد ذلك (تبقى التذاكر ممكنة).' }))) {
                    actions.complete.mutate(undefined, { onSuccess: () => toast({ title: t({ fr: 'État des lieux clôturé', en: 'Condition assessment closed', ar: 'تم إغلاق تقييم الحالة' }), tone: 'success' }), onError });
                  }
                }}
              >
                {t({ fr: 'Clôturer', en: 'Close', ar: 'إغلاق' })}
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel
          title={t({ fr: 'Constats ({count})', en: 'Findings ({count})', ar: 'الملاحظات ({count})' }, { count: a.findings.length })}
          description={t({ fr: 'Triés par niveau de risque', en: 'Sorted by risk level', ar: 'مرتبة حسب مستوى الخطر' })}
          actions={editable && <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => { setErrors({}); setFindingForm({ ...emptyFinding }); }}>{t({ fr: 'Ajouter un constat', en: 'Add a finding', ar: 'إضافة ملاحظة' })}</Button>}
          flush
        >
          {a.findings.length ? (
            <ul className="divide-y divide-line">
              {a.findings.map((f) => (
                <li key={f.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <RiskBadge risk={f.risk} />
                    <ConditionBadge rating={f.rating} />
                    <span className="text-xs text-muted">
                      {m.category[f.category]}
                      {f.room ? ` · ${f.room.code}` : ''}
                      {f.floorLevel !== null ? ` · ${floorLabel(f.floorLevel)}` : ''}
                    </span>
                    {f.estimatedCost !== null && <span dir="ltr" className="ms-auto text-xs text-ink-2 tabular">{money(f.estimatedCost)}</span>}
                  </div>
                  <p className="mt-1.5 text-sm text-ink">{f.description}</p>
                  {f.recommendedAction && (
                    <p className="mt-1 text-[13px] text-ink-2">
                      <span className="inline-block rtl:rotate-180" aria-hidden>→</span> {f.recommendedAction}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2 print:hidden">
                    {f.ticket ? (
                      <Link href={`/maintenance/${f.ticket.id}`} className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline">
                        <Ticket className="size-3.5" /> {f.ticket.ticketNumber}
                        <MaintenanceStatusBadge status={f.ticket.status} />
                      </Link>
                    ) : (
                      a.canEdit && (
                        <Button
                          size="sm"
                          variant="subtle"
                          icon={<Ticket className="size-3.5" />}
                          onClick={() => {
                            setTicketFor(f);
                            setTicketRoom(f.room?.id ?? '');
                            setTicketUrgency(LEGACY_URGENCY_MAP[f.risk]);
                          }}
                        >
                          {t({ fr: 'Créer un ticket', en: 'Create a ticket', ar: 'إنشاء تذكرة' })}
                        </Button>
                      )
                    )}
                    {editable && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t({ fr: 'Supprimer le constat', en: 'Delete the finding', ar: 'حذف الملاحظة' })}
                        onClick={() => window.confirm(t({ fr: 'Supprimer ce constat ?', en: 'Delete this finding?', ar: 'هل تريد حذف هذه الملاحظة؟' })) && actions.removeFinding.mutate(f.id, { onError })}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title={t({ fr: 'Aucun constat', en: 'No findings', ar: 'لا توجد ملاحظات' })}
              description={editable ? t({ fr: 'Ajoutez les constats relevés pendant l’inspection.', en: 'Add the findings recorded during the inspection.', ar: 'أضف الملاحظات المسجلة أثناء المعاينة.' }) : undefined}
            />
          )}
        </Panel>

        <div className="space-y-6">
          <Panel title={t({ fr: 'Inspection', en: 'Inspection', ar: 'المعاينة' })}>
            <DescriptionList
              className="grid-cols-1 sm:grid-cols-1"
              items={[
                { label: t({ fr: 'Date', en: 'Date', ar: 'التاريخ' }), value: formatDate(`${a.inspectionDate}T12:00`, 'd MMMM yyyy') },
                { label: t({ fr: 'Inspecteur responsable', en: 'Lead inspector', ar: 'المفتش المسؤول' }), value: a.inspectorName },
                { label: t({ fr: 'Saisi par', en: 'Entered by', ar: 'أدخله' }), value: a.createdBy ? `${a.createdBy.firstName} ${a.createdBy.lastName}` : '—' },
                { label: t({ fr: 'Coût estimé des actions', en: 'Estimated cost of actions', ar: 'التكلفة المقدرة للإجراءات' }), value: a.estimatedCost ? <span dir="ltr">{money(a.estimatedCost)}</span> : '—' },
                { label: t({ fr: 'Tickets ouverts depuis les constats', en: 'Tickets opened from findings', ar: 'التذاكر المفتوحة من الملاحظات' }), value: `${a.linkedTicketCount} / ${a.findingCount}` },
              ]}
            />
            {a.summary && <p className="mt-3 border-t border-line pt-3 text-[13px] text-ink-2">{a.summary}</p>}
          </Panel>
          {a.previous && (
            <Panel title={t({ fr: 'Comparaison', en: 'Comparison', ar: 'المقارنة' })}>
              <p className="flex items-center gap-2 text-sm text-ink-2">
                {a.previous.year} : <ConditionBadge rating={a.previous.overallRating} /> <span className="inline-block rtl:rotate-180" aria-hidden>→</span> {a.year} : <ConditionBadge rating={a.overallRating} />
              </p>
              <Link href={`/property/assessments/${a.previous.id}`} className="mt-2 inline-block text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
                {t({ fr: 'Voir l’état des lieux {year}', en: 'View the {year} condition assessment', ar: 'عرض تقييم حالة {year}' }, { year: a.previous.year })}
              </Link>
            </Panel>
          )}
          {!a.canEdit && <Alert tone="info">{t({ fr: 'Consultation seule : ce bâtiment est hors de votre périmètre de gestion.', en: 'Read-only: this building is outside your management scope.', ar: 'للعرض فقط: هذا المبنى خارج نطاق إدارتك.' })}</Alert>}
        </div>
      </div>

      <Dialog open={!!findingForm} onClose={() => setFindingForm(null)} title={t({ fr: 'Nouveau constat', en: 'New finding', ar: 'ملاحظة جديدة' })} size="md">
        {findingForm && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              actions.addFinding.mutate(
                {
                  roomId: findingForm.roomId || null,
                  category: findingForm.category as MaintenanceCategory,
                  rating: findingForm.rating as ConditionRating,
                  risk: findingForm.risk as RiskLevel,
                  description: findingForm.description,
                  recommendedAction: findingForm.recommendedAction || null,
                  estimatedCost: findingForm.estimatedCost ? Number(findingForm.estimatedCost) : null,
                },
                { onSuccess: () => setFindingForm(null), onError },
              );
            }}
          >
            <Field label={t({ fr: 'Salle concernée', en: 'Room concerned', ar: 'القاعة المعنية' })}>
              {(p) => (
                <Select {...p} value={findingForm.roomId} onChange={(e) => setFindingForm({ ...findingForm, roomId: e.target.value })}>
                  <option value="">{t({ fr: 'Parties communes / bâtiment', en: 'Common areas / building', ar: 'المرافق المشتركة / المبنى' })}</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name} ({floorLabel(r.level)})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label={t({ fr: 'Catégorie', en: 'Category', ar: 'الفئة' })}>
                {(p) => (
                  <Select {...p} value={findingForm.category} onChange={(e) => setFindingForm({ ...findingForm, category: e.target.value })}>
                    {MAINTENANCE_CATEGORIES.map((c) => <option key={c} value={c}>{m.category[c]}</option>)}
                  </Select>
                )}
              </Field>
              <Field label={t({ fr: 'État', en: 'Condition', ar: 'الحالة' })}>
                {(p) => (
                  <Select {...p} value={findingForm.rating} onChange={(e) => setFindingForm({ ...findingForm, rating: e.target.value })}>
                    {CONDITION_RATINGS.map((c) => <option key={c} value={c}>{m.conditionRating[c]}</option>)}
                  </Select>
                )}
              </Field>
              <Field label={t({ fr: 'Risque', en: 'Risk', ar: 'الخطر' })}>
                {(p) => (
                  <Select {...p} value={findingForm.risk} onChange={(e) => setFindingForm({ ...findingForm, risk: e.target.value })}>
                    {RISK_LEVELS.map((c) => <option key={c} value={c}>{m.risk[c]}</option>)}
                  </Select>
                )}
              </Field>
            </div>
            <Field label={t({ fr: 'Constat', en: 'Finding', ar: 'الملاحظة' })} required error={errors.description}>
              {(p) => <Textarea {...p} rows={3} value={findingForm.description} onChange={(e) => setFindingForm({ ...findingForm, description: e.target.value })} />}
            </Field>
            <Field label={t({ fr: 'Action recommandée', en: 'Recommended action', ar: 'الإجراء الموصى به' })}>
              {(p) => <Textarea {...p} rows={2} value={findingForm.recommendedAction} onChange={(e) => setFindingForm({ ...findingForm, recommendedAction: e.target.value })} />}
            </Field>
            <Field label={t({ fr: 'Coût estimé (DZD)', en: 'Estimated cost (DZD)', ar: 'التكلفة المقدرة (دج)' })} error={errors.estimatedCost}>
              {(p) => <Input {...p} dir="ltr" type="number" min={0} value={findingForm.estimatedCost} onChange={(e) => setFindingForm({ ...findingForm, estimatedCost: e.target.value })} />}
            </Field>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={actions.addFinding.isPending} disabled={findingForm.description.trim().length < 3}>
                {t({ fr: 'Ajouter', en: 'Add', ar: 'إضافة' })}
              </Button>
            </div>
          </form>
        )}
      </Dialog>

      <Dialog open={!!ticketFor} onClose={() => setTicketFor(null)} title={t({ fr: 'Créer un ticket de maintenance', en: 'Create a maintenance ticket', ar: 'إنشاء تذكرة صيانة' })} size="sm">
        {ticketFor && (
          <div className="space-y-3">
            <p className="text-sm text-ink-2">{t({ fr: 'Le ticket suit le circuit de maintenance habituel (qualification, planification, intervention, réception).', en: 'The ticket follows the usual maintenance workflow (qualification, planning, intervention, acceptance).', ar: 'تتبع التذكرة مسار الصيانة المعتاد (التصنيف، التخطيط، التدخل، الاستلام).' })}</p>
            <Field label={t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}>
              {(p) => (
                <Select {...p} value={ticketRoom} onChange={(e) => setTicketRoom(e.target.value)}>
                  <option value="">{t({ fr: 'Choisir…', en: 'Choose…', ar: 'اختر…' })}</option>
                  {rooms.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t({ fr: 'Urgence', en: 'Urgency', ar: 'الاستعجال' })}>
              {(p) => (
                <Select {...p} value={ticketUrgency} onChange={(e) => setTicketUrgency(e.target.value as MaintenanceUrgency)}>
                  {MAINTENANCE_URGENCIES.map((u) => <option key={u} value={u}>{m.urgency[u]}</option>)}
                </Select>
              )}
            </Field>
            <div className="flex justify-end">
              <Button
                variant="primary"
                disabled={!ticketRoom}
                loading={actions.createTicket.isPending}
                onClick={() =>
                  actions.createTicket.mutate(
                    { findingId: ticketFor.id, roomId: ticketRoom, urgency: ticketUrgency },
                    { onSuccess: () => { toast({ title: t({ fr: 'Ticket créé', en: 'Ticket created', ar: 'تم إنشاء التذكرة' }), tone: 'success' }); setTicketFor(null); }, onError },
                  )
                }
              >
                {t({ fr: 'Créer le ticket', en: 'Create the ticket', ar: 'إنشاء التذكرة' })}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
