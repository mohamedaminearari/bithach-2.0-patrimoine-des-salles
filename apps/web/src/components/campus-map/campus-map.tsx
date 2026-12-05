'use client';

/**
 * Leaflet campus map. Browser-only: always load it through `CampusMapView` (next/dynamic, ssr: false).
 * Tiles: OpenStreetMap standard layer, loaded on demand by Leaflet (no prefetch / bulk download).
 */
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useState } from 'react';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  Popup,
  ScaleControl,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  CAMPUS_SITES,
  OSM_ATTRIBUTION,
  OSM_LANDMARKS,
  OSM_MAX_ZOOM,
  OSM_TILE_URL,
  osmUrl,
  type CampusSiteId,
  type LandmarkKind,
  type LatLng,
  type OsmLandmark,
} from '@/features/campus-map/campus-data';
import type { MapBuilding } from '@/features/campus-map/utils';
import type { WalkingRoute } from '@/features/campus-map/routing';
import { useI18n } from '@/providers/i18n-provider';
import type { Translate, Tri } from '@/lib/i18n';
import { buildingIcon, landmarkIcon, siteIcon, userIcon } from './map-icons';

export interface MapFocus {
  center: LatLng;
  zoom: number;
}

export interface MapUserLocation {
  position: LatLng;
  /** Accuracy radius in metres. */
  accuracy: number;
}

export interface MapRouteDestination {
  position: LatLng;
  name: string;
}

export interface CampusMapProps {
  initialCenter: LatLng;
  initialZoom: number;
  buildings: MapBuilding[];
  selectedBuildingId: string | null;
  onSelectBuilding: (id: string) => void;
  onSelectSite: (id: CampusSiteId) => void;
  activeSiteId: CampusSiteId;
  showLandmarks: boolean;
  /** A new object triggers a (reduced-motion aware) fly-to. */
  focus: MapFocus | null;
  /** Live GPS position (dot + accuracy circle). */
  userLocation?: MapUserLocation | null;
  /** Walking route to draw; a new object also refits the viewport. */
  route?: WalkingRoute | null;
  /** Selected building, marked at the end of the route. */
  routeDestination?: MapRouteDestination | null;
  onTileError?: () => void;
  onTileLoad?: () => void;
}

/** Below this zoom level the map shows campus labels instead of individual buildings. */
const DETAIL_ZOOM = 15;

/** Campus outline drawn with the brand tokens (Leaflet needs resolved colour values, not CSS vars). */
function outlineStyle() {
  const fallback = { color: '#1d4ed8', fillColor: '#3b82f6' };
  if (typeof window === 'undefined') return { ...fallback, weight: 2, dashArray: '6 5', fillOpacity: 0.07, interactive: false };
  const tokens = getComputedStyle(document.documentElement);
  return {
    color: tokens.getPropertyValue('--color-brand-600').trim() || fallback.color,
    weight: 2,
    dashArray: '6 5',
    fillColor: tokens.getPropertyValue('--color-brand-500').trim() || fallback.fillColor,
    fillOpacity: 0.07,
    interactive: false,
  };
}

