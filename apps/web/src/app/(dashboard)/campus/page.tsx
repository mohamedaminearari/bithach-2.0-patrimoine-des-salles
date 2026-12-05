'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { addMinutes, format, isSameDay } from 'date-fns';
import { Crosshair, DoorOpen, WifiOff } from 'lucide-react';
import { useBuildings, useRoom, useRooms } from '@/features/rooms/api';
import {
  CAMPUS_SITES,
  DEFAULT_SITE_ID,
  UNIVERSITY_NAME,
  findPlacement,
  findSite,
  type CampusSiteId,
} from '@/features/campus-map/campus-data';
import { directRoute, fetchWalkingRoute, googleMapsWalkingUrl, type WalkingRoute } from '@/features/campus-map/routing';
import { useGeolocation, type GeoPosition } from '@/features/campus-map/use-geolocation';
import { buildingFloors, shortBuildingName, toMapBuildings, type MapBuilding, type Slot } from '@/features/campus-map/utils';
import { BuildingPanel } from '@/components/campus-map/building-panel';
import { CampusMapView, type MapFocus } from '@/components/campus-map/campus-map-view';
import { CampusOverview } from '@/components/campus-map/campus-overview';
import { FloorSchematic } from '@/components/campus-map/floor-schematic';
import { MapLegend } from '@/components/campus-map/map-legend';
import { MapNavigationBar } from '@/components/campus-map/map-navigation-bar';
import { RoomPanel } from '@/components/campus-map/room-panel';
import { Button, ButtonLink } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { LoadingBlock, Skeleton } from '@/components/ui/spinner';
import { useI18n } from '@/providers/i18n-provider';
import { floorLabel } from '@/lib/utils';

/** Next 10-minute boundary → +1 h 30 (same default duration as the room directory). */
function initialSlot(): Slot {
  const start = new Date();
  start.setSeconds(0, 0);
  start.setMinutes(Math.ceil((start.getMinutes() + 1) / 10) * 10);
  const end = addMinutes(start, 90);
  return {
    date: format(start, 'yyyy-MM-dd'),
    start: format(start, 'HH:mm'),
    end: isSameDay(start, end) ? format(end, 'HH:mm') : '23:50',
  };
}

