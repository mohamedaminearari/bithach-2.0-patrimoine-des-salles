'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { addDays, addWeeks, format } from 'date-fns';
import { CalendarRange, Eye, Plus, Repeat, TriangleAlert, X } from 'lucide-react';
import type { BookingType, EquipmentCode, SemesterSeriesInput, SeriesPreviewResult, SeriesPreviewStatus } from '@r13/shared';
import { usePriorityRules } from '@/features/bookings/api';
import { useRooms } from '@/features/rooms/api';
import { useCreateSeries, usePreviewSeries } from '@/features/series/api';
import { useCurrentUser } from '@/providers/auth-provider';
import { EquipmentToggleList } from '@/components/rooms/equipment';
import { Badge } from '@/components/ui/badge';
import { PREVIEW_TONE } from '@/components/series/series-ui';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { Alert } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api-client';
import { m } from '@/lib/i18n';
import { cn, formatDate, formatTime } from '@/lib/utils';

/** Statuses that will not be booked as such: excluded by default from the submission. */
const REJECTED: SeriesPreviewStatus[] = ['conflict', 'blocked'];
const WEEK_ORDER = [0, 1, 2, 3, 4, 5, 6];

function SeriesForm() {
  const user = useCurrentUser();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const rules = usePriorityRules();
  const rooms = useRooms({ status: ['available'], pageSize: 100, sort: 'building' });
  const preview = usePreviewSeries();
  const create = useCreateSeries();

  const [title, setTitle] = useState('');
  const [reason, setReason] = useState('');
  const [bookingType, setBookingType] = useState<BookingType | ''>('');
  const [headcount, setHeadcount] = useState('');
  const [equipment, setEquipment] = useState<EquipmentCode[]>([]);
  const [roomId, setRoomId] = useState(params.get('roomId') ?? '');
  const [startsOn, setStartsOn] = useState(() => format(addDays(new Date(), 7), 'yyyy-MM-dd'));
  const [endsOn, setEndsOn] = useState(() => format(addWeeks(addDays(new Date(), 7), 15), 'yyyy-MM-dd'));
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('09:30');
  const [holidays, setHolidays] = useState<string[]>([]);
  const [holidayInput, setHolidayInput] = useState('');
  /** Dates unticked in the preview table. */
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<SeriesPreviewResult | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const allowedRules = useMemo(() => (rules.data ?? []).filter((r) => r.allowedRoles.includes(user.role)), [rules.data, user.role]);
  useEffect(() => {
    if (!bookingType && allowedRules.length) {
      const preferred = user.role === 'student' ? allowedRules.find((r) => r.bookingType === 'free_use') : undefined;
      setBookingType((preferred ?? allowedRules[0]).bookingType);
    }
  }, [allowedRules, bookingType, user.role]);

  const definition: SemesterSeriesInput | null = useMemo(() => {
    if (!roomId || !bookingType || !weekdays.length || !Number(headcount)) return null;
    return {
      roomId,
      title: title.trim(),
      reason: reason.trim(),
      bookingType,
      headcount: Number(headcount),
      requiredEquipment: equipment,
      startsOn,
      endsOn,
      weekdays,
      startTime,
      endTime,
      excludeDates: holidays,
    };
  }, [roomId, title, reason, bookingType, headcount, equipment, startsOn, endsOn, weekdays, startTime, endTime, holidays]);
  const definitionKey = JSON.stringify(definition);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const stale = !!result && previewKey !== definitionKey;

  const roomList = rooms.data?.data;
  const byBuilding = useMemo(() => {
    const groups = new Map<string, NonNullable<typeof roomList>>();
    for (const r of roomList ?? []) groups.set(r.buildingName, [...(groups.get(r.buildingName) ?? []), r]);
    return [...groups.entries()];
  }, [roomList]);

  async function runPreview() {
    const next: Record<string, string> = {};
    if (title.trim().length < 3) next.title = 'Intitulé requis (3 caractères minimum)';
    if (!Number(headcount)) next.headcount = 'Effectif requis';
    if (!roomId) next.room = 'Choisissez une salle';
    if (!weekdays.length) next.weekdays = 'Choisissez au moins un jour';
    if (endTime <= startTime) next.time = 'La fin doit suivre le début';
    setErrors(next);
    if (Object.keys(next).length || !definition) return;
    try {
      const res = await preview.mutateAsync(definition);
      setResult(res);
      setPreviewKey(definitionKey);
      setUnticked(new Set(res.occurrences.filter((o) => REJECTED.includes(o.status)).map((o) => o.localDate)));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') setErrors(err.fieldErrors);
      toast({ title: 'Prévisualisation impossible', description: err instanceof Error ? err.message : undefined, tone: 'error' });
    }
  }

  const selectable = (s: SeriesPreviewStatus) => !['excluded', 'closed', 'past'].includes(s);
  const toBook = result?.occurrences.filter((o) => selectable(o.status) && !unticked.has(o.localDate)) ?? [];

  async function submit() {
    if (!definition || !result || stale) return;
    try {
      const series = await create.mutateAsync({ ...definition, excludeDates: [...new Set([...holidays, ...unticked])] });
      toast({
        title: 'Série créée',
        description: `${series.summary.confirmed} séance(s) confirmée(s), ${series.summary.requested} à valider, ${series.summary.pendingArbitration} en arbitrage, ${series.summary.unresolved} non réservée(s).`,
        tone: 'success',
      });
      router.push(`/bookings/series/${series.id}`);
    } catch (err) {
      toast({ title: 'Création impossible', description: err instanceof Error ? err.message : undefined, tone: 'error' });
    }
  }

  const toggle = (set: Set<string>, value: string) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Mes réservations', href: '/bookings' }, { label: 'Séries semestrielles', href: '/bookings/series' }, { label: 'Nouvelle série' }]}
        title="Nouvelle série semestrielle"
        description="Réservez une salle chaque semaine sur un semestre. Chaque séance passe par les règles habituelles : conflits, priorités, arbitrage, validation et maintenance."
      />

      <div className="grid gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
        <div className="space-y-6">
          <Panel title="1. Séance">
            <div className="space-y-4">
              <Field label="Intitulé" required error={errors.title}>
                {(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ex. Algorithmique — TD groupe 2" />}
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Type" required>
                  {(p) => (
                    <Select {...p} value={bookingType} onChange={(e) => setBookingType(e.target.value as BookingType)}>
                      {allowedRules.map((r) => (
                        <option key={r.bookingType} value={r.bookingType}>
                          {r.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Effectif" required error={errors.headcount}>
                  {(p) => <Input {...p} type="number" min={1} value={headcount} onChange={(e) => setHeadcount(e.target.value)} placeholder="ex. 35" />}
                </Field>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-ink-2">Équipements requis</span>
                <EquipmentToggleList value={equipment} onChange={setEquipment} />
              </div>
              <Field label="Motif / précisions">{(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
            </div>
          </Panel>

          <Panel title="2. Salle">
            <Field label="Salle" required error={errors.room}>
              {(p) => (
                <Select {...p} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
                  <option value="">Choisir une salle…</option>
                  {byBuilding.map(([building, list]) => (
                    <optgroup key={building} label={building}>
                      {list.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.code} — {r.name} ({r.capacity} places)
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              )}
            </Field>
          </Panel>

          <Panel title="3. Semestre et créneau">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Début du semestre">{(p) => <Input {...p} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />}</Field>
                <Field label="Fin du semestre">{(p) => <Input {...p} type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />}</Field>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-ink-2">
                  Jours <span className="text-danger-600">*</span>
                </span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Jours de la semaine">
                  {WEEK_ORDER.map((d) => {
                    const active = weekdays.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setWeekdays((w) => (active ? w.filter((x) => x !== d) : [...w, d].sort()))}
                        className={cn(
                          'h-8 rounded-md border px-2.5 text-[13px] font-medium transition-colors',
                          active ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line-strong bg-surface text-ink-2 hover:bg-subtle',
                        )}
                      >
                        {m.weekdayShort[d]}
                      </button>
                    );
                  })}
                </div>
                {errors.weekdays && <p className="text-xs text-danger-600">{errors.weekdays}</p>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Début" error={errors.time}>
                  {(p) => <Input {...p} type="time" step={600} value={startTime} onChange={(e) => setStartTime(e.target.value)} />}
                </Field>
                <Field label="Fin">{(p) => <Input {...p} type="time" step={600} value={endTime} onChange={(e) => setEndTime(e.target.value)} />}</Field>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-ink-2">Dates exclues (congés, examens…)</span>
                <div className="flex gap-2">
                  <Input type="date" value={holidayInput} min={startsOn} max={endsOn} onChange={(e) => setHolidayInput(e.target.value)} aria-label="Date à exclure" />
                  <Button
                    icon={<Plus className="size-4" />}
                    disabled={!holidayInput}
                    onClick={() => {
                      if (holidayInput && !holidays.includes(holidayInput)) setHolidays([...holidays, holidayInput].sort());
                      setHolidayInput('');
                    }}
                  >
                    Ajouter
                  </Button>
                </div>
                {holidays.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {holidays.map((d) => (
                      <li key={d} className="inline-flex items-center gap-1 rounded-full bg-subtle py-0.5 ps-2.5 pe-1 text-xs text-ink-2">
                        {formatDate(`${d}T12:00`, 'EEE d MMM')}
                        <button type="button" onClick={() => setHolidays(holidays.filter((x) => x !== d))} className="rounded-full p-0.5 hover:bg-line" aria-label={`Retirer ${d}`}>
                          <X className="size-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Button variant="primary" className="w-full" icon={<Eye className="size-4" />} loading={preview.isPending} onClick={runPreview}>
                Prévisualiser les séances
              </Button>
            </div>
          </Panel>
        </div>

        <div className="min-w-0">
          {!result ? (
            <Panel>
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                  <CalendarRange className="size-5" />
                </div>
                <p className="text-sm font-medium text-ink">Prévisualisez avant de réserver</p>
                <p className="mt-1 max-w-md text-sm text-muted">
                  Chaque date est vérifiée : disponibilité, conflits et priorités, blocages de maintenance, jours de fermeture. Rien n’est réservé à cette étape.
                </p>
              </div>
            </Panel>
          ) : (
            <Panel
              title={`${result.totals.total} date(s) — ${result.room.code}`}
              description={`${result.rule.label} · priorité ${result.rule.priority}${result.requiresApproval ? ' · soumis à validation' : ''}`}
              flush
            >
              <div className="space-y-3 p-4">
                {stale && (
                  <Alert tone="warning" icon={<TriangleAlert className="size-4" />} title="La définition a changé">
                    Relancez la prévisualisation avant de créer la série.
                  </Alert>
                )}
                {result.errors.length > 0 && (
                  <Alert tone="danger" icon={<TriangleAlert className="size-4" />} title="Cette série ne peut pas être réservée">
                    <ul className="list-disc ps-4">
                      {result.errors.map((e) => (
                        <li key={e.code}>{e.message}</li>
                      ))}
                    </ul>
                  </Alert>
                )}
                {result.warnings.includes('OVER_NOMINAL_CAPACITY') && (
                  <Alert tone="info">L’effectif dépasse la capacité nominale de la salle (mais reste sous la capacité maximale).</Alert>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(PREVIEW_TONE) as SeriesPreviewStatus[])
                    .filter((s) => result.totals[s] > 0)
                    .map((s) => (
                      <Badge key={s} tone={PREVIEW_TONE[s]} dot>
                        {result.totals[s]} {m.seriesPreviewStatus[s].toLowerCase()}
                      </Badge>
                    ))}
                </div>
                {(result.totals.conflict > 0 || result.totals.blocked > 0) && (
                  <p className="text-xs text-muted">
                    Les dates en conflit ou en maintenance sont décochées : cochez-les pour les soumettre quand même (elles seront enregistrées comme « non réservées » et pourront être réservées ailleurs).
                  </p>
                )}
              </div>
              <div className="max-h-[560px] overflow-y-auto border-t border-line scrollbar-thin">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-subtle text-start text-xs text-muted">
                    <tr>
                      <th className="w-10 px-3 py-2" />
                      <th className="px-3 py-2 text-start font-medium">Date</th>
                      <th className="px-3 py-2 text-start font-medium">Créneau</th>
                      <th className="px-3 py-2 text-start font-medium">Prévision</th>
                      <th className="hidden px-3 py-2 text-start font-medium md:table-cell">Détail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {result.occurrences.map((o) => {
                      const canPick = selectable(o.status);
                      const checked = canPick && !unticked.has(o.localDate);
                      return (
                        <tr key={o.localDate} className={cn(!checked && 'bg-subtle/50 text-muted')}>
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              className="size-4 accent-brand-600"
                              disabled={!canPick}
                              checked={checked}
                              onChange={() => setUnticked((u) => toggle(u, o.localDate))}
                              aria-label={`Inclure le ${o.localDate}`}
                            />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-medium text-ink">{formatDate(o.startsAt, 'EEE d MMM yyyy')}</td>
                          <td className="whitespace-nowrap px-3 py-2 tabular">
                            {formatTime(o.startsAt)}–{formatTime(o.endsAt)}
                          </td>
                          <td className="px-3 py-2">
                            <Badge tone={PREVIEW_TONE[o.status]} dot>
                              {m.seriesPreviewStatus[o.status]}
                            </Badge>
                          </td>
                          <td className="hidden px-3 py-2 text-xs text-muted md:table-cell">
                            {o.conflicts.length > 0
                              ? o.conflicts.map((c) => `« ${c.title} » (${m.bookingType[c.bookingType]}, ${formatTime(c.startsAt)}–${formatTime(c.endsAt)})`).join(' · ')
                              : o.blocks.length > 0
                                ? o.blocks.map((b) => b.reason).join(' · ')
                                : o.message}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
                <p className="text-sm text-ink-2">
                  <span className="font-semibold text-ink tabular">{toBook.length}</span> séance(s) seront soumises au moteur de réservation.
                </p>
                <Button
                  variant="primary"
                  icon={<Repeat className="size-4" />}
                  loading={create.isPending}
                  disabled={stale || result.errors.length > 0 || toBook.length === 0}
                  onClick={submit}
                >
                  Créer la série
                </Button>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

export default function NewSeriesPage() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <SeriesForm />
    </Suspense>
  );
}
