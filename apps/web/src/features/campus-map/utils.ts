import type { Building, Room } from '@r13/shared';
import type { Tone } from '@/components/ui/badge';
import type { BuildingPlacement, LatLng } from './campus-data';
import { findPlacement } from './campus-data';

/** A database building enriched with its map placement (if any) and amphitheater count. */
export interface MapBuilding {
  id: string;
  code: string;
  name: string;
  shortName: string;
  roomCount: number;
  maintenanceRoomCount: number;
  amphitheaterCount: number;
  position: LatLng;
  accuracy: BuildingPlacement['accuracy'];
}

/** "Bloc A — Pôle des amphithéâtres" → "Bloc A" */
export function shortBuildingName(name: string): string {
  return name.split(' — ')[0];
}

export function toMapBuildings(buildings: Building[], amphitheatersByBuilding: Map<string, number>) {
  const placed: MapBuilding[] = [];
  const unplaced: Building[] = [];
  for (const b of buildings) {
    const placement = findPlacement(b.code);
    if (!placement) {
      unplaced.push(b);
      continue;
    }
    placed.push({
      id: b.id,
      code: b.code,
      name: b.name,
      shortName: shortBuildingName(b.name),
      roomCount: b.roomCount,
      maintenanceRoomCount: b.maintenanceRoomCount,
      amphitheaterCount: amphitheatersByBuilding.get(b.id) ?? 0,
      position: placement.position,
      accuracy: placement.accuracy,
    });
  }
  return { placed, unplaced };
}

/** Room state for a given availability window (the API fills `isAvailable` when a window is sent). */
export type RoomState = 'free' | 'busy' | 'maintenance' | 'inactive' | 'unknown';

export function roomState(room: Pick<Room, 'status' | 'isAvailable'>): RoomState {
  if (room.status === 'maintenance') return 'maintenance';
  if (room.status === 'inactive') return 'inactive';
  if (room.isAvailable === true) return 'free';
  if (room.isAvailable === false) return 'busy';
  return 'unknown';
}

export const ROOM_STATE_META: Record<RoomState, { label: string; tone: Tone }> = {
  free: { label: 'Libre', tone: 'success' },
  busy: { label: 'Occupée', tone: 'danger' },
  maintenance: { label: 'En maintenance', tone: 'orange' },
  inactive: { label: 'Inactive', tone: 'neutral' },
  unknown: { label: 'Disponible', tone: 'success' },
};

/** Floors to explore: declared floors of the building plus any floor that actually holds rooms. */
export function buildingFloors(declaredFloors: number, rooms: Pick<Room, 'floor'>[]): number[] {
  const set = new Set<number>(Array.from({ length: Math.max(1, declaredFloors) }, (_, i) => i));
  rooms.forEach((r) => set.add(r.floor));
  return [...set].sort((a, b) => a - b);
}

export interface Slot {
  date: string;
  start: string;
  end: string;
}

/** Link to the existing booking form with the room (and slot) preselected. */
export function bookingHref(roomId: string, slot: Slot | null): string {
  const params = new URLSearchParams({ roomId });
  if (slot) {
    params.set('start', `${slot.date}T${slot.start}`);
    params.set('end', `${slot.date}T${slot.end}`);
  }
  return `/bookings/new?${params.toString()}`;
}