function CampusExplorer() {
  const { m, t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const buildingParam = params.get('building');
  const roomParam = params.get('room');
  const panelRef = useRef<HTMLDivElement>(null);

  const setParams = useCallback(
    (next: Record<string, string | null>) => {
      const sp = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(next)) {
        if (v) sp.set(k, v);
        else sp.delete(k);
      }
      const qs = sp.toString();
      router.replace(qs ? `/campus?${qs}` : '/campus', { scroll: false });
    },
    [params, router],
  );

  // ---- Data (existing API hooks only)
  const buildings = useBuildings();
  const amphitheaters = useRooms({ type: ['lecture_hall'], pageSize: 100, sort: 'code' });
  const amphiCounts = useMemo(() => {
    const counts = new Map<string, number>();
    amphitheaters.data?.data.forEach((r) => counts.set(r.buildingId, (counts.get(r.buildingId) ?? 0) + 1));
    return counts;
  }, [amphitheaters.data]);
  const { placed, unplaced } = useMemo(() => toMapBuildings(buildings.data ?? [], amphiCounts), [buildings.data, amphiCounts]);

  // Searchable destinations: name/code from the directory, routability from the map placements.
  const destinationOptions = useMemo(() => {
    const placedById = new Map(placed.map((b) => [b.id, b]));
    return (buildings.data ?? []).map((b) => {
      const mapped = placedById.get(b.id);
      return { id: b.id, code: b.code, name: b.name, routable: !!mapped };
    });
  }, [buildings.data, placed]);

  // A `?room=` deep link without `?building=` resolves its building from the room record.
  const linkedRoom = useRoom(roomParam && !buildingParam ? roomParam : undefined);
  const selectedBuildingId = buildingParam ?? linkedRoom.data?.buildingId ?? null;
  const selectedBuilding = buildings.data?.find((b) => b.id === selectedBuildingId) ?? null;
  const selectedPlaced = placed.find((b) => b.id === selectedBuildingId) ?? null;
  const selectedRoomId = selectedBuilding ? roomParam : null;

  // ---- Availability slot
  const [slot, setSlot] = useState<Slot>(initialSlot);
  const slotWindow = useMemo(() => {
    const from = new Date(`${slot.date}T${slot.start}`);
    const to = new Date(`${slot.date}T${slot.end}`);
    return !Number.isNaN(from.getTime()) && to > from ? { from: from.toISOString(), to: to.toISOString() } : null;
  }, [slot]);

  const buildingRooms = useRooms(
    { buildingId: selectedBuildingId ?? undefined, availableFrom: slotWindow?.from, availableTo: slotWindow?.to, pageSize: 100, sort: 'code' },
    !!selectedBuildingId,
  );
  // keepPreviousData may still hold the previously selected building's rooms.
  const rooms = useMemo(
    () => (buildingRooms.data?.data ?? []).filter((r) => r.buildingId === selectedBuildingId),
    [buildingRooms.data, selectedBuildingId],
  );
  const roomsLoading = buildingRooms.isLoading || (buildingRooms.isFetching && buildingRooms.isPlaceholderData && rooms.length === 0);

  // ---- Floors
  const floors = useMemo(() => (selectedBuilding ? buildingFloors(selectedBuilding.floors, rooms) : []), [selectedBuilding, rooms]);
  const [floorChoice, setFloorChoice] = useState<{ buildingId: string; floor: number } | null>(null);
  const selectedRoom = rooms.find((r) => r.id === selectedRoomId);
  const firstFloorWithRooms = floors.find((f) => rooms.some((r) => r.floor === f)) ?? floors[0] ?? 0;
  const activeFloor =
    (floorChoice && floorChoice.buildingId === selectedBuildingId ? floorChoice.floor : undefined) ?? selectedRoom?.floor ?? firstFloorWithRooms;

  // ---- Map state
  const [siteId, setSiteId] = useState<CampusSiteId>(DEFAULT_SITE_ID);
  const site = findSite(siteId);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [tileError, setTileError] = useState(false);
  const onTileError = useCallback(() => setTileError(true), []);
  const onTileLoad = useCallback(() => setTileError(false), []);

  // ---- GPS walking navigation (client-only; the watch starts only on user action)
  const { status: geoStatus, position: geoPosition, start: startGps, stop: stopGpsWatch } = useGeolocation();
  const [navActive, setNavActive] = useState(false);
  const [route, setRoute] = useState<WalkingRoute | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeNonce, setRouteNonce] = useState(0);
  const positionRef = useRef<GeoPosition | null>(null);
  const firstFixDone = useRef(false);
  const mapRef = useRef<HTMLDivElement>(null);
  const hasFix = geoPosition !== null;

  // Fly to the selected building once per selection (also covers deep links).
  // While navigating, the route fit owns the viewport instead.
  const focusedBuilding = useRef<string | null>(null);
  useEffect(() => {
    if (navActive) return;
    if (!selectedPlaced) {
      if (!selectedBuildingId) focusedBuilding.current = null;
      return;
    }
    if (focusedBuilding.current === selectedPlaced.id) return;
    focusedBuilding.current = selectedPlaced.id;
    setFocus({ center: selectedPlaced.position, zoom: 17 });
  }, [selectedPlaced, selectedBuildingId, navActive]);

  // The route effect reads the latest fix from a ref, so a GPS tick never triggers a request.
  useEffect(() => {
    positionRef.current = geoPosition;
  }, [geoPosition]);

  // Centre on the first fix once, unless a building is already framing the map.
  useEffect(() => {
    if (geoStatus !== 'active' || !geoPosition || firstFixDone.current) return;
    firstFixDone.current = true;
    if (!selectedBuildingId) setFocus({ center: [geoPosition.lat, geoPosition.lng], zoom: 17 });
  }, [geoStatus, geoPosition, selectedBuildingId]);

  const targetId = selectedPlaced?.id ?? null;
  const targetLat = selectedPlaced?.position[0];
  const targetLng = selectedPlaced?.position[1];

  useEffect(() => {
    if (!navActive || !hasFix || !targetId || targetLat === undefined || targetLng === undefined) {
      setRoute(null);
      setRouteLoading(false);
      return;
    }
    const fix = positionRef.current;
    if (!fix) return;

    const controller = new AbortController();
    // Small debounce: also absorbs React StrictMode's development double-mount.
    const timer = window.setTimeout(() => {
      setRoute(null);
      setRouteLoading(true);
      fetchWalkingRoute([fix.lat, fix.lng], [targetLat, targetLng], controller.signal)
        .then((next) => {
          if (controller.signal.aborted) return;
          setRoute(next);
          setRouteLoading(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setRoute(directRoute([fix.lat, fix.lng], [targetLat, targetLng]));
          setRouteLoading(false);
        });
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [navActive, hasFix, targetId, targetLat, targetLng, routeNonce]);

  /** On stacked (mobile/tablet) layouts, bring the details panel into view after a selection. */
  const revealPanel = useCallback(() => {
    const el = panelRef.current;
    if (!el || window.matchMedia('(min-width: 1280px)').matches) return;
    requestAnimationFrame(() => {
      const top = el.getBoundingClientRect().top;
      if (top < 64 || top > window.innerHeight * 0.6) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const selectSite = useCallback((id: CampusSiteId) => {
    const s = findSite(id);
    setSiteId(id);
    setFocus({ center: s.center, zoom: s.zoom });
    // A route to another campus would be misleading: leave navigation on a site change.
    setNavActive(false);
    setRoute(null);
    setRouteLoading(false);
    firstFixDone.current = false;
  }, []);

  const selectBuilding = useCallback(
    (id: string) => {
      setParams({ building: id, room: null });
      revealPanel();
    },
    [setParams, revealPanel],
  );

  const selectRoom = useCallback(
    (id: string) => {
      const room = rooms.find((r) => r.id === id);
      if (room && selectedBuildingId) setFloorChoice({ buildingId: selectedBuildingId, floor: room.floor });
      setParams({ building: selectedBuildingId, room: id });
      revealPanel();
    },
    [rooms, selectedBuildingId, setParams, revealPanel],
  );

  const backToBuilding = useCallback(() => {
    if (selectedBuildingId) setFloorChoice({ buildingId: selectedBuildingId, floor: activeFloor });
    setParams({ room: null });
  }, [selectedBuildingId, activeFloor, setParams]);

  const resetView = useCallback(() => {
    setParams({ building: null, room: null });
    selectSite(DEFAULT_SITE_ID);
  }, [setParams, selectSite]);

  /** On stacked layouts, bring the map into view when navigation starts. */
  const revealMap = useCallback(() => {
    const el = mapRef.current;
    if (!el || window.matchMedia('(min-width: 1280px)').matches) return;
    requestAnimationFrame(() => {
      const top = el.getBoundingClientRect().top;
      if (top < 64 || top > window.innerHeight * 0.5) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const beginNavigation = useCallback(
    (target: MapBuilding) => {
      const placement = findPlacement(target.code);
      if (!placement) return;
      if (placement.campusId !== siteId) {
        setSiteId(placement.campusId);
        focusedBuilding.current = null;
      }
      setNavActive(true);
      if (geoStatus !== 'active' && geoStatus !== 'locating') startGps();
      setRouteNonce((n) => n + 1);
      revealMap();
    },
    [siteId, geoStatus, startGps, revealMap],
  );

  const startNavigation = useCallback(() => {
    if (selectedPlaced) beginNavigation(selectedPlaced);
  }, [selectedPlaced, beginNavigation]);

  /** Choosing a search result selects it and starts directions immediately. */
  const navigateToBuilding = useCallback(
    (id: string) => {
      setParams({ building: id, room: null });
      const target = placed.find((b) => b.id === id);
      if (target) beginNavigation(target);
      else revealPanel();
    },
    [setParams, placed, beginNavigation, revealPanel],
  );

  const stopNavigation = useCallback(() => {
    setNavActive(false);
    setRoute(null);
    setRouteLoading(false);
    firstFixDone.current = false;
    stopGpsWatch();
  }, [stopGpsWatch]);

  // ---- Panel content
  let panelTitle = t({ fr: 'Vue d’ensemble', en: 'Overview', ar: 'نظرة عامة' });
  let panelBody: ReactNode;
  if ((buildingParam || roomParam) && (buildings.isLoading || linkedRoom.isLoading)) {
    panelBody = (
      <div className="space-y-3">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-24" />
        <Skeleton className="h-40" />
      </div>
    );
  } else if (selectedBuilding && selectedRoomId) {
    panelTitle = t({ fr: 'Salle sélectionnée', en: 'Selected room', ar: 'القاعة المحددة' });
    panelBody = (
      <RoomPanel
        roomId={selectedRoomId}
        slot={slotWindow ? slot : null}
        slotAvailable={selectedRoom?.isAvailable ?? undefined}
        onBack={backToBuilding}
        backLabel={`${shortBuildingName(selectedBuilding.name)} · ${floorLabel(activeFloor)}`}
        context={
          rooms.length > 0 && (
            <FloorSchematic
              floor={activeFloor}
              rooms={rooms.filter((r) => r.floor === activeFloor)}
              selectedRoomId={selectedRoomId}
              onSelectRoom={selectRoom}
              compact
            />
          )
        }
      />
    );
  } else if (selectedBuilding) {
    panelTitle = t({ fr: 'Bâtiment sélectionné', en: 'Selected building', ar: 'المبنى المحدد' });
    panelBody = (
      <BuildingPanel
        building={selectedBuilding}
        rooms={rooms}
        roomsLoading={roomsLoading}
        roomsError={buildingRooms.error}
        onRetry={() => buildingRooms.refetch()}
        floors={floors}
        floor={activeFloor}
        onFloorChange={(f) => setFloorChoice({ buildingId: selectedBuilding.id, floor: f })}
        selectedRoomId={null}
        onSelectRoom={selectRoom}
        onBack={resetView}
        slotValid={!!slotWindow}
        onNavigate={selectedPlaced ? startNavigation : undefined}
        navigating={routeLoading}
      />
    );
  } else {
    panelBody = (
      <CampusOverview
        site={site}
        buildings={buildings.data ?? []}
        placed={placed}
        unplaced={unplaced}
        loading={buildings.isLoading}
        error={buildings.error}
        onRetry={() => buildings.refetch()}
        onSelect={selectBuilding}
      />
    );
  }

  return (
    <>
      <PageHeader
        title={m.nav.campusMap}
        description={`${UNIVERSITY_NAME} · ${t({ fr: 'Trouvez un bâtiment, explorez ses salles.', en: 'Find a building, explore its rooms.', ar: 'اعثر على مبنى واستكشف قاعاته.' })}`}
        actions={
          <>
            <ButtonLink href="/rooms" icon={<DoorOpen className="size-4" />}>
              {m.nav.rooms}
            </ButtonLink>
            <Button icon={<Crosshair className="size-4" />} onClick={resetView}>
              {t({ fr: 'Vue d’ensemble', en: 'Overview', ar: 'نظرة عامة' })}
            </Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 rounded-lg border border-line bg-surface px-4 py-3 shadow-xs sm:flex sm:flex-wrap sm:items-end">
        <Field label={t({ fr: 'Site', en: 'Campus site', ar: 'الموقع' })} className="col-span-2 sm:w-56">
          {(p) => (
            <Select {...p} value={siteId} onChange={(e) => selectSite(e.target.value as CampusSiteId)}>
              {CAMPUS_SITES.map((s) => (
                <option key={s.id} value={s.id}>
                  {t(s.name)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t({ fr: 'Date', en: 'Date', ar: 'التاريخ' })} className="col-span-2 sm:w-40">
          {(p) => <Input {...p} type="date" value={slot.date} onChange={(e) => setSlot((s) => ({ ...s, date: e.target.value }))} />}
        </Field>
        <Field label={t({ fr: 'Début', en: 'Start', ar: 'البداية' })} className="sm:w-28">
          {(p) => (
            <Input
              {...p}
              type="time"
              step={600}
              value={slot.start}
              onChange={(e) => {
                const start = e.target.value;
                const s = new Date(`${slot.date}T${start}`);
                const end = addMinutes(s, 90);
                setSlot((prev) => ({
                  ...prev,
                  start,
                  end: !Number.isNaN(s.getTime()) && isSameDay(s, end) ? format(end, 'HH:mm') : prev.end,
                }));
              }}
            />
          )}
        </Field>
        <Field label={t({ fr: 'Fin', en: 'End', ar: 'النهاية' })} className="sm:w-28">
          {(p) => <Input {...p} type="time" step={600} value={slot.end} onChange={(e) => setSlot((s) => ({ ...s, end: e.target.value }))} />}
        </Field>
        <p className="col-span-2 text-xs text-muted sm:ms-auto sm:pb-2">
          {slotWindow ? (
            t({
              fr: 'Disponibilité des salles calculée sur ce créneau.',
              en: 'Room availability is calculated for this slot.',
              ar: 'يُحسب توفر القاعات على هذه الفترة.',
            })
          ) : (
            <span className="text-danger-600">
              {t({
                fr: 'Créneau invalide : la fin doit suivre le début.',
                en: 'Invalid slot: the end must be after the start.',
                ar: 'فترة غير صالحة: يجب أن تكون النهاية بعد البداية.',
              })}
            </span>
          )}
        </p>
      </div>

      <MapNavigationBar
        geoStatus={geoStatus}
        position={geoPosition}
        navActive={navActive}
        destinations={destinationOptions}
        selectedDestinationId={selectedBuildingId}
        canRoute={!!selectedPlaced}
        route={route}
        routeLoading={routeLoading}
        onStartGps={startGps}
        onStopGps={stopNavigation}
        onNavigate={startNavigation}
        onRefresh={() => setRouteNonce((n) => n + 1)}
        onSelectDestination={navigateToBuilding}
        mapsUrl={
          selectedPlaced
            ? googleMapsWalkingUrl(geoPosition ? [geoPosition.lat, geoPosition.lng] : null, selectedPlaced.position)
            : null
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div
          ref={mapRef}
          role="region"
          aria-label={t({ fr: 'Carte interactive du campus', en: 'Interactive campus map', ar: 'خريطة تفاعلية للحرم الجامعي' })}
          className="relative isolate h-[58vh] min-h-[340px] overflow-hidden rounded-lg border border-line bg-subtle shadow-xs xl:sticky xl:top-20 xl:h-[calc(100dvh-7.5rem)] xl:self-start"
        >
          <CampusMapView
            initialCenter={site.center}
            initialZoom={site.zoom}
            buildings={placed}
            selectedBuildingId={selectedBuildingId}
            onSelectBuilding={selectBuilding}
            onSelectSite={selectSite}
            activeSiteId={siteId}
            showLandmarks={showLandmarks}
            focus={focus}
            userLocation={geoPosition ? { position: [geoPosition.lat, geoPosition.lng], accuracy: geoPosition.accuracy } : null}
            route={route}
            routeDestination={selectedPlaced ? { position: selectedPlaced.position, name: selectedPlaced.name } : null}
            onTileError={onTileError}
            onTileLoad={onTileLoad}
          />
          <MapLegend showLandmarks={showLandmarks} onToggleLandmarks={setShowLandmarks} />
          {tileError && (
            <div className="absolute left-3 top-3 z-[1000] flex w-[calc(100%-1.5rem)] max-w-sm items-start gap-2 rounded-lg border border-warning-600/25 bg-warning-50 px-3 py-2 text-xs text-warning-700 shadow-md sm:left-14">
              <WifiOff className="mt-px size-3.5 shrink-0" aria-hidden />
              {t({ fr: 'Fond de carte indisponible. La liste reste utilisable.', en: 'Base map unavailable. The list still works.', ar: 'الخريطة غير متاحة. القائمة تعمل.' })}
            </div>
          )}
          {buildings.error && (
            <div className="absolute inset-x-3 bottom-8 z-[1000] rounded-lg border border-danger-600/25 bg-danger-50 px-3 py-2 text-xs text-danger-700 shadow-md">
              {t({ fr: 'Bâtiments non chargés : carte seule affichée.', en: 'Buildings not loaded: map only.', ar: 'تعذّر تحميل المباني: الخريطة فقط.' })}
            </div>
          )}
        </div>

        <div ref={panelRef} className="min-w-0 scroll-mt-20">
          <Panel title={panelTitle}>{panelBody}</Panel>
        </div>
      </div>
    </>
  );
}

export default function CampusPage() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <CampusExplorer />
    </Suspense>
  );
}
