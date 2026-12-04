'use client';

/**
 * Leaflet campus map. Browser-only: always load it through `CampusMapView` (next/dynamic, ssr: false).
 * Tiles: OpenStreetMap standard layer, loaded on demand by Leaflet (no prefetch / bulk download).
 */
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useState } from 'react';
import { MapContainer, Marker, Polygon, Popup, ScaleControl, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import {
  CAMPUS_SITES,
  LANDMARK_KIND_LABELS,
  OSM_ATTRIBUTION,
  OSM_LANDMARKS,
  OSM_MAX_ZOOM,
  OSM_TILE_URL,
  osmUrl,
  type CampusSiteId,
  type LatLng,
  type OsmLandmark,
} from '@/features/campus-map/campus-data';
import type { MapBuilding } from '@/features/campus-map/utils';
import { buildingIcon, landmarkIcon, siteIcon } from './map-icons';

export interface MapFocus {
  center: LatLng;
  zoom: number;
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
  onTileError?: () => void;
  onTileLoad?: () => void;
}

/** Below this zoom level the map shows campus labels instead of individual buildings. */
const DETAIL_ZOOM = 15;

const OUTLINE_STYLE = { color: '#2c47bd', weight: 2, dashArray: '6 5', fillColor: '#3858d6', fillOpacity: 0.07, interactive: false };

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
  const icon = useMemo(() => buildingIcon(building, selected), [building, selected]);
  const handlers = useMemo(() => ({ click: () => onSelect(building.id) }), [building.id, onSelect]);
  return (
    <Marker
      position={building.position}
      icon={icon}
      eventHandlers={handlers}
      zIndexOffset={selected ? 1000 : 100}
      title={`${building.name} — position ${building.accuracy === 'approximate' ? 'approximative' : 'relevée'}`}
      keyboard
    >
      <Tooltip className="campus-tooltip" direction="top">
        <div className="font-semibold">{building.name}</div>
        <div className="text-muted">
          {building.roomCount} salle(s)
          {building.amphitheaterCount > 0 && ` · ${building.amphitheaterCount} amphithéâtre(s)`}
          {building.maintenanceRoomCount > 0 && ` · ${building.maintenanceRoomCount} en maintenance`}
        </div>
        {building.accuracy === 'approximate' && <div className="mt-0.5 text-[11px] text-warning-700">Position approximative (démonstration)</div>}
      </Tooltip>
    </Marker>
  );
}

function LandmarkMarker({ landmark }: { landmark: OsmLandmark }) {
  const icon = useMemo(() => landmarkIcon(landmark.kind), [landmark.kind]);
  return (
    <Marker position={landmark.position} icon={icon} title={`${landmark.label} (repère OpenStreetMap)`} keyboard>
      <Tooltip className="campus-tooltip" direction="top">
        <div className="font-semibold">{landmark.label}</div>
        <div className="text-muted">Repère OpenStreetMap · non géré dans R13</div>
      </Tooltip>
      <Popup>
        <div className="min-w-48">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted">{LANDMARK_KIND_LABELS[landmark.kind]}</div>
          <div className="mt-0.5 font-semibold text-ink">{landmark.label}</div>
          {landmark.osmName && (
            <div className="mt-0.5 text-xs text-muted" dir="auto">
              Nom OSM : {landmark.osmName}
            </div>
          )}
          <div className="mt-2 text-xs text-ink-2">Bâtiment non référencé dans R13 : aucune salle réservable ici.</div>
          <a href={osmUrl(landmark.osmRef)} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs font-medium">
            Voir sur OpenStreetMap ↗
          </a>
        </div>
      </Popup>
    </Marker>
  );
}

function SiteMarker({ id, name, center, active, onSelect }: { id: CampusSiteId; name: string; center: LatLng; active: boolean; onSelect: (id: CampusSiteId) => void }) {
  const icon = useMemo(() => siteIcon(name, active), [name, active]);
  const handlers = useMemo(() => ({ click: () => onSelect(id) }), [id, onSelect]);
  return <Marker position={center} icon={icon} eventHandlers={handlers} title={`Aller au ${name}`} keyboard />;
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

  return (
    <>
      {CAMPUS_SITES.flatMap((site) =>
        site.outlines.map((o) => <Polygon key={o.osmRef} positions={o.points} pathOptions={OUTLINE_STYLE} />),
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

export default function CampusMap({ initialCenter, initialZoom, focus, onTileError, onTileLoad, ...layers }: CampusMapProps) {
  const tileHandlers = useMemo(
    () => ({ tileerror: () => onTileError?.(), tileload: () => onTileLoad?.() }),
    [onTileError, onTileLoad],
  );

  return (
    <MapContainer
      center={initialCenter}
      zoom={initialZoom}
      minZoom={12}
      maxZoom={OSM_MAX_ZOOM}
      scrollWheelZoom
      className="campus-map h-full w-full"
    >
      <TileLayer url={OSM_TILE_URL} attribution={OSM_ATTRIBUTION} maxZoom={OSM_MAX_ZOOM} eventHandlers={tileHandlers} />
      <ScaleControl position="bottomleft" imperial={false} />
      <FocusController focus={focus} />
      <ResizeWatcher />
      <MapLayers initialZoom={initialZoom} {...layers} />
    </MapContainer>
  );
}
