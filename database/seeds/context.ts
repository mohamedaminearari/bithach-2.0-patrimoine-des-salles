import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Client } from 'pg';

/** Identifiers produced by earlier seed steps and consumed by later ones. */
export interface SeedContext {
  tz: string;
  /** Demo faculty (FSEI) — the kit details one faculty out of the eight. */
  facultyId: string;
  faculties: Record<string, string>; // code -> id
  departments: Record<string, string>; // code -> id
  buildings: Record<string, string>; // code -> id
  users: Record<string, string>; // key -> id
  rooms: Record<string, SeedRoom>; // code -> room
  /** Periods during which a room must not receive new demo bookings (maintenance). */
  roomUnavailable: Record<string, { from: Date; to: Date; ticketId: string | null }[]>;
  rng: () => number;
  /** Kit check: R2 sessions in the past with / without an opened call. */
  r2Stats?: { pastSessions: number; withCall: number; withoutCall: number };
}

export interface SeedRoom {
  id: string;
  code: string;
  type: string;
  capacity: number;
  maxCapacity: number;
  buildingCode: string;
  departmentCode: string | null;
  equipment: string[];
  status: 'available' | 'maintenance' | 'inactive';
  examCapacity: number;
}

export type SeedFn = (client: Client, ctx: SeedContext) => Promise<void>;

/** Hackathon kit files (`database/kit`). */
export const KIT_DIR = path.resolve(__dirname, '../kit');
export const readKit = <T>(file: string): T => JSON.parse(readFileSync(path.join(KIT_DIR, file), 'utf8')) as T;
export const readKitText = (file: string): string => readFileSync(path.join(KIT_DIR, file), 'utf8');

export interface KitReferentiel {
  university: string;
  faculties: { code: string; name: string }[];
  departments: { code: string; faculty: string; name: string }[];
  buildings: {
    code: string;
    faculty: string | null;
    name: string;
    address: string;
    floors: number;
    constructionYear?: number;
    grossAreaM2?: number;
    description?: string;
    openingHours?: { weekday: number; open: string; close: string }[];
  }[];
  rooms: {
    code: string;
    name: string;
    building: string;
    type: string;
    floor: number;
    capacity: number;
    maxCapacity: number;
    examCapacity?: number;
    homeDepartment: string | null;
    responsible?: string;
    equipment: string[];
    areaM2?: number;
    description?: string;
  }[];
  timetableGrids: { normal: [string, string][]; ramadan: [string, string][] };
}

/** Deterministic PRNG (mulberry32) so that every seed run produces the same dataset. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(rng: () => number, items: readonly T[]): T => items[Math.floor(rng() * items.length)];

/** Offset (ms) of a timezone at a given instant. */
function tzOffsetMs(instant: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - instant;
}

/** Local wall-clock time in `tz` → UTC Date. */
export function zoned(tz: string, y: number, m: number, d: number, hh = 0, mm = 0): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  return new Date(guess - tzOffsetMs(guess, tz));
}

/** Calendar date (y, m, d) of an instant in `tz`, plus its weekday (0 = Sunday). */
export function localDate(tz: string, instant: Date): { y: number; m: number; d: number; dow: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { y: Number(get('year')), m: Number(get('month')), d: Number(get('day')), dow: dowMap[get('weekday')] };
}

/** Adds whole days to a local calendar date. */
export function addDays(date: { y: number; m: number; d: number }, days: number) {
  const t = new Date(Date.UTC(date.y, date.m - 1, date.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), dow: t.getUTCDay() };
}

/** Standard 1h30 teaching slots used by the faculty. */
export const TEACHING_SLOTS: [number, number, number, number][] = [
  [8, 0, 9, 30],
  [9, 40, 11, 10],
  [11, 20, 12, 50],
  [13, 0, 14, 30],
  [14, 40, 16, 10],
  [16, 20, 17, 50],
];

export const DEMO_PASSWORD = 'Demo-2026!';
