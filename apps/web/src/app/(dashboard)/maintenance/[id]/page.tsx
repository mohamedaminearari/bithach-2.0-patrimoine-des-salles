'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { addHours, setHours, setMinutes, startOfTomorrow } from 'date-fns';
import { CalendarClock, CircleCheckBig, ClipboardCheck, Hammer, Paperclip, Play, Repeat, Siren, TriangleAlert, Undo2, X } from 'lucide-react';
import type { AffectedBooking, BookingAlternative, MaintenanceTicket, WorkflowStep } from '@r13/shared';
import { useAssignableAgents, useTicket, useTicketActions } from '@/features/maintenance/api';
import { useBookingAction } from '@/features/bookings/api';
import { alternativeKey, AlternativesList } from '@/components/bookings/alternatives-list';
import { PhotoGallery, TicketStepper, TicketTimeline } from '@/components/maintenance/ticket-parts';
import { Badge, BookingStatusBadge, MaintenanceStatusBadge, UrgencyBadge } from '@/components/ui/badge';
import { WorkflowTimeline } from '@/components/v2/workflow';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, errorMessage, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { m } from '@/lib/i18n';
import { formatDateTime, formatMoney, formatSlot, fromLocalInput, fullName, toLocalInput } from '@/lib/utils';

type ActionDialog = 'plan' | 'complete' | 'accept' | 'cancel' | null;

function AffectedBookingItem({ item, onDone }: { item: AffectedBooking; onDone: () => void }) {
  const actions = useBookingAction(item.booking.id);
  const toast = useToast();
  const [picking, setPicking] = useState<string | null>(null);
  const b = item.booking;
  const relocate = async (a: BookingAlternative) => {
    setPicking(alternativeKey(a));
    try {
      await actions.relocate.mutateAsync({ roomId: a.room.id, note: 'Relogement suite à maintenance' });
      toast({ title: `« ${b.title} » déplacée en ${a.room.code}`, tone: 'success' });
      onDone();
    } catch (err) {
      toast({ title: 'Déplacement impossible', description: errorMessage(err), tone: 'error' });
    } finally {
      setPicking(null);
    }
  };
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <Link href={`/bookings/${b.id}`} className="text-sm font-medium text-ink hover:text-brand-700">
            {b.title}
          </Link>
          <p className="text-xs text-muted">
            {formatSlot(b.startsAt, b.endsAt)} · {b.headcount} pers. · {fullName(b.requester)}
          </p>
        </div>
        <BookingStatusBadge status={b.status} short />
      </div>
      {item.alternatives.length ? (
        <AlternativesList alternatives={item.alternatives} actionLabel="Reloger" onPick={relocate} pendingKey={picking} />
      ) : (
        <p className="text-xs text-muted">Aucune salle équivalente libre sur ce créneau.</p>
      )}
    </li>
  );
}

