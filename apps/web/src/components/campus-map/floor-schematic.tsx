'use client';

import { Info, Users } from 'lucide-react';
import type { Room } from '@r13/shared';
import { ROOM_STATE_META, roomState, type RoomState } from '@/features/campus-map/utils';
import { m } from '@/lib/i18n';
import { cn, floorLabel } from '@/lib/utils';

const STATE_STYLES: Record<RoomState, string> = {
  free: 'border-success-600/35 bg-success-50 text-success-700 hover:border-success-600',
  unknown: 'border-success-600/35 bg-success-50 text-success-700 hover:border-success-600',
  busy: 'border-danger-600/30 bg-danger-50 text-danger-700 hover:border-danger-600',
  maintenance: 'hatch border-orange-600/40 bg-orange-50 text-orange-600 hover:border-orange-600',
  inactive: 'border-line-strong bg-subtle text-muted hover:border-faint',
};

/** Relative tile width: square root of the surface (or an estimate from capacity). */
const weight = (r: Room) => Math.sqrt(r.areaM2 ?? r.capacity * 1.5);

function RoomTile({ room, selected, onSelect }: { room: Room; selected: boolean; onSelect: (id: string) => void }) {
  const state = roomState(room);
  return (
    <button
      type="button"
      onClick={() => onSelect(room.id)}
      aria-pressed={selected}
      aria-label={`${room.code} — ${room.name}, ${m.roomType[room.type]}, ${room.capacity} places, ${ROOM_STATE_META[state].label}`}
      title={`${room.code} · ${room.name}`}
      style={{ flexGrow: weight(room), flexBasis: 0 }}
      className={cn(
        'flex h-[72px] min-w-[68px] flex-col justify-between rounded-md border px-2 py-1.5 text-start transition-colors',
        selected ? 'border-brand-600 bg-brand-100 text-brand-900 shadow-sm ring-2 ring-brand-500 ring-offset-1' : STATE_STYLES[state],
      )}
    >
      <span className="truncate text-xs font-semibold">{room.code}</span>
      <span className="flex items-center gap-1 text-[11px] opacity-90 tabular">
        <Users className="size-3" aria-hidden />
        {room.capacity}
      </span>
    </button>
  );
}

/**
 * ILLUSTRATIVE floor schematic: rooms of a floor laid out on both sides of a corridor, sized by
 * surface. It is generated from room records only and is NOT an architectural floor plan.
 */
export function FloorSchematic({
  floor,
  rooms,
  selectedRoomId,
  onSelectRoom,
  compact,
}: {
  floor: number;
  rooms: Room[];
  selectedRoomId: string | null;
  onSelectRoom: (id: string) => void;
  /** Shorter caption, used next to the room details. */
  compact?: boolean;
}) {
  const half = Math.ceil(rooms.length / 2);
  const rows = [rooms.slice(0, half), rooms.slice(half)];

  return (
    <figure className="rounded-lg border border-line bg-canvas p-2.5">
      {rooms.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted">Aucune salle répertoriée au niveau {floorLabel(floor).toLowerCase()}.</p>
      ) : (
        <div className="flex flex-col gap-1.5" role="group" aria-label={`Salles — ${floorLabel(floor)}`}>
          <div className="flex gap-1.5">
            {rows[0].map((r) => (
              <RoomTile key={r.id} room={r} selected={r.id === selectedRoomId} onSelect={onSelectRoom} />
            ))}
          </div>
          <div className="flex h-6 items-center gap-1.5" aria-hidden>
            <span className="flex h-full w-9 shrink-0 items-center justify-center rounded-[4px] border border-dashed border-line-strong text-[9px] font-medium uppercase text-faint">
              Esc.
            </span>
            <span className="flex h-full flex-1 items-center justify-center rounded-[4px] bg-line/60 text-[10px] font-medium uppercase tracking-wider text-faint">
              Circulation
            </span>
          </div>
          {rows[1].length > 0 && (
            <div className="flex gap-1.5">
              {rows[1].map((r) => (
                <RoomTile key={r.id} room={r} selected={r.id === selectedRoomId} onSelect={onSelectRoom} />
              ))}
            </div>
          )}
        </div>
      )}
      <figcaption className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-muted">
        <Info className="mt-px size-3 shrink-0" aria-hidden />
        {compact
          ? `${floorLabel(floor)} · schéma illustratif, non architectural`
          : 'Schéma illustratif généré à partir des fiches salles — ce n’est pas le plan architectural du bâtiment.'}
      </figcaption>
    </figure>
  );
}

export function SchematicKey() {
  const items: [string, string][] = [
    ['Libre sur le créneau', 'border-success-600/35 bg-success-50'],
    ['Occupée', 'border-danger-600/30 bg-danger-50'],
    ['Maintenance', 'hatch border-orange-600/40 bg-orange-50'],
    ['Inactive', 'border-line-strong bg-subtle'],
  ];
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
      {items.map(([label, cls]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span className={cn('size-3 rounded-[3px] border', cls)} aria-hidden />
          {label}
        </li>
      ))}
    </ul>
  );
}
