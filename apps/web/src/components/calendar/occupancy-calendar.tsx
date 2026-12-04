'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { addDays, addMonths, format, isToday, startOfDay } from 'date-fns';
import { ChevronLeft, ChevronRight, Radio } from 'lucide-react';
import type { BookingStatus, BookingType, CalendarEvent, CalendarSubscriptionPayload, RoomType } from '@r13/shared';
import { BOOKING_TYPES, ROOM_TYPES } from '@r13/shared';
import { useCalendar, useCalendarRealtime } from '@/features/calendar/api';
import { useBuildings, useDepartments } from '@/features/rooms/api';
import { can } from '@/features/auth/permissions';
import { useCurrentUser } from '@/providers/auth-provider';
import { Button } from '@/components/ui/button';
import { Chip, Select } from '@/components/ui/input';
import { Segmented } from '@/components/ui/misc';
import { Spinner } from '@/components/ui/spinner';
import { ErrorState } from '@/components/ui/states';
import { BOOKING_TYPE_COLORS } from '@/components/ui/badge';
import { m } from '@/lib/i18n';
import { cn, dateLocale, formatTime, toLocalInput } from '@/lib/utils';
import { overlapsDay, viewRange, type CalendarView } from './calendar-utils';
import { CalendarLegend, EventDialog } from './event-dialog';
import { MonthGrid } from './month-grid';
import { TimeGrid, type GridColumn } from './time-grid';

const STATUS_FILTERS: BookingStatus[] = ['confirmed', 'requested', 'pending_arbitration'];

export interface OccupancyCalendarProps {
  /** Locks the calendar to one room (room details page). */
  fixedRoomId?: string;
  defaultView?: CalendarView;
  compactToolbar?: boolean;
}

