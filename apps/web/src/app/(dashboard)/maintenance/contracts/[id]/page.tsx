'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { CalendarSync, Check, CircleSlash, PenLine, Receipt, Ticket } from 'lucide-react';
import { MAINTENANCE_URGENCIES, type MaintenanceUrgency, type PreventiveTask, type PreventiveTaskState } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { useContract, useContractActions, useTaskActions } from '@/features/contracts/api';
import { useRooms } from '@/features/rooms/api';
import { useI18n } from '@/providers/i18n-provider';
import { ContractForm } from '@/components/contracts/contract-form';
import { ExpenseDialog } from '@/components/contracts/expense-dialog';
import { ContractStateBadge, TaskStateBadge } from '@/components/property/property-ui';
import { RequireRole } from '@/components/layout/require-role';
import { MaintenanceStatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { formatDate, formatMoney } from '@/lib/utils';

type TaskDialog = { kind: 'ticket' | 'complete' | 'skip'; task: PreventiveTask } | null;

function TicketForm({ task, onDone }: { task: PreventiveTask; onDone: () => void }) {
  const { m, t } = useI18n();
  const rooms = useRooms({ buildingId: task.building.id, pageSize: 100, sort: 'code' });
  const actions = useTaskActions();
  const toast = useToast();
  const [roomId, setRoomId] = useState('');
  const [urgency, setUrgency] = useState<MaintenanceUrgency>('normal');
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-2">
        {t({
          fr: 'La visite devient un ticket du circuit de maintenance (planification, blocage éventuel de la salle, intervention, réception).',
          en: 'The visit becomes a ticket in the maintenance workflow (scheduling, possible room blocking, intervention, acceptance).',
          ar: 'تتحول الزيارة إلى تذكرة ضمن مسار الصيانة (الجدولة، والحجز المحتمل للقاعة، والتدخل، والاستلام).',
        })}
      </p>
      <Field label={t({ fr: 'Salle ({building})', en: 'Room ({building})', ar: 'القاعة ({building})' }, { building: task.building.name })}>
        {(p) => (
          <Select {...p} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            <option value="">{t({ fr: 'Choisir la salle / local technique…', en: 'Choose the room / technical area…', ar: 'اختر القاعة / المحل التقني…' })}</option>
            {rooms.data?.data.map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} — {r.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t({ fr: 'Urgence', en: 'Urgency', ar: 'الاستعجال' })}>
        {(p) => (
          <Select {...p} value={urgency} onChange={(e) => setUrgency(e.target.value as MaintenanceUrgency)}>
            {MAINTENANCE_URGENCIES.map((u) => (
              <option key={u} value={u}>
                {m.urgency[u]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div className="flex justify-end">
        <Button
          variant="primary"
          disabled={!roomId}
          loading={actions.ticket.isPending}
          onClick={() =>
            actions.ticket.mutate(
              { id: task.id, roomId, urgency },
              {
                onSuccess: (created) => {
                  toast({
                    title: t(
                      { fr: 'Ticket {number} créé', en: 'Ticket {number} created', ar: 'تم إنشاء التذكرة {number}' },
                      { number: created.ticket?.ticketNumber ?? '' },
                    ),
                    tone: 'success',
                  });
                  onDone();
                },
                onError: (e) => toast({ title: t({ fr: 'Création impossible', en: 'Unable to create', ar: 'تعذّر الإنشاء' }), description: e.message, tone: 'error' }),
              },
            )
          }
        >
          {t({ fr: 'Créer le ticket', en: 'Create the ticket', ar: 'إنشاء التذكرة' })}
        </Button>
      </div>
    </div>
  );
}

function ContractDetail() {
  const { m, t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const contract = useContract(id);
  const actions = useContractActions(id);
  const taskActions = useTaskActions();
  const toast = useToast();
  const [taskFilter, setTaskFilter] = useState<'open' | 'done' | 'all'>('open');
  const [taskDialog, setTaskDialog] = useState<TaskDialog>(null);
  const [notes, setNotes] = useState('');
  const [amount, setAmount] = useState('');
  const [invoice, setInvoice] = useState('');
  const [editing, setEditing] = useState(false);
  const [expense, setExpense] = useState(false);
  const c = contract.data;

  const tasks = useMemo(() => {
    const open: PreventiveTaskState[] = ['planned', 'overdue'];
    return (c?.tasks ?? []).filter((task) => (taskFilter === 'all' ? true : taskFilter === 'open' ? open.includes(task.state) : !open.includes(task.state)));
  }, [c, taskFilter]);
  const closeTask = () => {
    setTaskDialog(null);
    setNotes('');
    setAmount('');
    setInvoice('');
  };
  const fail = (e: Error) =>
    toast({ title: t({ fr: 'Action impossible', en: 'Action failed', ar: 'تعذّر تنفيذ الإجراء' }), description: e.message, tone: 'error' });

  if (contract.isLoading) return <LoadingBlock />;
  if (contract.error || !c) return <ErrorState error={contract.error} onRetry={() => contract.refetch()} />;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Contrats de maintenance', en: 'Maintenance contracts', ar: 'عقود الصيانة' }), href: '/maintenance/contracts' },
          { label: c.reference },
        ]}
        title={c.title}
        meta={
          <>
            <ContractStateBadge state={c.state} />
            <span className="text-xs text-muted">
              {c.reference} · {c.providerName}
            </span>
          </>
        }
        actions={
          c.canManage && (
            <>
              <Button icon={<Receipt className="size-4" />} onClick={() => setExpense(true)}>
                {t({ fr: 'Dépense', en: 'Expense', ar: 'نفقة' })}
              </Button>
              <Button
                icon={<CalendarSync className="size-4" />}
                loading={actions.schedule.isPending}
                onClick={() =>
                  actions.schedule.mutate(undefined, {
                    onSuccess: (r) =>
                      toast({
                        title: t({ fr: 'Échéancier mis à jour', en: 'Schedule updated', ar: 'تم تحديث الجدول' }),
                        description: t(
                          { fr: '{generated} visite(s) ajoutée(s), {cancelled} annulée(s).', en: '{generated} visit(s) added, {cancelled} cancelled.', ar: 'أُضيفت {generated} زيارة، وأُلغيت {cancelled}.' },
                          { generated: r.generated, cancelled: r.cancelled },
                        ),
                        tone: 'success',
                      }),
                    onError: fail,
                  })
                }
              >
                {t({ fr: 'Régénérer l’échéancier', en: 'Regenerate the schedule', ar: 'إعادة توليد الجدول' })}
              </Button>
              <Button variant="primary" icon={<PenLine className="size-4" />} onClick={() => setEditing(true)}>
                {m.common.edit}
              </Button>
            </>
          )
        }
      />
      {!c.canManage && (
        <div className="mb-4">
          <Alert tone="info">
            {t({
              fr: 'Consultation seule : ce contrat couvre des bâtiments hors de votre périmètre.',
              en: 'Read-only: this contract covers buildings outside your scope.',
              ar: 'عرض فقط: يغطي هذا العقد مباني خارج نطاقك.',
            })}
          </Alert>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Panel
            title={t({ fr: 'Échéancier des visites préventives', en: 'Preventive visit schedule', ar: 'جدول الزيارات الوقائية' })}
            description={t(
              {
                fr: '{planned} à venir · {overdue} en retard · {done} réalisée(s)',
                en: '{planned} upcoming · {overdue} overdue · {done} completed',
                ar: '{planned} قادمة · {overdue} متأخرة · {done} منجزة',
              },
              { planned: c.plannedTasks, overdue: c.overdueTasks, done: c.doneTasks },
            )}
            actions={
              <Segmented
                ariaLabel={t({ fr: 'Filtre des visites', en: 'Visit filter', ar: 'تصفية الزيارات' })}
                value={taskFilter}
                onChange={setTaskFilter}
                options={[
                  { value: 'open', label: t({ fr: 'À faire', en: 'To do', ar: 'للإنجاز' }) },
                  { value: 'done', label: t({ fr: 'Historique', en: 'History', ar: 'السجل' }) },
                  { value: 'all', label: t({ fr: 'Toutes', en: 'All', ar: 'الكل' }) },
                ]}
              />
            }
            flush
          >
            {tasks.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-subtle text-xs text-muted">
                    <tr>
                      <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Échéance', en: 'Due date', ar: 'تاريخ الاستحقاق' })}</th>
                      <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })}</th>
                      <th className="px-4 py-2 text-start font-medium">{t({ fr: 'État', en: 'Status', ar: 'الحالة' })}</th>
                      <th className="px-4 py-2 text-start font-medium">{t({ fr: 'Ticket', en: 'Ticket', ar: 'التذكرة' })}</th>
                      <th className="px-4 py-2 text-end font-medium">{t({ fr: 'Actions', en: 'Actions', ar: 'إجراءات' })}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {tasks.map((task) => (
                      <tr key={task.id}>
                        <td className="whitespace-nowrap px-4 py-2.5 font-medium text-ink">
                          <span dir="ltr">{formatDate(`${task.dueOn}T12:00`, 'EEE d MMM yyyy')}</span>
                        </td>
                        <td className="px-4 py-2.5 text-ink-2">{task.building.name}</td>
                        <td className="px-4 py-2.5">
                          <TaskStateBadge state={task.state} />
                          {task.notes && (
                            <p className="mt-0.5 max-w-xs truncate text-[11px] text-muted" title={task.notes}>
                              {task.notes}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          {task.ticket ? (
                            <Link href={`/maintenance/${task.ticket.id}`} className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline">
                              {task.ticket.ticketNumber} <MaintenanceStatusBadge status={task.ticket.status} />
                            </Link>
                          ) : (
                            <span className="text-xs text-faint">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-end">
                          {c.canManage && task.status === 'planned' && (
                            <div className="inline-flex gap-1">
                              {!task.ticket && (
                                <Button size="sm" variant="ghost" icon={<Ticket className="size-3.5" />} onClick={() => setTaskDialog({ kind: 'ticket', task })}>
                                  {t({ fr: 'Ticket', en: 'Ticket', ar: 'تذكرة' })}
                                </Button>
                              )}
                              <Button size="sm" variant="subtle" icon={<Check className="size-3.5" />} onClick={() => setTaskDialog({ kind: 'complete', task })}>
                                {t({ fr: 'Réalisée', en: 'Completed', ar: 'منجزة' })}
                              </Button>
                              <Button size="sm" variant="ghost" aria-label={t({ fr: 'Non réalisée', en: 'Not carried out', ar: 'غير منجزة' })} onClick={() => setTaskDialog({ kind: 'skip', task })}>
                                <CircleSlash className="size-3.5" />
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title={
                  taskFilter === 'open'
                    ? t({ fr: 'Aucune visite à faire', en: 'No visits to do', ar: 'لا توجد زيارات للإنجاز' })
                    : t({ fr: 'Aucune visite', en: 'No visits', ar: 'لا توجد زيارات' })
                }
                description={
                  c.status !== 'active'
                    ? t({
                        fr: 'Les visites ne sont planifiées que pour un contrat actif.',
                        en: 'Visits are only scheduled for an active contract.',
                        ar: 'لا تُجدول الزيارات إلا لعقد ساري.',
                      })
                    : undefined
                }
              />
            )}
          </Panel>

          <Panel title={t({ fr: 'Dépenses ({count})', en: 'Expenses ({count})', ar: 'النفقات ({count})' }, { count: c.expenses.length })} flush>
            {c.expenses.length ? (
              <ul className="divide-y divide-line">
                {c.expenses.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="w-28 text-xs text-muted">
                      <span dir="ltr">{formatDate(`${e.incurredOn}T12:00`, 'd MMM yyyy')}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ink">{e.description}</span>
                      <span className="text-[11px] text-muted">
                        {m.expenseKind[e.kind]} · {e.building.code}
                        {e.ticket ? ` · ${e.ticket.ticketNumber}` : ''}
                        {e.invoiceReference
                          ? ` ${t({ fr: '· facture {reference}', en: '· invoice {reference}', ar: '· فاتورة {reference}' }, { reference: e.invoiceReference })}`
                          : ''}
                      </span>
                    </span>
                    <span className="font-medium tabular">
                      <span dir="ltr">{formatMoney(e.amount)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title={t({ fr: 'Aucune dépense enregistrée', en: 'No expenses recorded', ar: 'لا توجد نفقات مسجّلة' })} className="py-8" />
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title={t({ fr: 'Contrat', en: 'Contract', ar: 'العقد' })}>
            <DescriptionList
              className="grid-cols-1 sm:grid-cols-1"
              items={[
                {
                  label: t({ fr: 'Période', en: 'Period', ar: 'الفترة' }),
                  value: (
                    <span dir="ltr">
                      {formatDate(`${c.startsOn}T12:00`, 'd MMM yyyy')} → {formatDate(`${c.endsOn}T12:00`, 'd MMM yyyy')}
                    </span>
                  ),
                },
                { label: t({ fr: 'Fréquence', en: 'Frequency', ar: 'التواتر' }), value: m.contractFrequency[c.frequency] },
                { label: t({ fr: 'Catégorie', en: 'Category', ar: 'الفئة' }), value: m.category[c.category] },
                { label: t({ fr: 'Montant annuel', en: 'Annual amount', ar: 'المبلغ السنوي' }), value: formatMoney(c.annualAmount) },
                {
                  label: t({ fr: 'Prestataire', en: 'Provider', ar: 'المزوّد' }),
                  value: `${c.providerName}${c.providerContact ? ` — ${c.providerContact}` : ''}`,
                },
                {
                  label: t({ fr: 'Bâtiments couverts', en: 'Covered buildings', ar: 'المباني المشمولة' }),
                  value: c.buildings.map((b) => (
                    <Link key={b.id} href={`/property/buildings/${b.id}`} className="me-2 hover:text-brand-700">
                      {b.name}
                    </Link>
                  )),
                },
                ...(c.coveredAssets ? [{ label: t({ fr: 'Équipements couverts', en: 'Covered equipment', ar: 'التجهيزات المشمولة' }), value: c.coveredAssets }] : []),
              ]}
            />
            {c.description && <p className="mt-3 border-t border-line pt-3 text-[13px] text-ink-2">{c.description}</p>}
          </Panel>
          <Panel
            title={t({ fr: 'Coûts par année', en: 'Costs by year', ar: 'التكاليف حسب السنة' })}
            description={t({
              fr: 'Dépenses enregistrées + devis approuvés des tickets liés sans dépense',
              en: 'Recorded expenses + approved quotes for linked tickets with no expense',
              ar: 'النفقات المسجّلة + عروض الأسعار المعتمدة للتذاكر المرتبطة دون نفقة',
            })}
          >
            {c.costByYear.length ? (
              <ul className="space-y-1.5 text-sm">
                {c.costByYear.map((y) => (
                  <li key={y.year} className="flex justify-between">
                    <span className="text-ink-2">{y.year}</span>
                    <span className="font-medium tabular">
                      <span dir="ltr">{formatMoney(y.amount)}</span>
                    </span>
                  </li>
                ))}
                <li className="flex justify-between border-t border-line pt-1.5 font-semibold">
                  <span>{t({ fr: 'Total', en: 'Total', ar: 'المجموع' })}</span>
                  <span className="tabular">
                    <span dir="ltr">{formatMoney(c.spentTotal)}</span>
                  </span>
                </li>
              </ul>
            ) : (
              <p className="text-sm text-muted">{t({ fr: 'Aucun coût enregistré.', en: 'No costs recorded.', ar: 'لا توجد تكاليف مسجّلة.' })}</p>
            )}
          </Panel>
        </div>
      </div>

      <Dialog
        open={taskDialog?.kind === 'ticket'}
        onClose={closeTask}
        title={t({ fr: 'Créer un ticket pour la visite', en: 'Create a ticket for the visit', ar: 'إنشاء تذكرة للزيارة' })}
        size="sm"
      >
        {taskDialog?.kind === 'ticket' && <TicketForm task={taskDialog.task} onDone={closeTask} />}
      </Dialog>

      <Dialog
        open={taskDialog?.kind === 'complete'}
        onClose={closeTask}
        title={t({ fr: 'Visite réalisée', en: 'Visit completed', ar: 'زيارة منجزة' })}
        size="sm"
      >
        <div className="space-y-3">
          <Field label={t({ fr: 'Compte rendu', en: 'Report', ar: 'التقرير' })}>
            {(p) => <Textarea {...p} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t({ fr: 'Coût de la visite (DZD)', en: 'Visit cost (DZD)', ar: 'تكلفة الزيارة (دج)' })} hint={t({ fr: 'Enregistré comme dépense', en: 'Recorded as an expense', ar: 'تُسجَّل كنفقة' })}>
              {(p) => <Input {...p} dir="ltr" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />}
            </Field>
            <Field label={t({ fr: 'N° de facture', en: 'Invoice no.', ar: 'رقم الفاتورة' })}>
              {(p) => <Input {...p} dir="ltr" value={invoice} onChange={(e) => setInvoice(e.target.value)} />}
            </Field>
          </div>
          <div className="flex justify-end">
            <Button
              variant="primary"
              loading={taskActions.complete.isPending}
              onClick={() =>
                taskDialog &&
                taskActions.complete.mutate(
                  { id: taskDialog.task.id, notes: notes || undefined, amount: amount ? Number(amount) : null, invoiceReference: invoice || undefined },
                  {
                    onSuccess: () => {
                      toast({ title: t({ fr: 'Visite enregistrée', en: 'Visit recorded', ar: 'تم تسجيل الزيارة' }), tone: 'success' });
                      closeTask();
                    },
                    onError: fail,
                  },
                )
              }
            >
              {m.common.save}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={taskDialog?.kind === 'skip'}
        onClose={closeTask}
        title={t({ fr: 'Visite non réalisée', en: 'Visit not carried out', ar: 'زيارة غير منجزة' })}
        size="sm"
      >
        <div className="space-y-3">
          <Field label={t({ fr: 'Motif', en: 'Reason', ar: 'السبب' })} required>
            {(p) => <Textarea {...p} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}
          </Field>
          <div className="flex justify-end">
            <Button
              variant="danger"
              disabled={notes.trim().length < 3}
              loading={taskActions.skip.isPending}
              onClick={() => taskDialog && taskActions.skip.mutate({ id: taskDialog.task.id, notes: notes.trim() }, { onSuccess: closeTask, onError: fail })}
            >
              {m.common.confirm}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={editing} onClose={() => setEditing(false)} title={t({ fr: 'Modifier {reference}', en: 'Edit {reference}', ar: 'تعديل {reference}' }, { reference: c.reference })} size="lg">
        <ContractForm
          initial={c}
          submitLabel={m.common.save}
          onSubmit={async (values) => {
            const { reference, ...input } = values;
            void reference; // immutable after creation
            try {
              await actions.update.mutateAsync(input);
              toast({
                title: t({ fr: 'Contrat mis à jour', en: 'Contract updated', ar: 'تم تحديث العقد' }),
                description: t({ fr: 'L’échéancier a été ajusté.', en: 'The schedule has been adjusted.', ar: 'تم تعديل الجدول.' }),
                tone: 'success',
              });
              setEditing(false);
            } catch (err) {
              fail(err as Error);
              throw err;
            }
          }}
        />
      </Dialog>

      {expense && <ExpenseDialog open={expense} onClose={() => setExpense(false)} contract={{ id: c.id, reference: c.reference, category: c.category, buildings: c.buildings }} />}
    </>
  );
}

export default function ContractPage() {
  return (
    <RequireRole allow={can.manageProperty}>
      <ContractDetail />
    </RequireRole>
  );
}
