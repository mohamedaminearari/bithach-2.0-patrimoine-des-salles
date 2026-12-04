'use client';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { addMinutes, format } from 'date-fns';
import { CircleCheck, Hourglass, Scale, Search, TriangleAlert, Users } from 'lucide-react';
import { SESSION_KINDS, type BookingAlternative, type BookingConflictSummary, type BookingCreateResult, type BookingType, type EquipmentCode, type Room, type SessionKind } from '@r13/shared';
import { useCreateBooking, usePriorityRules } from '@/features/bookings/api';
import { useRoom, useRooms } from '@/features/rooms/api';
import { useCurrentUser } from '@/providers/auth-provider';
import { can } from '@/features/auth/permissions';
import { RequireRole } from '@/components/layout/require-role';
import { alternativeKey, AlternativesList } from '@/components/bookings/alternatives-list';
import { EquipmentIcons, EquipmentToggleList } from '@/components/rooms/equipment';
import { Badge, BookingTypeTag } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock, Spinner } from '@/components/ui/spinner';
import { Alert } from '@/components/ui/states';
import { ApiError } from '@/lib/api-client';
import { m } from '@/lib/i18n';
import { cn, formatDuration, formatSlot } from '@/lib/utils';

interface ConflictDetails {
  conflicts?: BookingConflictSummary[];
  alternatives?: BookingAlternative[];
  missing?: EquipmentCode[];
  reason?: string;
}

function defaultStart(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 40, 0, 0);
  return d;
}

