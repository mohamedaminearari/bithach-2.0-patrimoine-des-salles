/**
 * Simulated R2 → R13 → N1 integration workflow (CDC V2.0, W4).
 *
 *   1. R2 picks a room of the department for the semester (AP-01 GET /external/rooms, AP-02 check),
 *   2. R2 already holds some of its slots (two sessions) — to produce conflicts,
 *   3. R2 submits a weekly class series for the semester (POST /external/booking-series): free
 *      occurrences are booked, holidays and vacations are skipped (RG-04), conflicting ones come back
 *      with alternatives (partial success),
 *   4. N1 polls its work queue (GET /external/booking-series?hasUnresolved=true),
 *      reads each series' conflicts (GET …/conflicts) and resolves them (POST …/occurrences/:index/resolve),
 *   5. the final state of the series is printed; occurrences waiting for a human arbitration are listed.
 *
 * Usage: npm run demo:series   (API_URL, R2_API_KEY, R6_API_KEY, N1_API_KEY may be overridden)
 * Every run uses a new series reference and a room that is free on every week, so it can be re-run.
 */
export {}; // module scope (keeps these names separate from the other simulation scripts)

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '') + '/api/v1';
const KEYS = {
  R2: process.env.R2_API_KEY ?? 'r13_R2demo01_kD8f3Lq9ZtX2mW7pV4sN',
  R6: process.env.R6_API_KEY ?? 'r13_R6demo01_hY5cJ1rB8nQ6vT3eG0aU',
  N1: process.env.N1_API_KEY ?? 'r13_N1demo01_pW4xK9mR2tB7vL5nQ8jZ',
};
type Client = keyof typeof KEYS;

const DEPARTMENT = process.env.DEPARTMENT ?? 'INFO';
const DAY = 86_400_000;

interface ApiError {
  code: string;
  message: string;
  details?: { alternatives?: Alternative[] };
}
interface Room {
  id: string;
  code: string;
  type?: string;
  mode?: string;
  equipment?: string[];
  capacity: number;
  buildingName: string;
}
interface Alternative {
  kind: 'other_room' | 'other_time';
  room: Room;
  startsAt: string;
  endsAt: string;
  reason: string;
}
interface Occurrence {
  index: number;
  localDate: string;
  startsAt: string;
  status: string;
  booking: { id: string; status: string; startsAt: string; room: Room; arbitrationId: string | null } | null;
  lastError: ApiError | null;
  resolution: { clientCode: string | null; relocated: boolean; rescheduled: boolean } | null;
}
interface Series {
  id: string;
  seriesRef: string;
  summary: Record<string, number>;
  skipped: { localDate: string; reason: string; label?: string }[];
  occurrences: Occurrence[];
}

async function call<T>(client: Client, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'X-API-Key': KEYS[client], 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as { data?: T; meta?: { total: number }; error?: ApiError };
  console.log(`   ${client}  ${method} ${path} → ${res.status}${json.error ? ` ${json.error.code}` : ''}`);
  return { status: res.status, data: json.data as T, error: json.error, meta: json.meta };
}

interface Semester { code: string; label: string; startsOn: string; endsOn: string }

/** Latest semester (not over) whose assignment is published for the department. */
async function pickSemester(): Promise<Semester> {
  const semesters = (await call<Semester[]>('R2', 'GET', '/university/semesters')).data ?? [];
  const soon = new Date(Date.now() + 21 * DAY).toISOString().slice(0, 10);
  for (const s of semesters.filter((x) => x.endsOn > soon).reverse()) {
    const r = await call<{ planStatus: string | null; rooms: Room[] }>('R2', 'GET', `/external/rooms?departmentCode=${DEPARTMENT}&semesterCode=${s.code}`);
    if (r.data?.planStatus === 'published' && r.data.rooms.length) return s;
  }
  throw new Error(`Aucun semestre avec une attribution publiée pour ${DEPARTMENT}.`);
}

/** First Monday at least 3 days ahead (and in the semester), 08:40 UTC (09:40 in Africa/Algiers, slot 2 of the grid). */
function firstSlot(semesterStart: string) {
  const d = new Date(Math.max(Date.now() + 3 * DAY, Date.parse(`${semesterStart}T12:00:00Z`)));
  d.setUTCHours(8, 40, 0, 0);
  while (d.getUTCDay() !== 1) d.setTime(d.getTime() + DAY);
  return d;
}
let first = new Date();
let WEEKS = 0;
const weekSlot = (k: number) => {
  const s = new Date(first.getTime() + (k - 1) * 7 * DAY);
  return { startsAt: s.toISOString(), endsAt: new Date(s.getTime() + 90 * 60_000).toISOString() };
};
const date = (k: number) => weekSlot(k).startsAt.slice(0, 10);

function printOccurrences(series: Series) {
  console.table(
    series.occurrences.map((o) => ({
      '#': o.index,
      date: o.localDate,
      statut: o.status,
      salle: o.booking?.room.code ?? '—',
      début: o.booking ? o.booking.startsAt.slice(11, 16) + 'Z' : '—',
      motif: o.lastError?.code ?? (o.resolution ? `résolue par ${o.resolution.clientCode}` : ''),
    })),
  );
}

