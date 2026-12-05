'use client';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { addMinutes, format } from 'date-fns';
import { Plus, Search, SlidersHorizontal } from 'lucide-react';
import { ROOM_STATUSES, ROOM_TYPES, type EquipmentCode, type RoomStatus, type RoomType } from '@r13/shared';
import { useBuildings, useRooms, type RoomFilters } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { useI18n } from '@/providers/i18n-provider';
import { EquipmentIcons, EquipmentToggleList } from '@/components/rooms/equipment';
import { Badge, RoomStatusBadge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Checkbox, Field, Input, Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/misc';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Table, TD, TH, THead, TR } from '@/components/ui/table';
import { floorLabel } from '@/lib/utils';

function useDebounced<T>(value: T, delay = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return v;
}

function RoomDirectory() {
  const { m, t } = useI18n();
  const user = useCurrentUser();
  const router = useRouter();
  const params = useSearchParams();
  const buildings = useBuildings();

  const [q, setQ] = useState(params.get('q') ?? '');
  const [buildingId, setBuildingId] = useState(params.get('buildingId') ?? '');
  const [type, setType] = useState<RoomType | ''>((params.get('type') as RoomType) ?? '');
  const [status, setStatus] = useState<RoomStatus | ''>((params.get('status') as RoomStatus) ?? '');
  const [minCapacity, setMinCapacity] = useState(params.get('minCapacity') ?? '');
  const [minExamCapacity, setMinExamCapacity] = useState(params.get('minExamCapacity') ?? '');
  const [equipment, setEquipment] = useState<EquipmentCode[]>([]);
  const [checkAvailability, setCheckAvailability] = useState(false);
  const [date, setDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('11:30');
  const [onlyAvailable, setOnlyAvailable] = useState(true);
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => setQ(params.get('q') ?? ''), [params]);

  const debouncedQ = useDebounced(q);
  const slot = useMemo(() => {
    if (!checkAvailability) return null;
    const from = new Date(`${date}T${startTime}`);
    const to = new Date(`${date}T${endTime}`);
    return to > from ? { from: from.toISOString(), to: to.toISOString() } : null;
  }, [checkAvailability, date, startTime, endTime]);

  const filters: RoomFilters = {
    q: debouncedQ || undefined,
    buildingId: buildingId || undefined,
    type: type ? [type] : undefined,
    status: status ? [status] : undefined,
    minCapacity: minCapacity ? Number(minCapacity) : undefined,
    minExamCapacity: minExamCapacity ? Number(minExamCapacity) : undefined,
    equipment: equipment.length ? equipment : undefined,
    availableFrom: slot?.from,
    availableTo: slot?.to,
    onlyAvailable: slot ? onlyAvailable : undefined,
    page,
    pageSize: 20,
    sort: 'code',
  };
  const rooms = useRooms(filters);
  useEffect(() => setPage(1), [debouncedQ, buildingId, type, status, minCapacity, minExamCapacity, equipment, slot, onlyAvailable]);

  const reset = () => {
    setQ('');
    setBuildingId('');
    setType('');
    setStatus('');
    setMinCapacity('');
    setEquipment([]);
    setCheckAvailability(false);
  };

  const bookHref = (roomId: string) =>
    slot
      ? `/bookings/new?roomId=${roomId}&start=${encodeURIComponent(`${date}T${startTime}`)}&end=${encodeURIComponent(`${date}T${endTime}`)}${minCapacity ? `&headcount=${minCapacity}` : ''}`
      : `/bookings/new?roomId=${roomId}`;

  return (
    <>
      <PageHeader
        title={m.nav.rooms}
        description={t({
          fr: 'Recherchez une salle par bâtiment, type, capacité, équipement et disponibilité.',
          en: 'Find a room by building, type, capacity, equipment and availability.',
          ar: 'ابحث عن قاعة حسب المبنى والنوع والسعة والعتاد والتوفر.',
        })}
        actions={
          can.manageRooms(user) && (
            <ButtonLink href="/rooms/new" variant="primary" icon={<Plus className="size-4" />}>
              {t({ fr: 'Nouvelle salle', en: 'New room', ar: 'قاعة جديدة' })}
            </ButtonLink>
          )
        }
      />

      <div className="grid gap-6 xl:grid-cols-[280px_minmax(0,1fr)]">
        {/* Filters */}
        <aside className={showFilters ? 'block' : 'hidden xl:block'}>
          <Panel title={m.common.filters} actions={<Button size="sm" variant="ghost" onClick={reset}>{m.common.reset}</Button>} bodyClassName="space-y-4">
            <Field label={t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })}>
              {(p) => (
                <Select {...p} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                  <option value="">{m.common.all}</option>
                  {buildings.data?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t({ fr: 'Type de salle', en: 'Room type', ar: 'نوع القاعة' })}>
              {(p) => (
                <Select {...p} value={type} onChange={(e) => setType(e.target.value as RoomType | '')}>
                  <option value="">{m.common.all}</option>
                  {ROOM_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {m.roomType[rt]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t({ fr: 'Capacité minimale', en: 'Minimum capacity', ar: 'السعة الدنيا' })}>
              {(p) => <Input {...p} type="number" min={1} inputMode="numeric" dir="ltr" placeholder={t({ fr: 'ex. 40', en: 'e.g. 40', ar: 'مثال: 40' })} value={minCapacity} onChange={(e) => setMinCapacity(e.target.value)} />}
            </Field>
            <Field
              label={t({ fr: 'Capacité en examen minimale', en: 'Minimum exam capacity', ar: 'السعة الدنيا في الامتحان' })}
              hint={t({ fr: 'RG-07 : places utilisables en EMD.', en: 'RG-07: seats usable in EMD.', ar: 'RG-07: مقاعد قابلة للاستخدام في الامتحانات (EMD).' })}
            >
              {(p) => <Input {...p} type="number" min={1} inputMode="numeric" dir="ltr" placeholder={t({ fr: 'ex. 60', en: 'e.g. 60', ar: 'مثال: 60' })} value={minExamCapacity} onChange={(e) => setMinExamCapacity(e.target.value)} />}
            </Field>
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-ink-2">{t({ fr: 'Équipements requis', en: 'Required equipment', ar: 'العتاد المطلوب' })}</span>
              <EquipmentToggleList value={equipment} onChange={setEquipment} />
            </div>
            <Field label={t({ fr: 'État', en: 'Status', ar: 'الحالة' })}>
              {(p) => (
                <Select {...p} value={status} onChange={(e) => setStatus(e.target.value as RoomStatus | '')}>
                  <option value="">{m.common.all}</option>
                  {ROOM_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {m.roomStatus[s]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="space-y-3 border-t border-line pt-4">
              <Checkbox
                checked={checkAvailability}
                onChange={setCheckAvailability}
                label={t({ fr: 'Vérifier la disponibilité', en: 'Check availability', ar: 'التحقق من التوفر' })}
                description={t({ fr: 'Sur un créneau précis', en: 'For a specific time slot', ar: 'في فترة محددة' })}
              />
              {checkAvailability && (
                <div className="space-y-3">
                  <Field label={t({ fr: 'Date', en: 'Date', ar: 'التاريخ' })}>{(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label={t({ fr: 'Début', en: 'Start', ar: 'البداية' })}>
                      {(p) => (
                        <Input
                          {...p}
                          type="time"
                          step={600}
                          value={startTime}
                          onChange={(e) => {
                            setStartTime(e.target.value);
                            const s = new Date(`${date}T${e.target.value}`);
                            if (!Number.isNaN(s.getTime())) setEndTime(format(addMinutes(s, 90), 'HH:mm'));
                          }}
                        />
                      )}
                    </Field>
                    <Field label={t({ fr: 'Fin', en: 'End', ar: 'النهاية' })}>{(p) => <Input {...p} type="time" step={600} value={endTime} onChange={(e) => setEndTime(e.target.value)} />}</Field>
                  </div>
                  <Checkbox checked={onlyAvailable} onChange={setOnlyAvailable} label={t({ fr: 'Masquer les salles occupées', en: 'Hide occupied rooms', ar: 'إخفاء القاعات المشغولة' })} />
                </div>
              )}
            </div>
          </Panel>
        </aside>

        {/* Results */}
        <div className="min-w-0">
          <div className="mb-3 flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t({ fr: 'Code, nom de salle ou bâtiment…', en: 'Code, room name or building…', ar: 'الرمز أو اسم القاعة أو المبنى…' })}
                className="ps-9"
                aria-label={m.common.search}
              />
            </div>
            <Button className="xl:hidden" icon={<SlidersHorizontal className="size-4" />} onClick={() => setShowFilters((v) => !v)}>
              {m.common.filters}
            </Button>
          </div>

          <Panel flush>
            {rooms.error ? (
              <ErrorState error={rooms.error} onRetry={() => rooms.refetch()} />
            ) : rooms.isLoading ? (
              <LoadingBlock />
            ) : !rooms.data?.data.length ? (
              <EmptyState
                title={t({ fr: 'Aucune salle ne correspond', en: 'No rooms match', ar: 'لا توجد قاعات مطابقة' })}
                description={t({
                  fr: 'Élargissez vos critères (capacité, équipements, créneau).',
                  en: 'Broaden your criteria (capacity, equipment, time slot).',
                  ar: 'وسّع معايير البحث (السعة، العتاد، الفترة الزمنية).',
                })}
                action={<Button size="sm" onClick={reset}>{t({ fr: 'Réinitialiser les filtres', en: 'Reset filters', ar: 'إعادة تعيين المرشحات' })}</Button>}
              />
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-xs text-muted">
                  <span>
                    <span className="font-semibold text-ink tabular">{rooms.data.meta.total}</span>{' '}
                    {t({ fr: 'salle(s)', en: 'room(s)', ar: 'قاعة' })}
                    {slot && (
                      <>
                        {' · '}
                        {t({ fr: 'créneau', en: 'slot', ar: 'الفترة' })} {format(new Date(slot.from), 'dd/MM HH:mm')}–{format(new Date(slot.to), 'HH:mm')}
                      </>
                    )}
                  </span>
                  {rooms.isFetching && <span>{t({ fr: 'Mise à jour…', en: 'Updating…', ar: 'جارٍ التحديث…' })}</span>}
                </div>
                {/* Desktop table */}
                <div className="hidden md:block">
                  <Table>
                    <THead>
                      <tr>
                        <TH>{t({ fr: 'Salle', en: 'Room', ar: 'القاعة' })}</TH>
                        <TH>{t({ fr: 'Bâtiment', en: 'Building', ar: 'المبنى' })}</TH>
                        <TH>{t({ fr: 'Type', en: 'Type', ar: 'النوع' })}</TH>
                        <TH className="text-end">{t({ fr: 'Capacité', en: 'Capacity', ar: 'السعة' })}</TH>
                        <TH>{t({ fr: 'Équipements', en: 'Equipment', ar: 'العتاد' })}</TH>
                        <TH>{t({ fr: 'État', en: 'Status', ar: 'الحالة' })}</TH>
                        <TH />
                      </tr>
                    </THead>
                    <tbody>
                      {rooms.data.data.map((r) => (
                        <TR key={r.id} interactive onClick={() => router.push(`/rooms/${r.id}`)}>
                          <TD>
                            <Link href={`/rooms/${r.id}`} className="font-medium text-ink hover:text-brand-700" onClick={(e) => e.stopPropagation()}>
                              {r.code}
                            </Link>
                            <div className="text-xs text-muted">{r.name}</div>
                          </TD>
                          <TD className="text-[13px] text-ink-2">
                            {r.buildingName.split(' — ')[0]}
                            <div className="text-xs text-muted">{floorLabel(r.floor)}</div>
                          </TD>
                          <TD className="text-[13px] text-ink-2">{m.roomType[r.type]}</TD>
                          <TD className="text-end tabular">
                            <span className="font-medium">{r.capacity}</span>
                            <span className="text-xs text-muted"> / {r.maxCapacity}</span>
                            <div className="text-[11px] text-muted">{t({ fr: 'examen', en: 'exam seats', ar: 'مقاعد الامتحان' })} {r.examCapacity}</div>
                          </TD>
                          <TD>
                            <EquipmentIcons codes={r.equipment.map((e) => e.code)} />
                          </TD>
                          <TD>
                            {r.isAvailable === true ? (
                              <Badge tone="success" dot>{t({ fr: 'Libre', en: 'Free', ar: 'شاغرة' })}</Badge>
                            ) : r.isAvailable === false && r.status === 'available' ? (
                              <Badge tone="danger" dot>{t({ fr: 'Occupée', en: 'Occupied', ar: 'مشغولة' })}</Badge>
                            ) : (
                              <RoomStatusBadge status={r.status} />
                            )}
                          </TD>
                          <TD className="text-end">
                            {can.book(user) && r.status === 'available' && r.isAvailable !== false && (
                              <ButtonLink href={bookHref(r.id)} size="sm" variant="subtle" onClick={(e) => e.stopPropagation()}>
                                {t({ fr: 'Réserver', en: 'Book', ar: 'احجز' })}
                              </ButtonLink>
                            )}
                          </TD>
                        </TR>
                      ))}
                    </tbody>
                  </Table>
                </div>
                {/* Mobile cards */}
                <ul className="divide-y divide-line md:hidden">
                  {rooms.data.data.map((r) => (
                    <li key={r.id}>
                      <Link href={`/rooms/${r.id}`} className="flex items-start justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="font-medium text-ink">
                            {r.code} <span className="font-normal text-muted">· {r.capacity} {m.common.seats}</span>
                          </p>
                          <p className="truncate text-xs text-muted">
                            {m.roomType[r.type]} · {r.buildingName.split(' — ')[0]}
                          </p>
                          <EquipmentIcons codes={r.equipment.map((e) => e.code)} className="mt-1.5" />
                        </div>
                        {r.isAvailable === false && r.status === 'available' ? <Badge tone="danger" dot>{t({ fr: 'Occupée', en: 'Occupied', ar: 'مشغولة' })}</Badge> : <RoomStatusBadge status={r.status} />}
                      </Link>
                    </li>
                  ))}
                </ul>
                <Pagination meta={rooms.data.meta} onPage={setPage} />
              </>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

export default function RoomsPage() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <RoomDirectory />
    </Suspense>
  );
}