function ManagementPanel({ ticket, onDialog }: { ticket: MaintenanceTicket; onDialog: (d: ActionDialog) => void }) {
  const actions = useTicketActions(ticket.id);
  const agents = useAssignableAgents(ticket.room.id, ticket.canSupervise);
  const [blocking, setBlocking] = useState(ticket.isBlocking);
  const toast = useToast();
  const [progress, setProgress] = useState(ticket.progressPercent);
  const [progressNote, setProgressNote] = useState('');
  const [provider, setProvider] = useState({ name: ticket.providerName ?? '', contact: ticket.providerContact ?? '', amount: ticket.quoteAmount?.toString() ?? '', ref: ticket.quoteReference ?? '' });
  const s = ticket.status;

  const run = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      toast({ title: label, tone: 'success' });
    } catch (err) {
      toast({ title: 'Action impossible', description: errorMessage(err), tone: 'error' });
    }
  };

  return (
    <Panel
      title="Gestion du ticket"
      description={
        ticket.canSupervise
          ? 'Responsable maintenance : qualification, planification et réception (MA-02).'
          : 'Agent de maintenance : démarrage, avancement et fin des travaux (MA-03).'
      }
    >
      <div className="space-y-4">
        {ticket.canSupervise && s === 'reported' && (
          <div className="rounded-lg border border-line p-3">
            <Checkbox
              checked={blocking}
              onChange={setBlocking}
              label="Panne bloquante"
              description="La salle ne peut plus accueillir de cours tant que la panne n'est pas traitée."
            />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {ticket.canSupervise && s === 'reported' && (
            <Button
              icon={<ClipboardCheck className="size-4" />}
              loading={actions.update.isPending}
              onClick={() => run('Ticket qualifié', () => actions.update.mutateAsync({ status: 'qualified', isBlocking: blocking }))}
            >
              Qualifier
            </Button>
          )}
          {ticket.canSupervise && (s === 'reported' || s === 'qualified' || s === 'planned') && (
            <Button variant={s === 'planned' ? 'secondary' : 'primary'} icon={<CalendarClock className="size-4" />} onClick={() => onDialog('plan')}>
              {s === 'planned' ? 'Replanifier' : 'Planifier l’intervention'}
            </Button>
          )}
          {ticket.canWork && s === 'planned' && (
            <Button variant="primary" icon={<Play className="size-4" />} loading={actions.start.isPending} onClick={() => run('Travaux démarrés — salle en maintenance', () => actions.start.mutateAsync(undefined))}>
              Démarrer les travaux
            </Button>
          )}
          {ticket.canWork && s === 'in_progress' && (
            <Button variant="primary" icon={<Hammer className="size-4" />} onClick={() => onDialog('complete')}>
              Marquer terminé
            </Button>
          )}
          {ticket.canSupervise && s === 'completed' && (
            <>
              <Button variant="primary" icon={<CircleCheckBig className="size-4" />} onClick={() => onDialog('accept')}>
                Réceptionner les travaux
              </Button>
              <Button icon={<Undo2 className="size-4" />} loading={actions.update.isPending} onClick={() => run('Reprise demandée', () => actions.update.mutateAsync({ status: 'in_progress' }))}>
                Demander une reprise
              </Button>
            </>
          )}
          {ticket.canSupervise && (s === 'reported' || s === 'qualified' || s === 'planned') && (
            <Button variant="ghost" icon={<X className="size-4" />} onClick={() => onDialog('cancel')}>
              Annuler le ticket
            </Button>
          )}
        </div>

        {ticket.canWork && s === 'in_progress' && (
          <div className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-medium text-ink-2">Avancement</span>
              <span className="font-semibold tabular">{progress} %</span>
            </div>
            <input type="range" min={0} max={100} step={5} value={progress} onChange={(e) => setProgress(Number(e.target.value))} className="w-full accent-brand-600" aria-label="Avancement" />
            <Input value={progressNote} onChange={(e) => setProgressNote(e.target.value)} placeholder="Point d’étape (facultatif)" />
            <Button
              size="sm"
              loading={actions.update.isPending}
              onClick={() =>
                run('Avancement mis à jour', async () => {
                  await actions.update.mutateAsync({ progressPercent: progress, ...(progressNote ? { progressNote } : {}) });
                  setProgressNote('');
                })
              }
            >
              Enregistrer l’avancement
            </Button>
          </div>
        )}

        {ticket.canSupervise && (
        <Field label="Agent assigné">
          {(p) => (
            <Select
              {...p}
              value={ticket.assignedTo?.id ?? ''}
              onChange={(e) => run('Assignation mise à jour', () => actions.update.mutateAsync({ assignedToId: e.target.value || null }))}
            >
              <option value="">Non assigné</option>
              {agents.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.firstName} {a.lastName}
                </option>
              ))}
              {ticket.assignedTo && !agents.data?.some((a) => a.id === ticket.assignedTo?.id) && (
                <option value={ticket.assignedTo.id}>{fullName(ticket.assignedTo)}</option>
              )}
            </Select>
          )}
        </Field>
        )}

        {ticket.canSupervise && (
        <details className="rounded-lg border border-line">
          <summary className="cursor-pointer px-3 py-2 text-[13px] font-medium text-ink-2">Prestataire & devis</summary>
          <div className="grid gap-3 border-t border-line p-3 sm:grid-cols-2">
            <Field label="Prestataire">{(p) => <Input {...p} value={provider.name} onChange={(e) => setProvider((v) => ({ ...v, name: e.target.value }))} />}</Field>
            <Field label="Contact">{(p) => <Input {...p} value={provider.contact} onChange={(e) => setProvider((v) => ({ ...v, contact: e.target.value }))} />}</Field>
            <Field label="Montant du devis (DZD)">{(p) => <Input {...p} type="number" min={0} value={provider.amount} onChange={(e) => setProvider((v) => ({ ...v, amount: e.target.value }))} />}</Field>
            <Field label="Référence">{(p) => <Input {...p} value={provider.ref} onChange={(e) => setProvider((v) => ({ ...v, ref: e.target.value }))} />}</Field>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button
                size="sm"
                onClick={() =>
                  run('Prestataire et devis enregistrés', () =>
                    actions.update.mutateAsync({
                      providerName: provider.name || null,
                      providerContact: provider.contact || null,
                      quoteAmount: provider.amount ? Number(provider.amount) : null,
                      quoteReference: provider.ref || null,
                    }),
                  )
                }
              >
                Enregistrer
              </Button>
              {ticket.quoteAmount !== null && ticket.quoteApproved !== true && (
                <Button size="sm" variant="subtle" onClick={() => run('Devis validé', () => actions.update.mutateAsync({ quoteApproved: true }))}>
                  Valider le devis
                </Button>
              )}
            </div>
          </div>
        </details>
        )}
      </div>
    </Panel>
  );
}

