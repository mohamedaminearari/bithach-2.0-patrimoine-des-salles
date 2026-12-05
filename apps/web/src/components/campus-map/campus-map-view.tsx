'use client';

import dynamic from 'next/dynamic';
import { Spinner } from '@/components/ui/spinner';
import { useI18n } from '@/providers/i18n-provider';

function MapLoading() {
  const { t } = useI18n();
  return (
    <div className="flex h-full w-full items-center justify-center gap-2 bg-subtle text-sm text-muted" role="status">
      <Spinner /> {t({ fr: 'Chargement de la carte…', en: 'Loading the map…', ar: 'جارٍ تحميل الخريطة…' })}
    </div>
  );
}

/**
 * Leaflet touches `window` at import time, so the map is only ever loaded in the browser.
 * Leaflet's CSS is imported by the map module itself and ships with this lazy chunk.
 */
export const CampusMapView = dynamic(() => import('./campus-map'), {
  ssr: false,
  loading: () => <MapLoading />,
});

export type { CampusMapProps, MapFocus } from './campus-map';
