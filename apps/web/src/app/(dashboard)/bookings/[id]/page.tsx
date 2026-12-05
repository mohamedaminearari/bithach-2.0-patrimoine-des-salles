'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowRightLeft, Ban, Check, QrCode, Scale, TriangleAlert, X } from 'lucide-react';
import type { Booking, BookingAlternative, WorkflowStep } from '@r13/shared';
import { useAlternatives, useBooking, useBookingAction } from '@/features/bookings/api';
import { useSocket } from '@/providers/socket-provider';
import { useI18n } from '@/providers/i18n-provider';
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
import type { Messages, Translate } from '@/lib/i18n';
import { formatDateTime, formatDuration, formatSlot, fullName } from '@/lib/utils';

type DialogKind = 'cancel' | 'refuse' | 'approve' | null;

export default function BookingDetailsPage() {
  const { m, t } = useI18n();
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
      toast({
        title:
          kind === 'cancel'
            ? t({ fr: 'Réservation annulée', en: 'Booking cancelled', ar: 'تم إلغاء الحجز' })
            : kind === 'approve'
              ? t({ fr: 'Demande traitée', en: 'Request processed', ar: 'تمت معالجة الطلب' })
              : t({ fr: 'Demande refusée', en: 'Request refused', ar: 'تم رفض الطلب' }),
        tone: 'success',
      });
      setDialog(null);
      setNote('');
      void booking.refetch();
    } catch (err) {
      setError(errorMessage(err, m));
    }
  }

  async function relocate(a: BookingAlternative) {
    setPicking(alternativeKey(a));
    try {
      const updated = await actions.relocate.mutateAsync({ roomId: a.room.id });
      toast({
        title: t({ fr: 'Réservation déplacée en {room}', en: 'Booking moved to {room}', ar: 'تم نقل الحجز إلى {room}' }, { room: updated.room.code }),
        tone: 'success',
      });
      void booking.refetch();
      void alternatives.refetch();
    } catch (err) {
      toast({
        title: t({ fr: 'Déplacement impossible', en: 'Unable to move the booking', ar: 'تعذّر النقل' }),
        description: errorMessage(err, m),
        tone: 'error',
      });
    } finally {
      setPicking(null);
    }
  }

  const pending = actions.cancel.isPending || actions.approve.isPending || actions.refuse.isPending;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: t({ fr: 'Mes réservations', en: 'My bookings', ar: 'حجوزاتي' }), href: '/bookings' }, { label: b.room.code }]}
        title={b.title}
        meta={
          <>
            <LifecycleBadge status={b.lifecycleStatus} />
            <BookingTypeTag type={b.bookingType} />
            {b.isEdt && <Badge tone="brand">{t({ fr: 'Séance EDT (R2)', en: 'Timetable session (R2)', ar: 'حصة من الجدول الزمني (R2)' })}</Badge>}
            {b.movedFromRoomCode && (
              <span className="text-xs text-muted">
                {t({ fr: 'Déplacée depuis', en: 'Moved from', ar: 'نُقلت من' })} <span dir="ltr">{b.movedFromRoomCode}</span>
              </span>
            )}
            <span className="text-xs text-muted">
              {t({ fr: 'Priorité', en: 'Priority', ar: 'الأولوية' })} <span dir="ltr">{b.priority}</span>
            </span>
            {b.source === 'api' && (
              <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-2">
                {t({ fr: 'Créée via l’API', en: 'Created via the API', ar: 'أُنشئ عبر واجهة البرمجة' })}
                {b.externalRef ? <span dir="ltr"> · {b.externalRef}</span> : ''}
              </span>
            )}
          </>
        }
        actions={
          <>
            {p?.canApprove && (
              <>
                <Button icon={<X className="size-4" />} onClick={() => setDialog('refuse')}>
                  {t({ fr: 'Refuser', en: 'Refuse', ar: 'رفض' })}
                </Button>
                <Button variant="primary" icon={<Check className="size-4" />} onClick={() => setDialog('approve')}>
                  {t({ fr: 'Valider', en: 'Approve', ar: 'موافقة' })}
                </Button>
              </>
            )}
            {p?.canArbitrate && (
              <ButtonLink href={`/bookings/arbitration?focus=${b.arbitrationId}`} variant="primary" icon={<Scale className="size-4" />}>
                {t({ fr: 'Arbitrer', en: 'Arbitrate', ar: 'تحكيم' })}
              </ButtonLink>
            )}
            {b.status === 'confirmed' && (
              <ButtonLink href={`/bookings/${b.id}/confirmation`} icon={<QrCode className="size-4" />}>
                {t({ fr: 'Confirmation & QR', en: 'Confirmation & QR', ar: 'التأكيد ورمز QR' })}
              </ButtonLink>
            )}
            {p?.canCancel && (
              <Button variant="ghost" icon={<Ban className="size-4" />} onClick={() => setDialog('cancel')}>
                {t({ fr: 'Annuler', en: 'Cancel', ar: 'إلغاء' })}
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
                <span className="flex items-center gap-2 text-warning-700">
                  <TriangleAlert className="size-4" /> {t({ fr: 'Salle indisponible : intervention de maintenance', en: 'Room unavailable: maintenance intervention', ar: 'القاعة غير متاحة: تدخّل صيانة' })}
                </span>
              }
              description={
                <>
                  {t({ fr: 'Le ticket', en: 'Ticket', ar: 'التذكرة' })}{' '}
                  <Link href={`/maintenance/${b.flaggedTicketId}`} className="font-medium text-brand-700 hover:underline" dir="ltr">
                    {b.flaggedTicketNumber}
                  </Link>{' '}
                  {t(
                    { fr: 'bloque {room} pendant ce créneau. Choisissez une salle de remplacement.', en: 'blocks {room} during this slot. Choose a replacement room.', ar: 'يُغلق {room} خلال هذا الموعد. اختر قاعة بديلة.' },
                    { room: b.room.code },
                  )}
                </>
              }
              className="border-warning-600/30"
            >
              {relocatable ? (
                alternatives.isLoading ? (
                  <LoadingBlock label={t({ fr: 'Recherche de salles équivalentes…', en: 'Searching for equivalent rooms…', ar: 'جارٍ البحث عن قاعات مكافئة…' })} className="py-6" />
                ) : (
                  <AlternativesList
                    alternatives={(alternatives.data ?? []).filter((a) => a.kind === 'other_room')}
                    actionLabel={t({ fr: 'Déplacer ici', en: 'Move here', ar: 'نقل إلى هنا' })}
                    onPick={relocate}
                    pendingKey={picking}
                    emptyText={t({
                      fr: 'Aucune salle équivalente libre sur ce créneau. Contactez le service de scolarité.',
                      en: 'No free equivalent room for this slot. Contact the student affairs office.',
                      ar: 'لا توجد قاعة مكافئة متاحة في هذا الموعد. تواصل مع مصلحة شؤون الطلبة.',
                    })}
                  />
                )
              ) : (
                <p className="text-sm text-muted">
                  {t({ fr: 'Le demandeur et les gestionnaires peuvent déplacer cette réservation.', en: 'The requester and room managers can move this booking.', ar: 'يمكن لمقدّم الطلب ومسؤولي القاعات نقل هذا الحجز.' })}
                </p>
              )}
            </Panel>
          )}

          {b.status === 'pending_arbitration' && (
            <Alert tone="warning" icon={<Scale className="size-4" />} title={t({ fr: 'Arbitrage de priorité en cours', en: 'Priority arbitration in progress', ar: 'تحكيم الأولوية جارٍ' })}>
              {t({
                fr: 'Cette demande est plus prioritaire qu’une réservation déjà confirmée sur le créneau. Aucune réservation n’est modifiée tant qu’un arbitre n’a pas statué.',
                en: 'This request has higher priority than a booking already confirmed for the slot. No booking is changed until an arbitrator rules.',
                ar: 'هذا الطلب أعلى أولوية من حجز مؤكد بالفعل في هذا الموعد. لا يُعدَّل أي حجز إلى أن يبتّ المحكّم.',
              })}
            </Alert>
          )}

          <Panel title={t({ fr: "W2 — Réservation d'une salle", en: 'W2 — Booking a room', ar: 'W2 — حجز قاعة' })}>
            <WorkflowTimeline steps={bookingTimeline(b, m, t)} />
            {p?.canDeclareUsage && <UsageDeclaration booking={b} />}
          </Panel>

          <Panel title={t({ fr: 'Détails', en: 'Details', ar: 'التفاصيل' })}>
            <DescriptionList
              items={[
                {
                  label: t({ fr: 'Salle', en: 'Room', ar: 'القاعة' }),
                  value: (
                    <Link href={`/rooms/${b.room.id}`} className="font-medium text-brand-700 hover:underline">
                      <span dir="ltr">{b.room.code}</span> — {b.room.name}
                    </Link>
                  ),
                },
                { label: t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' }), value: b.room.buildingName },
                { label: t({ fr: 'Créneau', en: 'Slot', ar: 'الموعد' }), value: <span dir="ltr">{formatSlot(b.startsAt, b.endsAt)}</span> },
                { label: t({ fr: 'Durée', en: 'Duration', ar: 'المدة' }), value: formatDuration(b.startsAt, b.endsAt) },
                {
                  label: t({ fr: 'Effectif', en: 'Headcount', ar: 'عدد الحضور' }),
                  value: (
                    <span className="tabular" dir="ltr">
                      {b.headcount} /{' '}
                      {b.bookingType === 'exam'
                        ? t({ fr: '{count} places d’examen', en: '{count} exam seats', ar: '{count} مقعد امتحان' }, { count: b.room.examCapacity })
                        : t({ fr: '{count} places', en: '{count} seats', ar: '{count} مقعدًا' }, { count: b.room.capacity })}
                    </span>
                  ),
                },
                ...(b.sessionKind ? [{ label: t({ fr: 'Usage', en: 'Usage', ar: 'الاستخدام' }), value: m.sessionKind[b.sessionKind] }] : []),
                {
                  label: t({ fr: 'Utilisation réelle (RG-11)', en: 'Actual use (RG-11)', ar: 'الاستخدام الفعلي (RG-11)' }),
                  value: b.isEdt
                    ? b.r2CallOpenedAt
                      ? t({ fr: 'Appel R2 ouvert le {date}', en: 'R2 roll call opened on {date}', ar: 'فُتح نداء R2 في {date}' }, { date: formatDateTime(b.r2CallOpenedAt) })
                      : new Date(b.startsAt) < new Date()
                        ? t({ fr: 'Appel R2 non ouvert : séance non utilisée', en: 'R2 roll call not opened: session not used', ar: 'لم يُفتح نداء R2: الحصة غير مستخدمة' })
                        : t({ fr: 'Mesurée par l’ouverture de l’appel dans R2', en: 'Measured by opening the roll call in R2', ar: 'تُقاس بفتح النداء في R2' })
                    : m.usage[b.usageStatus],
                },
                {
                  label: t({ fr: 'Équipements requis', en: 'Required equipment', ar: 'المعدات المطلوبة' }),
                  value: b.requiredEquipment.length ? <EquipmentIcons codes={b.requiredEquipment} /> : t({ fr: 'Aucun', en: 'None', ar: 'لا شيء' }),
                },
                {
                  label: t({ fr: 'Demandeur', en: 'Requester', ar: 'مقدّم الطلب' }),
                  value: `${fullName(b.requester)} · ${m.roles[b.requester.role]}`,
                },
                { label: t({ fr: 'Créée le', en: 'Created on', ar: 'أُنشئ في' }), value: formatDateTime(b.createdAt) },
              ]}
            />
            {b.reason && <p className="mt-4 border-t border-line pt-3 text-sm text-ink-2">{b.reason}</p>}
          </Panel>

          {(b.decisionNote || b.cancellationReason) && (
            <Panel title={b.cancellationReason ? t({ fr: 'Annulation', en: 'Cancellation', ar: 'الإلغاء' }) : t({ fr: 'Décision', en: 'Decision', ar: 'القرار' })}>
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

        <Panel title={t({ fr: 'Historique', en: 'History', ar: 'السجل' })} className="self-start">
          <ol className="relative space-y-4 border-s border-line ps-4">
            {(b.history ?? []).map((h) => (
              <li key={h.id} className="relative">
                <span className="absolute -start-[21px] top-1 size-2.5 rounded-full border-2 border-surface bg-brand-500" />
                <p className="text-[13px] font-medium text-ink">{m.bookingStatus[h.toStatus]}</p>
                {h.note && <p className="text-xs text-ink-2">{h.note}</p>}
                <p className="text-[11px] text-muted">
                  {h.actorName ?? t({ fr: 'Système', en: 'System', ar: 'النظام' })} · {formatDateTime(h.createdAt)}
                </p>
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={
          dialog === 'cancel'
            ? t({ fr: 'Annuler la réservation', en: 'Cancel the booking', ar: 'إلغاء الحجز' })
            : dialog === 'refuse'
              ? t({ fr: 'Refuser la demande', en: 'Refuse the request', ar: 'رفض الطلب' })
              : t({ fr: 'Valider la demande', en: 'Approve the request', ar: 'الموافقة على الطلب' })
        }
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
        <Field
          label={dialog === 'refuse' ? t({ fr: 'Motif du refus', en: 'Reason for refusal', ar: 'سبب الرفض' }) : t({ fr: 'Commentaire (facultatif)', en: 'Comment (optional)', ar: 'تعليق (اختياري)' })}
          required={dialog === 'refuse'}
        >
          {(fp) => <Textarea {...fp} value={note} onChange={(e) => setNote(e.target.value)} rows={3} />}
        </Field>
      </Dialog>
    </>
  );
}

function RelocatePanel({ id, onPick, picking }: { id: string; onPick: (a: BookingAlternative) => void; picking: string | null }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const alternatives = useAlternatives(id, open);
  return (
    <Panel
      title={t({ fr: 'Changer de salle', en: 'Change room', ar: 'تغيير القاعة' })}
      description={t({
        fr: 'Salles compatibles (capacité, équipements) et libres sur le même créneau',
        en: 'Compatible rooms (capacity, equipment) that are free for the same slot',
        ar: 'قاعات متوافقة (السعة، المعدات) ومتاحة في الموعد نفسه',
      })}
      actions={
        !open && (
          <Button size="sm" icon={<ArrowRightLeft className="size-3.5" />} onClick={() => setOpen(true)}>
            {t({ fr: 'Voir les salles', en: 'View rooms', ar: 'عرض القاعات' })}
          </Button>
        )
      }
    >
      {!open ? (
        <p className="text-sm text-muted">
          {t({
            fr: 'Besoin d’une salle plus grande ou mieux équipée ? Le déplacement conserve votre créneau.',
            en: 'Need a larger or better-equipped room? Moving keeps your slot.',
            ar: 'تحتاج إلى قاعة أكبر أو أفضل تجهيزًا؟ النقل يحافظ على موعدك.',
          })}
        </p>
      ) : alternatives.isLoading ? (
        <LoadingBlock className="py-6" />
      ) : (
        <AlternativesList
          alternatives={(alternatives.data ?? []).filter((a) => a.kind === 'other_room')}
          actionLabel={t({ fr: 'Déplacer ici', en: 'Move here', ar: 'نقل إلى هنا' })}
          onPick={onPick}
          pendingKey={picking}
        />
      )}
    </Panel>
  );
}

/** W2 timeline derived from the booking history (request → checks → arbitration → validation → use). */
function bookingTimeline(b: Booking, m: Messages, t: Translate): WorkflowStep[] {
  const history = b.history ?? [];
  const at = (status: string) => history.find((h) => h.toStatus === status)?.createdAt ?? null;
  const decided = ['confirmed', 'refused', 'cancelled'].includes(b.status) || !!b.decidedAt;
  const arbitration = !!b.arbitrationId;
  const ended = new Date(b.endsAt) < new Date();
  const steps: WorkflowStep[] = [
    {
      key: 'request',
      label: t({ fr: 'Demande', en: 'Request', ar: 'الطلب' }),
      state: 'done',
      at: b.createdAt,
      detail: `${m.bookingType[b.bookingType]} · ${b.headcount} ${m.common.people}`,
    },
    {
      key: 'checks',
      label: t({
        fr: 'Contrôles automatiques (conflits, capacité, type, calendrier, ouverture, délais)',
        en: 'Automatic checks (conflicts, capacity, type, calendar, opening hours, notice)',
        ar: 'الفحوص الآلية (التعارضات، السعة، النوع، الرزنامة، ساعات العمل، الآجال)',
      }),
      state: 'done',
      at: b.createdAt,
    },
  ];
  if (arbitration) {
    steps.push({
      key: 'arbitration',
      label: t({ fr: 'Arbitrage (gestionnaire, N2 entre départements)', en: 'Arbitration (manager, N2 between departments)', ar: 'التحكيم (مسؤول، N2 بين الأقسام)' }),
      state: b.status === 'pending_arbitration' ? 'current' : 'done',
      at: b.status === 'pending_arbitration' ? at('pending_arbitration') : b.decidedAt,
    });
  }
  steps.push({
    key: 'validation',
    label: b.isEdt
      ? t({ fr: 'Séance EDT : pas de validation (RG-09)', en: 'Timetable session: no approval needed (RG-09)', ar: 'حصة من الجدول الزمني: لا حاجة إلى موافقة (RG-09)' })
      : t({ fr: 'Validation du gestionnaire (relance à 48 h)', en: 'Manager approval (reminder after 48 h)', ar: 'موافقة المسؤول (تذكير بعد 48 ساعة)' }),
    state: b.isEdt || decided ? 'done' : b.status === 'requested' ? 'current' : 'upcoming',
    at: b.isEdt ? b.createdAt : b.decidedAt ?? at('confirmed'),
    detail: b.status === 'refused' ? t({ fr: 'Refusée', en: 'Refused', ar: 'مرفوضة' }) : b.decidedBy ? fullName(b.decidedBy) : null,
  });
  steps.push({
    key: 'notified',
    label: t({ fr: 'Notification et calendrier mis à jour', en: 'Notification and calendar updated', ar: 'تم إشعار المعنيين وتحديث الرزنامة' }),
    state: b.status === 'confirmed' || b.status === 'refused' || b.status === 'cancelled' ? 'done' : 'upcoming',
    at: b.status === 'confirmed' ? at('confirmed') ?? b.createdAt : b.cancelledAt ?? b.decidedAt,
  });
  steps.push({
    key: 'usage',
    label: t({ fr: 'Utilisation déclarée après la date (RG-11)', en: 'Use declared after the date (RG-11)', ar: 'الاستخدام المُصرَّح به بعد الموعد (RG-11)' }),
    state: b.isEdt ? (b.r2CallOpenedAt ? 'done' : ended ? 'done' : 'upcoming') : b.usageStatus !== 'unknown' ? 'done' : ended && b.status === 'confirmed' ? 'current' : 'upcoming',
    at: b.isEdt ? b.r2CallOpenedAt : b.usageDeclaredAt,
    detail: b.isEdt
      ? b.r2CallOpenedAt
        ? t({ fr: 'Appel R2 ouvert', en: 'R2 roll call opened', ar: 'فُتح نداء R2' })
        : ended
          ? t({ fr: 'Aucun appel ouvert', en: 'No roll call opened', ar: 'لم يُفتح أي نداء' })
          : null
      : b.usageStatus !== 'unknown'
        ? m.usage[b.usageStatus]
        : null,
  });
  return steps;
}

function UsageDeclaration({ booking }: { booking: Booking }) {
  const { m, t } = useI18n();
  const declare = useDeclareUsage();
  const toast = useToast();
  const send = async (used: boolean) => {
    try {
      await declare.mutateAsync({ id: booking.id, used });
      toast({ title: t({ fr: 'Utilisation déclarée', en: 'Use declared', ar: 'تم التصريح بالاستخدام' }), tone: 'success' });
    } catch (err) {
      toast({
        title: t({ fr: 'Déclaration impossible', en: 'Unable to declare use', ar: 'تعذّر التصريح' }),
        description: errorMessage(err, m),
        tone: 'error',
      });
    }
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
      <span className="text-sm text-ink-2">{t({ fr: 'La salle a-t-elle été utilisée ?', en: 'Was the room used?', ar: 'هل تم استخدام القاعة؟' })}</span>
      <Button size="sm" variant={booking.usageStatus === 'used' ? 'primary' : 'secondary'} loading={declare.isPending} onClick={() => send(true)}>
        {t({ fr: 'Oui, utilisée', en: 'Yes, used', ar: 'نعم، استُخدمت' })}
      </Button>
      <Button size="sm" variant={booking.usageStatus === 'not_used' ? 'danger' : 'secondary'} loading={declare.isPending} onClick={() => send(false)}>
        {t({ fr: 'Non utilisée', en: 'Not used', ar: 'لم تُستخدم' })}
      </Button>
    </div>
  );
}
