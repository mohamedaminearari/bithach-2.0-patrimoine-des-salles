'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowRightLeft, Ban, Check, CircleCheck, Printer, QrCode as QrIcon, RotateCcw, X } from 'lucide-react';
import type { SemesterSeriesOccurrence } from '@r13/shared';
import { useBookingAction } from '@/features/bookings/api';
import { useRooms } from '@/features/rooms/api';
import { useSeries, useSeriesActions, useSeriesQr } from '@/features/series/api';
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
  const rooms = useRooms({ status: ['available'], pageSize: 100, sort: 'building' });
  return (
    <Field label="Salle">
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choisir une salle…</option>
          {rooms.data?.data
            .filter((r) => r.id !== exclude)
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.code} — {r.name} ({r.capacity} pl.)
              </option>
            ))}
        </Select>
      )}
    </Field>
  );
}

function CancelOccurrence({ occurrence, onDone }: { occurrence: SemesterSeriesOccurrence; onDone: () => void }) {
  const action = useBookingAction(occurrence.booking!.id);
  const [reason, setReason] = useState('');
  const toast = useToast();
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-2">
        Séance du {formatDate(occurrence.startsAt, 'EEEE d MMMM')} ({formatTime(occurrence.startsAt)}–{formatTime(occurrence.endsAt)}). Les autres séances ne sont pas modifiées.
      </p>
      <Field label="Motif">{(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      <div className="flex justify-end">
        <Button
          variant="danger"
          loading={action.cancel.isPending}
          onClick={() =>
            action.cancel.mutate(reason || undefined, {
              onSuccess: () => {
                toast({ title: 'Séance annulée', tone: 'success' });
                onDone();
              },
              onError: (e) => toast({ title: 'Annulation impossible', description: e.message, tone: 'error' }),
            })
          }
        >
          Annuler cette séance
        </Button>
      </div>
    </div>
  );
}

export default function SeriesDetailPage() {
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
      title: `${label} : ${r.succeeded} séance(s)`,
      description: r.failed.length ? `${r.failed.length} échec(s) : ${r.failed.map((f) => `#${f.index} ${f.message}`).join(' · ')}` : undefined,
      tone: r.failed.length ? 'error' : 'success',
    });
    close();
  };
  const fail = (e: Error) => toast({ title: 'Action impossible', description: e.message, tone: 'error' });

  if (series.isLoading) return <LoadingBlock />;
  if (series.error || !s) return <ErrorState error={series.error} onRetry={() => series.refetch()} />;
  const p = s.permissions;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Mes réservations', href: '/bookings' }, { label: 'Séries semestrielles', href: '/bookings/series' }, { label: s.title }]}
        title={s.title}
        meta={
          <>
            <BookingTypeTag type={s.bookingType} />
            {s.cancelledAt && <Badge>Série annulée</Badge>}
            <span className="text-xs text-muted">
              {s.room.code} · {slotLabel(s.weekdays, s.startTime, s.endTime)}
            </span>
          </>
        }
        actions={
          <>
            {p.canViewQr && (
              <Button icon={<QrIcon className="size-4" />} onClick={() => setDialog('qr')}>
                QR de la série
              </Button>
            )}
            {p.canApprove && (
              <>
                <Button icon={<X className="size-4" />} onClick={() => setDialog('refuse')}>
                  Refuser
                </Button>
                <Button variant="primary" icon={<Check className="size-4" />} loading={actions.approve.isPending} onClick={() => actions.approve.mutate(undefined, { onSuccess: bulkDone('Validées'), onError: fail })}>
                  Valider les séances
                </Button>
              </>
            )}
            {p.canRelocate && (
              <Button icon={<ArrowRightLeft className="size-4" />} onClick={() => setDialog('relocate')}>
                Déplacer
              </Button>
            )}
            {p.canCancel && (
              <Button variant="ghost" icon={<Ban className="size-4" />} onClick={() => setDialog('cancel')}>
                Annuler la série
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel title={`Séances (${s.occurrences.length})`} description="Chaque séance est une réservation à part entière : elle peut être consultée, annulée ou réservée à nouveau individuellement." flush>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-subtle text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">#</th>
                  <th className="px-3 py-2 text-start font-medium">Date</th>
                  <th className="px-3 py-2 text-start font-medium">Créneau · salle</th>
                  <th className="px-3 py-2 text-start font-medium">Statut</th>
                  <th className="px-3 py-2 text-end font-medium">Actions</th>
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
                        <span className="tabular">
                          {formatTime(b?.startsAt ?? o.startsAt)}–{formatTime(b?.endsAt ?? o.endsAt)}
                        </span>
                        {b && b.room.id !== s.room.id && <span className="ms-2 text-xs text-brand-700">→ {b.room.code}</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <OccurrenceStatusBadge status={o.status} />
                          {o.checkedInAt && (
                            <Badge tone="brand">
                              <CircleCheck className="size-3" /> Présence
                            </Badge>
                          )}
                        </div>
                        {o.lastError && o.status === 'unresolved' && <p className="mt-0.5 max-w-xs truncate text-[11px] text-danger-700" title={o.lastError.message}>{o.lastError.message}</p>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-end">
                        <div className="inline-flex gap-1">
                          {b && (
                            <ButtonLink href={b.status === 'confirmed' ? `/bookings/${b.id}/confirmation` : `/bookings/${b.id}`} size="sm" variant="ghost">
                              {b.status === 'confirmed' ? 'QR' : 'Voir'}
                            </ButtonLink>
                          )}
                          {b && future && ['confirmed', 'requested', 'pending_arbitration'].includes(b.status) && (p.canCancel || p.canRelocate) && (
                            <Button size="sm" variant="ghost" onClick={() => setDialog({ cancelOne: o })} aria-label={`Annuler la séance ${o.index}`}>
                              <Ban className="size-3.5" />
                            </Button>
                          )}
                          {o.status === 'unresolved' && p.canRebook && (
                            <Button size="sm" variant="subtle" icon={<RotateCcw className="size-3.5" />} onClick={() => setDialog({ rebook: o.index })}>
                              Réserver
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
          <Panel title="Synthèse">
            <SummaryBar summary={s.summary} />
            <DescriptionList
              className="mt-4 grid-cols-1 sm:grid-cols-1"
              items={[
                { label: 'Période', value: `${formatDate(`${s.startsOn}T12:00`, 'd MMM yyyy')} → ${formatDate(`${s.endsOn}T12:00`, 'd MMM yyyy')}` },
                { label: 'Salle', value: <Link className="hover:text-brand-700" href={`/rooms/${s.room.id}`}>{s.room.code} — {s.room.name}</Link> },
                { label: 'Effectif', value: `${s.headcount} personnes` },
                { label: 'Demandeur', value: `${s.requester.firstName} ${s.requester.lastName}` },
                { label: 'Présences enregistrées', value: `${s.checkedIn} / ${s.occurrences.filter((o) => o.booking?.status === 'confirmed' && new Date(o.endsAt).getTime() <= Date.now()).length} séance(s) passée(s)` },
              ]}
            />
            {s.skipped.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <p className="mb-1.5 text-xs font-medium text-muted">Dates non générées</p>
                <ul className="flex flex-wrap gap-1">
                  {s.skipped.map((d) => (
                    <li key={d.localDate} className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-2">
                      {formatDate(`${d.localDate}T12:00`, 'd MMM')} · {d.reason === 'EXCLUDED' ? 'exclue' : d.reason === 'CLOSED' ? 'fermé' : 'passée'}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
          {s.summary.requested > 0 && !p.canApprove && (
            <Alert tone="warning" title="En attente de validation">
              {s.summary.requested} séance(s) attendent la décision d’un gestionnaire de la salle. Les QR codes sont délivrés dès la confirmation.
            </Alert>
          )}
          {upcoming.length === 0 && <Alert tone="info">Toutes les séances de cette série sont passées.</Alert>}
        </div>
      </div>

      <Dialog open={dialog === 'refuse'} onClose={close} title="Refuser les séances en attente" size="sm">
        <div className="space-y-3">
          <Field label="Motif (communiqué au demandeur)" required>{(f) => <Textarea {...f} rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <div className="flex justify-end">
            <Button variant="danger" disabled={note.trim().length < 3} loading={actions.refuse.isPending} onClick={() => actions.refuse.mutate(note.trim(), { onSuccess: bulkDone('Refusées'), onError: fail })}>
              Refuser
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={dialog === 'cancel'} onClose={close} title="Annuler la série" size="sm">
        <div className="space-y-3">
          <p className="text-sm text-ink-2">Les séances à venir sont annulées (les séances passées sont conservées). Laissez la date vide pour tout annuler à partir d’aujourd’hui.</p>
          <Field label="À partir du">{(f) => <Input {...f} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />}</Field>
          <Field label="Motif">{(f) => <Textarea {...f} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <div className="flex justify-end">
            <Button
              variant="danger"
              loading={actions.cancel.isPending}
              onClick={() => actions.cancel.mutate({ reason: note || undefined, fromDate: fromDate || undefined }, { onSuccess: bulkDone('Annulées'), onError: fail })}
            >
              Annuler les séances
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={dialog === 'relocate'} onClose={close} title="Déplacer la série dans une autre salle" size="sm">
        <div className="space-y-3">
          <p className="text-sm text-ink-2">Chaque séance à venir est déplacée si la salle cible est libre et compatible (capacité, équipements, maintenance).</p>
          <RoomSelect value={roomId} onChange={setRoomId} exclude={s.room.id} />
          <Field label="À partir du">{(f) => <Input {...f} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />}</Field>
          <div className="flex justify-end">
            <Button
              variant="primary"
              disabled={!roomId}
              loading={actions.relocate.isPending}
              onClick={() => actions.relocate.mutate({ roomId, fromDate: fromDate || undefined }, { onSuccess: bulkDone('Déplacées'), onError: fail })}
            >
              Déplacer
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={!!dialog && typeof dialog === 'object' && 'rebook' in dialog} onClose={close} title="Réserver à nouveau cette séance" size="sm">
        <div className="space-y-3">
          <p className="text-sm text-ink-2">La séance est soumise au moteur de réservation, dans la salle de la série ou dans une autre salle.</p>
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
                      toast({ title: 'Séance réservée', tone: 'success' });
                      close();
                    },
                    onError: fail,
                  },
                )
              }
            >
              Réserver
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={!!dialog && typeof dialog === 'object' && 'cancelOne' in dialog} onClose={close} title="Annuler une séance" size="sm">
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

      <Dialog open={dialog === 'qr'} onClose={close} title="QR code de la série">
        {qr.isLoading ? (
          <LoadingBlock />
        ) : qr.error ? (
          <ErrorState error={qr.error} />
        ) : qr.data?.qr ? (
          <div className="flex flex-col items-center gap-3 text-center print:block">
            <QrCode path={qr.data.qr.checkInPath} size={240} />
            <p className="max-w-sm text-sm text-ink-2">
              À afficher dans la salle ou à présenter à l’agent : à chaque séance, le scan enregistre la présence de la séance en cours (ouverture 30 min avant le début).
            </p>
            <p className="break-all text-[11px] text-faint">{checkInUrl(qr.data.qr.checkInPath)}</p>
            <div className="flex gap-2">
              <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
                Imprimer
              </Button>
              {qr.data.canRevoke && (
                <Button variant="ghost" loading={actions.revokeQr.isPending} onClick={() => actions.revokeQr.mutate(undefined, { onSuccess: () => toast({ title: 'Nouveau QR code généré', description: 'L’ancien code ne fonctionne plus.', tone: 'success' }) })}>
                  Révoquer et régénérer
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
