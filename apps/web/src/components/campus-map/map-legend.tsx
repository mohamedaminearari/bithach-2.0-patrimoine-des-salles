'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';

function Pin({ color, ring, alert }: { color: string; ring?: boolean; alert?: boolean }) {
  return (
    <span
      className={cn('relative inline-flex size-4 shrink-0 items-center justify-center rounded-[5px] border border-white text-[9px] font-bold text-white shadow-xs', ring && 'ring-3 ring-brand-200')}
      style={{ background: color }}
      aria-hidden
    >
      A
      {alert && <span className="absolute -end-1 -top-1 size-2 rounded-full border border-white bg-orange-600" />}
    </span>
  );
}

function Row({ symbol, children }: { symbol: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className="flex w-5 justify-center">{symbol}</span>
      <span>{children}</span>
    </li>
  );
}

/** Overlay legend for the campus map, collapsible (collapsed by default on small screens). */
export function MapLegend({ showLandmarks, onToggleLandmarks }: { showLandmarks: boolean; onToggleLandmarks: (v: boolean) => void }) {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || window.matchMedia('(min-width: 640px)').matches);

  return (
    <div className="absolute end-3 top-3 z-[1000] w-60 max-w-[calc(100%-4.5rem)] rounded-lg border border-line bg-surface/95 text-xs shadow-md backdrop-blur">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-start font-semibold text-ink"
      >
        <Layers className="size-3.5 text-muted" />
        Légende
        <ChevronDown className={cn('ms-auto size-3.5 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="border-t border-line px-3 pb-3 pt-2">
          <ul className="space-y-1.5 text-ink-2">
            <Row symbol={<Pin color="#2c47bd" />}>Bâtiment R13</Row>
            <Row symbol={<Pin color="#6a45d8" />}>Bâtiment R13 avec amphithéâtres</Row>
            <Row symbol={<Pin color="#2c47bd" alert />}>Salle(s) en maintenance</Row>
            <Row symbol={<Pin color="#2c47bd" ring />}>Bâtiment sélectionné</Row>
            <Row symbol={<span className="size-3.5 rounded-full border-[1.5px] border-line-strong bg-white" aria-hidden />}>Repère OpenStreetMap</Row>
            <Row symbol={<span className="size-3.5 rounded-full border-[1.5px] border-violet-600 bg-white" aria-hidden />}>Amphithéâtres (repère OSM)</Row>
            <Row symbol={<span className="h-3 w-4 rounded-[3px] border-[1.5px] border-dashed border-brand-600 bg-brand-50" aria-hidden />}>Emprise du campus (OSM)</Row>
          </ul>
          <label className="mt-2.5 flex cursor-pointer items-center gap-2 border-t border-line pt-2.5 font-medium text-ink">
            <input
              type="checkbox"
              checked={showLandmarks}
              onChange={(e) => onToggleLandmarks(e.target.checked)}
              className="size-3.5 accent-brand-600"
            />
            Afficher les repères OSM
          </label>
          <p className="mt-2 rounded-md bg-warning-50 px-2 py-1.5 text-[11px] leading-snug text-warning-700">
            Positions des bâtiments R13 approximatives (démonstration) — à remplacer par des coordonnées relevées.
          </p>
        </div>
      )}
    </div>
  );
}
