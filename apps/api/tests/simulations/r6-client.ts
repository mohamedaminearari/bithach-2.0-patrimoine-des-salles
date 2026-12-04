/**
 * Simulated R6 (scientific events) client — CDC V2.0, AP-01..AP-03 for the « events » channel.
 *
 *   1. AP-01: the central rooms of the rectorate;
 *   2. AP-02: availability of those rooms on the requested slot, with the reason when closed;
 *   3. AP-03: a conference request (RG-09: validated by the rectorate, the room manager of central
 *      rooms) — idempotent with Idempotency-Key, then cancelled and the cancellation replayed;
 *   4. a thesis defense in a faculty room: R6 is not limited to the department's rooms (only R2 is,
 *      RG-02) but the request still waits for the room manager.
 *
 * Usage: npm run demo:r6   (API_URL and R6_API_KEY may be overridden)
 */
export {}; // module scope (keeps these names separate from the other simulation scripts)

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '') + '/api/v1';
const API_KEY = process.env.R6_API_KEY ?? 'r13_R6demo01_hY5cJ1rB8nQ6vT3eG0aU';
const DAY = 86_400_000;

interface ApiResponse<T> {
  status: number;
  data?: T;
  error?: { code: string; message: string; details?: Record<string, unknown> };
}

async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResponse<T>> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'X-API-Key': API_KEY, 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as { data?: T; error?: ApiResponse<T>['error'] };
  return { status: res.status, data: json.data, error: json.error };
}

interface Room { id: string; code: string; name: string; type: string; capacity: number; buildingCode: string; equipment: string[] }

/** A Sunday–Thursday date at least `minDays` ahead, at HH:MM local time (Africa/Algiers, UTC+1). */
function openDaySlot(minDays: number, hhmm: string, minutes: number) {
  const d = new Date(Date.now() + minDays * DAY);
  while (d.getUTCDay() > 4) d.setTime(d.getTime() + DAY);
  const [h, m] = hhmm.split(':').map(Number);
  d.setUTCHours(h - 1, m, 0, 0);
  return { startsAt: d.toISOString(), endsAt: new Date(d.getTime() + minutes * 60_000).toISOString() };
}

async function main() {
  console.log(`R6 → R13 (${API_URL})\n`);

  // 1. AP-01 — central rooms of the rectorate
  const central = await call<{ rooms: Room[] }>('GET', '/external/rooms?central=true');
  if (!central.data) throw new Error(`${central.status} ${central.error?.code} ${central.error?.message}`);
  console.log(`1) GET /external/rooms?central=true → ${central.data.rooms.length} salle(s) centrale(s)`);
  console.table(central.data.rooms.map((r) => ({ salle: r.code, nom: r.name, places: r.capacity, équipements: r.equipment.join(', ') })));

  // 2. AP-02 — availability on the conference slot
  const conf = openDaySlot(10, '09:00', 180);
  const check = await call<{ results: { roomCode: string; status: string; rule: string | null; message: string | null }[] }>('POST', '/availability/check', {
    roomIds: central.data.rooms.map((r) => r.id),
    slots: [conf],
  });
  console.log(`2) POST /availability/check (${conf.startsAt})`);
  console.table(check.data?.results.map((r) => ({ salle: r.roomCode, statut: r.status, règle: r.rule ?? '—', message: r.message ?? '' })));
  const free = central.data.rooms.find((r) => check.data?.results.some((x) => x.roomCode === r.code && x.status === 'free'));
  if (!free) {
    console.log('Aucune salle centrale libre sur ce créneau.');
    return;
  }

  // 3. AP-03 — conference request, idempotent, then cancelled
  const key = `R6-DEMO-COLLOQUE-${conf.startsAt.slice(0, 10)}`;
  const request = {
    roomId: free.id,
    title: 'Colloque « Intelligence artificielle et société »',
    reason: 'Événement scientifique R6',
    bookingType: 'event',
    headcount: Math.min(150, free.capacity),
    ...conf,
  };
  const created = await call<{ outcome: string; booking: { id: string; status: string } }>('POST', '/external/bookings', request, { 'Idempotency-Key': key });
  console.log(`3) Demande de colloque en ${free.code} → ${created.status} ${created.data?.outcome ?? created.error?.code} (validation par le rectorat, RG-09)`);
  const again = await call<{ booking: { id: string }; warnings: string[] }>('POST', '/external/bookings', request, { 'Idempotency-Key': key });
  console.log(`   Rejeu → ${again.status} ${again.data?.warnings.join(', ')} (même id : ${again.data?.booking.id === created.data?.booking.id})`);
  const cancel = await call<{ replayed: boolean; booking: { status: string } }>('POST', `/external/bookings/${key}/cancel`, { reason: 'Colloque reporté' });
  const cancelAgain = await call<{ replayed: boolean }>('POST', `/external/bookings/${key}/cancel`, {});
  console.log(`   Annulation → ${cancel.status} ${cancel.data?.booking.status}, rejeu → ${cancelAgain.status} (replayed=${cancelAgain.data?.replayed})`);

  // 4. Thesis defense in a faculty meeting room
  const faculty = await call<{ rooms: Room[] }>('GET', '/external/rooms?departmentCode=INFO');
  const meetingRoom = faculty.data?.rooms.find((r) => r.type === 'meeting_room');
  if (meetingRoom) {
    const defense = openDaySlot(12, '14:00', 120);
    const res = await call<{ outcome: string }>('POST', '/external/bookings', {
      roomId: meetingRoom.id,
      title: 'Soutenance de master — Réseaux de capteurs',
      bookingType: 'defense',
      headcount: Math.min(20, meetingRoom.capacity),
      externalRef: `R6-DEMO-SOUTENANCE-${defense.startsAt.slice(0, 10)}`,
      ...defense,
    });
    console.log(`4) Soutenance en ${meetingRoom.code} → ${res.status} ${res.data?.outcome ?? `${res.error?.code} ${res.error?.message}`}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
