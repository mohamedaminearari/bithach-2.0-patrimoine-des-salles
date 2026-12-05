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
import { useI18n } from '@/providers/i18n-provider';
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
  const { m, t } = useI18n();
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
    if (!validSlot) nextErrors.time = t({ fr: 'Créneau invalide', en: 'Invalid slot', ar: 'موعد غير صالح' });
    if (!people) nextErrors.headcount = t({ fr: 'Effectif requis', en: 'Headcount required', ar: 'عدد الحضور مطلوب' });
    if (title.trim().length < 3) nextErrors.title = t({ fr: 'Intitulé requis (3 caractères minimum)', en: 'Title required (at least 3 characters)', ar: 'العنوان مطلوب (3 أحرف على الأقل)' });
    if (!bookingType) nextErrors.bookingType = t({ fr: 'Type requis', en: 'Type required', ar: 'النوع مطلوب' });
    if (!override && !roomId) nextErrors.room = t({ fr: 'Choisissez une salle', en: 'Choose a room', ar: 'اختر قاعة' });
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

        <Panel title={t({ fr: '1. Votre besoin', en: '1. Your needs', ar: '1. احتياجاتك' })} description={t({ fr: 'Créneau, effectif et type de réservation', en: 'Slot, headcount and booking type', ar: 'الموعد وعدد الحضور ونوع الحجز' })}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t({ fr: 'Date', en: 'Date', ar: 'التاريخ' })} required error={errors.time}>
              {(p) => <Input {...p} type="date" value={date} min={format(new Date(), 'yyyy-MM-dd')} onChange={(e) => setDate(e.target.value)} />}
            </Field>
            <Field label={t({ fr: 'Début', en: 'Start', ar: 'البداية' })} required>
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
            <Field
              label={t({ fr: 'Fin', en: 'End', ar: 'النهاية' })}
              required
              hint={validSlot ? t({ fr: 'Durée {duration}', en: 'Duration {duration}', ar: 'المدة {duration}' }, { duration: formatDuration(startsAt, endsAt) }) : undefined}
            >
              {(p) => <Input {...p} type="time" step={300} value={endTime} onChange={(e) => setEndTime(e.target.value)} />}
            </Field>
            <Field label={t({ fr: 'Effectif', en: 'Headcount', ar: 'عدد الحضور' })} required error={errors.headcount}>
              {(p) => <Input {...p} type="number" min={1} inputMode="numeric" placeholder={t({ fr: 'ex. 40', en: 'e.g. 40', ar: 'مثال: 40' })} value={headcount} onChange={(e) => setHeadcount(e.target.value)} />}
            </Field>
            <Field label={t({ fr: 'Type de réservation', en: 'Booking type', ar: 'نوع الحجز' })} required error={errors.bookingType} className="sm:col-span-2">
              {(p) => (
                <Select {...p} value={bookingType} onChange={(e) => setBookingType(e.target.value as BookingType)}>
                  {allowedRules.map((r) => (
                    <option key={r.bookingType} value={r.bookingType}>
                      {r.label} — {t({ fr: 'priorité', en: 'priority', ar: 'الأولوية' })} {r.priority}
                      {r.requiresApproval ? t({ fr: ' (validation requise)', en: ' (approval required)', ar: ' (الموافقة مطلوبة)' }) : ''}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t({ fr: 'Usage de la séance', en: 'Session usage', ar: 'استخدام الحصة' })} hint={t({ fr: 'RG-06 : contrôle du type de salle', en: 'RG-06: room type check', ar: 'RG-06: التحقق من نوع القاعة' })} className="sm:col-span-2">
              {(p) => (
                <Select {...p} value={sessionKind} onChange={(e) => setSessionKind(e.target.value as SessionKind | '')}>
                  <option value="">{t({ fr: 'Non précisé', en: 'Not specified', ar: 'غير محدد' })}</option>
                  {SESSION_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {m.sessionKind[k]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t({ fr: 'Intitulé', en: 'Title', ar: 'العنوان' })} required error={errors.title} className="sm:col-span-2">
              {(p) => (
                <Input
                  {...p}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t({ fr: 'ex. TD Bases de données — L3 G2', en: 'e.g. Tutorial — Databases, L3 G2', ar: 'مثال: أعمال موجهة — قواعد البيانات، L3 G2' })}
                  maxLength={160}
                />
              )}
            </Field>
            <Field label={t({ fr: 'Motif / précisions', en: 'Reason / details', ar: 'السبب / توضيحات' })} className="sm:col-span-2 lg:col-span-4">
              {(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t({ fr: 'Contexte, besoins particuliers…', en: 'Context, special requirements…', ar: 'السياق، احتياجات خاصة…' })} />}
            </Field>
            <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-4">
              <span className="text-[13px] font-medium text-ink-2">{t({ fr: 'Équipements requis', en: 'Required equipment', ar: 'المعدات المطلوبة' })}</span>
              <EquipmentToggleList value={equipment} onChange={setEquipment} />
            </div>
          </div>
          {rule && (
            <p className="mt-4 text-xs text-muted">
              {rule.label} : {t({ fr: 'durée max.', en: 'max. duration', ar: 'المدة القصوى' })} {Math.floor(rule.maxDurationMinutes / 60)} h
              {rule.maxDurationMinutes % 60 ? ` ${rule.maxDurationMinutes % 60}` : ''}
              {rule.requiresApproval
                ? t({ fr: ' · soumis à validation par un gestionnaire', en: ' · subject to approval by a room manager', ar: ' · خاضع لموافقة مسؤول القاعة' })
                : t({ fr: ' · confirmation immédiate si le créneau est libre', en: ' · immediate confirmation if the slot is free', ar: ' · تأكيد فوري إذا كان الموعد شاغرًا' })}
              {rule.canTriggerArbitration
                ? t({
                    fr: ' · peut déclencher un arbitrage face à une réservation moins prioritaire',
                    en: ' · may trigger arbitration against a lower-priority booking',
                    ar: ' · قد يؤدّي إلى تحكيم أمام حجز أقل أولوية',
                  })
                : ''}.
            </p>
          )}
        </Panel>

        <Panel
          title={t({ fr: '2. Salles compatibles', en: '2. Compatible rooms', ar: '2. القاعات المتوافقة' })}
          description={
            validSlot
              ? `${formatSlot(startsAt, endsAt)}${people ? ` · ${people} ${t({ fr: 'personnes', en: 'people', ar: 'أشخاص' })}` : ''}`
              : t({ fr: 'Indiquez un créneau valide', en: 'Enter a valid slot', ar: 'أدخل موعدًا صالحًا' })
          }
          actions={search.isFetching ? <Spinner className="size-4 text-muted" /> : <Search className="size-4 text-faint" />}
          flush
        >
          {errors.room && <p className="px-4 pt-3 text-xs text-danger-700">{errors.room}</p>}
          {!validSlot ? null : search.isLoading ? (
            <LoadingBlock label={t({ fr: 'Recherche des salles…', en: 'Searching rooms…', ar: 'جارٍ البحث عن القاعات…' })} />
          ) : (
            <>
              <RoomChoices rooms={available} selectedId={roomId} onSelect={setRoomId} headcount={people} />
              {!available.length && (
                <p className="px-4 py-6 text-center text-sm text-muted">
                  {t({ fr: 'Aucune salle libre ne remplit tous les critères.', en: 'No free room meets all the criteria.', ar: 'لا توجد قاعة متاحة تستوفي كل المعايير.' })}
                </p>
              )}
              {occupied.length > 0 && (
                <details className="border-t border-line">
                  <summary className="cursor-pointer px-4 py-2.5 text-xs font-medium text-muted hover:text-ink">
                    {t(
                      { fr: '{count} salle(s) compatible(s) mais occupée(s) sur ce créneau', en: '{count} compatible room(s) occupied for this slot', ar: '{count} قاعة متوافقة لكنها مشغولة في هذا الموعد' },
                      { count: occupied.length },
                    )}
                  </summary>
                  <p className="px-4 pb-2 text-xs text-muted">
                    {t({
                      fr: 'Une demande sur une salle occupée est refusée avec des alternatives, ou transmise en arbitrage si votre réservation est plus prioritaire.',
                      en: 'A request for an occupied room is refused with alternatives, or sent to arbitration if your booking has higher priority.',
                      ar: 'يُرفض الطلب على قاعة مشغولة مع اقتراح بدائل، أو يُحال إلى التحكيم إذا كان حجزك أعلى أولوية.',
                    })}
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
        <Panel title={t({ fr: '3. Récapitulatif', en: '3. Summary', ar: '3. الملخّص' })}>
          {selected ? (
            <div className="space-y-3">
              <div>
                <p className="text-base font-semibold text-ink" dir="ltr">{selected.code}</p>
                <p className="text-xs text-muted">
                  {selected.name} · {selected.buildingName}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge tone="neutral">
                  <Users className="size-3" /> {selected.capacity} {m.common.seats}
                </Badge>
                {selectedAvailability === false ? (
                  <Badge tone="danger" dot>
                    {t({ fr: 'Occupée sur ce créneau', en: 'Occupied for this slot', ar: 'مشغولة في هذا الموعد' })}
                  </Badge>
                ) : selectedAvailability ? (
                  <Badge tone="success" dot>
                    {t({ fr: 'Libre', en: 'Free', ar: 'متاحة' })}
                  </Badge>
                ) : null}
              </div>
              <EquipmentIcons codes={selected.equipment.map((e) => e.code)} />
              {people > selected.maxCapacity && (
                <Alert tone="danger">
                  {t({ fr: 'Effectif supérieur à la capacité maximale ({count}).', en: 'Headcount above the maximum capacity ({count}).', ar: 'عدد الحضور يتجاوز السعة القصوى ({count}).' }, { count: selected.maxCapacity })}
                </Alert>
              )}
              {people > selected.capacity && people <= selected.maxCapacity && (
                <Alert tone="warning">
                  {t({
                    fr: 'Effectif supérieur à la capacité nominale : places d’appoint nécessaires.',
                    en: 'Headcount above nominal capacity: extra seating required.',
                    ar: 'عدد الحضور يتجاوز السعة الاسمية: يلزم توفير مقاعد إضافية.',
                  })}
                </Alert>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted">{t({ fr: 'Sélectionnez une salle dans la liste.', en: 'Select a room from the list.', ar: 'اختر قاعة من القائمة.' })}</p>
          )}
          <dl className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-muted">{t({ fr: 'Créneau', en: 'Slot', ar: 'الموعد' })}</dt>
              <dd className="text-end text-ink">{validSlot ? <span dir="ltr">{formatSlot(startsAt, endsAt)}</span> : '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted">{t({ fr: 'Type', en: 'Type', ar: 'النوع' })}</dt>
              <dd>{bookingType ? <BookingTypeTag type={bookingType} /> : '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted">{t({ fr: 'Effectif', en: 'Headcount', ar: 'عدد الحضور' })}</dt>
              <dd className="tabular" dir="ltr">{people || '—'}</dd>
            </div>
          </dl>
          <Button variant="primary" className="mt-4 w-full" loading={create.isPending && !pickingKey} onClick={() => submit()} disabled={!selected}>
            {rule?.requiresApproval
              ? t({ fr: 'Envoyer la demande', en: 'Send the request', ar: 'إرسال الطلب' })
              : t({ fr: 'Confirmer la réservation', en: 'Confirm the booking', ar: 'تأكيد الحجز' })}
          </Button>
          <p className="mt-2 text-center text-[11px] text-muted">
            {t({ fr: 'La disponibilité est revérifiée par le serveur au moment de l’envoi.', en: 'Availability is checked again by the server when the request is sent.', ar: 'يُعاد التحقق من التوفر لدى الخادم عند الإرسال.' })}
          </p>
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
  const { m, t } = useI18n();
  return (
    <ul className="grid gap-2 p-3 sm:grid-cols-2 2xl:grid-cols-3" role="radiogroup" aria-label={t({ fr: 'Salles', en: 'Rooms', ar: 'القاعات' })}>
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
                <span className="font-medium text-ink" dir="ltr">{r.code}</span>
                <span className="text-xs text-muted tabular">{r.capacity} {t({ fr: 'pl.', en: 'seats', ar: 'مقعدًا' })}</span>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted">
                {m.roomType[r.type]} · {r.buildingName.split(' — ')[0]}
              </p>
              <div className="mt-2 flex items-center justify-between gap-2">
                <EquipmentIcons codes={r.equipment.map((e) => e.code)} />
                {occupied ? (
                  <span className="text-[11px] font-medium text-danger-700">{t({ fr: 'Occupée', en: 'Occupied', ar: 'مشغولة' })}</span>
                ) : (
                  fill !== null && (
                    <span className="text-[11px] text-muted tabular">
                      {t({ fr: 'Remplissage {percent} %', en: 'Fill {percent}%', ar: 'نسبة الامتلاء {percent}٪' }, { percent: fill })}
                    </span>
                  )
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
  const { m, t } = useI18n();
  const { conflicts, alternatives, missing, reason } = failure.details;
  return (
    <section className="animate-fade-in rounded-lg border border-danger-600/25 bg-surface shadow-xs" role="alert">
      <header className="flex items-start gap-3 border-b border-danger-600/15 bg-danger-50 px-4 py-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger-700" />
        <div>
          <p className="text-sm font-semibold text-danger-700">
            {m.errors[failure.code] ?? t({ fr: 'Réservation impossible', en: 'Booking not possible', ar: 'تعذّر الحجز' })}
          </p>
          <p className="text-[13px] text-danger-700/90">
            {failure.message}
            {reason ? ` — ${reason}` : ''}
          </p>
        </div>
      </header>
      <div className="space-y-4 p-4">
        {conflicts && conflicts.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
              {t({ fr: 'Réservation(s) en place', en: 'Existing booking(s)', ar: 'الحجوزات القائمة' })}
            </p>
            <ul className="space-y-1.5">
              {conflicts.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <BookingTypeTag type={c.bookingType} />
                  <span className="font-medium text-ink">{c.title}</span>
                  <span className="text-xs text-muted">
                    <span dir="ltr">{formatSlot(c.startsAt, c.endsAt)}</span> · {t({ fr: 'priorité', en: 'priority', ar: 'الأولوية' })} {c.priority}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {missing && missing.length > 0 && (
          <p className="text-sm text-ink-2">
            {t({ fr: 'Manquant : {items}.', en: 'Missing: {items}.', ar: 'المفقود: {items}.' }, { items: missing.map((c) => m.equipment[c]).join(', ') })}
          </p>
        )}
        {alternatives && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
              {t(
                { fr: '{count} alternative(s) compatible(s) — réservation en un clic', en: '{count} compatible alternative(s) — book in one click', ar: '{count} بديل متوافق — الحجز بنقرة واحدة' },
                { count: alternatives.length },
              )}
            </p>
            <AlternativesList alternatives={alternatives} actionLabel={t({ fr: 'Réserver', en: 'Book', ar: 'حجز' })} onPick={onPick} pendingKey={pickingKey} />
          </div>
        )}
      </div>
    </section>
  );
}

function BookingResult({ result, onReset }: { result: BookingCreateResult; onReset: () => void }) {
  const { t } = useI18n();
  const b = result.booking;
  const conf = {
    confirmed: {
      icon: CircleCheck,
      tone: 'text-success-700 bg-success-50',
      title: t({ fr: 'Réservation confirmée', en: 'Booking confirmed', ar: 'تم تأكيد الحجز' }),
      text: t({
        fr: 'La salle vous est réservée. Le calendrier de tous les utilisateurs est déjà à jour.',
        en: 'The room is booked for you. Everyone’s calendar is already up to date.',
        ar: 'القاعة محجوزة لك. رزنامة جميع المستخدمين محدَّثة بالفعل.',
      }),
    },
    requested: {
      icon: Hourglass,
      tone: 'text-warning-700 bg-warning-50',
      title: t({ fr: 'Demande envoyée', en: 'Request sent', ar: 'تم إرسال الطلب' }),
      text: t({
        fr: 'Un gestionnaire de la salle doit valider votre demande. Vous serez notifié·e de sa décision.',
        en: 'A room manager must approve your request. You will be notified of the decision.',
        ar: 'يجب أن يوافق مسؤول القاعة على طلبك. وسيُبلغك بالقرار.',
      }),
    },
    pending_arbitration: {
      icon: Scale,
      tone: 'text-warning-700 bg-warning-50',
      title: t({ fr: 'Arbitrage de priorité requis', en: 'Priority arbitration required', ar: 'يلزم تحكيم الأولوية' }),
      text: t({
        fr: 'Le créneau est occupé par une réservation moins prioritaire. Elle n’est pas modifiée : un arbitre (doyen, rectorat ou chef de département) doit statuer. Les personnes concernées ont été notifiées.',
        en: 'The slot is taken by a lower-priority booking. It is not changed: an arbitrator (dean, rectorate or department head) must rule. The people concerned have been notified.',
        ar: 'الموعد مشغول بحجز أقل أولوية، وهو لا يُعدَّل: يجب أن يبتّ محكّم (العميد أو الأمانة العامة أو رئيس القسم). وقد أُبلغ المعنيون.',
      }),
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
            <span dir="ltr">{b.room.code}</span> · {b.room.buildingName} — <span dir="ltr">{formatSlot(b.startsAt, b.endsAt)}</span>
          </p>
          {result.arbitration && <p className="mt-2 text-xs text-warning-700">{result.arbitration.reason}</p>}
          {result.warnings.includes('OVER_NOMINAL_CAPACITY') && (
            <p className="mt-2 text-xs text-warning-700">{t({ fr: 'Effectif supérieur à la capacité nominale.', en: 'Headcount above nominal capacity.', ar: 'عدد الحضور يتجاوز السعة الاسمية.' })}</p>
          )}
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button onClick={onReset}>{t({ fr: 'Nouvelle réservation', en: 'New booking', ar: 'حجز جديد' })}</Button>
          <ButtonLink href="/calendar">{t({ fr: 'Voir le calendrier', en: 'View calendar', ar: 'عرض الرزنامة' })}</ButtonLink>
          <ButtonLink href={`/bookings/${b.id}`} variant="primary">
            {t({ fr: 'Ouvrir la réservation', en: 'Open the booking', ar: 'فتح الحجز' })}
          </ButtonLink>
        </div>
        <Link href="/bookings" className="mt-4 text-xs text-brand-700 hover:underline dark:text-brand-300">
          {t({ fr: 'Mes réservations', en: 'My bookings', ar: 'حجوزاتي' })}
        </Link>
      </div>
    </Panel>
  );
}

export default function NewBookingPage() {
  const { t } = useI18n();
  return (
    <>
      <PageHeader
        title={t({ fr: 'Réserver une salle', en: 'Book a room', ar: 'حجز قاعة' })}
        breadcrumbs={[
          { label: t({ fr: 'Mes réservations', en: 'My bookings', ar: 'حجوزاتي' }), href: '/bookings' },
          { label: t({ fr: 'Nouvelle réservation', en: 'New booking', ar: 'حجز جديد' }) },
        ]}
        description={t({
          fr: 'Décrivez votre besoin : les salles compatibles et libres s’affichent instantanément.',
          en: 'Describe your needs: compatible free rooms appear instantly.',
          ar: 'صف احتياجك: تظهر القاعات المتوافقة والمتاحة فورًا.',
        })}
      />
      <RequireRole allow={can.book}>
        <Suspense fallback={<LoadingBlock />}>
          <NewBookingForm />
        </Suspense>
      </RequireRole>
    </>
  );
}