function NewBookingForm() {
  const user = useCurrentUser();
  const params = useSearchParams();
  const rules = usePriorityRules();
  const create = useCreateBooking();

  const initialStart = params.get('start') ? new Date(params.get('start')!) : defaultStart();
  const initialEnd = params.get('end') ? new Date(params.get('end')!) : addMinutes(initialStart, 90);
  const [date, setDate] = useState(format(initialStart, 'yyyy-MM-dd'));
  const [startTime, setStartTime] = useState(format(initialStart, 'HH:mm'));
  const [endTime, setEndTime] = useState(format(initialEnd, 'HH:mm'));
  const [headcount, setHeadcount] = useState(params.get('headcount') ?? '');
  const [bookingType, setBookingType] = useState<BookingType | ''>('');
  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [equipment, setEquipment] = useState<EquipmentCode[]>([]);
  const [sessionKind, setSessionKind] = useState<SessionKind | ''>('');
  const [roomId, setRoomId] = useState(params.get('roomId') ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<BookingCreateResult | null>(null);
  const [failure, setFailure] = useState<{ code: string; message: string; details: ConflictDetails } | null>(null);
  const [pickingKey, setPickingKey] = useState<string | null>(null);

  const allowedRules = useMemo(() => (rules.data ?? []).filter((r) => r.allowedRoles.includes(user.role)), [rules.data, user.role]);
  useEffect(() => {
    if (!bookingType && allowedRules.length) {
      // Students mostly book rooms for group work: default to free use when allowed.
      const preferred = user.role === 'student' ? allowedRules.find((r) => r.bookingType === 'free_use') : undefined;
      setBookingType((preferred ?? allowedRules[0]).bookingType);
    }
  }, [allowedRules, bookingType, user.role]);
  const rule = allowedRules.find((r) => r.bookingType === bookingType);

  const startsAt = new Date(`${date}T${startTime}`);
  const endsAt = new Date(`${date}T${endTime}`);
  const validSlot = !Number.isNaN(startsAt.getTime()) && endsAt > startsAt;
  const people = Number(headcount) || 0;

  const search = useRooms(
    {
      availableFrom: validSlot ? startsAt.toISOString() : undefined,
      availableTo: validSlot ? endsAt.toISOString() : undefined,
      onlyAvailable: false,
      minCapacity: people || undefined,
      equipment: equipment.length ? equipment : undefined,
      status: ['available'],
      sort: 'capacity',
      pageSize: 100,
    },
    validSlot,
  );
  const preselected = useRoom(roomId || undefined);
  const candidates = search.data?.data ?? [];
  const available = candidates.filter((r) => r.isAvailable);
  const occupied = candidates.filter((r) => r.isAvailable === false);
  const selected: Room | undefined = candidates.find((r) => r.id === roomId) ?? preselected.data;
  const selectedAvailability = candidates.find((r) => r.id === roomId)?.isAvailable;

  useEffect(() => {
    setResult(null);
    setFailure(null);
  }, [date, startTime, endTime, roomId, bookingType, headcount]);

  async function submit(override?: { roomId: string; startsAt: string; endsAt: string }) {
    const nextErrors: Record<string, string> = {};
    if (!validSlot) nextErrors.time = 'Créneau invalide';
    if (!people) nextErrors.headcount = 'Effectif requis';
    if (title.trim().length < 3) nextErrors.title = 'Intitulé requis (3 caractères minimum)';
    if (!bookingType) nextErrors.bookingType = 'Type requis';
    if (!override && !roomId) nextErrors.room = 'Choisissez une salle';
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setFailure(null);
    try {
      const res = await create.mutateAsync({
        roomId: override?.roomId ?? roomId,
        title: title.trim(),
        reason: reason.trim(),
        bookingType: bookingType as BookingType,
        headcount: people,
        startsAt: override?.startsAt ?? startsAt.toISOString(),
        endsAt: override?.endsAt ?? endsAt.toISOString(),
        requiredEquipment: equipment,
        sessionKind: sessionKind || undefined,
      });
      setResult(res);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      if (err instanceof ApiError) {
        setFailure({ code: err.code, message: err.message, details: (err.details ?? {}) as ConflictDetails });
        if (err.code === 'VALIDATION_ERROR') setErrors(err.fieldErrors);
      } else setFailure({ code: 'NETWORK', message: m.errors.NETWORK, details: {} });
    }
  }

  async function pickAlternative(a: BookingAlternative) {
    setPickingKey(alternativeKey(a));
    setRoomId(a.room.id);
    setDate(format(new Date(a.startsAt), 'yyyy-MM-dd'));
    setStartTime(format(new Date(a.startsAt), 'HH:mm'));
    setEndTime(format(new Date(a.endsAt), 'HH:mm'));
    await submit({ roomId: a.room.id, startsAt: a.startsAt, endsAt: a.endsAt });
    setPickingKey(null);
  }

  if (result) return <BookingResult result={result} onReset={() => setResult(null)} />;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-6">
        {failure && <FailurePanel failure={failure} onPick={pickAlternative} pickingKey={pickingKey} />}

        <Panel title="1. Votre besoin" description="Créneau, effectif et type de réservation">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Date" required error={errors.time}>
              {(p) => <Input {...p} type="date" value={date} min={format(new Date(), 'yyyy-MM-dd')} onChange={(e) => setDate(e.target.value)} />}
            </Field>
            <Field label="Début" required>
              {(p) => (
                <Input
                  {...p}
                  type="time"
                  step={300}
                  value={startTime}
                  onChange={(e) => {
                    const duration = endsAt.getTime() - startsAt.getTime();
                    setStartTime(e.target.value);
                    const s = new Date(`${date}T${e.target.value}`);
                    if (!Number.isNaN(s.getTime()) && duration > 0) setEndTime(format(new Date(s.getTime() + duration), 'HH:mm'));
                  }}
                />
              )}
            </Field>
            <Field label="Fin" required hint={validSlot ? `Durée ${formatDuration(startsAt, endsAt)}` : undefined}>
              {(p) => <Input {...p} type="time" step={300} value={endTime} onChange={(e) => setEndTime(e.target.value)} />}
            </Field>
            <Field label="Effectif" required error={errors.headcount}>
              {(p) => <Input {...p} type="number" min={1} inputMode="numeric" placeholder="ex. 40" value={headcount} onChange={(e) => setHeadcount(e.target.value)} />}
            </Field>
            <Field label="Type de réservation" required error={errors.bookingType} className="sm:col-span-2">
              {(p) => (
                <Select {...p} value={bookingType} onChange={(e) => setBookingType(e.target.value as BookingType)}>
                  {allowedRules.map((r) => (
                    <option key={r.bookingType} value={r.bookingType}>
                      {r.label} — priorité {r.priority}
                      {r.requiresApproval ? ' (validation requise)' : ''}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Usage de la séance" hint="RG-06 : contrôle du type de salle" className="sm:col-span-2">
              {(p) => (
                <Select {...p} value={sessionKind} onChange={(e) => setSessionKind(e.target.value as SessionKind | '')}>
                  <option value="">Non précisé</option>
                  {SESSION_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {m.sessionKind[k]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Intitulé" required error={errors.title} className="sm:col-span-2">
              {(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ex. TD Bases de données — L3 G2" maxLength={160} />}
            </Field>
            <Field label="Motif / précisions" className="sm:col-span-2 lg:col-span-4">
              {(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contexte, besoins particuliers…" />}
            </Field>
            <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-4">
              <span className="text-[13px] font-medium text-ink-2">Équipements requis</span>
              <EquipmentToggleList value={equipment} onChange={setEquipment} />
            </div>
          </div>
          {rule && (
            <p className="mt-4 text-xs text-muted">
              {rule.label} : durée max. {Math.floor(rule.maxDurationMinutes / 60)} h
              {rule.maxDurationMinutes % 60 ? ` ${rule.maxDurationMinutes % 60}` : ''}
              {rule.requiresApproval ? ' · soumis à validation par un gestionnaire' : ' · confirmation immédiate si le créneau est libre'}
              {rule.canTriggerArbitration ? ' · peut déclencher un arbitrage face à une réservation moins prioritaire' : ''}.
            </p>
          )}
        </Panel>

        <Panel
          title="2. Salles compatibles"
          description={validSlot ? `${formatSlot(startsAt, endsAt)}${people ? ` · ${people} personnes` : ''}` : 'Indiquez un créneau valide'}
          actions={search.isFetching ? <Spinner className="size-4 text-muted" /> : <Search className="size-4 text-faint" />}
          flush
        >
          {errors.room && <p className="px-4 pt-3 text-xs text-danger-600">{errors.room}</p>}
          {!validSlot ? null : search.isLoading ? (
            <LoadingBlock label="Recherche des salles…" />
          ) : (
            <>
              <RoomChoices rooms={available} selectedId={roomId} onSelect={setRoomId} headcount={people} />
              {!available.length && <p className="px-4 py-6 text-center text-sm text-muted">Aucune salle libre ne remplit tous les critères.</p>}
              {occupied.length > 0 && (
                <details className="border-t border-line">
                  <summary className="cursor-pointer px-4 py-2.5 text-xs font-medium text-muted hover:text-ink">
                    {occupied.length} salle(s) compatible(s) mais occupée(s) sur ce créneau
                  </summary>
                  <p className="px-4 pb-2 text-xs text-muted">
                    Une demande sur une salle occupée est refusée avec des alternatives, ou transmise en arbitrage si votre réservation est plus prioritaire.
                  </p>
                  <RoomChoices rooms={occupied} selectedId={roomId} onSelect={setRoomId} headcount={people} occupied />
                </details>
              )}
            </>
          )}
        </Panel>
      </div>

      {/* Summary */}
      <aside className="xl:sticky xl:top-20 xl:self-start">
        <Panel title="3. Récapitulatif">
          {selected ? (
            <div className="space-y-3">
              <div>
                <p className="text-base font-semibold text-ink">{selected.code}</p>
                <p className="text-xs text-muted">
                  {selected.name} · {selected.buildingName}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge tone="neutral">
                  <Users className="size-3" /> {selected.capacity} places
                </Badge>
                {selectedAvailability === false ? (
                  <Badge tone="danger" dot>
                    Occupée sur ce créneau
                  </Badge>
                ) : selectedAvailability ? (
                  <Badge tone="success" dot>
                    Libre
                  </Badge>
                ) : null}
              </div>
              <EquipmentIcons codes={selected.equipment.map((e) => e.code)} />
              {people > selected.maxCapacity && <Alert tone="danger">Effectif supérieur à la capacité maximale ({selected.maxCapacity}).</Alert>}
              {people > selected.capacity && people <= selected.maxCapacity && (
                <Alert tone="warning">Effectif supérieur à la capacité nominale : places d’appoint nécessaires.</Alert>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted">Sélectionnez une salle dans la liste.</p>
          )}
          <dl className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-muted">Créneau</dt>
              <dd className="text-end text-ink">{validSlot ? formatSlot(startsAt, endsAt) : '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted">Type</dt>
              <dd>{bookingType ? <BookingTypeTag type={bookingType} /> : '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted">Effectif</dt>
              <dd className="tabular">{people || '—'}</dd>
            </div>
          </dl>
          <Button variant="primary" className="mt-4 w-full" loading={create.isPending && !pickingKey} onClick={() => submit()} disabled={!selected}>
            {rule?.requiresApproval ? 'Envoyer la demande' : 'Confirmer la réservation'}
          </Button>
          <p className="mt-2 text-center text-[11px] text-muted">La disponibilité est revérifiée par le serveur au moment de l’envoi.</p>
        </Panel>
      </aside>
    </div>
  );
}

function RoomChoices({
  rooms,
  selectedId,
  onSelect,
  headcount,
  occupied,
}: {
  rooms: Room[];
  selectedId: string;
  onSelect: (id: string) => void;
  headcount: number;
  occupied?: boolean;
}) {
  return (
    <ul className="grid gap-2 p-3 sm:grid-cols-2 2xl:grid-cols-3" role="radiogroup" aria-label="Salles">
      {rooms.map((r) => {
        const active = r.id === selectedId;
        const fill = headcount ? Math.min(100, Math.round((headcount / r.capacity) * 100)) : null;
        return (
          <li key={r.id}>
            <button
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onSelect(r.id)}
              className={cn(
                'w-full rounded-lg border p-3 text-start transition-colors',
                active ? 'border-brand-500 bg-brand-50/60 ring-3 ring-brand-100' : 'border-line hover:border-line-strong hover:bg-subtle/50',
                occupied && !active && 'opacity-75',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink">{r.code}</span>
                <span className="text-xs text-muted tabular">{r.capacity} pl.</span>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted">
                {m.roomType[r.type]} · {r.buildingName.split(' — ')[0]}
              </p>
              <div className="mt-2 flex items-center justify-between gap-2">
                <EquipmentIcons codes={r.equipment.map((e) => e.code)} />
                {occupied ? (
                  <span className="text-[11px] font-medium text-danger-600">Occupée</span>
                ) : (
                  fill !== null && <span className="text-[11px] text-muted tabular">Remplissage {fill} %</span>
                )}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function FailurePanel({
  failure,
  onPick,
  pickingKey,
}: {
  failure: { code: string; message: string; details: ConflictDetails };
  onPick: (a: BookingAlternative) => void;
  pickingKey: string | null;
}) {
  const { conflicts, alternatives, missing, reason } = failure.details;
  return (
    <section className="animate-fade-in rounded-lg border border-danger-600/25 bg-surface shadow-xs" role="alert">
      <header className="flex items-start gap-3 border-b border-danger-600/15 bg-danger-50 px-4 py-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger-600" />
        <div>
          <p className="text-sm font-semibold text-danger-700">{m.errors[failure.code] ?? 'Réservation impossible'}</p>
          <p className="text-[13px] text-danger-700/90">
            {failure.message}
            {reason ? ` — ${reason}` : ''}
          </p>
        </div>
      </header>
      <div className="space-y-4 p-4">
        {conflicts && conflicts.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Réservation(s) en place</p>
            <ul className="space-y-1.5">
              {conflicts.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <BookingTypeTag type={c.bookingType} />
                  <span className="font-medium text-ink">{c.title}</span>
                  <span className="text-xs text-muted">
                    {formatSlot(c.startsAt, c.endsAt)} · priorité {c.priority}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {missing && missing.length > 0 && (
          <p className="text-sm text-ink-2">Manquant : {missing.map((c) => m.equipment[c]).join(', ')}.</p>
        )}
        {alternatives && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
              {alternatives.length} alternative(s) compatible(s) — réservation en un clic
            </p>
            <AlternativesList alternatives={alternatives} actionLabel="Réserver" onPick={onPick} pendingKey={pickingKey} />
          </div>
        )}
      </div>
    </section>
  );
}

function BookingResult({ result, onReset }: { result: BookingCreateResult; onReset: () => void }) {
  const b = result.booking;
  const conf = {
    confirmed: { icon: CircleCheck, tone: 'text-success-600 bg-success-50', title: 'Réservation confirmée', text: 'La salle vous est réservée. Le calendrier de tous les utilisateurs est déjà à jour.' },
    requested: { icon: Hourglass, tone: 'text-warning-700 bg-warning-50', title: 'Demande envoyée', text: 'Un gestionnaire de la salle doit valider votre demande. Vous serez notifié·e de sa décision.' },
    pending_arbitration: {
      icon: Scale,
      tone: 'text-violet-700 bg-violet-50',
      title: 'Arbitrage de priorité requis',
      text: 'Le créneau est occupé par une réservation moins prioritaire. Elle n’est pas modifiée : un arbitre (doyen, rectorat ou chef de département) doit statuer. Les personnes concernées ont été notifiées.',
    },
  }[result.outcome];
  const Icon = conf.icon;
  return (
    <Panel className="mx-auto max-w-2xl">
      <div className="flex flex-col items-center px-2 py-6 text-center">
        <span className={cn('flex size-12 items-center justify-center rounded-full', conf.tone)}>
          <Icon className="size-6" />
        </span>
        <h2 className="mt-4 text-lg font-semibold">{conf.title}</h2>
        <p className="mt-1 max-w-md text-sm text-muted">{conf.text}</p>
        <div className="mt-5 w-full rounded-lg border border-line bg-subtle/50 p-4 text-start">
          <p className="font-medium text-ink">{b.title}</p>
          <p className="mt-0.5 text-sm text-ink-2">
            {b.room.code} · {b.room.buildingName} — {formatSlot(b.startsAt, b.endsAt)}
          </p>
          {result.arbitration && <p className="mt-2 text-xs text-violet-700">{result.arbitration.reason}</p>}
          {result.warnings.includes('OVER_NOMINAL_CAPACITY') && (
            <p className="mt-2 text-xs text-warning-700">Effectif supérieur à la capacité nominale.</p>
          )}
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button onClick={onReset}>Nouvelle réservation</Button>
          <ButtonLink href="/calendar">Voir le calendrier</ButtonLink>
          <ButtonLink href={`/bookings/${b.id}`} variant="primary">
            Ouvrir la réservation
          </ButtonLink>
        </div>
        <Link href="/bookings" className="mt-4 text-xs text-brand-600 hover:underline">
          Mes réservations
        </Link>
      </div>
    </Panel>
  );
}

export default function NewBookingPage() {
  return (
    <>
      <PageHeader
        title="Réserver une salle"
        breadcrumbs={[{ label: 'Mes réservations', href: '/bookings' }, { label: 'Nouvelle réservation' }]}
        description="Décrivez votre besoin : les salles compatibles et libres s’affichent instantanément."
      />
      <RequireRole allow={can.book}>
        <Suspense fallback={<LoadingBlock />}>
          <NewBookingForm />
        </Suspense>
      </RequireRole>
    </>
  );
}
