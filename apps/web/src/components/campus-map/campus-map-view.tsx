'use client';

import dynamic from 'next/dynamic';
import { Spinner } from '@/components/ui/spinner';

/**
 * Leaflet touches `window` at import time, so the map is only ever loaded in the browser.
 * Leaflet's CSS is imported by the map module itself and ships with this lazy chunk.
 */
export const CampusMapView = dynamic(() => import('./campus-map'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center gap-2 bg-subtle text-sm text-muted" role="status">
      <Spinner /> Chargement de la carte…
    </div>
  ),
});

export type { CampusMapProps, MapFocus } from './campus-map';
