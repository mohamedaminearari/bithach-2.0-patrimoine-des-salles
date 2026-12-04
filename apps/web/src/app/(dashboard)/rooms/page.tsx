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
import { m } from '@/lib/i18n';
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
        description="Recherchez une salle par bâtiment, type, capacité, équipement et disponibilité."
        actions={
          can.manageRooms(user) && (
            <ButtonLink href="/rooms/new" variant="primary" icon={<Plus className="size-4" />}>
              Nouvelle salle
            </ButtonLink>
          )
        }
      />

      <div className="grid gap-6 xl:grid-cols-[280px_minmax(0,1fr)]">
        {/* Filters */}
        <aside className={showFilters ? 'block' : 'hidden xl:block'}>
          <Panel title={m.common.filters} actions={<Button size="sm" variant="ghost" onClick={reset}>{m.common.reset}</Button>} bodyClassName="space-y-4">
            <Field label="Bâtiment">
              {(p) => (
                <Select {...p} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                  <option value="">Tous</option>
                  {buildings.data?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Type de salle">
              {(p) => (
                <Select {...p} value={type} onChange={(e) => setType(e.target.value as RoomType | '')}>
                  <option value="">Tous</option>
                  {ROOM_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {m.roomType[t]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Capacité minimale">
              {(p) => <Input {...p} type="number" min={1} inputMode="numeric" placeholder="ex. 40" value={minCapacity} onChange={(e) => setMinCapacity(e.target.value)} />}
            </Field>
            <Field label="Capacité en examen minimale" hint="RG-07 : places utilisables en EMD.">
              {(p) => <Input {...p} type="number" min={1} inputMode="numeric" placeholder="ex. 60" value={minExamCapacity} onChange={(e) => setMinExamCapacity(e.target.value)} />}
            </Field>
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-ink-2">Équipements requis</span>
              <EquipmentToggleList value={equipment} onChange={setEquipment} />
            </div>
            <Field label="État">
              {(p) => (
                <Select {...p} value={status} onChange={(e) => setStatus(e.target.value as RoomStatus | '')}>
                  <option value="">Tous</option>
                  {ROOM_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {m.roomStatus[s]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="space-y-3 border-t border-line pt-4">
              <Checkbox checked={checkAvailability} onChange={setCheckAvailability} label="Vérifier la disponibilité" description="Sur un créneau précis" />
              {checkAvailability && (
                <div className="space-y-3">
                  <Field label="Date">{(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Début">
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
                    <Field label="Fin">{(p) => <Input {...p} type="time" step={600} value={endTime} onChange={(e) => setEndTime(e.target.value)} />}</Field>
                  </div>
                  <Checkbox checked={onlyAvailable} onChange={setOnlyAvailable} label="Masquer les salles occupées" />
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
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Code, nom de salle ou bâtiment…" className="ps-9" aria-label="Rechercher" />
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
              <EmptyState title="Aucune salle ne correspond" description="Élargissez vos critères (capacité, équipements, créneau)." action={<Button size="sm" onClick={reset}>Réinitialiser les filtres</Button>} />
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-xs text-muted">
                  <span>
                    <span className="font-semibold text-ink tabular">{rooms.data.meta.total}</span> salle(s)
                    {slot && ` · créneau ${format(new Date(slot.from), 'dd/MM HH:mm')}–${format(new Date(slot.to), 'HH:mm')}`}
                  </span>
                  {rooms.isFetching && <span>Mise à jour…</span>}
                </div>
                {/* Desktop table */}
                <div className="hidden md:block">
                  <Table>
                    <THead>
                      <tr>
                        <TH>Salle</TH>
                        <TH>Bâtiment</TH>
                        <TH>Type</TH>
                        <TH className="text-end">Capacité</TH>
                        <TH>Équipements</TH>
                        <TH>État</TH>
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
                            <div className="text-[11px] text-muted">examen {r.examCapacity}</div>
                          </TD>
                          <TD>
                            <EquipmentIcons codes={r.equipment.map((e) => e.code)} />
                          </TD>
                          <TD>
                            {r.isAvailable === true ? (
                              <Badge tone="success" dot>Libre</Badge>
                            ) : r.isAvailable === false && r.status === 'available' ? (
                              <Badge tone="danger" dot>Occupée</Badge>
                            ) : (
                              <RoomStatusBadge status={r.status} />
                            )}
                          </TD>
                          <TD className="text-end">
                            {can.book(user) && r.status === 'available' && r.isAvailable !== false && (
                              <ButtonLink href={bookHref(r.id)} size="sm" variant="subtle" onClick={(e) => e.stopPropagation()}>
                                Réserver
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
                            {r.code} <span className="font-normal text-muted">· {r.capacity} places</span>
                          </p>
                          <p className="truncate text-xs text-muted">
                            {m.roomType[r.type]} · {r.buildingName.split(' — ')[0]}
                          </p>
                          <EquipmentIcons codes={r.equipment.map((e) => e.code)} className="mt-1.5" />
                        </div>
                        {r.isAvailable === false && r.status === 'available' ? <Badge tone="danger" dot>Occupée</Badge> : <RoomStatusBadge status={r.status} />}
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
