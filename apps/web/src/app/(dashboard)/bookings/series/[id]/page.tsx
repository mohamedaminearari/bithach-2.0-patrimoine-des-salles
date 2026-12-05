'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowRightLeft, Ban, Check, CircleCheck, Printer, QrCode as QrIcon, RotateCcw, X } from 'lucide-react';
import type { SemesterSeriesOccurrence } from '@r13/shared';
import { useBookingAction } from '@/features/bookings/api';
import { useRooms } from '@/features/rooms/api';
import { useSeries, useSeriesActions, useSeriesQr } from '@/features/series/api';
import { useI18n } from '@/providers/i18n-provider';
import { checkInUrl, QrCode } from '@/components/series/qr-code';
import { OccurrenceStatusBadge, SummaryBar, slotLabel } from '@/components/series/series-ui';
import { Badge, BookingTypeTag } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { DescriptionList, Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { formatDate, formatTime } from '@/lib/utils';

type DialogKind = 'refuse' | 'cancel' | 'relocate' | 'qr' | { rebook: number } | { cancelOne: SemesterSeriesOccurrence } | null;

function RoomSelect({ value, onChange, exclude }: { value: string; onChange: (v: string) => void; exclude?: string }) {
  const { t } = useI18n();
  const rooms = useRooms({ status: ['available'], pageSize: 100, sort: 'building' });
  return (
    <Field label={t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}>
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t({ fr: 'Choisir une salle…', en: 'Choose a room…', ar: 'اختر قاعة…' })}</option>
          {rooms.data?.data
            .filter((r) => r.id !== exclude)
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} — {r.name} ({r.capacity} {t({ fr: 'pl.', en: 'seats', ar: 'مقعدًا' })})
              </option>
            ))}
        </Select>
      )}
    </Field>
  );
}

