'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { addHours, setHours, setMinutes, startOfTomorrow } from 'date-fns';
import { CalendarClock, CircleCheckBig, ClipboardCheck, Hammer, Paperclip, Play, Repeat, Siren, TriangleAlert, Undo2, X } from 'lucide-react';
import type { AffectedBooking, BookingAlternative, MaintenanceTicket, WorkflowStep } from '@r13/shared';
import { useAssignableAgents, useTicket, useTicketActions } from '@/features/maintenance/api';
import { useBookingAction } from '@/features/bookings/api';
import { useI18n } from '@/providers/i18n-provider';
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
import type { Messages, Translate } from '@/lib/i18n';
import { formatDateTime, formatMoney, formatSlot, fromLocalInput, fullName, toLocalInput } from '@/lib/utils';

type ActionDialog = 'plan' | 'complete' | 'accept' | 'cancel' | null;

function AffectedBookingItem({ item, onDone }: { item: AffectedBooking; onDone: () => void }) {
  const { m, t } = useI18n();
  const actions = useBookingAction(item.booking.id);
  const toast = useToast();
  const [picking, setPicking] = useState<string | null>(null);
  const b = item.booking;
  const relocate = async (a: BookingAlternative) => {
    setPicking(alternativeKey(a));
    try {
      await actions.relocate.mutateAsync({
        roomId: a.room.id,
        note: t({ fr: 'Relogement suite à maintenance', en: 'Relocation due to maintenance', ar: 'إعادة توزيع بسبب الصيانة' }),
      });
      toast({
        title: t(
          { fr: '« {title} » déplacée en {room}', en: '“{title}” moved to {room}', ar: 'تم نقل «{title}» إلى {room}' },
          { title: b.title, room: a.room.code },
        ),
        tone: 'success',
      });
      onDone();
    } catch (err) {
      toast({
        title: t({ fr: 'Déplacement impossible', en: 'Unable to relocate', ar: 'تعذّر النقل' }),
        description: errorMessage(err, m),
        tone: 'error',
      });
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
            {formatSlot(b.startsAt, b.endsAt)} · {b.headcount} {m.common.people} · {fullName(b.requester)}
          </p>
        </div>
        <BookingStatusBadge status={b.status} short />
      </div>
      {item.alternatives.length ? (
        <AlternativesList
          alternatives={item.alternatives}
          actionLabel={t({ fr: 'Reloger', en: 'Relocate', ar: 'إعادة التوزيع' })}
          onPick={relocate}
          pendingKey={picking}
        />
      ) : (
        <p className="text-xs text-muted">{t({ fr: 'Aucune salle équivalente libre sur ce créneau.', en: 'No equivalent room is free in this slot.', ar: 'لا توجد قاعة مكافئة متاحة في هذه الفترة.' })}</p>
      )}
    </li>
  );
}

function ManagementPanel({ ticket, onDialog }: { ticket: MaintenanceTicket; onDialog: (d: ActionDialog) => void }) {
  const { m, t } = useI18n();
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
      toast({ title: t({ fr: 'Action impossible', en: 'Action failed', ar: 'تعذّر تنفيذ الإجراء' }), description: errorMessage(err, m), tone: 'error' });
    }
  };

  return (
    <Panel
      title={t({ fr: 'Gestion du ticket', en: 'Ticket management', ar: 'إدارة التذكرة' })}
      description={
        ticket.canSupervise
          ? t({
              fr: 'Responsable maintenance : qualification, planification et réception (MA-02).',
              en: 'Maintenance manager: qualification, scheduling and acceptance (MA-02).',
              ar: 'مسؤول الصيانة: التصنيف والجدولة والاستلام (MA-02).',
            })
          : t({
              fr: 'Agent de maintenance : démarrage, avancement et fin des travaux (MA-03).',
              en: 'Maintenance agent: starting, progressing and completing work (MA-03).',
              ar: 'موظف الصيانة: بدء الأشغال وتتبع تقدمها وإنهاؤها (MA-03).',
            })
      }
    >
      <div className="space-y-4">
        {ticket.canSupervise && s === 'reported' && (
          <div className="rounded-lg border border-line p-3">
            <Checkbox
              checked={blocking}
              onChange={setBlocking}
              label={t({ fr: 'Panne bloquante', en: 'Blocking fault', ar: 'عطل حاجز' })}
              description={t({
                fr: "La salle ne peut plus accueillir de cours tant que la panne n'est pas traitée.",
                en: 'The room cannot host classes until the fault is resolved.',
                ar: 'لا يمكن للقاعة استقبال الدروس حتى تُعالج الأعطال.',
              })}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {ticket.canSupervise && s === 'reported' && (
            <Button
              icon={<ClipboardCheck className="size-4" />}
              loading={actions.update.isPending}
              onClick={() =>
                run(t({ fr: 'Ticket qualifié', en: 'Ticket qualified', ar: 'تم تصنيف التذكرة' }), () =>
                  actions.update.mutateAsync({ status: 'qualified', isBlocking: blocking }),
                )
              }
            >
              {t({ fr: 'Qualifier', en: 'Qualify', ar: 'تصنيف' })}
            </Button>
          )}
          {ticket.canSupervise && (s === 'reported' || s === 'qualified' || s === 'planned') && (
            <Button variant={s === 'planned' ? 'secondary' : 'primary'} icon={<CalendarClock className="size-4" />} onClick={() => onDialog('plan')}>
              {s === 'planned'
                ? t({ fr: 'Replanifier', en: 'Reschedule', ar: 'إعادة الجدولة' })
                : t({ fr: 'Planifier l’intervention', en: 'Schedule the intervention', ar: 'جدولة التدخل' })}
            </Button>
          )}
          {ticket.canWork && s === 'planned' && (
            <Button
              variant="primary"
              icon={<Play className="size-4" />}
              loading={actions.start.isPending}
              onClick={() =>
                run(
                  t({ fr: 'Travaux démarrés — salle en maintenance', en: 'Work started — room under maintenance', ar: 'بدأت الأشغال — القاعة قيد الصيانة' }),
                  () => actions.start.mutateAsync(undefined),
                )
              }
            >
              {t({ fr: 'Démarrer les travaux', en: 'Start work', ar: 'بدء الأشغال' })}
            </Button>
          )}
          {ticket.canWork && s === 'in_progress' && (
            <Button variant="primary" icon={<Hammer className="size-4" />} onClick={() => onDialog('complete')}>
              {t({ fr: 'Marquer terminé', en: 'Mark as complete', ar: 'وضع علامة مكتمل' })}
            </Button>
          )}
          {ticket.canSupervise && s === 'completed' && (
            <>
              <Button variant="primary" icon={<CircleCheckBig className="size-4" />} onClick={() => onDialog('accept')}>
                {t({ fr: 'Réceptionner les travaux', en: 'Accept the work', ar: 'استلام الأشغال' })}
              </Button>
              <Button
                icon={<Undo2 className="size-4" />}
                loading={actions.update.isPending}
                onClick={() => run(t({ fr: 'Reprise demandée', en: 'Rework requested', ar: 'تم طلب إعادة العمل' }), () => actions.update.mutateAsync({ status: 'in_progress' }))}
              >
                {t({ fr: 'Demander une reprise', en: 'Request rework', ar: 'طلب إعادة العمل' })}
              </Button>
            </>
          )}
          {ticket.canSupervise && (s === 'reported' || s === 'qualified' || s === 'planned') && (
            <Button variant="ghost" icon={<X className="size-4" />} onClick={() => onDialog('cancel')}>
              {t({ fr: 'Annuler le ticket', en: 'Cancel the ticket', ar: 'إلغاء التذكرة' })}
            </Button>
          )}
        </div>

        {ticket.canWork && s === 'in_progress' && (
          <div className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-medium text-ink-2">{t({ fr: 'Avancement', en: 'Progress', ar: 'التقدم' })}</span>
              <span className="font-semibold tabular">{progress} %</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={progress}
              onChange={(e) => setProgress(Number(e.target.value))}
              className="w-full accent-brand-600"
              aria-label={t({ fr: 'Avancement', en: 'Progress', ar: 'التقدم' })}
            />
            <Input
              value={progressNote}
              onChange={(e) => setProgressNote(e.target.value)}
              placeholder={t({ fr: 'Point d’étape (facultatif)', en: 'Progress note (optional)', ar: 'ملاحظة عن التقدم (اختياري)' })}
            />
            <Button
              size="sm"
              loading={actions.update.isPending}
              onClick={() =>
                run(t({ fr: 'Avancement mis à jour', en: 'Progress updated', ar: 'تم تحديث التقدم' }), async () => {
                  await actions.update.mutateAsync({ progressPercent: progress, ...(progressNote ? { progressNote } : {}) });
                  setProgressNote('');
                })
              }
            >
              {t({ fr: 'Enregistrer l’avancement', en: 'Save progress', ar: 'حفظ التقدم' })}
            </Button>
          </div>
        )}

        {ticket.canSupervise && (
          <Field label={t({ fr: 'Agent assigné', en: 'Assigned agent', ar: 'الموظف المكلّف' })}>
            {(p) => (
              <Select
                {...p}
                value={ticket.assignedTo?.id ?? ''}
                onChange={(e) =>
                  run(t({ fr: 'Assignation mise à jour', en: 'Assignment updated', ar: 'تم تحديث الإسناد' }), () =>
                    actions.update.mutateAsync({ assignedToId: e.target.value || null }),
                  )
                }
              >
                <option value="">{t({ fr: 'Non assigné', en: 'Unassigned', ar: 'غير مسند' })}</option>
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
            <summary className="cursor-pointer px-3 py-2 text-[13px] font-medium text-ink-2">
              {t({ fr: 'Prestataire & devis', en: 'Provider & quote', ar: 'المزوّد وعرض السعر' })}
            </summary>
            <div className="grid gap-3 border-t border-line p-3 sm:grid-cols-2">
              <Field label={t({ fr: 'Prestataire', en: 'Provider', ar: 'المزوّد' })}>
                {(p) => <Input {...p} value={provider.name} onChange={(e) => setProvider((v) => ({ ...v, name: e.target.value }))} />}
              </Field>
              <Field label={t({ fr: 'Contact', en: 'Contact', ar: 'جهة الاتصال' })}>
                {(p) => <Input {...p} value={provider.contact} onChange={(e) => setProvider((v) => ({ ...v, contact: e.target.value }))} />}
              </Field>
              <Field label={t({ fr: 'Montant du devis (DZD)', en: 'Quote amount (DZD)', ar: 'مبلغ عرض السعر (دج)' })}>
                {(p) => (
                  <Input {...p} dir="ltr" type="number" min={0} value={provider.amount} onChange={(e) => setProvider((v) => ({ ...v, amount: e.target.value }))} />
                )}
              </Field>
              <Field label={t({ fr: 'Référence', en: 'Reference', ar: 'المرجع' })}>
                {(p) => <Input {...p} dir="ltr" value={provider.ref} onChange={(e) => setProvider((v) => ({ ...v, ref: e.target.value }))} />}
              </Field>
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <Button
                  size="sm"
                  onClick={() =>
                    run(t({ fr: 'Prestataire et devis enregistrés', en: 'Provider and quote saved', ar: 'تم حفظ المزوّد وعرض السعر' }), () =>
                      actions.update.mutateAsync({
                        providerName: provider.name || null,
                        providerContact: provider.contact || null,
                        quoteAmount: provider.amount ? Number(provider.amount) : null,
                        quoteReference: provider.ref || null,
                      }),
                    )
                  }
                >
                  {m.common.save}
                </Button>
                {ticket.quoteAmount !== null && ticket.quoteApproved !== true && (
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() => run(t({ fr: 'Devis validé', en: 'Quote approved', ar: 'تم اعتماد عرض السعر' }), () => actions.update.mutateAsync({ quoteApproved: true }))}
                  >
                    {t({ fr: 'Valider le devis', en: 'Approve the quote', ar: 'اعتماد عرض السعر' })}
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
  const { m, t } = useI18n();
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
  const tk = ticket.data;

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
          title: t({ fr: 'Intervention planifiée', en: 'Intervention scheduled', ar: 'تمت جدولة التدخل' }),
          description: plan.blockRoom
            ? t(
                {
                  fr: '{room} bloquée · {count} réservation(s) impactée(s) signalée(s)',
                  en: '{room} blocked · {count} affected booking(s) notified',
                  ar: '{room} محجوبة · إشعار {count} من الحجوزات المتأثرة',
                },
                { room: tk.room.code, count: updated.affectedBookings.length },
              )
            : undefined,
          tone: 'success',
        });
      }
      if (dialog === 'complete') await actions.complete.mutateAsync(text);
      if (dialog === 'accept') {
        await actions.accept.mutateAsync({ note: text || undefined, finalCost: finalCost ? Number(finalCost) : undefined });
        toast({
          title: t({ fr: 'Travaux réceptionnés', en: 'Work accepted', ar: 'تم استلام الأشغال' }),
          description: t({ fr: '{room} est de nouveau disponible.', en: '{room} is available again.', ar: '{room} متاحة من جديد.' }, { room: tk.room.code }),
          tone: 'success',
        });
      }
      if (dialog === 'cancel') await actions.update.mutateAsync({ status: 'cancelled', ...(text ? { cancellationReason: text } : {}) });
      closeDialog();
    } catch (err) {
      setError(errorMessage(err, m));
    }
  }

  const busy = actions.plan.isPending || actions.complete.isPending || actions.accept.isPending || actions.update.isPending;
  const openIntervention = tk.interventions.find((i) => i.status === 'scheduled' || i.status === 'in_progress');

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Maintenance', en: 'Maintenance', ar: 'الصيانة' }), href: '/maintenance' },
          { label: tk.ticketNumber },
        ]}
        title={tk.title}
        meta={
          <>
            <MaintenanceStatusBadge status={tk.status} />
            <UrgencyBadge urgency={tk.urgency} />
            {tk.overdue && (
              <Badge tone="danger" dot>
                {t({ fr: 'Délai dépassé', en: 'Deadline exceeded', ar: 'تم تجاوز الأجل' })}
              </Badge>
            )}
            {tk.escalationLevel > 0 && (
              <Badge tone="danger">
                <Siren className="size-3" aria-hidden />{' '}
                {t({ fr: 'Escalade niveau {level}', en: 'Escalation level {level}', ar: 'مستوى التصعيد {level}' }, { level: tk.escalationLevel })}
              </Badge>
            )}
            {tk.isRecurrent && (
              <Badge tone="warning">
                <Repeat className="size-3" aria-hidden /> {t({ fr: 'Panne récurrente', en: 'Recurring fault', ar: 'عطل متكرر' })}
              </Badge>
            )}
            {tk.isBlocking && <Badge tone="warning">{t({ fr: 'Bloquante', en: 'Blocking', ar: 'حاجز' })}</Badge>}
            <span className="text-xs text-muted">
              {tk.ticketNumber} · {m.category[tk.category]} ·{' '}
              <Link href={`/rooms/${tk.room.id}`} className="font-medium text-brand-700 hover:underline">
                {tk.room.code}
              </Link>{' '}
              ({tk.room.buildingName})
            </span>
          </>
        }
      />

      <div className="mb-6 rounded-lg border border-line bg-surface px-4 py-3 shadow-xs">
        <TicketStepper status={tk.status} />
        {tk.status === 'in_progress' && (
          <div className="mt-3 flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-warning-500 transition-all" style={{ width: `${tk.progressPercent}%` }} />
            </div>
            <span className="text-xs font-medium tabular text-ink-2">{tk.progressPercent} %</span>
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          {openIntervention && openIntervention.blocksRoom && (
            <Alert
              tone="warning"
              icon={<TriangleAlert className="size-4" />}
              title={t({ fr: '{room} indisponible pendant l’intervention', en: '{room} unavailable during the intervention', ar: '{room} غير متاحة أثناء التدخل' }, { room: tk.room.code })}
            >
              {formatSlot(openIntervention.scheduledStart, openIntervention.scheduledEnd)} —{' '}
              {t({
                fr: 'aucune nouvelle réservation n’est acceptée sur cette période.',
                en: 'no new booking is accepted during this period.',
                ar: 'لا تُقبل أي حجز جديد في هذه الفترة.',
              })}
            </Alert>
          )}

          <Panel title={t({ fr: 'W3 — Traitement d’une panne', en: 'W3 — Fault handling', ar: 'W3 — معالجة عطل' })}>
            <WorkflowTimeline steps={ticketTimeline(tk, m, t)} />
          </Panel>

          <Panel title={t({ fr: 'Signalement', en: 'Report', ar: 'البلاغ' })}>
            <p className="whitespace-pre-line text-sm text-ink">{tk.description}</p>
            <div className="mt-4 border-t border-line pt-4">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
                <Paperclip className="size-3.5" />{' '}
                {t({ fr: 'Pièces jointes ({count})', en: 'Attachments ({count})', ar: 'المرفقات ({count})' }, { count: tk.attachments.length })}
              </p>
              <PhotoGallery attachments={tk.attachments} />
              {tk.status !== 'accepted' && tk.status !== 'cancelled' && (
                <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300">
                  {t({ fr: 'Ajouter des photos', en: 'Add photos', ar: 'إضافة صور' })}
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
                        toast({ title: t({ fr: 'Pièce(s) jointe(s) ajoutée(s)', en: 'Attachment(s) added', ar: 'تمت إضافة المرفقات' }), tone: 'success' });
                      } catch (err) {
                        toast({
                          title: t({ fr: 'Envoi impossible', en: 'Upload failed', ar: 'تعذّر الإرسال' }),
                          description: errorMessage(err, m),
                          tone: 'error',
                        });
                      }
                    }}
                  />
                </label>
              )}
            </div>
          </Panel>

          {(tk.affectedBookings.length > 0 || (openIntervention?.blocksRoom && tk.canManage)) && (
            <Panel
              title={t({ fr: 'Réservations impactées ({count})', en: 'Affected bookings ({count})', ar: 'الحجوزات المتأثرة ({count})' }, { count: tk.affectedBookings.length })}
              description={t({
                fr: 'Réservations chevauchant la période bloquée. Les demandeurs ont été notifiés avec des salles de remplacement.',
                en: 'Bookings overlapping the blocked period. Requesters have been notified with replacement rooms.',
                ar: 'الحجوزات المتقاطعة مع الفترة المحجوبة. تم إشعار أصحاب الطلبات بقاعات بديلة.',
              })}
              flush
            >
              {tk.affectedBookings.length ? (
                <ul className="divide-y divide-line">
                  {tk.affectedBookings.map((item) => (
                    <AffectedBookingItem key={item.booking.id} item={item} onDone={() => ticket.refetch()} />
                  ))}
                </ul>
              ) : (
                <p className="px-4 py-6 text-center text-sm text-muted">
                  {t({ fr: 'Aucune réservation ne chevauche l’intervention.', en: 'No booking overlaps the intervention.', ar: 'لا يوجد أي حجز يتقاطع مع التدخل.' })}
                </p>
              )}
            </Panel>
          )}

          <Panel title={t({ fr: 'Chronologie', en: 'Timeline', ar: 'التسلسل الزمني' })}>
            <TicketTimeline events={tk.events} />
            <form
              className="mt-5 flex gap-2 border-t border-line pt-4"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!comment.trim()) return;
                try {
                  await actions.update.mutateAsync({ comment: comment.trim() });
                  setComment('');
                } catch (err) {
                  toast({
                    title: t({ fr: 'Commentaire non envoyé', en: 'Comment not sent', ar: 'لم يُرسل التعليق' }),
                    description: errorMessage(err, m),
                    tone: 'error',
                  });
                }
              }}
            >
              <Input
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={t({ fr: 'Ajouter un commentaire…', en: 'Add a comment…', ar: 'إضافة تعليق…' })}
                aria-label={t({ fr: 'Commentaire', en: 'Comment', ar: 'تعليق' })}
              />
              <Button type="submit" disabled={!comment.trim()} loading={actions.update.isPending && !!comment}>
                {t({ fr: 'Envoyer', en: 'Send', ar: 'إرسال' })}
              </Button>
            </form>
          </Panel>
        </div>

        <div className="space-y-6">
          {(tk.canSupervise || tk.canWork) && <ManagementPanel ticket={tk} onDialog={setDialog} />}
          <Panel title={t({ fr: 'Informations', en: 'Information', ar: 'المعلومات' })}>
            <DescriptionList
              className="sm:grid-cols-1"
              items={[
                { label: t({ fr: 'Signalé par', en: 'Reported by', ar: 'أبلغ عنه' }), value: `${fullName(tk.reporter)} · ${formatDateTime(tk.createdAt)}` },
                {
                  label: t({ fr: 'Agent assigné', en: 'Assigned agent', ar: 'الموظف المكلّف' }),
                  value: tk.assignedTo ? fullName(tk.assignedTo) : t({ fr: 'Non assigné', en: 'Unassigned', ar: 'غير مسند' }),
                },
                {
                  label: t({ fr: 'Délai d’intervention (RG-12)', en: 'Intervention deadline (RG-12)', ar: 'أجل التدخل (RG-12)' }),
                  value: (
                    <span className={tk.overdue ? 'font-medium text-danger-700' : undefined}>
                      <span dir="ltr">{formatDateTime(tk.dueAt)}</span>
                      {tk.overdue ? ` — ${t({ fr: 'dépassé', en: 'exceeded', ar: 'متجاوز' })}` : ''}
                    </span>
                  ),
                },
                { label: t({ fr: 'Équipement', en: 'Equipment', ar: 'التجهيز' }), value: tk.equipmentCode ? m.equipment[tk.equipmentCode] : '—' },
                ...(tk.inventoryAsset
                  ? [
                      {
                        label: t({ fr: 'Bien inventorié', en: 'Inventoried asset', ar: 'أصل مدرج في الجرد' }),
                        value: `${tk.inventoryAsset.inventoryNumber} — ${tk.inventoryAsset.designation}`,
                      },
                    ]
                  : []),
                ...(tk.providerName
                  ? [
                      {
                        label: t({ fr: 'Prestataire', en: 'Provider', ar: 'المزوّد' }),
                        value: `${tk.providerName}${tk.providerContact ? ` · ${tk.providerContact}` : ''}`,
                      },
                    ]
                  : []),
                ...(tk.canManage && tk.quoteAmount !== null
                  ? [
                      {
                        label: t({ fr: 'Devis', en: 'Quote', ar: 'عرض سعر' }),
                        value: `${formatMoney(tk.quoteAmount)}${tk.quoteReference ? ` · ${tk.quoteReference}` : ''} — ${
                          tk.quoteApproved
                            ? t({ fr: 'validé', en: 'approved', ar: 'معتمد' })
                            : tk.quoteApproved === false
                              ? t({ fr: 'refusé', en: 'refused', ar: 'مرفوض' })
                              : t({ fr: 'en attente', en: 'pending', ar: 'قيد الانتظار' })
                        }`,
                      },
                    ]
                  : []),
                ...(tk.resolutionNotes ? [{ label: t({ fr: 'Travaux réalisés', en: 'Work carried out', ar: 'الأشغال المنجزة' }), value: tk.resolutionNotes }] : []),
                ...(tk.finalCost !== null ? [{ label: t({ fr: 'Coût final', en: 'Final cost', ar: 'التكلفة النهائية' }), value: formatMoney(tk.finalCost) }] : []),
                ...(tk.acceptedAt
                  ? [
                      {
                        label: t({ fr: 'Réceptionné', en: 'Accepted', ar: 'تم الاستلام' }),
                        value: `${tk.acceptedBy ? fullName(tk.acceptedBy) : ''} · ${formatDateTime(tk.acceptedAt)}`,
                      },
                    ]
                  : []),
                ...(tk.cancellationReason ? [{ label: t({ fr: 'Motif d’annulation', en: 'Cancellation reason', ar: 'سبب الإلغاء' }), value: tk.cancellationReason }] : []),
              ]}
            />
          </Panel>
          {tk.interventions.length > 0 && (
            <Panel title={t({ fr: 'Interventions', en: 'Interventions', ar: 'التدخلات' })} flush>
              <ul className="divide-y divide-line">
                {tk.interventions.map((i) => (
                  <li key={i.id} className="px-4 py-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink">{formatSlot(i.scheduledStart, i.scheduledEnd)}</span>
                      <span className="text-xs text-muted">{m.interventionStatus[i.status]}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {[i.technicianName, i.providerName].filter(Boolean).join(' · ') || t({ fr: 'Équipe interne', en: 'In-house team', ar: 'الفريق الداخلي' })}
                      {i.blocksRoom
                        ? ` ${t({ fr: '· salle bloquée', en: '· room blocked', ar: '· القاعة محجوبة' })}`
                        : ` ${t({ fr: '· sans blocage', en: '· no blocking', ar: '· دون حجز' })}`}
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
            ? t({ fr: 'Planifier l’intervention', en: 'Schedule the intervention', ar: 'جدولة التدخل' })
            : dialog === 'complete'
              ? t({ fr: 'Travaux terminés', en: 'Work completed', ar: 'اكتملت الأشغال' })
              : dialog === 'accept'
                ? t({ fr: 'Réceptionner les travaux', en: 'Accept the work', ar: 'استلام الأشغال' })
                : t({ fr: 'Annuler le ticket', en: 'Cancel the ticket', ar: 'إلغاء التذكرة' })
        }
        description={
          dialog === 'plan'
            ? t({
                fr: 'La salle sera bloquée sur la période : les réservations concernées sont détectées et leurs demandeurs prévenus.',
                en: 'The room will be blocked for the period: affected bookings are detected and their requesters notified.',
                ar: 'ستُحجز القاعة خلال الفترة: تُحدَّد الحجوزات المتأثرة ويُبلَّغ أصحابها.',
              })
            : dialog === 'accept'
              ? t({ fr: 'La salle {room} redeviendra disponible immédiatement.', en: 'Room {room} will become available immediately.', ar: 'ستصبح القاعة {room} متاحة فورًا.' }, { room: tk.room.code })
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
        {error && (
          <div className="mb-3">
            <Alert tone="danger">{error}</Alert>
          </div>
        )}
        {dialog === 'plan' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t({ fr: 'Début', en: 'Start', ar: 'البداية' })} required>
              {(p) => <Input {...p} dir="ltr" type="datetime-local" value={plan.start} onChange={(e) => setPlan((v) => ({ ...v, start: e.target.value }))} />}
            </Field>
            <Field label={t({ fr: 'Fin', en: 'End', ar: 'النهاية' })} required>
              {(p) => <Input {...p} dir="ltr" type="datetime-local" value={plan.end} onChange={(e) => setPlan((v) => ({ ...v, end: e.target.value }))} />}
            </Field>
            <Field label={t({ fr: 'Prestataire', en: 'Provider', ar: 'المزوّد' })}>
              {(p) => (
                <Input
                  {...p}
                  value={plan.provider}
                  onChange={(e) => setPlan((v) => ({ ...v, provider: e.target.value }))}
                  placeholder={tk.providerName ?? t({ fr: 'Équipe interne', en: 'In-house team', ar: 'الفريق الداخلي' })}
                />
              )}
            </Field>
            <Field label={t({ fr: 'Technicien', en: 'Technician', ar: 'الفني' })}>
              {(p) => <Input {...p} value={plan.technician} onChange={(e) => setPlan((v) => ({ ...v, technician: e.target.value }))} />}
            </Field>
            <Field label={t({ fr: 'Notes', en: 'Notes', ar: 'ملاحظات' })} className="sm:col-span-2">
              {(p) => <Textarea {...p} rows={2} value={plan.notes} onChange={(e) => setPlan((v) => ({ ...v, notes: e.target.value }))} />}
            </Field>
            <div className="sm:col-span-2">
              <Checkbox
                checked={plan.blockRoom}
                onChange={(blockRoom) => setPlan((v) => ({ ...v, blockRoom }))}
                label={t({ fr: 'Bloquer {room} pendant l’intervention', en: 'Block {room} during the intervention', ar: 'حجب {room} أثناء التدخل' }, { room: tk.room.code })}
                description={t({
                  fr: 'Recommandé dès que les travaux empêchent l’usage de la salle.',
                  en: 'Recommended as soon as the work prevents the use of the room.',
                  ar: 'يُنصح بذلك ما إن تمنع الأشغال استخدام القاعة.',
                })}
              />
            </div>
          </div>
        ) : (
          <>
            {dialog === 'accept' && (
              <div className="mb-3">
                <Field
                  label={t({ fr: 'Coût final (DZD)', en: 'Final cost (DZD)', ar: 'التكلفة النهائية (دج)' })}
                  hint={t({
                    fr: 'Ajouté au coût cumulé de la salle (tableau de bord maintenance).',
                    en: 'Added to the room’s cumulative cost (maintenance dashboard).',
                    ar: 'يُضاف إلى التكلفة التراكمية للقاعة (لوحة الصيانة).',
                  })}
                >
                  {(p) => (
                    <Input {...p} dir="ltr" type="number" min={0} value={finalCost} onChange={(e) => setFinalCost(e.target.value)} placeholder={tk.quoteAmount?.toString() ?? ''} />
                  )}
                </Field>
              </div>
            )}
            <Field
              label={
                dialog === 'complete'
                  ? t({ fr: 'Travaux réalisés', en: 'Work carried out', ar: 'الأشغال المنجزة' })
                  : dialog === 'cancel'
                    ? t({ fr: 'Motif d’annulation', en: 'Cancellation reason', ar: 'سبب الإلغاء' })
                    : t({ fr: 'Observations (facultatif)', en: 'Observations (optional)', ar: 'ملاحظات (اختياري)' })
              }
              required={dialog === 'complete'}
            >
              {(p) => <Textarea {...p} rows={3} value={text} onChange={(e) => setText(e.target.value)} />}
            </Field>
          </>
        )}
      </Dialog>
    </>
  );
}

/** W3 timeline: report → manager notified → qualification → planning (bookings warned) → work → acceptance. */
function ticketTimeline(tk: MaintenanceTicket, m: Messages, t: Translate): WorkflowStep[] {
  const order = ['reported', 'qualified', 'planned', 'in_progress', 'completed', 'accepted'] as const;
  const reached = (status: (typeof order)[number]) =>
    tk.status !== 'cancelled' && order.indexOf(tk.status as (typeof order)[number]) >= order.indexOf(status);
  const state = (status: (typeof order)[number]): WorkflowStep['state'] =>
    reached(status) ? 'done' : order[order.indexOf(status) - 1] === tk.status ? 'current' : 'upcoming';
  const escalation =
    tk.escalationLevel === 2
      ? t({ fr: 'escalade au doyen / SG (délai doublé)', en: 'escalation to the dean / secretary-general (deadline doubled)', ar: 'تصعيد إلى العميد / الأمين العام (مضاعفة الأجل)' })
      : tk.escalationLevel === 1
        ? t({ fr: 'escalade au responsable maintenance', en: 'escalation to the maintenance manager', ar: 'تصعيد إلى مسؤول الصيانة' })
        : null;
  return [
    {
      key: 'reported',
      label: t({ fr: 'Panne signalée', en: 'Fault reported', ar: 'تم الإبلاغ عن العطل' }),
      state: 'done',
      at: tk.createdAt,
      detail: fullName(tk.reporter),
    },
    {
      key: 'notified',
      label: t({
        fr: 'Responsable maintenance et gestionnaire prévenus',
        en: 'Maintenance manager and property manager notified',
        ar: 'تم إشعار مسؤول الصيانة ومدير الممتلكات',
      }),
      state: 'done',
      at: tk.createdAt,
      detail: tk.isRecurrent ? t({ fr: 'Panne récurrente signalée (RG-13)', en: 'Recurring fault reported (RG-13)', ar: 'تم الإبلاغ عن عطل متكرر (RG-13)' }) : null,
    },
    {
      key: 'qualified',
      label: t({ fr: 'Qualification (urgence, bloquante)', en: 'Qualification (urgency, blocking)', ar: 'التصنيف (الاستعجال، الحجب)' }),
      state: state('qualified'),
      at: tk.qualifiedAt,
      detail: t(
        { fr: '{urgency} · délai {due}{escalation}', en: '{urgency} · deadline {due}{escalation}', ar: '{urgency} · الأجل {due}{escalation}' },
        { urgency: m.urgency[tk.urgency], due: formatDateTime(tk.dueAt), escalation: escalation ? ` · ${escalation}` : '' },
      ),
    },
    {
      key: 'planned',
      label: t({
        fr: 'Intervention planifiée, réservations impactées prévenues',
        en: 'Intervention scheduled, affected bookings notified',
        ar: 'تمت جدولة التدخل وإشعار الحجوزات المتأثرة',
      }),
      state: state('planned'),
      at: tk.plannedAt,
      detail: tk.affectedBookings.length
        ? t({ fr: '{count} réservation(s) à reloger', en: '{count} booking(s) to relocate', ar: '{count} حجز بحاجة إلى إعادة توزيع' }, { count: tk.affectedBookings.length })
        : null,
    },
    { key: 'in_progress', label: t({ fr: 'Travaux', en: 'Work', ar: 'الأشغال' }), state: state('in_progress'), at: tk.startedAt },
    { key: 'completed', label: t({ fr: 'Fin des travaux', en: 'Work completed', ar: 'نهاية الأشغال' }), state: state('completed'), at: tk.completedAt },
    {
      key: 'accepted',
      label: t({ fr: 'Réception et clôture (coût final)', en: 'Acceptance and closure (final cost)', ar: 'الاستلام والإغلاق (التكلفة النهائية)' }),
      state: tk.status === 'cancelled' ? 'upcoming' : state('accepted'),
      at: tk.acceptedAt,
      detail:
        tk.status === 'cancelled'
          ? t({ fr: 'Ticket annulé', en: 'Ticket cancelled', ar: 'تم إلغاء التذكرة' })
          : tk.finalCost !== null
            ? formatMoney(tk.finalCost)
            : null,
    },
  ];
}
