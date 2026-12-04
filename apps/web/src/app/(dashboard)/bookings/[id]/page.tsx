'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowRightLeft, Ban, Check, QrCode, Scale, TriangleAlert, X } from 'lucide-react';
import type { Booking, BookingAlternative, WorkflowStep } from '@r13/shared';
import { useAlternatives, useBooking, useBookingAction } from '@/features/bookings/api';
import { useSocket } from '@/providers/socket-provider';
import { alternativeKey, AlternativesList } from '@/components/bookings/alternatives-list';
import { EquipmentIcons } from '@/components/rooms/equipment';
import { Badge, BookingTypeTag, LifecycleBadge } from '@/components/ui/badge';
import { WorkflowTimeline } from '@/components/v2/workflow';
import { useDeclareUsage } from '@/features/v2/api';
import { Button, ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, errorMessage, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { m } from '@/lib/i18n';
import { formatDateTime, formatDuration, formatSlot, fullName } from '@/lib/utils';

type DialogKind = 'cancel' | 'refuse' | 'approve' | null;

export default function BookingDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const booking = useBooking(id);
  const actions = useBookingAction(id);
  const toast = useToast();
  const { socket } = useSocket();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  const b = booking.data;
  const relocatable = !!b?.permissions?.canRelocate && (!!b.flaggedTicketId || b.status === 'confirmed' || b.status === 'requested');
  const alternatives = useAlternatives(id, !!b && relocatable && !!b.flaggedTicketId);

  // Live status: watch this booking over Socket.IO.
  const refetchBooking = booking.refetch;
  useEffect(() => {
    if (!socket || !id) return;
    const watch = () => socket.emit('booking:watch', { bookingId: id });
    if (socket.connected) watch();
    socket.on('connect', watch);
    const onChange = (p: { event?: { id: string }; bookingId?: string }) => {
      if (p.event?.id === id || p.bookingId === id) void refetchBooking();
    };
    const events = ['booking:confirmed', 'booking:updated', 'booking:cancelled', 'booking:arbitration_resolved'] as const;
    events.forEach((e) => socket.on(e, onChange));
    return () => {
      socket.emit('booking:unwatch', { bookingId: id });
      socket.off('connect', watch);
      events.forEach((e) => socket.off(e, onChange));
    };
  }, [socket, id, refetchBooking]);

  if (booking.isLoading) return <LoadingBlock />;
  if (booking.error || !b) return <ErrorState error={booking.error} onRetry={() => booking.refetch()} />;
  const p = b.permissions;

  async function run(kind: Exclude<DialogKind, null>) {
    setError(null);
    try {
      if (kind === 'cancel') await actions.cancel.mutateAsync(note || undefined);
      if (kind === 'approve') await actions.approve.mutateAsync(note || undefined);
      if (kind === 'refuse') await actions.refuse.mutateAsync(note);
      toast({ title: kind === 'cancel' ? 'Réservation annulée' : kind === 'approve' ? 'Demande traitée' : 'Demande refusée', tone: 'success' });
      setDialog(null);
      setNote('');
      void booking.refetch();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function relocate(a: BookingAlternative) {
    setPicking(alternativeKey(a));
    try {
      const updated = await actions.relocate.mutateAsync({ roomId: a.room.id });
      toast({ title: `Réservation déplacée en ${updated.room.code}`, tone: 'success' });
      void booking.refetch();
      void alternatives.refetch();
    } catch (err) {
      toast({ title: 'Déplacement impossible', description: errorMessage(err), tone: 'error' });
    } finally {
      setPicking(null);
    }
  }

  const pending = actions.cancel.isPending || actions.approve.isPending || actions.refuse.isPending;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Mes réservations', href: '/bookings' }, { label: b.room.code }]}
        title={b.title}
        meta={
          <>
            <LifecycleBadge status={b.lifecycleStatus} />
            <BookingTypeTag type={b.bookingType} />
            {b.isEdt && <Badge tone="violet">Séance EDT (R2)</Badge>}
            {b.movedFromRoomCode && <span className="text-xs text-muted">Déplacée depuis {b.movedFromRoomCode}</span>}
            <span className="text-xs text-muted">Priorité {b.priority}</span>
            {b.source === 'api' && <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-2">Créée via l’API {b.externalRef ? `· ${b.externalRef}` : ''}</span>}
          </>
        }
        actions={
          <>
            {p?.canApprove && (
              <>
                <Button icon={<X className="size-4" />} onClick={() => setDialog('refuse')}>
                  Refuser
                </Button>
                <Button variant="primary" icon={<Check className="size-4" />} onClick={() => setDialog('approve')}>
                  Valider
                </Button>
              </>
            )}
            {p?.canArbitrate && (
              <ButtonLink href={`/bookings/arbitration?focus=${b.arbitrationId}`} variant="primary" icon={<Scale className="size-4" />}>
                Arbitrer
              </ButtonLink>
            )}
            {b.status === 'confirmed' && (
              <ButtonLink href={`/bookings/${b.id}/confirmation`} icon={<QrCode className="size-4" />}>
                Confirmation & QR
              </ButtonLink>
            )}
            {p?.canCancel && (
              <Button variant="ghost" icon={<Ban className="size-4" />} onClick={() => setDialog('cancel')}>
                Annuler
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          {b.flaggedTicketId && (
            <Panel
              title={
                <span className="flex items-center gap-2 text-orange-600">
                  <TriangleAlert className="size-4" /> Salle indisponible : intervention de maintenance
                </span>
              }
              description={
                <>
                  Le ticket{' '}
                  <Link href={`/maintenance/${b.flaggedTicketId}`} className="font-medium text-brand-700 hover:underline">
                    {b.flaggedTicketNumber}
                  </Link>{' '}
                  bloque {b.room.code} pendant ce créneau. Choisissez une salle de remplacement.
                </>
              }
              className="border-orange-600/30"
            >
              {relocatable ? (
                alternatives.isLoading ? (
                  <LoadingBlock label="Recherche de salles équivalentes…" className="py-6" />
                ) : (
                  <AlternativesList
                    alternatives={(alternatives.data ?? []).filter((a) => a.kind === 'other_room')}
                    actionLabel="Déplacer ici"
                    onPick={relocate}
                    pendingKey={picking}
                    emptyText="Aucune salle équivalente libre sur ce créneau. Contactez le service de scolarité."
                  />
                )
              ) : (
                <p className="text-sm text-muted">Le demandeur et les gestionnaires peuvent déplacer cette réservation.</p>
              )}
            </Panel>
          )}

          {b.status === 'pending_arbitration' && (
            <Alert tone="violet" icon={<Scale className="size-4" />} title="Arbitrage de priorité en cours">
              Cette demande est plus prioritaire qu’une réservation déjà confirmée sur le créneau. Aucune réservation n’est modifiée tant qu’un arbitre n’a pas statué.
            </Alert>
          )}

          <Panel title="W2 — Réservation d'une salle">
            <WorkflowTimeline steps={bookingTimeline(b)} />
            {p?.canDeclareUsage && <UsageDeclaration booking={b} />}
          </Panel>

          <Panel title="Détails">
            <DescriptionList
              items={[
                {
                  label: 'Salle',
                  value: (
                    <Link href={`/rooms/${b.room.id}`} className="font-medium text-brand-700 hover:underline">
                      {b.room.code} — {b.room.name}
                    </Link>
                  ),
                },
                { label: 'Bâtiment', value: b.room.buildingName },
                { label: 'Créneau', value: formatSlot(b.startsAt, b.endsAt) },
                { label: 'Durée', value: formatDuration(b.startsAt, b.endsAt) },
                {
                  label: 'Effectif',
                  value: (
                    <span className="tabular">
                      {b.headcount} / {b.bookingType === 'exam' ? `${b.room.examCapacity} places d'examen` : `${b.room.capacity} places`}
                    </span>
                  ),
                },
                ...(b.sessionKind ? [{ label: 'Usage', value: m.sessionKind[b.sessionKind] }] : []),
                {
                  label: 'Utilisation réelle (RG-11)',
                  value: b.isEdt
                    ? b.r2CallOpenedAt
                      ? `Appel R2 ouvert le ${formatDateTime(b.r2CallOpenedAt)}`
                      : new Date(b.startsAt) < new Date()
                        ? 'Appel R2 non ouvert : séance non utilisée'
                        : 'Mesurée par l’ouverture de l’appel dans R2'
                    : m.usage[b.usageStatus],
                },
                { label: 'Équipements requis', value: b.requiredEquipment.length ? <EquipmentIcons codes={b.requiredEquipment} /> : 'Aucun' },
                { label: 'Demandeur', value: `${fullName(b.requester)} · ${m.roles[b.requester.role]}` },
                { label: 'Créée le', value: formatDateTime(b.createdAt) },
              ]}
            />
            {b.reason && <p className="mt-4 border-t border-line pt-3 text-sm text-ink-2">{b.reason}</p>}
          </Panel>

          {(b.decisionNote || b.cancellationReason) && (
            <Panel title={b.cancellationReason ? 'Annulation' : 'Décision'}>
              <p className="text-sm text-ink">{b.cancellationReason ?? b.decisionNote}</p>
              {b.decidedBy && !b.cancellationReason && (
                <p className="mt-1 text-xs text-muted">
                  {fullName(b.decidedBy)} · {b.decidedAt && formatDateTime(b.decidedAt)}
                </p>
              )}
            </Panel>
          )}

          {relocatable && !b.flaggedTicketId && <RelocatePanel id={id} onPick={relocate} picking={picking} />}
        </div>

        <Panel title="Historique" className="self-start">
          <ol className="relative space-y-4 border-s border-line ps-4">
            {(b.history ?? []).map((h) => (
              <li key={h.id} className="relative">
                <span className="absolute -start-[21px] top-1 size-2.5 rounded-full border-2 border-surface bg-brand-500" />
                <p className="text-[13px] font-medium text-ink">{m.bookingStatus[h.toStatus]}</p>
                {h.note && <p className="text-xs text-ink-2">{h.note}</p>}
                <p className="text-[11px] text-muted">
                  {h.actorName ?? 'Système'} · {formatDateTime(h.createdAt)}
                </p>
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog === 'cancel' ? 'Annuler la réservation' : dialog === 'refuse' ? 'Refuser la demande' : 'Valider la demande'}
        description={`${b.room.code} · ${formatSlot(b.startsAt, b.endsAt)}`}
        size="sm"
        footer={
          <>
            <Button onClick={() => setDialog(null)}>{m.common.close}</Button>
            <Button
              variant={dialog === 'approve' ? 'primary' : 'danger'}
              loading={pending}
              disabled={dialog === 'refuse' && note.trim().length < 3}
              onClick={() => dialog && run(dialog)}
            >
              {m.common.confirm}
            </Button>
          </>
        }
      >
        {error && <div className="mb-3"><Alert tone="danger">{error}</Alert></div>}
        <Field label={dialog === 'refuse' ? 'Motif du refus' : 'Commentaire (facultatif)'} required={dialog === 'refuse'}>
          {(fp) => <Textarea {...fp} value={note} onChange={(e) => setNote(e.target.value)} rows={3} />}
        </Field>
      </Dialog>
    </>
  );
}

function RelocatePanel({ id, onPick, picking }: { id: string; onPick: (a: BookingAlternative) => void; picking: string | null }) {
  const [open, setOpen] = useState(false);
  const alternatives = useAlternatives(id, open);
  return (
    <Panel
      title="Changer de salle"
      description="Salles compatibles (capacité, équipements) et libres sur le même créneau"
      actions={
        !open && (
          <Button size="sm" icon={<ArrowRightLeft className="size-3.5" />} onClick={() => setOpen(true)}>
            Voir les salles
          </Button>
        )
      }
    >
      {!open ? (
        <p className="text-sm text-muted">Besoin d’une salle plus grande ou mieux équipée ? Le déplacement conserve votre créneau.</p>
      ) : alternatives.isLoading ? (
        <LoadingBlock className="py-6" />
      ) : (
        <AlternativesList alternatives={(alternatives.data ?? []).filter((a) => a.kind === 'other_room')} actionLabel="Déplacer ici" onPick={onPick} pendingKey={picking} />
      )}
    </Panel>
  );
}

/** W2 timeline derived from the booking history (request → checks → arbitration → validation → use). */
function bookingTimeline(b: Booking): WorkflowStep[] {
  const history = b.history ?? [];
  const at = (status: string) => history.find((h) => h.toStatus === status)?.createdAt ?? null;
  const decided = ['confirmed', 'refused', 'cancelled'].includes(b.status) || !!b.decidedAt;
  const arbitration = !!b.arbitrationId;
  const ended = new Date(b.endsAt) < new Date();
  const steps: WorkflowStep[] = [
    { key: 'request', label: 'Demande', state: 'done', at: b.createdAt, detail: `${m.bookingType[b.bookingType]} · ${b.headcount} pers.` },
    { key: 'checks', label: 'Contrôles automatiques (conflits, capacité, type, calendrier, ouverture, délais)', state: 'done', at: b.createdAt },
  ];
  if (arbitration) {
    steps.push({
      key: 'arbitration',
      label: 'Arbitrage (gestionnaire, N2 entre départements)',
      state: b.status === 'pending_arbitration' ? 'current' : 'done',
      at: b.status === 'pending_arbitration' ? at('pending_arbitration') : b.decidedAt,
    });
  }
  steps.push({
    key: 'validation',
    label: b.isEdt ? 'Séance EDT : pas de validation (RG-09)' : 'Validation du gestionnaire (relance à 48 h)',
    state: b.isEdt || decided ? 'done' : b.status === 'requested' ? 'current' : 'upcoming',
    at: b.isEdt ? b.createdAt : b.decidedAt ?? at('confirmed'),
    detail: b.status === 'refused' ? 'Refusée' : b.decidedBy ? fullName(b.decidedBy) : null,
  });
  steps.push({
    key: 'notified',
    label: 'Notification et calendrier mis à jour',
    state: b.status === 'confirmed' || b.status === 'refused' || b.status === 'cancelled' ? 'done' : 'upcoming',
    at: b.status === 'confirmed' ? at('confirmed') ?? b.createdAt : b.cancelledAt ?? b.decidedAt,
  });
  steps.push({
    key: 'usage',
    label: 'Utilisation déclarée après la date (RG-11)',
    state: b.isEdt ? (b.r2CallOpenedAt ? 'done' : ended ? 'done' : 'upcoming') : b.usageStatus !== 'unknown' ? 'done' : ended && b.status === 'confirmed' ? 'current' : 'upcoming',
    at: b.isEdt ? b.r2CallOpenedAt : b.usageDeclaredAt,
    detail: b.isEdt ? (b.r2CallOpenedAt ? 'Appel R2 ouvert' : ended ? 'Aucun appel ouvert' : null) : b.usageStatus !== 'unknown' ? m.usage[b.usageStatus] : null,
  });
  return steps;
}

function UsageDeclaration({ booking }: { booking: Booking }) {
  const declare = useDeclareUsage();
  const toast = useToast();
  const send = async (used: boolean) => {
    try {
      await declare.mutateAsync({ id: booking.id, used });
      toast({ title: 'Utilisation déclarée', tone: 'success' });
    } catch (err) {
      toast({ title: 'Déclaration impossible', description: errorMessage(err), tone: 'error' });
    }
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
      <span className="text-sm text-ink-2">La salle a-t-elle été utilisée ?</span>
      <Button size="sm" variant={booking.usageStatus === 'used' ? 'primary' : 'secondary'} loading={declare.isPending} onClick={() => send(true)}>
        Oui, utilisée
      </Button>
      <Button size="sm" variant={booking.usageStatus === 'not_used' ? 'danger' : 'secondary'} loading={declare.isPending} onClick={() => send(false)}>
        Non utilisée
      </Button>
    </div>
  );
}