function landmarkKindLabel(kind: LandmarkKind, t: Translate) {
  switch (kind) {
    case 'amphitheater':
      return t({ fr: 'Amphithéâtres', en: 'Lecture halls', ar: 'المدرجات' });
    case 'admin':
      return t({ fr: 'Administration', en: 'Administration', ar: 'الإدارة' });
    case 'library':
      return t({ fr: 'Bibliothèque', en: 'Library', ar: 'المكتبة' });
    case 'department':
      return t({ fr: 'Département', en: 'Department', ar: 'القسم' });
    case 'faculty':
      return t({ fr: 'Faculté', en: 'Faculty', ar: 'الكلية' });
    default:
      return t({ fr: 'Équipement sportif', en: 'Sports facility', ar: 'المنشأة الرياضية' });
  }
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function FocusController({ focus }: { focus: MapFocus | null }) {
  const map = useMap();
  useEffect(() => {
    if (!focus) return;
    if (prefersReducedMotion()) map.setView(focus.center, focus.zoom);
    else map.flyTo(focus.center, focus.zoom, { duration: 0.7 });
  }, [map, focus]);
  return null;
}

/** Frames the whole walking route. Rendered after `FocusController` so a fresh route wins. */
function RouteFitter({ route }: { route: WalkingRoute | null }) {
  const map = useMap();
  useEffect(() => {
    if (!route) return;
    if (route.points.length < 2) {
      const last = route.points[route.points.length - 1];
      if (last) map.setView(last, 18);
      return;
    }
    map.fitBounds(route.points, {
      padding: [48, 48],
      maxZoom: 18,
      animate: !prefersReducedMotion(),
    });
  }, [map, route]);
  return null;
}

/** Brand colours resolved from CSS tokens: Leaflet writes SVG attributes, not CSS declarations. */
function brandColors() {
  const fallback = { line: '#2563eb', fill: '#3b82f6', casing: '#ffffff' };
  if (typeof window === 'undefined') return fallback;
  const tokens = getComputedStyle(document.documentElement);
  return {
    line: tokens.getPropertyValue('--color-brand-600').trim() || fallback.line,
    fill: tokens.getPropertyValue('--color-brand-500').trim() || fallback.fill,
    casing: tokens.getPropertyValue('--color-surface').trim() || fallback.casing,
  };
}

function RouteLayer({ route, destination }: { route: WalkingRoute; destination: MapRouteDestination | null }) {
  const colors = useMemo(() => brandColors(), []);
  const dashed = route.source === 'direct';
  return (
    <>
      <Polyline
        positions={route.points}
        pathOptions={{ color: colors.casing, weight: 9, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }}
      />
      <Polyline
        positions={route.points}
        pathOptions={{
          color: colors.line,
          weight: 4,
          opacity: 0.95,
          lineCap: 'round',
          lineJoin: 'round',
          ...(dashed ? { dashArray: '8 10' } : {}),
          interactive: false,
        }}
      />
      {destination && (
        <CircleMarker
          center={destination.position}
          radius={7}
          pathOptions={{ color: colors.casing, weight: 3, fillColor: colors.line, fillOpacity: 1, interactive: false }}
        >
          <Tooltip className="campus-tooltip" direction="top">
            {destination.name}
          </Tooltip>
        </CircleMarker>
      )}
    </>
  );
}

function UserLocationMarker({ user }: { user: MapUserLocation }) {
  const { t } = useI18n();
  const icon = useMemo(() => userIcon(), []);
  const colors = useMemo(() => brandColors(), []);
  const label = t(
    { fr: 'Vous êtes ici (±{m} m)', en: 'You are here (±{m} m)', ar: 'أنت هنا (±{m} م)' },
    { m: Math.round(user.accuracy) },
  );
  return (
    <>
      {/* A 5 km circle would cover the whole map: hide the radius when the fix is very imprecise. */}
      {user.accuracy <= 1000 && (
        <Circle
          center={user.position}
          radius={Math.max(user.accuracy, 10)}
          pathOptions={{
            color: colors.fill,
            weight: 1,
            opacity: 0.4,
            fillColor: colors.fill,
            fillOpacity: 0.12,
            interactive: false,
          }}
        />
      )}
      <Marker position={user.position} icon={icon} zIndexOffset={2000} title={label}>
        <Tooltip className="campus-tooltip" direction="top">
          {label}
        </Tooltip>
      </Marker>
    </>
  );
}

/** Leaflet must be told when its container is resized by the responsive layout. */
function ResizeWatcher() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

function useZoomLevel(initial: number) {
  const [zoom, setZoom] = useState(initial);
  const map = useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  return zoom;
}

function BuildingMarker({ building, selected, onSelect }: { building: MapBuilding; selected: boolean; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const icon = useMemo(() => buildingIcon(building, selected), [building, selected]);
  const handlers = useMemo(() => ({ click: () => onSelect(building.id) }), [building.id, onSelect]);
  const accuracy =
    building.accuracy === 'approximate'
      ? t({ fr: 'position approximative', en: 'approximate position', ar: 'موقع تقريبي' })
      : t({ fr: 'position relevée', en: 'surveyed position', ar: 'موقع مُقاس' });
  return (
    <Marker
      position={building.position}
      icon={icon}
      eventHandlers={handlers}
      zIndexOffset={selected ? 1000 : 100}
      title={`${building.name} — ${accuracy}`}
      keyboard
    >
      <Tooltip className="campus-tooltip" direction="top">
        <div className="font-semibold">{building.name}</div>
        <div className="text-muted">
          {t({ fr: '{count} salle(s)', en: '{count} room(s)', ar: '{count} قاعة' }, { count: building.roomCount })}
          {building.amphitheaterCount > 0 &&
            ` · ${t({ fr: '{count} amphithéâtre(s)', en: '{count} lecture hall(s)', ar: '{count} مدرج' }, { count: building.amphitheaterCount })}`}
          {building.maintenanceRoomCount > 0 &&
            ` · ${t({ fr: '{count} en maintenance', en: '{count} under maintenance', ar: '{count} قيد الصيانة' }, { count: building.maintenanceRoomCount })}`}
        </div>
        {building.accuracy === 'approximate' && (
          <div className="mt-0.5 text-[11px] text-warning-700">
            {t({ fr: 'Position approximative (démonstration)', en: 'Approximate position (demo)', ar: 'موقع تقريبي (تجريبي)' })}
          </div>
        )}
      </Tooltip>
    </Marker>
  );
}

function LandmarkMarker({ landmark }: { landmark: OsmLandmark }) {
  const { t } = useI18n();
  const label = t(landmark.label);
  const icon = useMemo(() => landmarkIcon(landmark.kind), [landmark.kind]);
  return (
    <Marker
      position={landmark.position}
      icon={icon}
      title={`${label} (${t({ fr: 'repère OpenStreetMap', en: 'OpenStreetMap landmark', ar: 'معلم OpenStreetMap' })})`}
      keyboard
    >
      <Tooltip className="campus-tooltip" direction="top">
        <div className="font-semibold">{label}</div>
        <div className="text-muted">
          {t({ fr: 'Repère OpenStreetMap · non géré dans R13', en: 'OpenStreetMap landmark · not managed in R13', ar: 'معلم OpenStreetMap · غير مُدار في R13' })}
        </div>
      </Tooltip>
      <Popup>
        <div className="min-w-48">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted">{landmarkKindLabel(landmark.kind, t)}</div>
          <div className="mt-0.5 font-semibold text-ink">{label}</div>
          {landmark.osmName && (
            <div className="mt-0.5 text-xs text-muted" dir="auto">
              {t({ fr: 'Nom OSM : {name}', en: 'OSM name: {name}', ar: 'اسم OpenStreetMap: {name}' }, { name: landmark.osmName })}
            </div>
          )}
          <div className="mt-2 text-xs text-ink-2">
            {t({
              fr: 'Bâtiment non référencé dans R13 : aucune salle réservable ici.',
              en: 'Building not listed in R13: no bookable room here.',
              ar: 'المبنى غير مُسجَّل في R13: لا توجد قاعة قابلة للحجز هنا.',
            })}
          </div>
          <a href={osmUrl(landmark.osmRef)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs font-medium">
            {t({ fr: 'Voir sur OpenStreetMap ↗', en: 'View on OpenStreetMap ↗', ar: 'عرض على OpenStreetMap ↗' })}
          </a>
        </div>
      </Popup>
    </Marker>
  );
}

function SiteMarker({ id, name, center, active, onSelect }: { id: CampusSiteId; name: Tri; center: LatLng; active: boolean; onSelect: (id: CampusSiteId) => void }) {
  const { t } = useI18n();
  const label = t(name);
  const icon = useMemo(() => siteIcon(label, active), [label, active]);
  const handlers = useMemo(() => ({ click: () => onSelect(id) }), [id, onSelect]);
  return <Marker position={center} icon={icon} eventHandlers={handlers} title={t({ fr: 'Aller au {name}', en: 'Go to {name}', ar: 'الانتقال إلى {name}' }, { name: label })} keyboard />;
}

function MapLayers({
  initialZoom,
  buildings,
  selectedBuildingId,
  onSelectBuilding,
  onSelectSite,
  activeSiteId,
  showLandmarks,
}: Pick<CampusMapProps, 'initialZoom' | 'buildings' | 'selectedBuildingId' | 'onSelectBuilding' | 'onSelectSite' | 'activeSiteId' | 'showLandmarks'>) {
  const zoom = useZoomLevel(initialZoom);
  const detailed = zoom >= DETAIL_ZOOM;
  const outline = outlineStyle();

  return (
    <>
      {CAMPUS_SITES.flatMap((site) =>
        site.outlines.map((o) => <Polygon key={o.osmRef} positions={o.points} pathOptions={outline} />),
      )}

      {!detailed &&
        CAMPUS_SITES.map((site) => (
          <SiteMarker key={site.id} id={site.id} name={site.name} center={site.center} active={site.id === activeSiteId} onSelect={onSelectSite} />
        ))}

      {detailed && showLandmarks && OSM_LANDMARKS.map((l) => <LandmarkMarker key={l.id} landmark={l} />)}

      {detailed &&
        buildings.map((b) => (
          <BuildingMarker key={b.id} building={b} selected={b.id === selectedBuildingId} onSelect={onSelectBuilding} />
        ))}
    </>
  );
}

export default function CampusMap({
  initialCenter,
  initialZoom,
  focus,
  userLocation,
  route,
  routeDestination,
  onTileError,
  onTileLoad,
  ...layers
}: CampusMapProps) {
  const tileHandlers = useMemo(
    () => ({ tileerror: () => onTileError?.(), tileload: () => onTileLoad?.() }),
    [onTileError, onTileLoad],
  );

  // Geography is never mirrored: the map stays LTR whatever the page direction.
  return (
    <MapContainer
      center={initialCenter}
      zoom={initialZoom}
      minZoom={12}
      maxZoom={OSM_MAX_ZOOM}
      scrollWheelZoom
      className="campus-map h-full w-full"
      style={{ direction: 'ltr' }}
    >
      <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} maxZoom={OSM_MAX_ZOOM} eventHandlers={tileHandlers} />
      <ScaleControl position="bottomleft" imperial={false} />
      <FocusController focus={focus} />
      <ResizeWatcher />
      <MapLayers initialZoom={initialZoom} {...layers} />
      {route && <RouteLayer route={route} destination={routeDestination ?? null} />}
      {userLocation && <UserLocationMarker user={userLocation} />}
      <RouteFitter route={route ?? null} />
    </MapContainer>
  );
}
