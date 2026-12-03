/**
 * Simulated R2 (university timetable) client.
 *
 * Demonstrates how an external module consumes the R13 availability API:
 *   1. list free rooms for a slot (capacity + equipment),
 *   2. batch-check several rooms × slots,
 *   3. create a booking idempotently (externalRef) — same business rules as the web UI,
 *   4. replay the request to show idempotency,
 *   5. try to double-book to show conflict handling with alternatives.
 *
 * Usage: npm run demo:r2   (API_URL and R2_API_KEY may be overridden)
 */
const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '') + '/api/v1';
const API_KEY = process.env.R2_API_KEY ?? 'r13_R2demo01_kD8f3Lq9ZtX2mW7pV4sN';

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'X-API-Key': API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as T };
}

/** Next Sunday (teaching day) at the given UTC hour. */
function nextSundaySlot(hourUtc: number, minutes = 90) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7 || 7));
  d.setUTCHours(hourUtc, 0, 0, 0);
  return { startsAt: d.toISOString(), endsAt: new Date(d.getTime() + minutes * 60_000).toISOString() };
}

interface Room {
  id: string;
  code: string;
  capacity: number;
  buildingName: string;
  equipment: string[];
}

async function main() {
  console.log(`R2 → R13 availability API (${API_URL})\n`);
  const slot = nextSundaySlot(8);
  const later = nextSundaySlot(13);

  // 1. Free rooms for a CM of 40 students with a projector
  const qs = new URLSearchParams({ ...slot, minCapacity: '40', equipment: 'projector', limit: '5' });
  const free = await call<{ data: { count: number; rooms: Room[] } }>('GET', `/availability?${qs}`);
  console.log(`1) GET /availability → ${free.status} — ${free.body.data.count} salle(s) libre(s) le ${slot.startsAt}`);
  console.table(free.body.data.rooms.map((r) => ({ code: r.code, places: r.capacity, bâtiment: r.buildingName, équipements: r.equipment.join(', ') })));
  if (!free.body.data.rooms.length) return;

  // 2. Batch check
  const roomIds = free.body.data.rooms.slice(0, 3).map((r) => r.id);
  const check = await call<{ data: { results: { roomCode: string; startsAt: string; available: boolean; reasons: string[] }[] } }>(
    'POST',
    '/availability/check',
    { roomIds, slots: [slot, later] },
  );
  console.log(`2) POST /availability/check → ${check.status}`);
  console.table(check.body.data.results.map((r) => ({ salle: r.roomCode, début: r.startsAt, libre: r.available, motifs: r.reasons.join(', ') || '—' })));

  // 3. Idempotent booking creation
  const target = free.body.data.rooms[0];
  const payload = {
    roomId: target.id,
    title: 'CM Systèmes d’exploitation — L3 Informatique (import R2)',
    reason: 'Emploi du temps semestriel',
    bookingType: 'class',
    headcount: 40,
    ...slot,
    requiredEquipment: ['projector'],
    externalRef: `R2-DEMO-${slot.startsAt.slice(0, 10)}-${target.code}`,
  };
  const created = await call<{ data?: { outcome: string; booking: { id: string } }; error?: { code: string; message: string } }>('POST', '/external/bookings', payload);
  console.log(`3) POST /external/bookings → ${created.status} ${created.body.data?.outcome ?? created.body.error?.code} (${target.code})`);

  // 4. Replay: same externalRef returns the same booking
  const replay = await call<{ data?: { booking: { id: string }; warnings: string[] } }>('POST', '/external/bookings', payload);
  console.log(`4) Rejeu idempotent → ${replay.status} ${replay.body.data?.warnings.join(', ')} (même id : ${replay.body.data?.booking.id === created.body.data?.booking.id})`);

  // 5. Conflict: another reference on the same room/slot
  const conflict = await call<{ error?: { code: string; details?: { alternatives?: { kind: string; room: { code: string }; startsAt: string }[] } } }>(
    'POST',
    '/external/bookings',
    { ...payload, title: 'TD concurrent (import R2)', externalRef: `${payload.externalRef}-BIS` },
  );
  console.log(`5) Conflit → ${conflict.status} ${conflict.body.error?.code}, alternatives proposées :`);
  console.table((conflict.body.error?.details?.alternatives ?? []).map((a) => ({ type: a.kind, salle: a.room.code, début: a.startsAt })));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