function CancelOccurrence({ occurrence, onDone }: { occurrence: SemesterSeriesOccurrence; onDone: () => void }) {
  const { t } = useI18n();
  const action = useBookingAction(occurrence.booking!.id);
  const [reason, setReason] = useState('');
  const toast = useToast();
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-2">
        {t(
          { fr: 'Séance du {date} ({start}–{end}). Les autres séances ne sont pas modifiées.', en: 'Session on {date} ({start}–{end}). The other sessions are unchanged.', ar: 'حصة يوم {date} ({start}–{end}). لا تتغيّر الحصص الأخرى.' },
          {
            date: formatDate(occurrence.startsAt, 'EEEE d MMMM'),
            start: formatTime(occurrence.startsAt),
            end: formatTime(occurrence.endsAt),
          },
        )}
      </p>
      <Field label={t({ fr: 'Motif', en: 'Reason', ar: 'السبب' })}>{(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      <div className="flex justify-end">
        <Button
          variant="danger"
          loading={action.cancel.isPending}
          onClick={() =>
            action.cancel.mutate(reason || undefined, {
              onSuccess: () => {
                toast({ title: t({ fr: 'Séance annulée', en: 'Session cancelled', ar: 'أُلغيت الحصة' }), tone: 'success' });
                onDone();
              },
              onError: (e) =>
                toast({ title: t({ fr: 'Annulation impossible', en: 'Unable to cancel', ar: 'تعذّر الإلغاء' }), description: e.message, tone: 'error' }),
            })
          }
        >
          {t({ fr: 'Annuler cette séance', en: 'Cancel this session', ar: 'إلغاء هذه الحصة' })}
        </Button>
      </div>
    </div>
  );
}

export default function SeriesDetailPage() {
  const { m, t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const series = useSeries(id);
  const actions = useSeriesActions(id);
  const toast = useToast();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [note, setNote] = useState('');
  const [roomId, setRoomId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const qr = useSeriesQr(id, dialog === 'qr');

  const s = series.data;
  const upcoming = useMemo(() => (s?.occurrences ?? []).filter((o) => new Date(o.endsAt).getTime() > Date.now()), [s]);
  const close = () => {
    setDialog(null);
    setNote('');
    setRoomId('');
    setFromDate('');
  };
  const bulkDone = (label: string) => (r: { succeeded: number; failed: { index: number; message: string }[] }) => {
    toast({
      title: `${label} : ${t({ fr: '{count} séance(s)', en: '{count} session(s)', ar: '{count} حصة' }, { count: r.succeeded })}`,
      description: r.failed.length
        ? t(
            { fr: '{count} échec(s) : {details}', en: '{count} failure(s): {details}', ar: '{count} فشل: {details}' },
            { count: r.failed.length, details: r.failed.map((f) => `#${f.index} ${f.message}`).join(' · ') },
          )
        : undefined,
      tone: r.failed.length ? 'error' : 'success',
    });
    close();
  };
  const fail = (e: Error) => toast({ title: t({ fr: 'Action impossible', en: 'Action not possible', ar: 'تعذّر تنفيذ الإجراء' }), description: e.message, tone: 'error' });

  if (series.isLoading) return <LoadingBlock />;
  if (series.error || !s) return <ErrorState error={series.error} onRetry={() => series.refetch()} />;
  const p = s.permissions;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: t({ fr: 'Mes réservations', en: 'My bookings', ar: 'حجوزاتي' }), href: '/bookings' },
          { label: t({ fr: 'Séries semestrielles', en: 'Semester series', ar: 'السلاسل الفصلية' }), href: '/bookings/series' },
          { label: s.title },
        ]}
        title={s.title}
        meta={
          <>
            <BookingTypeTag type={s.bookingType} />
            {s.cancelledAt && <Badge>{t({ fr: 'Série annulée', en: 'Series cancelled', ar: 'سلسلة ملغاة' })}</Badge>}
            <span className="text-xs text-muted">
              <span dir="ltr">{s.room.code}</span> · <span dir="ltr">{slotLabel(m, s.weekdays, s.startTime, s.endTime)}</span>
            </span>
          </>
        }
        actions={
          <>
            {p.canViewQr && (
              <Button icon={<QrIcon className="size-4" />} onClick={() => setDialog('qr')}>
                {t({ fr: 'QR de la série', en: 'Series QR', ar: 'رمز QR للسلسلة' })}
              </Button>
            )}
            {p.canApprove && (
              <>
                <Button icon={<X className="size-4" />} onClick={() => setDialog('refuse')}>
                  {t({ fr: 'Refuser', en: 'Refuse', ar: 'رفض' })}
                </Button>
                <Button
                  variant="primary"
                  icon={<Check className="size-4" />}
                  loading={actions.approve.isPending}
                  onClick={() => actions.approve.mutate(undefined, { onSuccess: bulkDone(t({ fr: 'Validées', en: 'Approved', ar: 'مُوافق عليها' })), onError: fail })}
                >
                  {t({ fr: 'Valider les séances', en: 'Approve the sessions', ar: 'الموافقة على الحصص' })}
                </Button>
              </>
            )}
            {p.canRelocate && (
              <Button icon={<ArrowRightLeft className="size-4" />} onClick={() => setDialog('relocate')}>
                {t({ fr: 'Déplacer', en: 'Move', ar: 'نقل' })}
              </Button>
            )}
            {p.canCancel && (
              <Button variant="ghost" icon={<Ban className="size-4" />} onClick={() => setDialog('cancel')}>
                {t({ fr: 'Annuler la série', en: 'Cancel the series', ar: 'إلغاء السلسلة' })}
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel
          title={t({ fr: 'Séances ({count})', en: 'Sessions ({count})', ar: 'الحصص ({count})' }, { count: s.occurrences.length })}
          description={t({
            fr: 'Chaque séance est une réservation à part entière : elle peut être consultée, annulée ou réservée à nouveau individuellement.',
            en: 'Each session is a booking in its own right: it can be viewed, cancelled or rebooked individually.',
            ar: 'كل حصة حجز قائم بذاته: يمكن الاطلاع عليها أو إلغاؤها أو إعادة حجزها بشكل فردي.',
          })}
          flush
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-subtle text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">#</th>
                  <th className="px-3 py-2 text-start font-medium">{t({ fr: 'Date', en: 'Date', ar: 'التاريخ' })}</th>
                  <th className="px-3 py-2 text-start font-medium">{t({ fr: 'Créneau · salle', en: 'Slot · room', ar: 'الموعد · القاعة' })}</th>
                  <th className="px-3 py-2 text-start font-medium">{t({ fr: 'Statut', en: 'Status', ar: 'الحالة' })}</th>
                  <th className="px-3 py-2 text-end font-medium">{t({ fr: 'Actions', en: 'Actions', ar: 'الإجراءات' })}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {s.occurrences.map((o) => {
                  const b = o.booking;
                  const future = new Date(o.endsAt).getTime() > Date.now();
                  return (
                    <tr key={o.index} className={future ? '' : 'text-muted'}>
                      <td className="px-3 py-2.5 text-xs text-faint tabular">{o.index}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">{formatDate(o.startsAt, 'EEE d MMM')}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">
                        <span className="tabular" dir="ltr">
                          {formatTime(b?.startsAt ?? o.startsAt)}–{formatTime(b?.endsAt ?? o.endsAt)}
                        </span>
                        {b && b.room.id !== s.room.id && (
                          <span className="ms-2 text-xs text-brand-700">
                            <span dir="ltr">→ {b.room.code}</span>
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <OccurrenceStatusBadge status={o.status} />
                          {o.checkedInAt && (
                            <Badge tone="brand">
                              <CircleCheck className="size-3" /> {t({ fr: 'Présence', en: 'Attendance', ar: 'الحضور' })}
                            </Badge>
                          )}
                        </div>
                        {o.lastError && o.status === 'unresolved' && (
                          <p className="mt-0.5 max-w-xs truncate text-[11px] text-danger-700" title={o.lastError.message}>
                            {o.lastError.message}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-end">
                        <div className="inline-flex gap-1">
                          {b && (
                            <ButtonLink href={b.status === 'confirmed' ? `/bookings/${b.id}/confirmation` : `/bookings/${b.id}`} size="sm" variant="ghost">
                              {b.status === 'confirmed' ? 'QR' : t({ fr: 'Voir', en: 'View', ar: 'عرض' })}
                            </ButtonLink>
                          )}
                          {b && future && ['confirmed', 'requested', 'pending_arbitration'].includes(b.status) && (p.canCancel || p.canRelocate) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setDialog({ cancelOne: o })}
                              aria-label={t({ fr: 'Annuler la séance {index}', en: 'Cancel session {index}', ar: 'إلغاء الحصة {index}' }, { index: o.index })}
                            >
                              <Ban className="size-3.5" />
                            </Button>
                          )}
                          {o.status === 'unresolved' && p.canRebook && (
                            <Button size="sm" variant="subtle" icon={<RotateCcw className="size-3.5" />} onClick={() => setDialog({ rebook: o.index })}>
                              {t({ fr: 'Réserver', en: 'Book', ar: 'حجز' })}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        <div className="space-y-6">
          <Panel title={t({ fr: 'Synthèse', en: 'Summary', ar: 'الملخّص' })}>
            <SummaryBar summary={s.summary} />
            <DescriptionList
              className="mt-4 grid-cols-1 sm:grid-cols-1"
              items={[
                {
                  label: t({ fr: 'Période', en: 'Period', ar: 'الفترة' }),
                  value: (
                    <span dir="ltr">
                      {formatDate(`${s.startsOn}T12:00`, 'd MMM yyyy')} → {formatDate(`${s.endsOn}T12:00`, 'd MMM yyyy')}
                    </span>
                  ),
                },
                {
                  label: t({ fr: 'Salle', en: 'Room', ar: 'القاعة' }),
                  value: (
                    <Link className="hover:text-brand-700" href={`/rooms/${s.room.id}`}>
                      <span dir="ltr">{s.room.code}</span> — {s.room.name}
                    </Link>
                  ),
                },
                { label: t({ fr: 'Effectif', en: 'Headcount', ar: 'عدد الحضور' }), value: t({ fr: '{count} personnes', en: '{count} people', ar: '{count} شخصًا' }, { count: s.headcount }) },
                { label: t({ fr: 'Demandeur', en: 'Requester', ar: 'مقدّم الطلب' }), value: `${s.requester.firstName} ${s.requester.lastName}` },
                {
                  label: t({ fr: 'Présences enregistrées', en: 'Attendance recorded', ar: 'الحضور المسجّل' }),
                  value: t(
                    { fr: '{checked} / {total} séance(s) passée(s)', en: '{checked} / {total} past session(s)', ar: '{checked} / {total} حصة ماضية' },
                    { checked: s.checkedIn, total: s.occurrences.filter((o) => o.booking?.status === 'confirmed' && new Date(o.endsAt).getTime() <= Date.now()).length },
                  ),
                },
              ]}
            />
            {s.skipped.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <p className="mb-1.5 text-xs font-medium text-muted">{t({ fr: 'Dates non générées', en: 'Dates not generated', ar: 'تواريخ غير مُنشأة' })}</p>
                <ul className="flex flex-wrap gap-1">
                  {s.skipped.map((d) => (
                    <li key={d.localDate} className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-2">
                      {formatDate(`${d.localDate}T12:00`, 'd MMM')} ·{' '}
                      {d.reason === 'EXCLUDED'
                        ? t({ fr: 'exclue', en: 'excluded', ar: 'مستثناة' })
                        : d.reason === 'CLOSED'
                          ? t({ fr: 'fermé', en: 'closed', ar: 'مغلق' })
                          : t({ fr: 'passée', en: 'past', ar: 'ماضية' })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
          {s.summary.requested > 0 && !p.canApprove && (
            <Alert tone="warning" title={t({ fr: 'En attente de validation', en: 'Awaiting approval', ar: 'بانتظار الموافقة' })}>
              {t(
                {
                  fr: '{count} séance(s) attendent la décision d’un gestionnaire de la salle. Les QR codes sont délivrés dès la confirmation.',
                  en: '{count} session(s) await a room manager’s decision. QR codes are issued on confirmation.',
                  ar: '{count} حصة بانتظار قرار مسؤول القاعة. تُصدر رموز QR فور التأكيد.',
                },
                { count: s.summary.requested },
              )}
            </Alert>
          )}
          {upcoming.length === 0 && <Alert tone="info">{t({ fr: 'Toutes les séances de cette série sont passées.', en: 'All sessions in this series are in the past.', ar: 'كل حصص هذه السلسلة ماضية.' })}</Alert>}
        </div>
      </div>

      <Dialog open={dialog === 'refuse'} onClose={close} title={t({ fr: 'Refuser les séances en attente', en: 'Refuse the pending sessions', ar: 'رفض الحصص المعلّقة' })} size="sm">
        <div className="space-y-3">
          <Field label={t({ fr: 'Motif (communiqué au demandeur)', en: 'Reason (shared with the requester)', ar: 'السبب (يُبلَّغ لمقدّم الطلب)' })} required>
            {(f) => <Textarea {...f} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          <div className="flex justify-end">
            <Button
              variant="danger"
              disabled={note.trim().length < 3}
              loading={actions.refuse.isPending}
              onClick={() => actions.refuse.mutate(note.trim(), { onSuccess: bulkDone(t({ fr: 'Refusées', en: 'Refused', ar: 'مرفوضة' })), onError: fail })}
            >
              {t({ fr: 'Refuser', en: 'Refuse', ar: 'رفض' })}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={dialog === 'cancel'} onClose={close} title={t({ fr: 'Annuler la série', en: 'Cancel the series', ar: 'إلغاء السلسلة' })} size="sm">
        <div className="space-y-3">
          <p className="text-sm text-ink-2">
            {t({
              fr: 'Les séances à venir sont annulées (les séances passées sont conservées). Laissez la date vide pour tout annuler à partir d’aujourd’hui.',
              en: 'Upcoming sessions are cancelled (past sessions are kept). Leave the date empty to cancel everything from today.',
              ar: 'تُلغى الحصص القادمة (وتُحفظ الحصص الماضية). اترك التاريخ فارغًا لإلغاء كل شيء ابتداءً من اليوم.',
            })}
          </p>
          <Field label={t({ fr: 'À partir du', en: 'From', ar: 'ابتداءً من' })}>{(f) => <Input {...f} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />}</Field>
          <Field label={t({ fr: 'Motif', en: 'Reason', ar: 'السبب' })}>{(f) => <Textarea {...f} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <div className="flex justify-end">
            <Button
              variant="danger"
              loading={actions.cancel.isPending}
              onClick={() => actions.cancel.mutate({ reason: note || undefined, fromDate: fromDate || undefined }, { onSuccess: bulkDone(t({ fr: 'Annulées', en: 'Cancelled', ar: 'ملغاة' })), onError: fail })}
            >
              {t({ fr: 'Annuler les séances', en: 'Cancel the sessions', ar: 'إلغاء الحصص' })}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={dialog === 'relocate'} onClose={close} title={t({ fr: 'Déplacer la série dans une autre salle', en: 'Move the series to another room', ar: 'نقل السلسلة إلى قاعة أخرى' })} size="sm">
        <div className="space-y-3">
          <p className="text-sm text-ink-2">
            {t({
              fr: 'Chaque séance à venir est déplacée si la salle cible est libre et compatible (capacité, équipements, maintenance).',
              en: 'Each upcoming session is moved if the target room is free and compatible (capacity, equipment, maintenance).',
              ar: 'تُنقل كل حصة قادمة إذا كانت القاعة المستهدفة متاحة ومتوافقة (السعة، المعدات، الصيانة).',
            })}
          </p>
          <RoomSelect value={roomId} onChange={setRoomId} exclude={s.room.id} />
          <Field label={t({ fr: 'À partir du', en: 'From', ar: 'ابتداءً من' })}>{(f) => <Input {...f} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />}</Field>
          <div className="flex justify-end">
            <Button
              variant="primary"
              disabled={!roomId}
              loading={actions.relocate.isPending}
              onClick={() => actions.relocate.mutate({ roomId, fromDate: fromDate || undefined }, { onSuccess: bulkDone(t({ fr: 'Déplacées', en: 'Moved', ar: 'منقولة' })), onError: fail })}
            >
              {t({ fr: 'Déplacer', en: 'Move', ar: 'نقل' })}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={!!dialog && typeof dialog === 'object' && 'rebook' in dialog} onClose={close} title={t({ fr: 'Réserver à nouveau cette séance', en: 'Book this session again', ar: 'حجز هذه الحصة مجددًا' })} size="sm">
        <div className="space-y-3">
          <p className="text-sm text-ink-2">
            {t({
              fr: 'La séance est soumise au moteur de réservation, dans la salle de la série ou dans une autre salle.',
              en: 'The session is submitted to the booking engine, in the series room or another room.',
              ar: 'تُقدَّم الحصة إلى محرّك الحجز، في قاعة السلسلة أو في قاعة أخرى.',
            })}
          </p>
          <RoomSelect value={roomId} onChange={setRoomId} />
          <div className="flex justify-end">
            <Button
              variant="primary"
              loading={actions.rebook.isPending}
              onClick={() =>
                dialog &&
                typeof dialog === 'object' &&
                'rebook' in dialog &&
                actions.rebook.mutate(
                  { index: dialog.rebook, roomId: roomId || undefined },
                  {
                    onSuccess: () => {
                      toast({ title: t({ fr: 'Séance réservée', en: 'Session booked', ar: 'تم حجز الحصة' }), tone: 'success' });
                      close();
                    },
                    onError: fail,
                  },
                )
              }
            >
              {t({ fr: 'Réserver', en: 'Book', ar: 'حجز' })}
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={!!dialog && typeof dialog === 'object' && 'cancelOne' in dialog} onClose={close} title={t({ fr: 'Annuler une séance', en: 'Cancel a session', ar: 'إلغاء حصة' })} size="sm">
        {dialog && typeof dialog === 'object' && 'cancelOne' in dialog && (
          <CancelOccurrence
            occurrence={dialog.cancelOne}
            onDone={() => {
              close();
              void series.refetch();
            }}
          />
        )}
      </Dialog>

      <Dialog open={dialog === 'qr'} onClose={close} title={t({ fr: 'QR code de la série', en: 'Series QR code', ar: 'رمز QR للسلسلة' })}>
        {qr.isLoading ? (
          <LoadingBlock />
        ) : qr.error ? (
          <ErrorState error={qr.error} />
        ) : qr.data?.qr ? (
          <div className="flex flex-col items-center gap-3 text-center print:block">
            <QrCode path={qr.data.qr.checkInPath} size={240} />
            <p className="max-w-sm text-sm text-ink-2">
              {t({
                fr: 'À afficher dans la salle ou à présenter à l’agent : à chaque séance, le scan enregistre la présence de la séance en cours (ouverture 30 min avant le début).',
                en: 'Display it in the room or show it to the attendant: for each session, scanning records attendance for the current session (opens 30 min before the start).',
                ar: 'اعرضه في القاعة أو قدّمه للعون: في كل حصة يسجّل المسح حضور الحصة الجارية (يُفتح 30 دقيقة قبل البداية).',
              })}
            </p>
            <p className="break-all text-[11px] text-faint" dir="ltr">{checkInUrl(qr.data.qr.checkInPath)}</p>
            <div className="flex gap-2">
              <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
                {t({ fr: 'Imprimer', en: 'Print', ar: 'طباعة' })}
              </Button>
              {qr.data.canRevoke && (
                <Button
                  variant="ghost"
                  loading={actions.revokeQr.isPending}
                  onClick={() =>
                    actions.revokeQr.mutate(undefined, {
                      onSuccess: () =>
                        toast({
                          title: t({ fr: 'Nouveau QR code généré', en: 'New QR code generated', ar: 'تم إنشاء رمز QR جديد' }),
                          description: t({ fr: 'L’ancien code ne fonctionne plus.', en: 'The old code no longer works.', ar: 'الرمز القديم لم يعد يعمل.' }),
                          tone: 'success',
                        }),
                    })
                  }
                >
                  {t({ fr: 'Révoquer et régénérer', en: 'Revoke and regenerate', ar: 'إبطال وإعادة الإنشاء' })}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <Alert tone="info">{qr.data?.qrUnavailableReason}</Alert>
        )}
      </Dialog>
    </>
  );
}
