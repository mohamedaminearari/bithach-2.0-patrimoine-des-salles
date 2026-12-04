'use client';

import { ChevronLeft, MapPinOff, TriangleAlert } from 'lucide-react';
import type { Building, Room } from '@r13/shared';
import { findPlacement } from '@/features/campus-map/campus-data';
import { ROOM_STATE_META, roomState } from '@/features/campus-map/utils';
import { EquipmentIcons } from '@/components/rooms/equipment';
import { Badge } from '@/components/ui/badge';
import { Segmented } from '@/components/ui/misc';
import { Skeleton } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { m } from '@/lib/i18n';
import { cn, floorLabel } from '@/lib/utils';
import { FloorSchematic, SchematicKey } from './floor-schematic';

function MiniStat({ label, value, tone }: { label: string; value: number | string; tone?: 'success' | 'orange' }) {
  return (
    <div className="rounded-md border border-line bg-surface px-2.5 py-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className={cn('text-lg font-semibold tabular', tone === 'success' ? 'text-success-700' : tone === 'orange' ? 'text-orange-600' : 'text-ink')}>
        {value}
      </div>
    </div>
  );
}

const floorShort = (f: number) => (f === 0 ? 'RDC' : f < 0 ? `SS${-f}` : `${f}${f === 1 ? 'er' : 'e'}`);

/** Selected building: details, floors and rooms (illustrative schematic + list). */
export function BuildingPanel({
  building,
  rooms,
  roomsLoading,
  roomsError,
  onRetry,
  floors,
  floor,
  onFloorChange,
  selectedRoomId,
  onSelectRoom,
  onBack,
  slotValid,
}: {
  building: Building;
  rooms: Room[];
  roomsLoading: boolean;
  roomsError: unknown;
  onRetry: () => void;
  floors: number[];
  floor: number;
  onFloorChange: (f: number) => void;
  selectedRoomId: string | null;
  onSelectRoom: (id: string) => void;
  onBack: () => void;
  slotValid: boolean;
}) {
  const placement = findPlacement(building.code);
  const floorRooms = rooms.filter((r) => r.floor === floor);
  const freeCount = slotValid ? rooms.filter((r) => r.isAvailable === true).length : null;

  return (
    <div className="animate-fade-in">
      <button type="button" onClick={onBack} className="-ms-1 mb-3 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted hover:text-ink">
        <ChevronLeft className="size-3.5 rtl:rotate-180" /> Vue d’ensemble du campus
      </button>

      <div className="flex items-start gap-3">
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg text-base font-bold text-white shadow-xs',
            rooms.some((r) => r.type === 'lecture_hall') ? 'bg-violet-600' : 'bg-brand-600',
          )}
        >
          {building.code}
        </span>
        <div className="min-w-0">
          <h3 className="text-base font-semibold leading-snug text-ink">{building.name}</h3>
          {building.address && <p className="text-xs text-muted">{building.address}</p>}
        </div>
      </div>
      {building.description && <p className="mt-3 text-[13px] text-ink-2">{building.description}</p>}

      {placement ? (
        placement.accuracy === 'approximate' && (
          <p className="mt-3 flex items-start gap-1.5 rounded-md bg-warning-50 px-2.5 py-2 text-[11px] leading-snug text-warning-700">
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            Position sur la carte approximative (donnée de démonstration) : aucun relevé GPS n’est enregistré pour ce bâtiment.
          </p>
        )
      ) : (
        <p className="mt-3 flex items-start gap-1.5 rounded-md bg-subtle px-2.5 py-2 text-[11px] leading-snug text-muted">
          <MapPinOff className="mt-px size-3.5 shrink-0" aria-hidden />
          Ce bâtiment n’a pas encore de position sur la carte.
        </p>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2">
        <MiniStat label="Salles" value={building.roomCount} />
        <MiniStat label={slotValid ? 'Libres sur le créneau' : 'Disponibles'} value={freeCount ?? building.availableRoomCount} tone="success" />
        <MiniStat label="En maintenance" value={building.maintenanceRoomCount} tone={building.maintenanceRoomCount ? 'orange' : undefined} />
        <MiniStat label="Capacité totale" value={building.totalCapacity} />
      </div>

      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">Étages</h4>
          <span className="text-[11px] text-muted">{building.floors} niveau(x) déclaré(s)</span>
        </div>
        <div className="overflow-x-auto pb-1 scrollbar-thin">
          <Segmented
            ariaLabel="Choisir un étage"
            value={String(floor)}
            onChange={(v) => onFloorChange(Number(v))}
            options={floors.map((f) => ({ value: String(f), label: floorShort(f), count: rooms.filter((r) => r.floor === f).length }))}
          />
        </div>
      </div>

      <div className="mt-3">
        {roomsError ? (
          <ErrorState error={roomsError} onRetry={onRetry} className="py-8" />
        ) : roomsLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-[180px]" />
            <Skeleton className="h-12" />
          </div>
        ) : rooms.length === 0 ? (
          <EmptyState title="Aucune salle dans ce bâtiment" description="Les salles apparaîtront ici dès leur création dans l’annuaire." className="py-8" />
        ) : (
          <>
            <FloorSchematic floor={floor} rooms={floorRooms} selectedRoomId={selectedRoomId} onSelectRoom={onSelectRoom} />
            <div className="mt-2">
              <SchematicKey />
            </div>
            {floorRooms.length > 0 && (
              <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface" aria-label={`Salles — ${floorLabel(floor)}`}>
                {floorRooms.map((r) => {
                  const state = roomState(r);
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => onSelectRoom(r.id)}
                        aria-current={r.id === selectedRoomId || undefined}
                        className={cn('flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-subtle/60', r.id === selectedRoomId && 'bg-brand-50')}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-ink">
                            {r.code} <span className="font-normal text-muted">· {r.name}</span>
                          </p>
                          <p className="mt-0.5 flex items-center gap-2 text-[11px] text-muted">
                            {m.roomType[r.type]} · <span className="tabular">{r.capacity} pl.</span>
                            <EquipmentIcons codes={r.equipment.map((e) => e.code)} className="[&_svg]:size-3" />
                          </p>
                        </div>
                        <Badge tone={ROOM_STATE_META[state].tone} dot>
                          {ROOM_STATE_META[state].label}
                        </Badge>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
