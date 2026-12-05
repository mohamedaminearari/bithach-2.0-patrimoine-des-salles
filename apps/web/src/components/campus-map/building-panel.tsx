'use client';

import { ChevronLeft, MapPinOff, Navigation, TriangleAlert } from 'lucide-react';
import type { Building, Room } from '@r13/shared';
import { findPlacement } from '@/features/campus-map/campus-data';
import { ROOM_STATE_TONE, roomState } from '@/features/campus-map/utils';
import { EquipmentIcons } from '@/components/rooms/equipment';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/misc';
import { Skeleton } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useI18n } from '@/providers/i18n-provider';
import type { Translate } from '@/lib/i18n';
import { cn, floorLabel } from '@/lib/utils';
import { FloorSchematic, SchematicKey } from './floor-schematic';

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: 'success' | 'warning' }) {
  return (
    <span className="inline-flex items-baseline gap-1">
      <span
        className={cn(
          'font-semibold tabular text-ink',
          tone === 'success' && 'text-success-700',
          tone === 'warning' && 'text-warning-700',
        )}
      >
        {value}
      </span>
      <span>{label}</span>
    </span>
  );
}

function stateLabel(state: ReturnType<typeof roomState>, t: Translate) {
  switch (state) {
    case 'busy':
      return t({ fr: 'Occupée', en: 'In use', ar: 'مشغولة' });
    case 'maintenance':
      return t({ fr: 'En maintenance', en: 'Under maintenance', ar: 'قيد الصيانة' });
    case 'inactive':
      return t({ fr: 'Inactive', en: 'Inactive', ar: 'غير مفعّلة' });
    case 'free':
      return t({ fr: 'Libre', en: 'Free', ar: 'متاحة' });
    default:
      return t({ fr: 'Disponible', en: 'Available', ar: 'متوفرة' });
  }
}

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
  onNavigate,
  navigating,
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
  /** Starts GPS walking navigation to this building (only when it has a placement). */
  onNavigate?: () => void;
  navigating?: boolean;
}) {
  const { m, t } = useI18n();
  const floorShort = (f: number) =>
    f === 0
      ? t({ fr: 'RDC', en: 'GF', ar: 'أرضي' })
      : f < 0
        ? t({ fr: `SS${-f}`, en: `B${-f}`, ar: `س${-f}` })
        : t({ fr: `${f}${f === 1 ? 'er' : 'e'}`, en: String(f), ar: String(f) });
  const placement = findPlacement(building.code);
  const floorRooms = rooms.filter((r) => r.floor === floor);
  const freeCount = slotValid ? rooms.filter((r) => r.isAvailable === true).length : null;

  return (
    <div className="animate-fade-in">
      <button type="button" onClick={onBack} className="-ms-1 mb-3 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-muted hover:text-ink">
        <ChevronLeft className="size-3.5 rtl:rotate-180" /> {t({ fr: 'Vue d’ensemble du campus', en: 'Campus overview', ar: 'نظرة عامة على الحرم الجامعي' })}
      </button>

      <div className="flex items-start gap-3">
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg text-base font-bold shadow-xs',
            rooms.some((r) => r.type === 'lecture_hall')
              ? 'bg-brand-500 text-brand-950'
              : 'bg-brand-600 text-white',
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
            {t({ fr: 'Position approximative.', en: 'Approximate position.', ar: 'موقع تقريبي.' })}
          </p>
        )
      ) : (
        <p className="mt-3 flex items-start gap-1.5 rounded-md bg-subtle px-2.5 py-2 text-[11px] leading-snug text-muted">
          <MapPinOff className="mt-px size-3.5 shrink-0" aria-hidden />
          {t({ fr: 'Sans position sur la carte.', en: 'Not on the map.', ar: 'خارج الخريطة.' })}
        </p>
      )}

      {placement && onNavigate && (
        <Button
          variant="subtle"
          size="sm"
          className="mt-3 w-full"
          icon={<Navigation className="size-4" />}
          loading={navigating}
          onClick={onNavigate}
        >
          {t({ fr: 'Itinéraire', en: 'Directions', ar: 'المسار' })}
        </Button>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-muted">
        <Stat label={t({ fr: 'salles', en: 'rooms', ar: 'قاعات' })} value={building.roomCount} />
        <span aria-hidden className="text-line-strong">·</span>
        <Stat
          label={t({ fr: 'libres', en: 'free', ar: 'متاحة' })}
          value={freeCount ?? building.availableRoomCount}
          tone="success"
        />
        {building.maintenanceRoomCount > 0 && (
          <>
            <span aria-hidden className="text-line-strong">·</span>
            <Stat
              label={t({ fr: 'maint.', en: 'maint.', ar: 'صيانة' })}
              value={building.maintenanceRoomCount}
              tone="warning"
            />
          </>
        )}
        <span aria-hidden className="text-line-strong">·</span>
        <Stat label={t({ fr: 'places', en: 'seats', ar: 'مقعدًا' })} value={building.totalCapacity} />
      </div>

      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{t({ fr: 'Étages', en: 'Floors', ar: 'الطوابق' })}</h4>
          <span className="text-[11px] text-muted">
            {t({ fr: '{count} niveau(x) déclaré(s)', en: '{count} floor(s) declared', ar: '{count} طابقًا معلنًا' }, { count: building.floors })}
          </span>
        </div>
        <div className="overflow-x-auto pb-1 scrollbar-thin">
          <Segmented
            ariaLabel={t({ fr: 'Choisir un étage', en: 'Choose a floor', ar: 'اختيار طابق' })}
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
          <EmptyState
            title={t({ fr: 'Aucune salle dans ce bâtiment', en: 'No rooms in this building', ar: 'لا توجد قاعات في هذا المبنى' })}
            description={t({ fr: 'Aucune salle pour l’instant.', en: 'No rooms yet.', ar: 'لا قاعات بعد.' })}
            className="py-8"
          />
        ) : (
          <>
            <FloorSchematic floor={floor} rooms={floorRooms} selectedRoomId={selectedRoomId} onSelectRoom={onSelectRoom} />
            <div className="mt-2">
              <SchematicKey />
            </div>
            {floorRooms.length > 0 && (
              <ul
                className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface"
                aria-label={t({ fr: 'Salles — {floor}', en: 'Rooms — {floor}', ar: 'القاعات — {floor}' }, { floor: floorLabel(floor) })}
              >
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
                            {m.roomType[r.type]} ·{' '}
                            <span className="tabular">{t({ fr: '{count} pl.', en: '{count} seats', ar: '{count} مقعد' }, { count: r.capacity })}</span>
                            <EquipmentIcons codes={r.equipment.map((e) => e.code)} className="[&_svg]:size-3" />
                          </p>
                        </div>
                        <Badge tone={ROOM_STATE_TONE[state]} dot>
                          {stateLabel(state, t)}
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
