/**
 * Walking-route helpers for the Campus map.
 *
 * Routes come from the public FOSSGIS/OSRM foot router (OpenStreetMap data). It is a shared
 * community server: no API key, no SLA, one request at a time — call it only when the student
 * explicitly asks for a route, never on every GPS update. The base URL lives in one constant so a
 * self-hosted instance can be swapped in later.
 *
 * The student's coordinates are sent only with that explicit request. Every failure (offline,
 * timeout, HTTP error, `NoRoute`, malformed geometry) degrades to a straight dashed line.
 */
import type { LatLng } from './campus-data';

export const FOOT_ROUTER_URL = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot';

/** The router is a best-effort public service; give up quickly and fall back. */
export const ROUTE_TIMEOUT_MS = 8_000;

/** Average walking speed used when the router does not return a duration (≈ 4.5 km/h). */
export const WALKING_SPEED_MPS = 1.25;

export type RouteSource = 'foot' | 'direct';

export interface WalkingRoute {
  /** `[latitude, longitude]` pairs, ready for Leaflet. */
  points: LatLng[];
  /** Metres. */
  distance: number;
  /** Seconds. */
  duration: number;
  source: RouteSource;
}

interface OsrmResponse {
  code?: string;
  routes?: {
    distance?: number;
    duration?: number;
    geometry?: { type?: string; coordinates?: unknown };
  }[];
}

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const earthRadius = 6_371_000;
  const dLat = toRadians(b[0] - a[0]);
  const dLng = toRadians(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a[0])) * Math.cos(toRadians(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function estimateWalkingSeconds(metres: number): number {
  return metres / WALKING_SPEED_MPS;
}

/** Straight-line fallback, drawn dashed so it is never mistaken for a footpath. */
export function directRoute(from: LatLng, to: LatLng): WalkingRoute {
  const distance = haversineMeters(from, to);
  return { points: [from, to], distance, duration: estimateWalkingSeconds(distance), source: 'direct' };
}

function pathLength(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += haversineMeters(points[i - 1], points[i]);
  return total;
}

/** Converts OSRM GeoJSON (`[lon, lat]`) to Leaflet pairs, dropping malformed/duplicate points. */
function parseRoute(data: OsrmResponse): WalkingRoute | null {
  const route = data.routes?.[0];
  if (data.code !== 'Ok' || !route) return null;
  const geometry = route.geometry;
  if (geometry?.type !== 'LineString') return null;
  const coordinates: unknown[] = Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
  if (coordinates.length < 2) return null;

  const points: LatLng[] = [];
  for (const pair of coordinates) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const [lng, lat] = pair;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
    const previous = points[points.length - 1];
    if (previous && previous[0] === lat && previous[1] === lng) continue;
    points.push([lat, lng]);
  }
  if (points.length < 2) return null;

  const reportedDistance = Number(route.distance);
  const reportedDuration = Number(route.duration);
  const distance = Number.isFinite(reportedDistance) && reportedDistance > 0 ? reportedDistance : pathLength(points);
  const duration =
    Number.isFinite(reportedDuration) && reportedDuration > 0 ? reportedDuration : estimateWalkingSeconds(distance);

  return { points, distance, duration, source: 'foot' };
}

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

/**
 * Fetches a real walking route, or the direct fallback when the service cannot be used.
 *
 * Rejects only when the **caller** aborts (destination change / unmount), so an aborted request can
 * never paint a fallback line for the wrong destination.
 */
export async function fetchWalkingRoute(from: LatLng, to: LatLng, signal?: AbortSignal): Promise<WalkingRoute> {
  if (signal?.aborted) throw abortError();

  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), ROUTE_TIMEOUT_MS);

  const url =
    `${FOOT_ROUTER_URL}/${from[1].toFixed(6)},${from[0].toFixed(6)};${to[1].toFixed(6)},${to[0].toFixed(6)}` +
    '?overview=full&geometries=geojson&steps=false&alternatives=false&annotations=false';

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return directRoute(from, to);
    const data = (await response.json()) as OsrmResponse;
    return parseRoute(data) ?? directRoute(from, to);
  } catch (error) {
    if (signal?.aborted) throw error;
    // Network error, CORS, timeout or invalid JSON: the dashed line keeps the map useful.
    return directRoute(from, to);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

/** `430 m` / `1,2 km`, formatted for the active locale. */
export function formatDistance(metres: number, locale: string): string {
  const kilometres = metres >= 1000;
  const value = kilometres ? metres / 1000 : metres;
  const formatted = new Intl.NumberFormat(locale, {
    maximumFractionDigits: kilometres ? 1 : 0,
    minimumFractionDigits: 0,
  }).format(value);
  return kilometres ? `${formatted} km` : `${formatted} m`;
}

/** `≈ 8 min` / `≈ 1 h 05`. */
export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `≈ ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `≈ ${hours} h ${String(rest).padStart(2, '0')}` : `≈ ${hours} h`;
}

/** Google Maps walking directions; the origin is omitted when no GPS fix exists. */
export function googleMapsWalkingUrl(from: LatLng | null, to: LatLng): string {
  const destination = `${to[0].toFixed(6)},${to[1].toFixed(6)}`;
  const origin = from ? `&origin=${from[0].toFixed(6)},${from[1].toFixed(6)}` : '';
  return `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${destination}${origin}`;
}
