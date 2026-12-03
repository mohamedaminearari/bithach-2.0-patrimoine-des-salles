'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowDown, Gavel, Scale } from 'lucide-react';
import type { Arbitration, ArbitrationDecision, Booking } from '@r13/shared';
import { useArbitrate, useArbitrations } from '@/features/bookings/api';
import { can } from '@/features/auth/permissions';
import { RequireRole } from '@/components/layout/require-role';
import { Badge, BookingStatusBadge, BookingTypeTag } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, Textarea } from '@/components/ui/input';
import { Segmented } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert, EmptyState, errorMessage, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { m } from '@/lib/i18n';
import { cn, formatDateTime, formatSlot, fullName } from '@/lib/utils';

function BookingSide({ booking, label, highlight }: { booking: Booking; label: string; highlight?: boolean }) {
  return (
    <div className={cn('rounded-lg border p-3', highlight ? 'border-violet-600/30 bg-violet-50/50' : 'border-line bg-surface')}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</span>
        <Badge tone={highlight ? 'violet' : 'neutral'}>Priorité {booking.priority}</Badge>
      </div>
      <Link href={`/bookings/${booking.id}`} className="mt-1.5 block text-sm font-semibold text-ink hover:text-brand-700">
        {booking.title}
      </Link>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
        <BookingTypeTag type={booking.bookingType} />
        <span>· {booking.headcount} pers.</span>
        <BookingStatusBadge status={booking.status} short />
      </div>
      <p className="mt-1.5 text-xs text-ink-2">
        {fullName(booking.requester)} · {m.roles[booking.requester.role]}
      </p>
      <p className="text-xs text-muted">{formatSlot(booking.startsAt, booking.endsAt)}</p>
    </div>
  );
}