async function main() {
  const semester = await pickSemester();
  first = firstSlot(semester.startsOn);
  WEEKS = Math.floor((Date.parse(`${semester.endsOn}T12:00:00Z`) - first.getTime()) / (7 * DAY)) + 1;
  const runId = Date.now().toString(36).toUpperCase();
  const seriesRef = `${semester.code}-ANA2-TD-${runId}`;
  console.log(`R2 → R13 → N1 (${API_URL}) — série ${seriesRef}, ${WEEKS} lundis à partir du ${date(1)} (${semester.label})\n`);

  // 1. R2 picks a room of the department that is free every week of the semester.
  console.log(`1) R2 choisit une salle de TD du département ${DEPARTMENT} (vidéoprojecteur) libre toutes les semaines`);
  const accessible = await call<{ rooms: Room[] }>('R2', 'GET', `/external/rooms?departmentCode=${DEPARTMENT}&semesterCode=${semester.code}`);
  const candidates = accessible.data.rooms.filter((r) => r.mode === 'department' && r.type === 'tutorial_room' && r.capacity >= 30 && r.equipment?.includes('projector'));
  const check = await call<{ results: { roomId: string; available: boolean; status: string }[] }>('R2', 'POST', '/availability/check', {
    roomIds: candidates.map((r) => r.id),
    slots: Array.from({ length: WEEKS }, (_, i) => weekSlot(i + 1)),
  });
  // Closed days (holidays, vacations) are skipped by the series: only « booked » / « maintenance » disqualify a room.
  const room = candidates.find((r) => check.data.results.filter((x) => x.roomId === r.id).every((x) => x.available || ['holiday', 'vacation'].includes(x.status)));
  if (!room) throw new Error('Aucune salle libre sur tout le semestre — relancez après `npm run db:reset`.');
  console.log(`   → ${room.code} (${room.capacity} places, ${room.buildingName})\n`);

  // 2. Existing occupation that the series will run into.
  console.log('2) Occupation existante (pour provoquer des conflits)');
  for (const k of [2, Math.min(5, WEEKS)]) {
    await call('R2', 'POST', '/external/bookings', {
      roomId: room.id, title: `TD déjà planifié (semaine ${k})`, bookingType: 'class', sessionKind: 'td', headcount: 30,
      departmentCode: DEPARTMENT, ...weekSlot(k), externalRef: `DEMO-EXISTING-${runId}-W${k}`,
    });
  }
  console.log();

  // 3. R2 submits the semester series.
  const definition = {
    seriesRef,
    departmentCode: DEPARTMENT,
    semesterCode: semester.code,
    sessionKind: 'td',
    course: { code: 'ANA2', label: 'Analyse 2', group: 'L1 Info G2' },
    roomId: room.id,
    title: 'TD Analyse 2 — L1 Informatique G2',
    reason: `Emploi du temps ${semester.code} (import R2)`,
    bookingType: 'class',
    headcount: 30,
    requiredEquipment: ['projector'],
    firstStartsAt: weekSlot(1).startsAt,
    firstEndsAt: weekSlot(1).endsAt,
    until: semester.endsOn,
    excludeDates: WEEKS >= 3 ? [date(3)] : [],
  };
  console.log(`3) R2 soumet la série (semaine 3 exclue par R2 ; fériés et vacances sautés par R13)`);
  const created = await call<Series>('R2', 'POST', '/external/booking-series', definition);
  if (created.status !== 201) throw new Error(created.error?.message);
  console.log('   résumé :', created.data.summary);
  console.table(created.data.skipped.map((x) => ({ date: x.localDate, motif: x.reason, libellé: x.label ?? '' })));
  printOccurrences(created.data);

  // Replay: same definition, same series, nothing booked twice.
  const replay = await call<Series & { replayed: boolean }>('R2', 'POST', '/external/booking-series', definition);
  console.log(`   rejeu idempotent : replayed=${replay.data.replayed}, même série=${replay.data.id === created.data.id}\n`);

  // 4. N1 resolves every remaining conflict.
  console.log('4) N1 traite sa file de travail');
  const queue = await call<{ id: string; seriesRef: string }[]>('N1', 'GET', '/external/booking-series?hasUnresolved=true&pageSize=100');
  const mine = queue.data.find((s) => s.id === created.data.id);
  console.log(`   ${queue.meta?.total ?? queue.data.length} série(s) à traiter, dont ${mine ? 'celle-ci' : 'pas celle-ci'}`);
  const conflicts = await call<{ conflicts: (Occurrence & { alternatives: Alternative[] })[] }>(
    'N1', 'GET', `/external/booking-series/${created.data.id}/conflicts?limit=5`,
  );
  for (const c of conflicts.data.conflicts) {
    // Prefer another room on the same slot (keeps the weekly time), else another slot.
    const choice = c.alternatives.find((a) => a.kind === 'other_room') ?? c.alternatives[0];
    if (!choice) {
      console.log(`   #${c.index} ${c.localDate} : aucune alternative — reste à résoudre`);
      continue;
    }
    console.log(`   #${c.index} ${c.localDate} (${c.lastError?.code}) → ${choice.room.code} ${choice.startsAt.slice(11, 16)}Z (${choice.reason})`);
    await call('N1', 'POST', `/external/booking-series/${created.data.id}/occurrences/${c.index}/resolve`, {
      roomId: choice.room.id,
      ...(choice.kind === 'other_time' ? { startsAt: choice.startsAt, endsAt: choice.endsAt } : {}),
      note: 'Résolution automatique N1',
    });
  }
  console.log();

  // 5. Final state.
  console.log('5) État final de la série');
  const final = await call<Series>('R2', 'GET', `/external/booking-series/${created.data.id}`);
  console.log('   résumé :', final.data.summary);
  printOccurrences(final.data);
  for (const o of final.data.occurrences.filter((x) => x.status === 'pending_arbitration')) {
    console.log(
      `   #${o.index} attend un arbitrage humain (doyen / rectorat) : arbitrage ${o.booking?.arbitrationId} — ` +
        'page « Arbitrages » ou POST /bookings/:id/arbitrate. Si la réunion est maintenue, l’occurrence redevient ' +
        '« unresolved » et réapparaît dans la file de N1.',
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
