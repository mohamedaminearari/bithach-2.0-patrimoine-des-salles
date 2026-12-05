'use client';

/**
 * Browser geolocation watch, user-initiated only.
 *
 * Nothing touches `navigator` during render, so the page stays prerender-safe. The watch is cleared
 * on unmount and on hard errors (a denied permission would otherwise call the error callback in a
 * loop). `start()` can be called again to retry after a denial or timeout.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export type GeoStatus =
  | 'idle'
  | 'locating'
  | 'active'
  | 'denied'
  | 'unavailable'
  | 'timeout'
  | 'insecure'
  | 'unsupported';

export interface GeoPosition {
  lat: number;
  lng: number;
  /** Accuracy radius in metres, as reported by the browser. */
  accuracy: number;
  /** `GeolocationPosition.timestamp` (ms since epoch). */
  at: number;
}

export interface UseGeolocationResult {
  status: GeoStatus;
  position: GeoPosition | null;
  start: () => void;
  stop: () => void;
}

const WATCH_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 5_000,
  timeout: 15_000,
};

export function useGeolocation(): UseGeolocationResult {
  const [status, setStatus] = useState<GeoStatus>('idle');
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const watchId = useRef<number | null>(null);
  const mounted = useRef(true);

  const clearWatch = useCallback(() => {
    if (watchId.current === null) return;
    navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    };
  }, []);

  const start = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unsupported');
      return;
    }
    if (!window.isSecureContext) {
      setStatus('insecure');
      return;
    }
    if (watchId.current !== null) return; // already watching

    setStatus('locating');
    watchId.current = navigator.geolocation.watchPosition(
      (next) => {
        if (!mounted.current) return;
        setPosition({
          lat: next.coords.latitude,
          lng: next.coords.longitude,
          accuracy: next.coords.accuracy,
          at: next.timestamp,
        });
        setStatus('active');
      },
      (error) => {
        if (!mounted.current) return;
        clearWatch();
        setPosition(null);
        setStatus(error.code === 1 ? 'denied' : error.code === 2 ? 'unavailable' : 'timeout');
      },
      WATCH_OPTIONS,
    );
  }, [clearWatch]);

  const stop = useCallback(() => {
    clearWatch();
    setPosition(null);
    setStatus('idle');
  }, [clearWatch]);

  return { status, position, start, stop };
}