function ArbitrationCard({ arbitration, focused }: { arbitration: Arbitration; focused: boolean }) {
  const arbitrate = useArbitrate();
  const toast = useToast();
  const [decision, setDecision] = useState<ArbitrationDecision>('favor_incoming');
  const [relocate, setRelocate] = useState(true);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const a = arbitration;

  async function submit() {
    setError(null);
    try {
      await arbitrate.mutateAsync({ bookingId: a.incoming.id, decision, note: note.trim(), relocateDisplaced: relocate });
      toast({ title: 'Arbitrage rendu', description: 'Les personnes concernées ont été notifiées.', tone: 'success' });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <article
      id={a.id}
      className={cn('rounded-lg border bg-surface shadow-xs', focused ? 'border-violet-600/50 ring-3 ring-violet-50' : 'border-line')}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Scale className="size-4 text-violet-600" />
          <h2 className="text-sm font-semibold text-ink">
            {a.room.code} <span className="font-normal text-muted">· {a.room.buildingName}</span>
          </h2>
        </div>
        <span className="text-xs text-muted">Ouvert {formatDateTime(a.createdAt)}</span>
      </header>
      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-2">
          <BookingSide booking={a.incoming} label="Demande prioritaire" highlight />
          <div className="flex justify-center text-faint">
            <ArrowDown className="size-4" />
            <span className="ms-1 text-[11px]">chevauche</span>
          </div>
          {a.conflicts.map((c) => (
            <BookingSide key={c.id} booking={c} label="Réservation en place" />
          ))}
          <p className="pt-1 text-xs text-muted">{a.reason}</p>
        </div>

        {a.status === 'pending' ? (
          a.canResolve ? (
            <div className="space-y-3 rounded-lg border border-line bg-subtle/40 p-3">
              <p className="text-[13px] font-medium text-ink">Décision</p>
              <div className="space-y-2" role="radiogroup">
                {(
                  [
                    ['favor_incoming', 'Accorder la priorité', `« ${a.incoming.title} » est confirmée.`],
                    ['keep_existing', 'Maintenir l’existant', 'La demande prioritaire est refusée.'],
                  ] as const
                ).map(([value, title, text]) => (
                  <label
                    key={value}
                    className={cn(
                      'flex cursor-pointer gap-2.5 rounded-md border p-2.5',
                      decision === value ? 'border-brand-500 bg-surface' : 'border-line bg-surface/60',
                    )}
                  >
                    <input type="radio" name={`d-${a.id}`} checked={decision === value} onChange={() => setDecision(value)} className="mt-0.5 accent-brand-600" />
                    <span>
                      <span className="block text-[13px] font-medium text-ink">{title}</span>
                      <span className="block text-xs text-muted">{text}</span>
                    </span>
                  </label>
                ))}
              </div>
              {decision === 'favor_incoming' && (
                <Checkbox
                  checked={relocate}
                  onChange={setRelocate}
                  label="Reloger automatiquement les réservations déplacées"
                  description="Vers une salle équivalente libre ; sinon elles sont annulées avec des alternatives."
                />
              )}
              <Field label="Motivation (communiquée aux intéressés)" required>
                {(p) => <Textarea {...p} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="ex. Calendrier des examens arrêté par le conseil de faculté" />}
              </Field>
              {error && <Alert tone="danger">{error}</Alert>}
              <Button variant="primary" className="w-full" icon={<Gavel className="size-4" />} loading={arbitrate.isPending} disabled={note.trim().length < 3} onClick={submit}>
                Rendre l’arbitrage
              </Button>
            </div>
          ) : (
            <Alert tone="info">Ce conflit relève d’un autre arbitre (inter-départements : doyen ou rectorat).</Alert>
          )
        ) : (
          <div className="space-y-2 rounded-lg border border-line bg-subtle/40 p-3 text-sm">
            <Badge tone={a.decision === 'favor_incoming' ? 'violet' : 'neutral'}>
              {a.decision === 'favor_incoming' ? 'Priorité accordée' : a.decision === 'keep_existing' ? 'Existant maintenu' : 'Clos'}
            </Badge>
            {a.resolutionNote && <p className="text-ink-2">{a.resolutionNote}</p>}
            <p className="text-xs text-muted">
              {a.resolvedBy ? fullName(a.resolvedBy) : 'Résolu automatiquement'} {a.resolvedAt && `· ${formatDateTime(a.resolvedAt)}`}
            </p>
          </div>
        )}
      </div>
    </article>
  );
}

function ArbitrationQueue() {
  const params = useSearchParams();
  const focus = params.get('focus');
  const [status, setStatus] = useState<'pending' | 'resolved'>('pending');
  const list = useArbitrations(status);
  useEffect(() => {
    if (focus && list.data) document.getElementById(focus)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus, list.data]);

  return (
    <>
      <div className="mb-4">
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: 'pending', label: 'En attente', count: status === 'pending' ? list.data?.length : undefined },
            { value: 'resolved', label: 'Rendus' },
          ]}
        />
      </div>
      {list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <LoadingBlock />
      ) : !list.data?.length ? (
        <div className="rounded-lg border border-line bg-surface">
          <EmptyState
            icon={<Scale className="size-5" />}
            title={status === 'pending' ? 'Aucun conflit à arbitrer' : 'Aucun arbitrage rendu'}
            description="Lorsqu’une demande plus prioritaire chevauche une réservation existante, elle apparaît ici."
          />
        </div>
      ) : (
        <div className="space-y-4">
          {list.data.map((a) => (
            <ArbitrationCard key={a.id} arbitration={a} focused={a.id === focus} />
          ))}
        </div>
      )}
    </>
  );
}

export default function ArbitrationPage() {
  return (
    <RequireRole allow={can.arbitrate}>
      <PageHeader
        title="Arbitrages de priorité"
        description="Une demande plus prioritaire n’écrase jamais une réservation existante : la décision vous revient et est tracée dans le journal d’audit."
      />
      <Suspense fallback={<LoadingBlock />}>
        <ArbitrationQueue />
      </Suspense>
    </RequireRole>
  );
}
