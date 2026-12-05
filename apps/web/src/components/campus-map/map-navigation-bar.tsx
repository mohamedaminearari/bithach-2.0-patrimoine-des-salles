'use client';

import { ExternalLink, LocateFixed, RefreshCw } from 'lucide-react';
import type { GeoPosition, GeoStatus } from '@/features/campus-map/use-geolocation';
import { formatDistance, formatDuration, type WalkingRoute } from '@/features/campus-map/routing';
import { Badge } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { useI18n } from '@/providers/i18n-provider';
import { cn } from '@/lib/utils';
import { DestinationSearch, type DestinationOption } from './destination-search';

export interface MapNavigationBarProps {
  geoStatus: GeoStatus;
  position: GeoPosition | null;
  navActive: boolean;
  destinations: DestinationOption[];
  selectedDestinationId: string | null;
  /** The selected building has coordinates and can be routed to. */
  canRoute: boolean;
  route: WalkingRoute | null;
  routeLoading: boolean;
  onStartGps: () => void;
  onStopGps: () => void;
  onNavigate: () => void;
  onRefresh: () => void;
  onSelectDestination: (id: string) => void;
  /** Google Maps walking directions to the destination, when one is selected. */
  mapsUrl: string | null;
}

/**
 * Search, GPS and route controls above the map. Kept out of the Leaflet container so it never
 * competes with the map's own controls or the legend overlay.
 */
export function MapNavigationBar({
  geoStatus,
  position,
  navActive,
  destinations,
  selectedDestinationId,
  canRoute,
  route,
  routeLoading,
  onStartGps,
  onStopGps,
  onNavigate,
  onRefresh,
  onSelectDestination,
  mapsUrl,
}: MapNavigationBarProps) {
  const { locale, t } = useI18n();
  const locating = geoStatus === 'locating';
  const hasFix = position !== null;
  const waiting = navActive && !hasFix;
  const unplaced = selectedDestinationId !== null && !canRoute;

  const geoNote = (() => {
    switch (geoStatus) {
      case 'denied':
        return {
          tone: 'danger' as const,
          text: t({
            fr: 'Localisation refusée — autorisez-la dans le navigateur.',
            en: 'Location denied — allow it in your browser.',
            ar: 'تم رفض الموقع — اسمح به في المتصفح.',
          }),
        };
      case 'insecure':
        return {
          tone: 'warning' as const,
          text: t({ fr: 'HTTPS requis pour la localisation.', en: 'Location requires HTTPS.', ar: 'يتطلب الموقع اتصال HTTPS.' }),
        };
      case 'unsupported':
        return {
          tone: 'warning' as const,
          text: t({
            fr: 'Géolocalisation non prise en charge.',
            en: 'Geolocation is not supported.',
            ar: 'تحديد الموقع غير مدعوم.',
          }),
        };
      case 'timeout':
        return {
          tone: 'warning' as const,
          text: t({ fr: 'Position introuvable — réessayez.', en: 'Position not found — try again.', ar: 'تعذّر العثور على الموقع — أعد المحاولة.' }),
        };
      case 'unavailable':
        return {
          tone: 'warning' as const,
          text: t({ fr: 'GPS indisponible.', en: 'GPS unavailable.', ar: 'نظام تحديد المواقع غير متاح.' }),
        };
      default:
        return null;
    }
  })();

  return (
    <div className="mb-4 rounded-lg border border-line bg-surface px-3 py-2 shadow-xs">
      <div className="flex flex-wrap items-center gap-2">
        <DestinationSearch
          options={destinations}
          selectedId={selectedDestinationId}
          onSelect={onSelectDestination}
          className="min-w-0 flex-1 basis-56 sm:max-w-80"
        />

        {geoStatus === 'active' && position ? (
          <>
            <Badge tone={position.accuracy > 100 ? 'warning' : 'success'} dot>
              <span className="tabular" dir="ltr">
                ±{Math.round(position.accuracy)} m
              </span>
            </Badge>
            <Button variant="ghost" size="sm" icon={<LocateFixed className="size-4" />} onClick={onStopGps}>
              {t({ fr: 'Arrêter', en: 'Stop', ar: 'إيقاف' })}
            </Button>
          </>
        ) : locating ? (
          <Button variant="primary" size="sm" loading icon={<LocateFixed className="size-4" />}>
            {t({ fr: 'Position…', en: 'Locating…', ar: 'جارٍ…' })}
          </Button>
        ) : (
          <Button variant="primary" size="sm" icon={<LocateFixed className="size-4" />} onClick={onStartGps}>
            {t({ fr: 'Ma position', en: 'My location', ar: 'موقعي' })}
          </Button>
        )}

        {!route && (
          <Button variant="primary" size="sm" disabled={!canRoute} loading={routeLoading} onClick={onNavigate}>
            {t({ fr: 'Itinéraire', en: 'Directions', ar: 'المسار' })}
          </Button>
        )}

        {route && (
          <>
            <span className="tabular text-sm font-semibold text-ink" dir="ltr">
              {formatDistance(route.distance, locale)} · {formatDuration(route.duration)}
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={onRefresh}
              disabled={routeLoading}
              title={t({ fr: 'Recalculer', en: 'Recalculate', ar: 'إعادة الحساب' })}
              aria-label={t({ fr: 'Recalculer l’itinéraire', en: 'Recalculate the route', ar: 'إعادة حساب المسار' })}
            >
              <RefreshCw className="size-4" />
            </Button>
            {mapsUrl && (
              <ButtonLink
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                variant="ghost"
                size="icon"
                icon={<ExternalLink className="size-4" />}
                title={t({ fr: 'Google Maps', en: 'Google Maps', ar: 'خرائط Google' })}
                aria-label={t({ fr: 'Ouvrir dans Google Maps', en: 'Open in Google Maps', ar: 'افتح في خرائط Google' })}
              />
            )}
          </>
        )}
      </div>

      {geoNote && (
        <p
          role="status"
          className={cn('mt-1.5 text-[11px] leading-snug', geoNote.tone === 'danger' ? 'text-danger-700' : 'text-warning-700')}
        >
          {geoNote.text}
        </p>
      )}
      {!geoNote && waiting && (
        <p role="status" className="mt-1.5 text-[11px] leading-snug text-muted">
          {t({ fr: 'Recherche de votre position…', en: 'Finding your position…', ar: 'جارٍ تحديد موقعك…' })}
        </p>
      )}
      {!geoNote && !waiting && unplaced && (
        <p role="status" className="mt-1.5 text-[11px] leading-snug text-muted">
          {t({ fr: 'Bâtiment sans position sur la carte.', en: 'Building not on the map.', ar: 'المبنى خارج الخريطة.' })}
        </p>
      )}
      {!geoNote && route?.source === 'direct' && (
        <p role="status" className="mt-1.5 text-[11px] leading-snug text-warning-700">
          {t({ fr: 'Service indisponible — ligne directe.', en: 'Service unavailable — direct line.', ar: 'الخدمة غير متاحة — خط مباشر.' })}
        </p>
      )}
    </div>
  );
}
