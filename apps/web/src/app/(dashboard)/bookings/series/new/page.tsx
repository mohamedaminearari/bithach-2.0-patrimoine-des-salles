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
import { useI18n } from '@/providers/i18n-provider';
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
import { cn, formatDate, formatTime } from '@/lib/utils';

/** Statuses that will not be booked as such: excluded by default from the submission. */
const REJECTED: SeriesPreviewStatus[] = ['conflict', 'blocked'];
const WEEK_ORDER = [0, 1, 2, 3, 4, 5, 6];

function SeriesForm() {
  const { m, t } = useI18n();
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
    if (title.trim().length < 3) next.title = t({ fr: 'Intitulé requis (3 caractères minimum)', en: 'Title required (at least 3 characters)', ar: 'العنوان مطلوب (3 أحرف على الأقل)' });
    if (!Number(headcount)) next.headcount = t({ fr: 'Effectif requis', en: 'Headcount required', ar: 'عدد الحضور مطلوب' });
    if (!roomId) next.room = t({ fr: 'Choisissez une salle', en: 'Choose a room', ar: 'اختر قاعة' });
    if (!weekdays.length) next.weekdays = t({ fr: 'Choisissez au moins un jour', en: 'Choose at least one day', ar: 'اختر يومًا واحدًا على الأقل' });
    if (endTime <= startTime) next.time = t({ fr: 'La fin doit suivre le début', en: 'The end must be after the start', ar: 'يجب أن تكون النهاية بعد البداية' });
    setErrors(next);
    if (Object.keys(next).length || !definition) return;
    try {
      const res = await preview.mutateAsync(definition);
      setResult(res);
      setPreviewKey(definitionKey);
      setUnticked(new Set(res.occurrences.filter((o) => REJECTED.includes(o.status)).map((o) => o.localDate)));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') setErrors(err.fieldErrors);
      toast({ title: t({ fr: 'Prévisualisation impossible', en: 'Unable to preview', ar: 'تعذّرت المعاينة' }), description: err instanceof Error ? err.message : undefined, tone: 'error' });
    }
  }

  const selectable = (s: SeriesPreviewStatus) => !['excluded', 'closed', 'past'].includes(s);
  const toBook = result?.occurrences.filter((o) => selectable(o.status) && !unticked.has(o.localDate)) ?? [];

  async function submit() {
    if (!definition || !result || stale) return;
    try {
      const series = await create.mutateAsync({ ...definition, excludeDates: [...new Set([...holidays, ...unticked])] });
      toast({
        title: t({ fr: 'Série créée', en: 'Series created', ar: 'أُنشئت السلسلة' }),
        description: t(
          {
            fr: '{confirmed} séance(s) confirmée(s), {requested} à valider, {pending} en arbitrage, {unresolved} non réservée(s).',
            en: '{confirmed} session(s) confirmed, {requested} to approve, {pending} in arbitration, {unresolved} not booked.',
            ar: '{confirmed} حصة مؤكدة، {requested} بانتظار الموافقة، {pending} قيد التحكيم، {unresolved} غير محجوزة.',
          },
          {
            confirmed: series.summary.confirmed,
            requested: series.summary.requested,
            pending: series.summary.pendingArbitration,
            unresolved: series.summary.unresolved,
          },
        ),
        tone: 'success',
      });
      router.push(`/bookings/series/${series.id}`);
    } catch (err) {
      toast({ title: t({ fr: 'Création impossible', en: 'Unable to create', ar: 'تعذّر الإنشاء' }), description: err instanceof Error ? err.message : undefined, tone: 'error' });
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
        breadcrumbs={[
          { label: t({ fr: 'Mes réservations', en: 'My bookings', ar: 'حجوزاتي' }), href: '/bookings' },
          { label: t({ fr: 'Séries semestrielles', en: 'Semester series', ar: 'السلاسل الفصلية' }), href: '/bookings/series' },
          { label: t({ fr: 'Nouvelle série', en: 'New series', ar: 'سلسلة جديدة' }) },
        ]}
        title={t({ fr: 'Nouvelle série semestrielle', en: 'New semester series', ar: 'سلسلة فصلية جديدة' })}
        description={t({
          fr: 'Réservez une salle chaque semaine sur un semestre. Chaque séance passe par les règles habituelles : conflits, priorités, arbitrage, validation et maintenance.',
          en: 'Book a room every week for a semester. Each session goes through the usual rules: conflicts, priorities, arbitration, approval and maintenance.',
          ar: 'احجز قاعة كل أسبوع طوال فصل دراسي. تمرّ كل حصة عبر القواعد المعتادة: التعارضات والأولويات والتحكيم والموافقة والصيانة.',
        })}
      />

      <div className="grid gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
        <div className="space-y-6">
          <Panel title={t({ fr: '1. Séance', en: '1. Session', ar: '1. الحصة' })}>
            <div className="space-y-4">
              <Field label={t({ fr: 'Intitulé', en: 'Title', ar: 'العنوان' })} required error={errors.title}>
                {(p) => (
                  <Input
                    {...p}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t({ fr: 'ex. Algorithmique — TD groupe 2', en: 'e.g. Algorithms — tutorial group 2', ar: 'مثال: الخوارزميات — أعمال موجهة فوج 2' })}
                  />
                )}
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t({ fr: 'Type', en: 'Type', ar: 'النوع' })} required>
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
                <Field label={t({ fr: 'Effectif', en: 'Headcount', ar: 'عدد الحضور' })} required error={errors.headcount}>
                  {(p) => <Input {...p} type="number" min={1} value={headcount} onChange={(e) => setHeadcount(e.target.value)} placeholder={t({ fr: 'ex. 35', en: 'e.g. 35', ar: 'مثال: 35' })} />}
                </Field>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-ink-2">{t({ fr: 'Équipements requis', en: 'Required equipment', ar: 'المعدات المطلوبة' })}</span>
                <EquipmentToggleList value={equipment} onChange={setEquipment} />
              </div>
              <Field label={t({ fr: 'Motif / précisions', en: 'Reason / details', ar: 'السبب / توضيحات' })}>{(p) => <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
            </div>
          </Panel>

          <Panel title={t({ fr: '2. Salle', en: '2. Room', ar: '2. القاعة' })}>
            <Field label={t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })} required error={errors.room}>
              {(p) => (
                <Select {...p} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
                  <option value="">{t({ fr: 'Choisir une salle…', en: 'Choose a room…', ar: 'اختر قاعة…' })}</option>
                  {byBuilding.map(([building, list]) => (
                    <optgroup key={building} label={building}>
                      {list.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.code} — {r.name} ({r.capacity} {t({ fr: 'places', en: 'seats', ar: 'مقعدًا' })})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              )}
            </Field>
          </Panel>

          <Panel title={t({ fr: '3. Semestre et créneau', en: '3. Semester and slot', ar: '3. الفصل والموعد' })}>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label={t({ fr: 'Début du semestre', en: 'Semester start', ar: 'بداية الفصل' })}>{(p) => <Input {...p} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />}</Field>
                <Field label={t({ fr: 'Fin du semestre', en: 'Semester end', ar: 'نهاية الفصل' })}>{(p) => <Input {...p} type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />}</Field>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-ink-2">
                  {t({ fr: 'Jours', en: 'Days', ar: 'الأيام' })} <span className="text-danger-700">*</span>
                </span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={t({ fr: 'Jours de la semaine', en: 'Days of the week', ar: 'أيام الأسبوع' })}>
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
                {errors.weekdays && <p className="text-xs text-danger-700">{errors.weekdays}</p>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t({ fr: 'Début', en: 'Start', ar: 'البداية' })} error={errors.time}>
                  {(p) => <Input {...p} type="time" step={600} value={startTime} onChange={(e) => setStartTime(e.target.value)} />}
                </Field>
                <Field label={t({ fr: 'Fin', en: 'End', ar: 'النهاية' })}>{(p) => <Input {...p} type="time" step={600} value={endTime} onChange={(e) => setEndTime(e.target.value)} />}</Field>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-ink-2">{t({ fr: 'Dates exclues (congés, examens…)', en: 'Excluded dates (holidays, exams…)', ar: 'التواريخ المستثناة (العطل، الامتحانات…)' })}</span>
                <div className="flex gap-2">
                  <Input type="date" value={holidayInput} min={startsOn} max={endsOn} onChange={(e) => setHolidayInput(e.target.value)} aria-label={t({ fr: 'Date à exclure', en: 'Date to exclude', ar: 'تاريخ للاستثناء' })} />
                  <Button
                    icon={<Plus className="size-4" />}
                    disabled={!holidayInput}
                    onClick={() => {
                      if (holidayInput && !holidays.includes(holidayInput)) setHolidays([...holidays, holidayInput].sort());
                      setHolidayInput('');
                    }}
                  >
                    {t({ fr: 'Ajouter', en: 'Add', ar: 'إضافة' })}
                  </Button>
                </div>
                {holidays.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {holidays.map((d) => (
                      <li key={d} className="inline-flex items-center gap-1 rounded-full bg-subtle py-0.5 ps-2.5 pe-1 text-xs text-ink-2">
                        {formatDate(`${d}T12:00`, 'EEE d MMM')}
                        <button
                          type="button"
                          onClick={() => setHolidays(holidays.filter((x) => x !== d))}
                          className="rounded-full p-0.5 hover:bg-line"
                          aria-label={t({ fr: 'Retirer {date}', en: 'Remove {date}', ar: 'إزالة {date}' }, { date: d })}
                        >
                          <X className="size-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Button variant="primary" className="w-full" icon={<Eye className="size-4" />} loading={preview.isPending} onClick={runPreview}>
                {t({ fr: 'Prévisualiser les séances', en: 'Preview sessions', ar: 'معاينة الحصص' })}
              </Button>
            </div>
          </Panel>
        </div>

        <div className="min-w-0">
          {!result ? (
            <Panel>
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-brand-50 text-brand-600 dark:text-brand-300">
                  <CalendarRange className="size-5" />
                </div>
                <p className="text-sm font-medium text-ink">{t({ fr: 'Prévisualisez avant de réserver', en: 'Preview before booking', ar: 'عاين قبل الحجز' })}</p>
                <p className="mt-1 max-w-md text-sm text-muted">
                  {t({
                    fr: 'Chaque date est vérifiée : disponibilité, conflits et priorités, blocages de maintenance, jours de fermeture. Rien n’est réservé à cette étape.',
                    en: 'Each date is checked: availability, conflicts and priorities, maintenance blocks, closure days. Nothing is booked at this stage.',
                    ar: 'يُتحقَّق من كل تاريخ: التوفر والتعارضات والأولويات وحالات الإغلاق لأجل الصيانة وأيام الغلق. لا يُحجز أي شيء في هذه المرحلة.',
                  })}
                </p>
              </div>
            </Panel>
          ) : (
            <Panel
              title={t({ fr: '{count} date(s) — {room}', en: '{count} date(s) — {room}', ar: '{count} تاريخ — {room}' }, { count: result.totals.total, room: result.room.code })}
              description={`${result.rule.label} · ${t({ fr: 'priorité', en: 'priority', ar: 'الأولوية' })} ${result.rule.priority}${result.requiresApproval ? t({ fr: ' · soumis à validation', en: ' · subject to approval', ar: ' · خاضع للموافقة' }) : ''}`}
              flush
            >
              <div className="space-y-3 p-4">
                {stale && (
                  <Alert tone="warning" icon={<TriangleAlert className="size-4" />} title={t({ fr: 'La définition a changé', en: 'The definition has changed', ar: 'تغيّر التعريف' })}>
                    {t({ fr: 'Relancez la prévisualisation avant de créer la série.', en: 'Run the preview again before creating the series.', ar: 'أعد المعاينة قبل إنشاء السلسلة.' })}
                  </Alert>
                )}
                {result.errors.length > 0 && (
                  <Alert tone="danger" icon={<TriangleAlert className="size-4" />} title={t({ fr: 'Cette série ne peut pas être réservée', en: 'This series cannot be booked', ar: 'لا يمكن حجز هذه السلسلة' })}>
                    <ul className="list-disc ps-4">
                      {result.errors.map((e) => (
                        <li key={e.code}>{e.message}</li>
                      ))}
                    </ul>
                  </Alert>
                )}
                {result.warnings.includes('OVER_NOMINAL_CAPACITY') && (
                  <Alert tone="info">
                    {t({
                      fr: 'L’effectif dépasse la capacité nominale de la salle (mais reste sous la capacité maximale).',
                      en: 'The headcount exceeds the room’s nominal capacity (but remains below the maximum capacity).',
                      ar: 'عدد الحضور يتجاوز السعة الاسمية للقاعة (لكنه يبقى دون السعة القصوى).',
                    })}
                  </Alert>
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
                    {t({
                      fr: 'Les dates en conflit ou en maintenance sont décochées : cochez-les pour les soumettre quand même (elles seront enregistrées comme « non réservées » et pourront être réservées ailleurs).',
                      en: 'Dates in conflict or under maintenance are unticked: tick them to submit anyway (they will be recorded as “not booked” and can be booked elsewhere).',
                      ar: 'التواريخ المتعارضة أو الخاضعة للصيانة غير محددة: حدّدها لتقديمها رغم ذلك (ستُسجَّل «غير محجوزة» ويمكن حجزها في مكان آخر).',
                    })}
                  </p>
                )}
              </div>
              <div className="max-h-[560px] overflow-y-auto border-t border-line scrollbar-thin">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-subtle text-start text-xs text-muted">
                    <tr>
                      <th className="w-10 px-3 py-2" />
                      <th className="px-3 py-2 text-start font-medium">{t({ fr: 'Date', en: 'Date', ar: 'التاريخ' })}</th>
                      <th className="px-3 py-2 text-start font-medium">{t({ fr: 'Créneau', en: 'Slot', ar: 'الموعد' })}</th>
                      <th className="px-3 py-2 text-start font-medium">{t({ fr: 'Prévision', en: 'Forecast', ar: 'التوقع' })}</th>
                      <th className="hidden px-3 py-2 text-start font-medium md:table-cell">{t({ fr: 'Détail', en: 'Detail', ar: 'التفصيل' })}</th>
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
                              aria-label={t({ fr: 'Inclure le {date}', en: 'Include {date}', ar: 'تضمين {date}' }, { date: o.localDate })}
                            />
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-medium text-ink">{formatDate(o.startsAt, 'EEE d MMM yyyy')}</td>
                          <td className="whitespace-nowrap px-3 py-2 tabular" dir="ltr">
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
                  <span className="font-semibold text-ink tabular">{toBook.length}</span>{' '}
                  {t({ fr: 'séance(s) seront soumises au moteur de réservation.', en: 'session(s) will be submitted to the booking engine.', ar: 'حصة/حصص ستُقدَّم إلى محرّك الحجز.' })}
                </p>
                <Button
                  variant="primary"
                  icon={<Repeat className="size-4" />}
                  loading={create.isPending}
                  disabled={stale || result.errors.length > 0 || toBook.length === 0}
                  onClick={submit}
                >
                  {t({ fr: 'Créer la série', en: 'Create the series', ar: 'إنشاء السلسلة' })}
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
