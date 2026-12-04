'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { CalendarSync, Check, CircleSlash, PenLine, Receipt, Ticket } from 'lucide-react';
import { MAINTENANCE_URGENCIES, type MaintenanceUrgency, type PreventiveTask, type PreventiveTaskState } from '@r13/shared';
import { can } from '@/features/auth/permissions';
import { useContract, useContractActions, useTaskActions } from '@/features/contracts/api';
import { useRooms } from '@/features/rooms/api';
import { ContractForm } from '@/components/contracts/contract-form';
import { ExpenseDialog } from '@/components/contracts/expense-dialog';
import { ContractStateBadge, money, TaskStateBadge } from '@/components/property/property-ui';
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
import { m } from '@/lib/i18n';
import { formatDate } from '@/lib/utils';

type TaskDialog = { kind: 'ticket' | 'complete' | 'skip'; task: PreventiveTask } | null;

function TicketForm({ task, onDone }: { task: PreventiveTask; onDone: () => void }) {
  const rooms = useRooms({ buildingId: task.building.id, pageSize: 100, sort: 'code' });
  const actions = useTaskActions();
  const toast = useToast();
  const [roomId, setRoomId] = useState('');
  const [urgency, setUrgency] = useState<MaintenanceUrgency>('normal');
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-2">La visite devient un ticket du circuit de maintenance (planification, blocage éventuel de la salle, intervention, réception).</p>
      <Field label={`Salle (${task.building.name})`}>
        {(p) => (
          <Select {...p} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            <option value="">Choisir la salle / local technique…</option>
            {rooms.data?.data.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}
          </Select>
        )}
      </Field>
      <Field label="Urgence">
        {(p) => (
          <Select {...p} value={urgency} onChange={(e) => setUrgency(e.target.value as MaintenanceUrgency)}>
            {MAINTENANCE_URGENCIES.map((u) => <option key={u} value={u}>{m.urgency[u]}</option>)}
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
              { onSuccess: (t) => { toast({ title: `Ticket ${t.ticket?.ticketNumber ?? ''} créé`, tone: 'success' }); onDone(); }, onError: (e) => toast({ title: 'Création impossible', description: e.message, tone: 'error' }) },
            )
          }
        >
          Créer le ticket
        </Button>
      </div>
    </div>
  );
}

