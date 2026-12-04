/**
 * Simulated R2 (university timetable) client — CDC V2.0, demo step 2.
 *
 *   1. AP-01: the rooms of a department for the semester (a department only receives its rooms;
 *      shared amphitheatres only for its weekly slots);
 *   2. the university calendar shared with R13 (holidays, vacations, Ramadan);
 *   3. W4: a weekly series for the semester — holidays and vacations are skipped, the Ramadan grid
 *      is applied, conflicts come back with alternatives; a replay is idempotent;
 *   4. an EMD uses the exam capacity of the room (RG-07);
 *   5. AP-02: availability statuses with the rule (holiday, closed day…);
 *   6. AP-03: idempotent creation (Idempotency-Key) and cancellation of a single session.
 *
 * Usage: npm run demo:r2   (API_URL, R2_API_KEY, DEPARTMENT, OTHER_DEPARTMENT, SEMESTER may be overridden)
 * Works on the kit data (`npm run db:reset`); run it after the dean published the next semester
 * (demo step 1) to use that semester, otherwise the current published semester is used.
 */
export {}; // module scope (keeps these names separate from the other simulation scripts)

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '') + '/api/v1';
const API_KEY = process.env.R2_API_KEY ?? 'r13_R2demo01_kD8f3Lq9ZtX2mW7pV4sN';
const DEPARTMENT = process.env.DEPARTMENT ?? 'INFO';
const OTHER = process.env.OTHER_DEPARTMENT ?? 'MATH';
const TZ_OFFSET_HOURS = 1; // Africa/Algiers, no DST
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