export function OccupancyCalendar({ fixedRoomId, defaultView = 'week', compactToolbar }: OccupancyCalendarProps) {
  const user = useCurrentUser();
  const router = useRouter();
  const buildings = useBuildings();
  const departments = useDepartments();

  const [view, setView] = useState<CalendarView>(defaultView);
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [buildingId, setBuildingId] = useState('');
  const [roomId, setRoomId] = useState(fixedRoomId ?? '');
  const [departmentId, setDepartmentId] = useState('');
  const [roomType, setRoomType] = useState<RoomType | ''>('');
  const [types, setTypes] = useState<BookingType[]>([]);
  const [statuses, setStatuses] = useState<BookingStatus[]>(STATUS_FILTERS);
  const [showMaintenance, setShowMaintenance] = useState(true);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);

  // Default scope: the first building (a whole-campus week is dense); "Tous les bâtiments" stays available.
  const [scopeInitialised, setScopeInitialised] = useState(!!fixedRoomId);
  useEffect(() => {
    if (!scopeInitialised && buildings.data?.length) {
      setBuildingId(buildings.data[0].id);
      setScopeInitialised(true);
    }
  }, [buildings.data, scopeInitialised]);

  const { from, to } = viewRange(view, anchor);
  const params = {
    from: from.toISOString(),
    to: to.toISOString(),
    roomId: roomId || undefined,
    buildingId: roomId ? undefined : buildingId || undefined,
    departmentId: departmentId || undefined,
    roomType: roomType ? [roomType] : undefined,
    bookingType: types.length ? types : undefined,
    status: statuses.length ? statuses : STATUS_FILTERS,
    includeMaintenance: showMaintenance,
  };
  const calendar = useCalendar(params, scopeInitialised);

  // Real-time channels matching the current scope.
  const channels = useMemo<CalendarSubscriptionPayload[]>(() => {
    if (roomId) return [{ scope: 'room', id: roomId }];
    if (buildingId) return [{ scope: 'building', id: buildingId }];
    return (buildings.data ?? []).map((b) => ({ scope: 'building' as const, id: b.id }));
  }, [roomId, buildingId, buildings.data]);
  const { flashIds, lastUpdate, connected } = useCalendarRealtime(channels);

  const events = useMemo(() => calendar.data?.events ?? [], [calendar.data]);
  const rooms = useMemo(() => calendar.data?.rooms ?? [], [calendar.data]);

  const columns: GridColumn[] = useMemo(() => {
    if (view === 'week') {
      return Array.from({ length: 7 }, (_, i) => {
        const day = addDays(from, i);
        return {
          key: day.toISOString(),
          day,
          highlight: isToday(day),
          muted: day.getDay() === 5,
          events: events.filter((e) => overlapsDay(e, day)),
          header: (
            <div className="leading-tight">
              <div className="text-[11px] uppercase text-muted">{format(day, 'EEE', { locale: dateLocale })}</div>
              <div className={cn('text-sm font-semibold tabular', isToday(day) ? 'text-brand-700' : 'text-ink')}>{format(day, 'd MMM', { locale: dateLocale })}</div>
            </div>
          ),
        };
      });
    }
    // Day view: one column per room (resource view). Without a building filter, only rooms in use.
    const dayEvents = events.filter((e) => overlapsDay(e, from));
    const scopedRooms = roomId || buildingId ? rooms : rooms.filter((r) => dayEvents.some((e) => e.roomId === r.id));
    return scopedRooms.map((r) => ({
      key: r.id,
      day: from,
      roomId: r.id,
      muted: r.status !== 'available',
      events: dayEvents.filter((e) => e.roomId === r.id),
      header: (
        <div className="leading-tight">
          <div className="truncate text-sm font-semibold text-ink">{r.code}</div>
          <div className="truncate text-[11px] text-muted">
            {r.capacity} pl. · {m.roomType[r.type]}
          </div>
        </div>
      ),
    }));
  }, [view, from, events, rooms, roomId, buildingId]);

  const navigate = (dir: -1 | 1) =>
    setAnchor((a) => (view === 'day' ? addDays(a, dir) : view === 'week' ? addDays(a, 7 * dir) : addMonths(a, dir)));

  const title =
    view === 'day'
      ? format(anchor, 'EEEE d MMMM yyyy', { locale: dateLocale })
      : view === 'week'
        ? `${format(from, 'd MMM', { locale: dateLocale })} – ${format(addDays(to, -1), 'd MMM yyyy', { locale: dateLocale })}`
        : format(anchor, 'MMMM yyyy', { locale: dateLocale });

  const buildingRooms = rooms;
  const manager = can.manageBookings(user);

  return (
    <div className="rounded-lg border border-line bg-surface shadow-xs">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 border-b border-line p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <Button size="icon" variant="ghost" onClick={() => navigate(-1)} aria-label="Période précédente">
              <ChevronLeft className="size-4 rtl:rotate-180" />
            </Button>
            <Button size="sm" onClick={() => setAnchor(startOfDay(new Date()))}>
              {m.common.today}
            </Button>
            <Button size="icon" variant="ghost" onClick={() => navigate(1)} aria-label="Période suivante">
              <ChevronRight className="size-4 rtl:rotate-180" />
            </Button>
          </div>
          <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold capitalize text-ink">{title}</h2>
          <span
            className={cn('inline-flex items-center gap-1.5 text-[11.5px]', connected ? 'text-success-700' : 'text-muted')}
            title="Le calendrier se met à jour automatiquement"
          >
            {calendar.isFetching ? <Spinner className="size-3" /> : <Radio className="size-3.5" />}
            {connected ? (lastUpdate ? `Mis à jour ${formatTime(lastUpdate)}` : 'En direct') : 'Hors ligne'}
          </span>
          <Segmented
            value={view}
            onChange={setView}
            ariaLabel="Vue"
            options={[
              { value: 'day', label: 'Jour' },
              { value: 'week', label: 'Semaine' },
              { value: 'month', label: 'Mois' },
            ]}
          />
        </div>

        {!compactToolbar && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full sm:w-52">
              <Select
                aria-label="Bâtiment"
                value={buildingId}
                onChange={(e) => {
                  setBuildingId(e.target.value);
                  setRoomId('');
                }}
              >
                <option value="">Tous les bâtiments</option>
                {buildings.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-full sm:w-44">
              <Select aria-label="Salle" value={roomId} onChange={(e) => setRoomId(e.target.value)} disabled={!buildingId && !roomId}>
                <option value="">{buildingId ? 'Toutes les salles' : 'Choisir un bâtiment'}</option>
                {buildingRooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.capacity} pl.
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-full sm:w-48">
              <Select aria-label="Département" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">Tous les départements</option>
                {departments.data?.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name.replace(/^Département (d'|de )/, '')}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-full sm:w-48">
              <Select aria-label="Type de salle" value={roomType} onChange={(e) => setRoomType(e.target.value as RoomType | '')}>
                <option value="">Tous types de salle</option>
                {ROOM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {m.roomType[t]}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {BOOKING_TYPES.map((t) => (
            <Chip
              key={t}
              active={types.includes(t)}
              color={BOOKING_TYPE_COLORS[t]}
              onClick={() => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))}
            >
              {m.bookingType[t]}
            </Chip>
          ))}
          <span className="mx-1 hidden h-4 w-px bg-line sm:block" />
          {STATUS_FILTERS.map((s) => (
            <Chip
              key={s}
              active={statuses.includes(s)}
              onClick={() => setStatuses((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]))}
            >
              {m.bookingStatusShort[s]}
            </Chip>
          ))}
          <Chip active={showMaintenance} onClick={() => setShowMaintenance((v) => !v)} color="var(--color-type-maintenance)">
            Maintenance
          </Chip>
        </div>
      </div>

      {/* Body */}
      {calendar.error ? (
        <ErrorState error={calendar.error} onRetry={() => calendar.refetch()} />
      ) : calendar.isLoading ? (
        <div className="flex h-[420px] items-center justify-center gap-2 text-sm text-muted">
          <Spinner /> Chargement du calendrier…
        </div>
      ) : view === 'month' ? (
        <MonthGrid
          from={from}
          to={to}
          anchor={anchor}
          events={events}
          flashIds={flashIds}
          onEventClick={setSelected}
          onDayClick={(day) => {
            setAnchor(day);
            setView(roomId ? 'week' : 'day');
          }}
        />
      ) : columns.length === 0 ? (
        <div className="px-6 py-16 text-center text-sm text-muted">
          Aucune salle occupée ce jour. Sélectionnez un bâtiment pour afficher toutes ses salles.
        </div>
      ) : (
        <TimeGrid
          columns={columns}
          flashIds={flashIds}
          showRoom={view === 'week' && !roomId}
          minColumnWidth={view === 'week' ? 118 : 132}
          onEventClick={setSelected}
          onSlotClick={!can.book(user) ? undefined : (column, start) => {
            const target = column.roomId ?? roomId;
            const end = new Date(start.getTime() + 90 * 60000);
            router.push(
              `/bookings/new?start=${encodeURIComponent(toLocalInput(start))}&end=${encodeURIComponent(toLocalInput(end))}${target ? `&roomId=${target}` : ''}`,
            );
          }}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5">
        <CalendarLegend />
        <span className="text-[11.5px] text-muted">
          {events.filter((e) => e.kind === 'booking').length} réservation(s)
          {can.book(user) ? ' · cliquez sur un créneau libre pour réserver' : ''}
        </span>
      </div>

      <EventDialog event={selected} onClose={() => setSelected(null)} canOpenBooking={(e) => e.isMine || manager} />
    </div>
  );
}