function ContractDetail() {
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
    return (c?.tasks ?? []).filter((t) => (taskFilter === 'all' ? true : taskFilter === 'open' ? open.includes(t.state) : !open.includes(t.state)));
  }, [c, taskFilter]);
  const closeTask = () => {
    setTaskDialog(null);
    setNotes('');
    setAmount('');
    setInvoice('');
  };
  const fail = (e: Error) => toast({ title: 'Action impossible', description: e.message, tone: 'error' });

  if (contract.isLoading) return <LoadingBlock />;
  if (contract.error || !c) return <ErrorState error={contract.error} onRetry={() => contract.refetch()} />;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Contrats de maintenance', href: '/maintenance/contracts' }, { label: c.reference }]}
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
                Dépense
              </Button>
              <Button
                icon={<CalendarSync className="size-4" />}
                loading={actions.schedule.isPending}
                onClick={() => actions.schedule.mutate(undefined, { onSuccess: (r) => toast({ title: 'Échéancier mis à jour', description: `${r.generated} visite(s) ajoutée(s), ${r.cancelled} annulée(s).`, tone: 'success' }), onError: fail })}
              >
                Régénérer l’échéancier
              </Button>
              <Button variant="primary" icon={<PenLine className="size-4" />} onClick={() => setEditing(true)}>
                Modifier
              </Button>
            </>
          )
        }
      />
      {!c.canManage && (
        <div className="mb-4">
          <Alert tone="info">Consultation seule : ce contrat couvre des bâtiments hors de votre périmètre.</Alert>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Panel
            title="Échéancier des visites préventives"
            description={`${c.plannedTasks} à venir · ${c.overdueTasks} en retard · ${c.doneTasks} réalisée(s)`}
            actions={<Segmented ariaLabel="Filtre des visites" value={taskFilter} onChange={setTaskFilter} options={[{ value: 'open', label: 'À faire' }, { value: 'done', label: 'Historique' }, { value: 'all', label: 'Toutes' }]} />}
            flush
          >
            {tasks.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-subtle text-xs text-muted">
                    <tr>
                      <th className="px-4 py-2 text-start font-medium">Échéance</th>
                      <th className="px-4 py-2 text-start font-medium">Bâtiment</th>
                      <th className="px-4 py-2 text-start font-medium">État</th>
                      <th className="px-4 py-2 text-start font-medium">Ticket</th>
                      <th className="px-4 py-2 text-end font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {tasks.map((t) => (
                      <tr key={t.id}>
                        <td className="whitespace-nowrap px-4 py-2.5 font-medium text-ink">{formatDate(`${t.dueOn}T12:00`, 'EEE d MMM yyyy')}</td>
                        <td className="px-4 py-2.5 text-ink-2">{t.building.name}</td>
                        <td className="px-4 py-2.5">
                          <TaskStateBadge state={t.state} />
                          {t.notes && <p className="mt-0.5 max-w-xs truncate text-[11px] text-muted" title={t.notes}>{t.notes}</p>}
                        </td>
                        <td className="px-4 py-2.5">
                          {t.ticket ? (
                            <Link href={`/maintenance/${t.ticket.id}`} className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline">
                              {t.ticket.ticketNumber} <MaintenanceStatusBadge status={t.ticket.status} />
                            </Link>
                          ) : (
                            <span className="text-xs text-faint">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-end">
                          {c.canManage && t.status === 'planned' && (
                            <div className="inline-flex gap-1">
                              {!t.ticket && (
                                <Button size="sm" variant="ghost" icon={<Ticket className="size-3.5" />} onClick={() => setTaskDialog({ kind: 'ticket', task: t })}>
                                  Ticket
                                </Button>
                              )}
                              <Button size="sm" variant="subtle" icon={<Check className="size-3.5" />} onClick={() => setTaskDialog({ kind: 'complete', task: t })}>
                                Réalisée
                              </Button>
                              <Button size="sm" variant="ghost" aria-label="Non réalisée" onClick={() => setTaskDialog({ kind: 'skip', task: t })}>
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
              <EmptyState title={taskFilter === 'open' ? 'Aucune visite à faire' : 'Aucune visite'} description={c.status !== 'active' ? 'Les visites ne sont planifiées que pour un contrat actif.' : undefined} />
            )}
          </Panel>

          <Panel title={`Dépenses (${c.expenses.length})`} flush>
            {c.expenses.length ? (
              <ul className="divide-y divide-line">
                {c.expenses.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="w-28 text-xs text-muted">{formatDate(`${e.incurredOn}T12:00`, 'd MMM yyyy')}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-ink">{e.description}</span>
                      <span className="text-[11px] text-muted">
                        {m.expenseKind[e.kind]} · {e.building.code}
                        {e.ticket ? ` · ${e.ticket.ticketNumber}` : ''}
                        {e.invoiceReference ? ` · facture ${e.invoiceReference}` : ''}
                      </span>
                    </span>
                    <span className="font-medium tabular">{money(e.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Aucune dépense enregistrée" className="py-8" />
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Contrat">
            <DescriptionList
              className="grid-cols-1 sm:grid-cols-1"
              items={[
                { label: 'Période', value: `${formatDate(`${c.startsOn}T12:00`, 'd MMM yyyy')} → ${formatDate(`${c.endsOn}T12:00`, 'd MMM yyyy')}` },
                { label: 'Fréquence', value: m.contractFrequency[c.frequency] },
                { label: 'Catégorie', value: m.category[c.category] },
                { label: 'Montant annuel', value: money(c.annualAmount) },
                { label: 'Prestataire', value: `${c.providerName}${c.providerContact ? ` — ${c.providerContact}` : ''}` },
                { label: 'Bâtiments couverts', value: c.buildings.map((b) => <Link key={b.id} href={`/property/buildings/${b.id}`} className="me-2 hover:text-brand-700">{b.name}</Link>) },
                ...(c.coveredAssets ? [{ label: 'Équipements couverts', value: c.coveredAssets }] : []),
              ]}
            />
            {c.description && <p className="mt-3 border-t border-line pt-3 text-[13px] text-ink-2">{c.description}</p>}
          </Panel>
          <Panel title="Coûts par année" description="Dépenses enregistrées + devis approuvés des tickets liés sans dépense">
            {c.costByYear.length ? (
              <ul className="space-y-1.5 text-sm">
                {c.costByYear.map((y) => (
                  <li key={y.year} className="flex justify-between">
                    <span className="text-ink-2">{y.year}</span>
                    <span className="font-medium tabular">{money(y.amount)}</span>
                  </li>
                ))}
                <li className="flex justify-between border-t border-line pt-1.5 font-semibold">
                  <span>Total</span>
                  <span className="tabular">{money(c.spentTotal)}</span>
                </li>
              </ul>
            ) : (
              <p className="text-sm text-muted">Aucun coût enregistré.</p>
            )}
          </Panel>
        </div>
      </div>

      <Dialog open={taskDialog?.kind === 'ticket'} onClose={closeTask} title="Créer un ticket pour la visite" size="sm">
        {taskDialog?.kind === 'ticket' && <TicketForm task={taskDialog.task} onDone={closeTask} />}
      </Dialog>

      <Dialog open={taskDialog?.kind === 'complete'} onClose={closeTask} title="Visite réalisée" size="sm">
        <div className="space-y-3">
          <Field label="Compte rendu">{(p) => <Textarea {...p} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Coût de la visite (DZD)" hint="Enregistré comme dépense">{(p) => <Input {...p} type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
            <Field label="N° de facture">{(p) => <Input {...p} value={invoice} onChange={(e) => setInvoice(e.target.value)} />}</Field>
          </div>
          <div className="flex justify-end">
            <Button
              variant="primary"
              loading={taskActions.complete.isPending}
              onClick={() =>
                taskDialog &&
                taskActions.complete.mutate(
                  { id: taskDialog.task.id, notes: notes || undefined, amount: amount ? Number(amount) : null, invoiceReference: invoice || undefined },
                  { onSuccess: () => { toast({ title: 'Visite enregistrée', tone: 'success' }); closeTask(); }, onError: fail },
                )
              }
            >
              Enregistrer
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={taskDialog?.kind === 'skip'} onClose={closeTask} title="Visite non réalisée" size="sm">
        <div className="space-y-3">
          <Field label="Motif" required>{(p) => <Textarea {...p} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
          <div className="flex justify-end">
            <Button
              variant="danger"
              disabled={notes.trim().length < 3}
              loading={taskActions.skip.isPending}
              onClick={() => taskDialog && taskActions.skip.mutate({ id: taskDialog.task.id, notes: notes.trim() }, { onSuccess: closeTask, onError: fail })}
            >
              Confirmer
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={editing} onClose={() => setEditing(false)} title={`Modifier ${c.reference}`} size="lg">
        <ContractForm
          initial={c}
          submitLabel="Enregistrer"
          onSubmit={async (values) => {
            const { reference, ...input } = values;
            void reference; // immutable after creation
            try {
              await actions.update.mutateAsync(input);
              toast({ title: 'Contrat mis à jour', description: 'L’échéancier a été ajusté.', tone: 'success' });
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