interface Semester { id: string; code: string; label: string; startsOn: string; endsOn: string }
interface Period { kind: string; label: string; startsOn: string; endsOn: string }
interface AccessibleRoom {
  id: string;
  code: string;
  type: string;
  capacity: number;
  examCapacity: number;
  buildingCode: string;
  mode: string;
  slots: { weekday: number; start: string; end: string; departmentCode: string }[];
}
interface RoomsResult { semester: Semester; planStatus: string | null; rooms: AccessibleRoom[] }
interface Outcome { index: number; localDate: string; startsAt: string; adjustment: string | null }
interface Conflict extends Outcome { code: string; rule: string | null; message: string; alternatives: { kind: string; room: { code: string }; startsAt: string }[] }
interface SeriesResult {
  id: string;
  replayed: boolean;
  result: { booked: Outcome[]; pendingArbitration: Outcome[]; skipped: { localDate: string; reason: string; label?: string }[]; conflicts: Conflict[] };
}

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const todayLocal = () => new Date(Date.now() + TZ_OFFSET_HOURS * 3600_000).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => new Date(new Date(`${date}T12:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
/** Local date + HH:MM (Africa/Algiers) → ISO instant. */
const instant = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.parse(`${date}T00:00:00Z`) + ((h - TZ_OFFSET_HOURS) * 60 + m) * 60_000).toISOString();
};
const firstOnOrAfter = (date: string, dow: number) => {
  let d = date;
  while (weekday(d) !== dow) d = addDays(d, 1);
  return d;
};

async function pickSemester(): Promise<Semester> {
  const semesters = (await call<Semester[]>('GET', '/university/semesters')).data ?? [];
  const wanted = process.env.SEMESTER;
  const candidates = semesters.filter((s) => (wanted ? s.code === wanted : s.endsOn > addDays(todayLocal(), 14))).reverse();
  for (const s of candidates) {
    const r = await call<RoomsResult>('GET', `/external/rooms?departmentCode=${DEPARTMENT}&semesterCode=${s.code}`);
    if (r.data?.planStatus === 'published' && r.data.rooms.length) return s;
  }
  throw new Error(`Aucun semestre avec une attribution publiée pour ${DEPARTMENT} — publiez l'attribution (W1) d'abord.`);
}

async function main() {
  console.log(`R2 → R13 (${API_URL})\n`);
  const semester = await pickSemester();
  console.log(`Semestre : ${semester.label} (${semester.code}, ${semester.startsOn} → ${semester.endsOn})\n`);

  // 1. AP-01 — rooms of the department
  const mine = (await call<RoomsResult>('GET', `/external/rooms?departmentCode=${DEPARTMENT}&semesterCode=${semester.code}`)).data!;
  const other = (await call<RoomsResult>('GET', `/external/rooms?departmentCode=${OTHER}&semesterCode=${semester.code}`)).data!;
  console.log(`1) GET /external/rooms?departmentCode=${DEPARTMENT} → ${mine.rooms.length} salle(s) (attribution ${mine.planStatus})`);
  console.table(
    mine.rooms.map((r) => ({
      salle: r.code,
      type: r.type,
      places: r.capacity,
      examen: r.examCapacity,
      attribution: r.mode === 'shared' ? `partagée : ${r.slots.map((s) => `${WEEKDAYS[s.weekday].slice(0, 3)} ${s.start}-${s.end}`).join(', ')}` : r.mode,
    })),
  );
  const mineCodes = new Set(mine.rooms.filter((r) => r.mode !== 'shared').map((r) => r.code));
  const leak = other.rooms.filter((r) => r.mode !== 'shared' && mineCodes.has(r.code));
  console.log(`   ${OTHER} reçoit ${other.rooms.length} salle(s) ; salles entières communes aux deux départements : ${leak.length}\n`);

  // 2. University calendar (RG-04)
  const calendar = (await call<{ periods: Period[] }>('GET', `/university/calendar?from=${semester.startsOn}&to=${semester.endsOn}`)).data!;
  const closures = calendar.periods.filter((p) => ['holiday', 'vacation', 'ramadan', 'exam_period'].includes(p.kind));
  console.log('2) GET /university/calendar — périodes du semestre');
  console.table(closures.map((p) => ({ type: p.kind, libellé: p.label, du: p.startsOn, au: p.endsOn })));

  // 3. W4 — weekly series of the semester
  const room = mine.rooms.find((r) => r.mode === 'department' && r.type === 'tutorial_room' && r.capacity >= 35) ?? mine.rooms.find((r) => r.mode === 'department')!;
  const start = [semester.startsOn, addDays(todayLocal(), 3)].sort()[1];
  const dow = 2; // Tuesday
  const first = firstOnOrAfter(start, dow);
  const slot = { start: '09:40', end: '11:10' }; // slot 2 of the normal grid
  const seriesRef = `R2-DEMO-${semester.code}-${room.code}-ALGO3-TD1`;
  // A session already planned by R2 on the second Tuesday: the series must report it as a conflict.
  const second = addDays(first, 7);
  const existing = await call<{ booking: { id: string } }>('POST', '/external/bookings', {
    roomId: room.id,
    title: 'TD Réseaux — L3 Info (déjà planifié)',
    bookingType: 'class',
    sessionKind: 'td',
    headcount: 30,
    departmentCode: DEPARTMENT,
    startsAt: instant(second, slot.start),
    endsAt: instant(second, slot.end),
    externalRef: `${seriesRef}-EXISTANT`,
  });
  console.log(`\n3) Séance déjà planifiée le ${second} en ${room.code} → ${existing.status}${existing.error ? ` ${existing.error.code}` : ''}`);
  const body = {
    seriesRef,
    departmentCode: DEPARTMENT,
    semesterCode: semester.code,
    sessionKind: 'td',
    course: { code: 'ALGO3', label: 'Algorithmique 3', group: 'L2 Info G1' },
    roomId: room.id,
    title: 'TD Algorithmique 3 — L2 Info G1',
    bookingType: 'class',
    headcount: Math.min(30, room.capacity),
    firstStartsAt: instant(first, slot.start),
    firstEndsAt: instant(first, slot.end),
    until: semester.endsOn,
  };
  const series = await call<SeriesResult>('POST', '/external/booking-series', body, { 'Idempotency-Key': seriesRef });
  if (!series.data) throw new Error(`Série refusée : ${series.status} ${series.error?.code} ${series.error?.message}`);
  const r = series.data.result;
  console.log(`   POST /external/booking-series (${room.code}, ${WEEKDAYS[dow]} ${slot.start}-${slot.end}) → ${series.status}${series.data.replayed ? ' (rejeu)' : ''}`);
  console.log(`   ${r.booked.length} réservée(s), ${r.pendingArbitration.length} en arbitrage, ${r.skipped.length} sautée(s), ${r.conflicts.length} conflit(s)`);
  if (r.skipped.length) console.table(r.skipped.map((s) => ({ date: s.localDate, motif: s.reason, libellé: s.label ?? '' })));
  const adjusted = r.booked.filter((b) => b.adjustment);
  if (adjusted.length) console.log(`   Grille Ramadan appliquée à ${adjusted.length} séance(s), ex. ${adjusted[0].localDate} : ${adjusted[0].adjustment}`);
  for (const c of r.conflicts) {
    console.log(`   Conflit le ${c.localDate} : ${c.code}${c.rule ? ` (${c.rule})` : ''} — ${c.message}`);
    console.table(c.alternatives.slice(0, 3).map((a) => ({ type: a.kind, salle: a.room.code, début: a.startsAt })));
  }
  const replay = await call<SeriesResult>('POST', '/external/booking-series', body, { 'Idempotency-Key': seriesRef });
  console.log(`   Rejeu de la même série → ${replay.status}, replayed=${replay.data?.replayed}, même série : ${replay.data?.id === series.data.id}\n`);

  // 4. EMD — exam capacity (RG-07)
  const hall = mine.rooms.find((x) => x.mode === 'department' && x.type === 'lecture_hall') ?? room;
  // An open day (Sunday–Thursday, no holiday / vacation), in the exam period when there is one ahead.
  const closed = (d: string) => weekday(d) > 4 || closures.some((p) => ['holiday', 'vacation'].includes(p.kind) && d >= p.startsOn && d <= p.endsOn);
  const examPeriod = closures.find((p) => p.kind === 'exam_period' && p.endsOn > first);
  let emdDay = examPeriod && examPeriod.startsOn > first ? examPeriod.startsOn : addDays(first, 14);
  while (closed(emdDay) && emdDay < semester.endsOn) emdDay = addDays(emdDay, 1);
  const emd = {
    roomId: hall.id,
    title: 'EMD Algorithmique 3',
    bookingType: 'exam',
    departmentCode: DEPARTMENT,
    startsAt: instant(emdDay, '13:00'),
    endsAt: instant(emdDay, '14:30'),
    externalRef: `R2-DEMO-${semester.code}-EMD-ALGO3`,
  };
  const tooMany = await call('POST', '/external/bookings', { ...emd, headcount: hall.capacity });
  console.log(`4) EMD de ${hall.capacity} étudiants en ${hall.code} (capacité examen ${hall.examCapacity}) → ${tooMany.status} ${tooMany.error?.code ?? ''} ${tooMany.error?.details?.rule ?? ''}`);
  const okEmd = await call<{ outcome: string }>('POST', '/external/bookings', { ...emd, headcount: hall.examCapacity });
  console.log(`   EMD de ${hall.examCapacity} étudiants → ${okEmd.status} ${okEmd.data?.outcome ?? okEmd.error?.code}\n`);

  // 5. AP-02 — statuses with the rule
  const holiday = closures.find((p) => p.kind === 'holiday' && p.startsOn >= first);
  const friday = firstOnOrAfter(first, 5);
  const checks = [
    ...(holiday ? [{ startsAt: instant(holiday.startsOn, '09:40'), endsAt: instant(holiday.startsOn, '11:10') }] : []),
    { startsAt: instant(friday, '09:40'), endsAt: instant(friday, '11:10') },
    { startsAt: instant(second, slot.start), endsAt: instant(second, slot.end) },
  ];
  const check = await call<{ results: { roomCode: string; startsAt: string; status: string; rule: string | null; message: string | null }[] }>(
    'POST',
    '/availability/check',
    { roomIds: [room.id], slots: checks },
  );
  console.log('5) POST /availability/check');
  console.table(check.data?.results.map((x) => ({ salle: x.roomCode, début: x.startsAt, statut: x.status, règle: x.rule ?? '—', message: x.message ?? '' })));

  // 6. AP-03 — idempotent single session, then cancellation
  const makeupDay = firstOnOrAfter(addDays(first, 3), 0); // the Sunday after the first session
  const key = `R2-DEMO-${semester.code}-RATTRAPAGE-1`;
  const single = {
    roomId: room.id,
    title: 'Rattrapage TD Algorithmique 3',
    bookingType: 'class',
    sessionKind: 'td',
    headcount: 25,
    departmentCode: DEPARTMENT,
    startsAt: instant(makeupDay, '14:40'),
    endsAt: instant(makeupDay, '16:10'),
  };
  const created = await call<{ booking: { id: string }; warnings: string[] }>('POST', '/external/bookings', single, { 'Idempotency-Key': key });
  const again = await call<{ booking: { id: string }; warnings: string[] }>('POST', '/external/bookings', single, { 'Idempotency-Key': key });
  console.log(`6) Séance unique → ${created.status}, rejeu → ${again.status} ${again.data?.warnings?.join(', ') ?? ''} (même id : ${again.data?.booking.id === created.data?.booking.id})`);
  const cancel = await call<{ replayed: boolean }>('POST', `/external/bookings/${key}/cancel`, { reason: 'Séance retirée de l’emploi du temps' });
  const cancelAgain = await call<{ replayed: boolean }>('POST', `/external/bookings/${key}/cancel`, {});
  console.log(`   Annulation → ${cancel.status}, rejeu de l'annulation → ${cancelAgain.status} (replayed=${cancelAgain.data?.replayed})`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