function defaultPlanStart(): Date {
  return setMinutes(setHours(startOfTomorrow(), 8), 0);
}

export default function TicketDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const ticket = useTicket(id);
  const actions = useTicketActions(id);
  const toast = useToast();
  const [dialog, setDialog] = useState<ActionDialog>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [comment, setComment] = useState('');
  const [finalCost, setFinalCost] = useState('');
  const [plan, setPlan] = useState(() => ({
    start: toLocalInput(defaultPlanStart()),
    end: toLocalInput(addHours(defaultPlanStart(), 4)),
    provider: '',
    technician: '',
    notes: '',
    blockRoom: true,
  }));

  if (ticket.isLoading) return <LoadingBlock />;
  if (ticket.error || !ticket.data) return <ErrorState error={ticket.error} onRetry={() => ticket.refetch()} />;
  const t = ticket.data;

  const closeDialog = () => {
    setDialog(null);
    setError(null);
    setText('');
    setFinalCost('');
  };

  async function confirmDialog() {
    setError(null);
    try {
      if (dialog === 'plan') {
        const updated = await actions.plan.mutateAsync({
          scheduledStart: fromLocalInput(plan.start),
          scheduledEnd: fromLocalInput(plan.end),
          providerName: plan.provider || undefined,
          technicianName: plan.technician || undefined,
          notes: plan.notes || undefined,
          blockRoom: plan.blockRoom,
        });
        toast({
          title: 'Intervention planifiée',
          description: plan.blockRoom ? `${t.room.code} bloquée · ${updated.affectedBookings.length} réservation(s) impactée(s) signalée(s)` : undefined,
          tone: 'success',
        });
      }
      if (dialog === 'complete') await actions.complete.mutateAsync(text);
      if (dialog === 'accept') {
        await actions.accept.mutateAsync({ note: text || undefined, finalCost: finalCost ? Number(finalCost) : undefined });
        toast({ title: 'Travaux réceptionnés', description: `${t.room.code} est de nouveau disponible.`, tone: 'success' });
      }
      if (dialog === 'cancel') await actions.update.mutateAsync({ status: 'cancelled', ...(text ? { cancellationReason: text } : {}) });
      closeDialog();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const busy = actions.plan.isPending || actions.complete.isPending || actions.accept.isPending || actions.update.isPending;
  const openIntervention = t.interventions.find((i) => i.status === 'scheduled' || i.status === 'in_progress');

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Maintenance', href: '/maintenance' }, { label: t.ticketNumber }]}
        title={t.title}
        meta={
          <>
            <MaintenanceStatusBadge status={t.status} />
            <UrgencyBadge urgency={t.urgency} />
            {t.overdue && (
              <Badge tone="danger" dot>
                Délai dépassé
              </Badge>
            )}
            {t.escalationLevel > 0 && (
              <Badge tone="danger">
                <Siren className="size-3" aria-hidden /> Escalade niveau {t.escalationLevel}
              </Badge>
            )}
            {t.isRecurrent && (
              <Badge tone="orange">
                <Repeat className="size-3" aria-hidden /> Panne récurrente
              </Badge>
            )}
            {t.isBlocking && <Badge tone="warning">Bloquante</Badge>}
            <span className="text-xs text-muted">
              {t.ticketNumber} · {m.category[t.category]} ·{' '}
              <Link href={`/rooms/${t.room.id}`} className="font-medium text-brand-700 hover:underline">
                {t.room.code}
              </Link>{' '}
              ({t.room.buildingName})
            </span>
          </>
        }
      />

      <div className="mb-6 rounded-lg border border-line bg-surface px-4 py-3 shadow-xs">
        <TicketStepper status={t.status} />
        {t.status === 'in_progress' && (
          <div className="mt-3 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-orange-600 transition-all" style={{ width: `${t.progressPercent}%` }} />
            </div>
            <span className="text-xs font-medium tabular text-ink-2">{t.progressPercent} %</span>
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          {openIntervention && openIntervention.blocksRoom && (
            <Alert tone="warning" icon={<TriangleAlert className="size-4" />} title={`${t.room.code} indisponible pendant l’intervention`}>
              {formatSlot(openIntervention.scheduledStart, openIntervention.scheduledEnd)} — aucune nouvelle réservation n’est acceptée sur cette période.
            </Alert>
          )}

          <Panel title="W3 — Traitement d'une panne">
            <WorkflowTimeline steps={ticketTimeline(t)} />
          </Panel>

          <Panel title="Signalement">
            <p className="whitespace-pre-line text-sm text-ink">{t.description}</p>
            <div className="mt-4 border-t border-line pt-4">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
                <Paperclip className="size-3.5" /> Pièces jointes ({t.attachments.length})
              </p>
              <PhotoGallery attachments={t.attachments} />
              {t.status !== 'accepted' && t.status !== 'cancelled' && (
                <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-brand-600 hover:underline">
                  Ajouter des photos
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
                    multiple
                    className="sr-only"
                    onChange={async (e) => {
                      if (!e.target.files?.length) return;
                      const form = new FormData();
                      Array.from(e.target.files).forEach((f) => form.append('photos', f, f.name));
                      e.target.value = '';
                      try {
                        await actions.upload.mutateAsync(form);
                        toast({ title: 'Pièce(s) jointe(s) ajoutée(s)', tone: 'success' });
                      } catch (err) {
                        toast({ title: 'Envoi impossible', description: errorMessage(err), tone: 'error' });
                      }
                    }}
                  />
                </label>
              )}
            </div>
          </Panel>

          {(t.affectedBookings.length > 0 || (openIntervention?.blocksRoom && t.canManage)) && (
            <Panel
              title={`Réservations impactées (${t.affectedBookings.length})`}
              description="Réservations chevauchant la période bloquée. Les demandeurs ont été notifiés avec des salles de remplacement."
              flush
            >
              {t.affectedBookings.length ? (
                <ul className="divide-y divide-line">
                  {t.affectedBookings.map((item) => (
                    <AffectedBookingItem key={item.booking.id} item={item} onDone={() => ticket.refetch()} />
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-6 text-center text-sm text-muted">Aucune réservation ne chevauche l’intervention.</p>
              )}
            </Panel>
          )}

          <Panel title="Chronologie">
            <TicketTimeline events={t.events} />
            <form
              className="mt-5 flex gap-2 border-t border-line pt-4"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!comment.trim()) return;
                try {
                  await actions.update.mutateAsync({ comment: comment.trim() });
                  setComment('');
                } catch (err) {
                  toast({ title: 'Commentaire non envoyé', description: errorMessage(err), tone: 'error' });
                }
              }}
            >
              <Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Ajouter un commentaire…" aria-label="Commentaire" />
              <Button type="submit" disabled={!comment.trim()} loading={actions.update.isPending && !!comment}>
                Envoyer
              </Button>
            </form>
          </Panel>
        </div>

        <div className="space-y-6">
          {(t.canSupervise || t.canWork) && <ManagementPanel ticket={t} onDialog={setDialog} />}
          <Panel title="Informations">
            <DescriptionList
              className="sm:grid-cols-1"
              items={[
                { label: 'Signalé par', value: `${fullName(t.reporter)} · ${formatDateTime(t.createdAt)}` },
                { label: 'Agent assigné', value: t.assignedTo ? fullName(t.assignedTo) : 'Non assigné' },
                {
                  label: 'Délai d’intervention (RG-12)',
                  value: (
                    <span className={t.overdue ? 'font-medium text-danger-700' : undefined}>
                      {formatDateTime(t.dueAt)}
                      {t.overdue ? ' — dépassé' : ''}
                    </span>
                  ),
                },
                { label: 'Équipement', value: t.equipmentCode ? m.equipment[t.equipmentCode] : '—' },
                ...(t.inventoryAsset ? [{ label: 'Bien inventorié', value: `${t.inventoryAsset.inventoryNumber} — ${t.inventoryAsset.designation}` }] : []),
                ...(t.providerName ? [{ label: 'Prestataire', value: `${t.providerName}${t.providerContact ? ` · ${t.providerContact}` : ''}` }] : []),
                ...(t.canManage && t.quoteAmount !== null
                  ? [{ label: 'Devis', value: `${formatMoney(t.quoteAmount)}${t.quoteReference ? ` · ${t.quoteReference}` : ''} — ${t.quoteApproved ? 'validé' : t.quoteApproved === false ? 'refusé' : 'en attente'}` }]
                  : []),
                ...(t.resolutionNotes ? [{ label: 'Travaux réalisés', value: t.resolutionNotes }] : []),
                ...(t.finalCost !== null ? [{ label: 'Coût final', value: formatMoney(t.finalCost) }] : []),
                ...(t.acceptedAt ? [{ label: 'Réceptionné', value: `${t.acceptedBy ? fullName(t.acceptedBy) : ''} · ${formatDateTime(t.acceptedAt)}` }] : []),
                ...(t.cancellationReason ? [{ label: 'Motif d’annulation', value: t.cancellationReason }] : []),
              ]}
            />
          </Panel>
          {t.interventions.length > 0 && (
            <Panel title="Interventions" flush>
              <ul className="divide-y divide-line">
                {t.interventions.map((i) => (
                  <li key={i.id} className="px-4 py-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink">{formatSlot(i.scheduledStart, i.scheduledEnd)}</span>
                      <span className="text-xs text-muted">{m.interventionStatus[i.status]}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {[i.technicianName, i.providerName].filter(Boolean).join(' · ') || 'Équipe interne'}
                      {i.blocksRoom ? ' · salle bloquée' : ' · sans blocage'}
                    </p>
                    {i.notes && <p className="mt-1 text-xs text-ink-2">{i.notes}</p>}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>

      <Dialog
        open={dialog !== null}
        onClose={closeDialog}
        size={dialog === 'plan' ? 'lg' : 'sm'}
        title={
          dialog === 'plan'
            ? 'Planifier l’intervention'
            : dialog === 'complete'
              ? 'Travaux terminés'
              : dialog === 'accept'
                ? 'Réceptionner les travaux'
                : 'Annuler le ticket'
        }
        description={
          dialog === 'plan'
            ? 'La salle sera bloquée sur la période : les réservations concernées sont détectées et leurs demandeurs prévenus.'
            : dialog === 'accept'
              ? `La salle ${t.room.code} redeviendra disponible immédiatement.`
              : undefined
        }
        footer={
          <>
            <Button onClick={closeDialog}>{m.common.close}</Button>
            <Button
              variant={dialog === 'cancel' ? 'danger' : 'primary'}
              loading={busy}
              disabled={dialog === 'complete' && text.trim().length < 3}
              onClick={confirmDialog}
            >
              {m.common.confirm}
            </Button>
          </>
        }
      >
        {error && <div className="mb-3"><Alert tone="danger">{error}</Alert></div>}
        {dialog === 'plan' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Début" required>{(p) => <Input {...p} type="datetime-local" value={plan.start} onChange={(e) => setPlan((v) => ({ ...v, start: e.target.value }))} />}</Field>
            <Field label="Fin" required>{(p) => <Input {...p} type="datetime-local" value={plan.end} onChange={(e) => setPlan((v) => ({ ...v, end: e.target.value }))} />}</Field>
            <Field label="Prestataire">{(p) => <Input {...p} value={plan.provider} onChange={(e) => setPlan((v) => ({ ...v, provider: e.target.value }))} placeholder={t.providerName ?? 'Équipe interne'} />}</Field>
            <Field label="Technicien">{(p) => <Input {...p} value={plan.technician} onChange={(e) => setPlan((v) => ({ ...v, technician: e.target.value }))} />}</Field>
            <Field label="Notes" className="sm:col-span-2">{(p) => <Textarea {...p} rows={2} value={plan.notes} onChange={(e) => setPlan((v) => ({ ...v, notes: e.target.value }))} />}</Field>
            <div className="sm:col-span-2">
              <Checkbox
                checked={plan.blockRoom}
                onChange={(blockRoom) => setPlan((v) => ({ ...v, blockRoom }))}
                label={`Bloquer ${t.room.code} pendant l’intervention`}
                description="Recommandé dès que les travaux empêchent l’usage de la salle."
              />
            </div>
          </div>
        ) : (
          <>
          {dialog === 'accept' && (
            <div className="mb-3">
              <Field label="Coût final (DZD)" hint="Ajouté au coût cumulé de la salle (tableau de bord maintenance).">
                {(p) => <Input {...p} type="number" min={0} value={finalCost} onChange={(e) => setFinalCost(e.target.value)} placeholder={t.quoteAmount?.toString() ?? ''} />}
              </Field>
            </div>
          )}
          <Field label={dialog === 'complete' ? 'Travaux réalisés' : dialog === 'cancel' ? 'Motif d’annulation' : 'Observations (facultatif)'} required={dialog === 'complete'}>
            {(p) => <Textarea {...p} rows={3} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          </>
        )}
      </Dialog>
    </>
  );
}

/** W3 timeline: report → manager notified → qualification → planning (bookings warned) → work → acceptance. */
function ticketTimeline(t: MaintenanceTicket): WorkflowStep[] {
  const order = ['reported', 'qualified', 'planned', 'in_progress', 'completed', 'accepted'] as const;
  const reached = (status: (typeof order)[number]) =>
    t.status !== 'cancelled' && order.indexOf(t.status as (typeof order)[number]) >= order.indexOf(status);
  const state = (status: (typeof order)[number]): WorkflowStep['state'] =>
    reached(status) ? 'done' : order[order.indexOf(status) - 1] === t.status ? 'current' : 'upcoming';
  const escalation = t.escalationLevel === 2 ? 'escalade au doyen / SG (délai doublé)' : t.escalationLevel === 1 ? 'escalade au responsable maintenance' : null;
  return [
    { key: 'reported', label: 'Panne signalée', state: 'done', at: t.createdAt, detail: fullName(t.reporter) },
    {
      key: 'notified',
      label: 'Responsable maintenance et gestionnaire prévenus',
      state: 'done',
      at: t.createdAt,
      detail: t.isRecurrent ? 'Panne récurrente signalée (RG-13)' : null,
    },
    {
      key: 'qualified',
      label: 'Qualification (urgence, bloquante)',
      state: state('qualified'),
      at: t.qualifiedAt,
      detail: `${m.urgency[t.urgency]} · délai ${formatDateTime(t.dueAt)}${escalation ? ` · ${escalation}` : ''}`,
    },
    {
      key: 'planned',
      label: 'Intervention planifiée, réservations impactées prévenues',
      state: state('planned'),
      at: t.plannedAt,
      detail: t.affectedBookings.length ? `${t.affectedBookings.length} réservation(s) à reloger` : null,
    },
    { key: 'in_progress', label: 'Travaux', state: state('in_progress'), at: t.startedAt },
    { key: 'completed', label: 'Fin des travaux', state: state('completed'), at: t.completedAt },
    {
      key: 'accepted',
      label: 'Réception et clôture (coût final)',
      state: t.status === 'cancelled' ? 'upcoming' : state('accepted'),
      at: t.acceptedAt,
      detail: t.status === 'cancelled' ? 'Ticket annulé' : t.finalCost !== null ? formatMoney(t.finalCost) : null,
    },
  ];
}
