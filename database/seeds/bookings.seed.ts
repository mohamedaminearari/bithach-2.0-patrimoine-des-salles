import { importR2Calls } from '../../apps/api/src/modules/kit/kit.import';
import { addDays, localDate, pick, TEACHING_SLOTS, zoned, type SeedFn } from './context';
import { DEMO_API_KEYS } from './users.seed';

type BookingType = 'class' | 'exam' | 'event' | 'defense' | 'meeting' | 'makeup' | 'free_use';
type Status = 'requested' | 'confirmed' | 'refused' | 'cancelled' | 'pending_arbitration';

/** RG-08 default ranks outside exam periods. */
const PRIORITY: Record<BookingType, number> = { class: 1, exam: 2, event: 3, defense: 4, meeting: 5, makeup: 6, free_use: 7 };
/** Kit: 2 departments — the former Physics / Chemistry teaching is attached to MATH / INFO. */
const DEPT: Record<string, 'INFO' | 'MATH'> = { INFO: 'INFO', MATH: 'MATH', PHYS: 'MATH', CHIM: 'INFO' };
/** RG-05 default opening hours (minutes). */
const OPEN = 7 * 60 + 30;
const CLOSE = 18 * 60 + 30;

interface Planned {
  key?: string;
  room: string;
  requester: string;
  title: string;
  reason: string;
  type: BookingType;
  status: Status;
  headcount: number;
  equipment: string[];
  start: Date;
  end: Date;
  createdAt?: Date;
  decidedBy?: string;
  decisionNote?: string;
  cancelledBy?: string;
  cancelReason?: string;
  viaR2?: boolean;
  viaR6?: boolean;
  /** EDT department (R2 sessions). */
  dept?: 'INFO' | 'MATH';
  sessionKind?: 'cm' | 'td' | 'tp' | 'visio';
}

const TARGET = 150;

// ---------------------------------------------------------------------------
// Curriculum used to generate a believable weekly timetable
// ---------------------------------------------------------------------------
interface Course {
  dept: 'INFO' | 'MATH' | 'PHYS' | 'CHIM';
  level: string;
  name: string;
  teacher: string;
  kind: 'CM' | 'TD' | 'TP';
  group?: string;
  headcount: number;
  equipment: string[];
}

const COURSES: Course[] = [
  // CM (lecture halls)
  { dept: 'INFO', level: 'L2 Informatique', name: 'Algorithmique et structures de données', teacher: 'teacher', kind: 'CM', headcount: 210, equipment: ['projector'] },
  { dept: 'INFO', level: 'L3 Informatique', name: 'Bases de données', teacher: 't4', kind: 'CM', headcount: 160, equipment: ['projector'] },
  { dept: 'INFO', level: 'L3 Informatique', name: 'Réseaux informatiques', teacher: 't6', kind: 'CM', headcount: 150, equipment: ['projector'] },
  { dept: 'INFO', level: 'M1 Génie logiciel', name: 'Architecture logicielle', teacher: 'teacher', kind: 'CM', headcount: 80, equipment: ['projector', 'network'] },
  { dept: 'MATH', level: 'L1 MI', name: 'Analyse 1', teacher: 't1', kind: 'CM', headcount: 280, equipment: ['projector'] },
  { dept: 'MATH', level: 'L1 MI', name: 'Algèbre linéaire', teacher: 't5', kind: 'CM', headcount: 240, equipment: [] },
  { dept: 'MATH', level: 'L2 Mathématiques', name: 'Probabilités et statistiques', teacher: 't8', kind: 'CM', headcount: 120, equipment: ['projector'] },
  { dept: 'PHYS', level: 'L1 SM', name: 'Mécanique du point', teacher: 't2', kind: 'CM', headcount: 230, equipment: ['projector'] },
  { dept: 'PHYS', level: 'L2 Physique', name: 'Électromagnétisme', teacher: 't10', kind: 'CM', headcount: 110, equipment: ['projector'] },
  { dept: 'PHYS', level: 'L2 Physique', name: 'Thermodynamique', teacher: 't2', kind: 'CM', headcount: 105, equipment: [] },
  { dept: 'CHIM', level: 'L2 Chimie', name: 'Chimie organique', teacher: 't3', kind: 'CM', headcount: 95, equipment: ['projector'] },
  { dept: 'CHIM', level: 'L1 SM', name: 'Chimie générale', teacher: 't7', kind: 'CM', headcount: 220, equipment: ['projector'] },
  // TD (tutorial rooms)
  ...['G1', 'G2', 'G3', 'G4'].map((g, i) => ({ dept: 'INFO' as const, level: 'L2 Informatique', name: 'Algorithmique', teacher: i % 2 ? 't9' : 'teacher', kind: 'TD' as const, group: g, headcount: 34 + i, equipment: ['projector'] })),
  ...['G1', 'G2', 'G3'].map((g, i) => ({ dept: 'INFO' as const, level: 'L3 Informatique', name: 'Bases de données', teacher: 't4', kind: 'TD' as const, group: g, headcount: 30 + i * 3, equipment: ['projector'] })),
  ...['G1', 'G2', 'G3', 'G4', 'G5'].map((g, i) => ({ dept: 'MATH' as const, level: 'L1 MI', name: 'Analyse 1', teacher: i % 2 ? 't8' : 't1', kind: 'TD' as const, group: g, headcount: 36 + (i % 3), equipment: [] })),
  ...['G1', 'G2', 'G3', 'G4'].map((g, i) => ({ dept: 'MATH' as const, level: 'L1 MI', name: 'Algèbre linéaire', teacher: 't5', kind: 'TD' as const, group: g, headcount: 35 + i, equipment: [] })),
  ...['G1', 'G2', 'G3', 'G4'].map((g, i) => ({ dept: 'PHYS' as const, level: 'L1 SM', name: 'Mécanique du point', teacher: i % 2 ? 't10' : 't2', kind: 'TD' as const, group: g, headcount: 32 + i * 2, equipment: ['projector'] })),
  ...['G1', 'G2', 'G3'].map((g, i) => ({ dept: 'CHIM' as const, level: 'L1 SM', name: 'Chimie générale', teacher: 't7', kind: 'TD' as const, group: g, headcount: 26 + i * 2, equipment: [] })),
  { dept: 'INFO', level: 'M1 Génie logiciel', name: 'Gestion de projet agile', teacher: 'teacher', kind: 'TD', group: 'G1', headcount: 28, equipment: ['projector', 'network'] },
  { dept: 'MATH', level: 'L2 Mathématiques', name: 'Analyse numérique', teacher: 't8', kind: 'TD', group: 'G1', headcount: 30, equipment: [] },
  // TP (labs)
  ...['G1', 'G2', 'G3'].map((g) => ({ dept: 'INFO' as const, level: 'L2 Informatique', name: 'Programmation C', teacher: 't9', kind: 'TP' as const, group: g, headcount: 24, equipment: ['network'] })),
  ...['G1', 'G2'].map((g) => ({ dept: 'INFO' as const, level: 'L3 Informatique', name: 'Administration réseaux', teacher: 't6', kind: 'TP' as const, group: g, headcount: 18, equipment: ['network'] })),
  { dept: 'INFO', level: 'M1 Génie logiciel', name: 'Développement web', teacher: 'teacher', kind: 'TP', group: 'G1', headcount: 22, equipment: ['network'] },
  ...['G1', 'G2'].map((g) => ({ dept: 'PHYS' as const, level: 'L1 SM', name: 'Physique expérimentale', teacher: 't10', kind: 'TP' as const, group: g, headcount: 20, equipment: [] })),
  ...['G1', 'G2'].map((g) => ({ dept: 'PHYS' as const, level: 'L2 Physique', name: 'Électronique analogique', teacher: 't2', kind: 'TP' as const, group: g, headcount: 18, equipment: [] })),
  ...['G1', 'G2'].map((g) => ({ dept: 'CHIM' as const, level: 'L2 Chimie', name: 'Synthèse organique', teacher: 't3', kind: 'TP' as const, group: g, headcount: 16, equipment: [] })),
];

const AMPHIS = ['A-AMPHI1', 'A-AMPHI2', 'A-AMPHI3', 'A-AMPHI4', 'A-AMPHI5', 'A-AMPHI6'];
/** Amphitheatres assigned as a whole to a department in the previous-semester assignment (R2 may use them). */
const AMPHI_DEPT: Record<string, 'INFO' | 'MATH'> = { 'A-AMPHI2': 'MATH', 'A-AMPHI3': 'INFO', 'A-AMPHI4': 'MATH' };
/** Central requesters → RG-03 validator of their bookings. */
const HEAD: Record<'INFO' | 'MATH', string> = { INFO: 'deptHead', MATH: 'headMath' };
/** Students never book (RG-09): the kit's student activities are booked by staff. */
const STAFF_FOR: Record<string, string> = { s1: 't9', s2: 't1', s3: 't8', s4: 't6', s5: 't3', s6: 't7', student: 't4' };

export const seedBookings: SeedFn = async (client, ctx) => {
  const rng = ctx.rng;
  const now = new Date();
  const today = localDate(ctx.tz, now);
  const weekStart = addDays(today, -today.dow); // Sunday of the current week
  const at = (dayOffset: number, hh: number, mm = 0) => {
    const d = addDays(weekStart, dayOffset);
    return zoned(ctx.tz, d.y, d.m, d.d, hh, mm);
  };
  const iso = (o: number) => {
    const d = addDays(weekStart, o);
    return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  };
  // RG-04 / RG-05: open days only (Sunday–Thursday, no holiday nor vacation of the kit calendar).
  const closed = new Set(
    (
      await client.query<{ d: string }>(
        `SELECT to_char(g, 'YYYY-MM-DD') AS d FROM calendar_periods p, generate_series(p.starts_on, p.ends_on, interval '1 day') g
          WHERE p.kind IN ('holiday', 'vacation')`,
      )
    ).rows.map((r) => r.d),
  );
  const openDay = (o: number) => addDays(weekStart, o).dow <= 4 && !closed.has(iso(o));
  const workingDays = Array.from({ length: 21 }, (_, i) => i).filter(openDay).slice(0, 10);
  const lastDay = workingDays[workingDays.length - 1];
  const secondWeek = (d: number) => workingDays.indexOf(d) >= 5;

  // Rooms per department, from the published assignment of the semester (kit).
  const roomsOf = (dept: 'INFO' | 'MATH', types: string[]) =>
    Object.values(ctx.rooms).filter((r) => r.departmentCode === dept && types.includes(r.type)).map((r) => r.code);
  const TD_ROOMS: Record<'INFO' | 'MATH', string[]> = { INFO: roomsOf('INFO', ['tutorial_room']), MATH: roomsOf('MATH', ['tutorial_room']) };
  const LABS: Record<'INFO' | 'MATH', string[]> = {
    INFO: roomsOf('INFO', ['teaching_lab', 'laboratory']),
    MATH: [...roomsOf('MATH', ['teaching_lab', 'laboratory']), 'C-PHY1', 'C-ELEC'],
  };

  const planned: Planned[] = [];
  const occupied: Record<string, { start: number; end: number }[]> = {};

  const unavailable = (room: string, start: Date, end: Date) =>
    (ctx.roomUnavailable[room] ?? []).some((u) => start < u.to && u.from < end) ||
    (ctx.rooms[room].status !== 'available' && end > now);
  const isFree = (room: string, start: Date, end: Date) =>
    !(occupied[room] ?? []).some((o) => start.getTime() < o.end && o.start < end.getTime());
  const fits = (room: string, headcount: number, equipment: string[], exam = false) =>
    (exam ? ctx.rooms[room].examCapacity : ctx.rooms[room].maxCapacity) >= headcount && equipment.every((e) => ctx.rooms[room].equipment.includes(e));
  /** RG-05 within the building's hours (central building: 08:00–17:00). */
  const withinHours = (room: string, start: Date, end: Date) => {
    const s = localDate(ctx.tz, start);
    const e = localDate(ctx.tz, end);
    const minutes = (d: Date) => {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone: ctx.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d).split(':');
      return Number(parts[0]) * 60 + Number(parts[1]);
    };
    const [open, close] = ctx.rooms[room].buildingCode === 'R' ? [8 * 60, 17 * 60] : [OPEN, CLOSE];
    return s.d === e.d && s.dow <= 4 && minutes(start) >= open && minutes(end) <= close;
  };

  function add(p: Planned, opts: { allowBlocked?: boolean } = {}): boolean {
    if (planned.length >= TARGET) return false;
    if (!withinHours(p.room, p.start, p.end)) return false;
    const day = localDate(ctx.tz, p.start);
    if (closed.has(`${day.y}-${String(day.m).padStart(2, '0')}-${String(day.d).padStart(2, '0')}`)) return false;
    const blocking = p.status === 'confirmed' || p.status === 'pending_arbitration';
    if (blocking && p.status !== 'pending_arbitration' && !isFree(p.room, p.start, p.end)) return false;
    if (!opts.allowBlocked && blocking && unavailable(p.room, p.start, p.end)) return false;
    planned.push(p);
    if (p.status === 'confirmed') (occupied[p.room] ??= []).push({ start: p.start.getTime(), end: p.end.getTime() });
    return true;
  }

  const slot = (dayOffset: number, index: number) => {
    const [h1, m1, h2, m2] = TEACHING_SLOTS[index];
    return { start: at(dayOffset, h1, m1), end: at(dayOffset, h2, m2) };
  };

  // -------------------------------------------------------------------------
  // 1) Weekly timetable — each session repeated on both weeks (≈ 100 bookings)
  // -------------------------------------------------------------------------
  for (const raw of COURSES) {
    if (planned.length >= 92) break;
    const course = { ...raw, dept: DEPT[raw.dept] };
    const candidates =
      course.kind === 'CM'
        ? AMPHIS.filter((r) => ctx.rooms[r].capacity >= course.headcount)
        : course.kind === 'TP'
          ? LABS[course.dept]
          : TD_ROOMS[course.dept];
    const title =
      course.kind === 'CM'
        ? `CM ${course.name} — ${course.level}`
        : `${course.kind} ${course.name} — ${course.level} (${course.group})`;
    let placed = false;
    for (let attempt = 0; attempt < 60 && !placed; attempt += 1) {
      const room = candidates.length ? pick(rng, candidates) : pick(rng, TD_ROOMS.MATH);
      if (!fits(room, course.headcount, course.equipment)) continue;
      const weekday = pick(rng, workingDays.filter((d) => !secondWeek(d)));
      const slotIndex = Math.floor(rng() * TEACHING_SLOTS.length);
      const weeks = [0, 7].filter((w) => openDay(weekday + w) && weekday + w <= lastDay).map((w) => slot(weekday + w, slotIndex));
      if (!weeks.length || !weeks.every((s) => isFree(room, s.start, s.end) && !unavailable(room, s.start, s.end))) continue;
      // RG-02: R2 only places sessions in rooms assigned to the department (whole rooms here).
      const assignedToDept = course.kind === 'CM' ? AMPHI_DEPT[room] === course.dept : ctx.rooms[room].departmentCode === course.dept;
      const viaR2 = assignedToDept && rng() < 0.85;
      for (const s of weeks) {
        add({
          room,
          requester: viaR2 ? 'svcR2' : course.teacher,
          title,
          reason: viaR2 ? 'Import emploi du temps semestriel (R2)' : 'Séance hebdomadaire',
          type: 'class',
          status: 'confirmed',
          headcount: course.headcount,
          equipment: course.equipment,
          start: s.start,
          end: s.end,
          viaR2,
          dept: course.dept,
          sessionKind: course.kind === 'CM' ? 'cm' : course.kind === 'TP' ? 'tp' : 'td',
        });
      }
      placed = true;
    }
  }

  // Sessions inside planned maintenance windows (they existed before the planning → flagged).
  for (const [room, windows] of Object.entries(ctx.roomUnavailable)) {
    if (ctx.rooms[room].status !== 'available') continue;
    for (const w of windows) {
      const local = localDate(ctx.tz, w.from);
      const dayOffset = Math.round(
        (Date.UTC(local.y, local.m - 1, local.d) - Date.UTC(weekStart.y, weekStart.m - 1, weekStart.d)) / 86400000,
      );
      for (const index of [0, 1]) {
        const s = slot(dayOffset, index);
        if (s.start < w.from || s.end > w.to || !isFree(room, s.start, s.end)) continue;
        const dept = DEPT[ctx.rooms[room].departmentCode ?? 'INFO'];
        add(
          {
            key: `flag:${w.ticketId}`,
            room,
            requester: dept === 'INFO' ? 't9' : 't1',
            title: dept === 'MATH' ? `TD Électromagnétisme — L2 Physique (G${index + 1})` : `TP Programmation C — L2 Informatique (G${index + 4})`,
            reason: 'Séance hebdomadaire',
            type: 'class',
            status: 'confirmed',
            headcount: Math.min(ctx.rooms[room].capacity, 24 + index * 4),
            equipment: [],
            start: s.start,
            end: s.end,
          },
          { allowBlocked: true },
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2) Exams (mostly week 2)
  // -------------------------------------------------------------------------
  // RG-07: exams are sized on the exam capacity (50 % of the nominal capacity unless set per room).
  const exams: [string, string, number, string[]][] = [
    ['Contrôle continu — Analyse 1 (L1 MI, groupe A)', 't1', 150, []],
    ['Contrôle continu — Algèbre linéaire (L1 MI, groupe A)', 't5', 120, []],
    ['Examen — Bases de données (L3 Informatique)', 't4', 85, ['projector']],
    ['Examen — Réseaux informatiques (L3 Informatique)', 't6', 70, []],
    ['Contrôle — Mécanique du point (L1 SM)', 't2', 140, []],
    ['Examen — Électromagnétisme (L2 Physique)', 't10', 60, []],
    ['Examen — Chimie organique (L2 Chimie)', 't3', 45, []],
    ['Interrogation écrite — Algorithmique (L2 G1)', 'teacher', 18, []],
    ['Interrogation écrite — Algorithmique (L2 G2)', 'teacher', 18, []],
    ['Contrôle TP — Programmation C (L2 G1)', 't9', 12, ['network']],
    ['Examen de rattrapage — Probabilités (L2 Maths)', 't8', 20, []],
    ['Contrôle continu — Thermodynamique (L2 Physique)', 't2', 55, []],
    ['Examen — Architecture logicielle (M1 GL)', 'teacher', 40, ['projector']],
    ['Contrôle — Chimie générale (L1 SM)', 't7', 100, []],
  ];
  for (const [title, teacher, headcount, equipment] of exams) {
    const pool = headcount > 20 ? AMPHIS : headcount <= 12 ? LABS.INFO : [...TD_ROOMS.INFO, ...TD_ROOMS.MATH];
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const room = pick(rng, pool);
      if (!fits(room, headcount, equipment, true)) continue;
      const day = pick(rng, workingDays.filter((d) => (rng() < 0.2 ? !secondWeek(d) : secondWeek(d))));
      const s = slot(day, Math.floor(rng() * 5));
      const end = headcount > 100 ? new Date(s.end.getTime() + 30 * 60000) : s.end;
      if (add({ room, requester: teacher, title, reason: 'Session d’évaluation du semestre', type: 'exam', status: 'confirmed', headcount, equipment, start: s.start, end })) break;
    }
  }

  // -------------------------------------------------------------------------
  // 3) Meetings
  // -------------------------------------------------------------------------
  const meetings: [string, string, string, number, number, number][] = [
    ['Conseil du département d’Informatique', 'deptHead', 'A-CONSEIL', 18, 10, 120],
    ['Comité pédagogique L1 MI', 'headMath', 'A-CONSEIL', 15, 14, 90],
    ['Jury de délibération — semestre 1', 'dean', 'A-CONSEIL', 20, 9, 180],
    ['Réunion de coordination des TP de physique', 'labPhys', 'B-010', 8, 13, 60],
    ['Point d’avancement projet Erasmus+ CBHE', 'dean', 'A-VISIO', 10, 10, 90],
    ['Réunion de l’équipe LRIA', 'labDirector', 'C-REUNION', 9, 11, 60],
    ['Commission des stages M1', 'deptHead', 'B-010', 7, 15, 60],
    ['Visioconférence avec l’Université de Montpellier', 'teacher', 'C-VISIO', 6, 10, 60],
    ['Réunion des responsables de spécialité', 'headPhys', 'B-010', 10, 9, 90],
    ['Conseil scientifique de la faculté', 'dean', 'A-CONSEIL', 22, 13, 150],
    ['Préparation de la rentrée — coordination ATS', 'ats', 'B-010', 8, 8, 60],
    ['Réunion pédagogique L2 Chimie', 'headChim', 'C-REUNION', 8, 14, 60],
  ];
  for (const [title, requester, room, headcount, hour, minutes] of meetings) {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const day = pick(rng, workingDays);
      const start = at(day, hour + (attempt % 3), 0);
      const end = new Date(start.getTime() + minutes * 60000);
      if (add({ room, requester, title, reason: 'Réunion institutionnelle', type: 'meeting', status: 'confirmed', headcount, equipment: [], start, end })) break;
    }
  }

  // -------------------------------------------------------------------------
  // 4) Events (some awaiting approval)
  // -------------------------------------------------------------------------
  const events: [string, string, string, number, number, number, number, Status][] = [
    ['Conférence : IA générative et enseignement supérieur', 'teacher', 'A-AMPHI2', 220, 3, 14, 120, 'confirmed'],
    ['Soutenance de doctorat — Sofiane Kaci', 't2', 'A-AMPHI6', 80, 9, 10, 180, 'confirmed'],
    ['Journée des doctorants FSEI', 'dean', 'A-AMPHI4', 140, 10, 9, 420, 'requested'],
    ['Hackathon étudiant — cérémonie de clôture', 't9', 'A-AMPHI3', 150, 11, 14, 120, 'requested'],
    ['Séminaire du laboratoire LRIA', 'labDirector', 'C-VISIO', 18, 8, 14, 90, 'confirmed'],
    ['Forum entreprises & alternance', 'deptHead', 'A-AMPHI1', 260, 1, 9, 360, 'confirmed'],
    ['Club astronomie — observation et exposés', 't8', 'A-AMPHI6', 60, 2, 16, 90, 'refused'],
    ['Atelier d’initiation à Git (club informatique)', 't9', 'C-011', 35, 11, 13, 90, 'confirmed'],
    ['Colloque international R6 — Mathématiques appliquées', 'svcR6', 'R-AUDITORIUM', 320, 3, 9, 240, 'confirmed'],
    ['Journée scientifique R6 — Informatique et société', 'svcR6', 'R-CONFERENCES', 70, 8, 9, 180, 'requested'],
  ];
  for (const [title, requester, room, headcount, day, hour, minutes, status] of events) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const start = at(day + (attempt > 2 ? 1 : 0), hour + (attempt % 3), 0);
      const end = new Date(start.getTime() + minutes * 60000);
      const finalStatus: Status = status === 'requested' && end < now ? 'refused' : status;
      const decided = finalStatus === 'confirmed' || finalStatus === 'refused';
      const central = ctx.rooms[room].buildingCode === 'R';
      if (
        add({
          viaR6: requester === 'svcR6',
          key: title.startsWith('Atelier d’initiation') ? 'gitWorkshop' : undefined,
          room,
          requester,
          title,
          reason: 'Événement scientifique et pédagogique de la faculté',
          type: 'event',
          status: finalStatus,
          headcount,
          equipment: ['projector'],
          start,
          end,
          decidedBy: decided ? (central ? 'rector' : 'roomManager') : undefined,
          decisionNote:
            finalStatus === 'refused' ? 'Amphithéâtre réservé aux évaluations cette semaine, merci de proposer une autre date.' : decided ? 'Validé, prévoir l’accueil.' : undefined,
        })
      )
        break;
    }
  }

  // -------------------------------------------------------------------------
  // 5) Pending arbitrations (higher priority request vs confirmed lower priority booking)
  // -------------------------------------------------------------------------
  const arbitrations: { incoming: Planned; conflictIndex: number }[] = [];
  const gitWorkshop = planned.findIndex((p) => p.key === 'gitWorkshop');
  if (gitWorkshop >= 0 && planned[gitWorkshop].end > now) {
    const c = planned[gitWorkshop];
    const incoming: Planned = {
      room: c.room,
      requester: 't6',
      title: 'Examen de rattrapage — Réseaux informatiques (L3 G2)',
      reason: 'Rattrapage de l’examen (enseignant en mission le jour prévu)',
      type: 'exam',
      status: 'pending_arbitration',
      headcount: 20,
      equipment: ['projector'],
      start: c.start,
      end: c.end,
    };
    if (add(incoming)) arbitrations.push({ incoming, conflictIndex: gitWorkshop });
  }
  const meetingIdx = planned.findIndex((p) => p.type === 'meeting' && p.room === 'B-010' && p.end > now && p.requester === 'deptHead');
  if (meetingIdx >= 0) {
    const c = planned[meetingIdx];
    const incoming: Planned = {
      room: c.room,
      requester: 'teacher',
      title: 'Examen oral — Gestion de projet (M1 GL, petit groupe)',
      reason: 'Oraux individuels, salle calme requise',
      type: 'exam',
      status: 'pending_arbitration',
      headcount: 6,
      equipment: [],
      start: c.start,
      end: c.end,
    };
    if (add(incoming)) arbitrations.push({ incoming, conflictIndex: meetingIdx });
  }

  // -------------------------------------------------------------------------
  // 6) Free use by students
  // -------------------------------------------------------------------------
  const freeUses: [string, string, string, number, Status][] = [
    ['Révisions en groupe — Analyse 1', 's2', 'A-012', 12, 'confirmed'],
    ['Révisions — Bases de données', 'student', 'B-204', 8, 'requested'],
    ['Club photo — atelier retouche', 's4', 'B-204', 12, 'refused'],
    ['Révisions — Chimie organique', 's5', 'B-303', 10, 'cancelled'],
    ['Préparation exposé — Réseaux', 'student', 'B-103', 6, 'confirmed'],
    ['Répétition théâtre — club culturel', 's5', 'A-011', 20, 'requested'],
    ['Entraînement handball — équipe féminine', 's4', 'A-SPORT', 18, 'confirmed'],
    ['Préparation concours de programmation', 's1', 'C-012', 10, 'requested'],
    ['Travail de groupe — projet tutoré', 'student', 'B-103', 5, 'cancelled'],
    ['Club robotique — séance hebdomadaire', 's6', 'C-012', 15, 'confirmed'],
    ['Révisions en groupe — Thermodynamique', 's3', 'B-306', 9, 'requested'],
    ['Séance de tutorat L1 — Algèbre', 's2', 'A-002', 25, 'confirmed'],
    ['Tournoi de volley inter-départements', 's6', 'A-SPORT', 40, 'requested'],
    ['Révisions — Probabilités', 's2', 'A-012', 14, 'cancelled'],
    ['Réunion du bureau des étudiants', 's6', 'B-010', 9, 'confirmed'],
    ['Entraînement basket', 's6', 'A-SPORT', 16, 'confirmed'],
  ];

  for (const [title, student, room, headcount, status] of freeUses) {
    const requester = STAFF_FOR[student] ?? student;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const day = pick(rng, workingDays);
      const s = slot(day, 3 + Math.floor(rng() * 3));
      const finalStatus: Status = status === 'requested' && s.end < now ? 'confirmed' : status;
      if (
        add({
          room,
          requester,
          title,
          reason: 'Utilisation libre de salle',
          type: 'free_use',
          status: finalStatus,
          headcount,
          equipment: [],
          start: s.start,
          end: s.end,
          decidedBy: finalStatus === 'confirmed' || finalStatus === 'refused' ? (ctx.rooms[room].departmentCode ? HEAD[ctx.rooms[room].departmentCode as 'INFO' | 'MATH'] : 'roomManager') : undefined,
          decisionNote: finalStatus === 'refused' ? 'Salle réservée aux enseignements sur ce créneau.' : undefined,
          cancelledBy: finalStatus === 'cancelled' ? requester : undefined,
          cancelReason: finalStatus === 'cancelled' ? 'Annulée par le demandeur' : undefined,
        })
      )
        break;
    }
  }

  // -------------------------------------------------------------------------
  // 7) Fill up to exactly 150 with additional TD support sessions
  // -------------------------------------------------------------------------
  const extraTitles = ['Séance de soutien — Analyse 1', 'Tutorat — Algorithmique', 'Remédiation — Mécanique', 'Soutien — Chimie générale'];
  const extraTeachers = ['t1', 't9', 't2', 't7'];
  for (let guard = 0; planned.length < TARGET && guard < 500; guard += 1) {
    const i = guard % extraTitles.length;
    const dept = (['MATH', 'INFO', 'MATH', 'INFO'] as const)[i];
    const room = pick(rng, TD_ROOMS[dept]);
    const s = slot(pick(rng, workingDays), Math.floor(rng() * TEACHING_SLOTS.length));
    const status: Status = s.end > now && rng() < 0.1 ? 'cancelled' : 'confirmed';
    add({
      room,
      requester: extraTeachers[i],
      title: extraTitles[i],
      reason: 'Séance complémentaire',
      type: 'class',
      status,
      headcount: 20 + Math.floor(rng() * 15),
      equipment: [],
      start: s.start,
      end: s.end,
      cancelledBy: status === 'cancelled' ? extraTeachers[i] : undefined,
      cancelReason: status === 'cancelled' ? 'Séance reportée' : undefined,
    });
  }

  // -------------------------------------------------------------------------
  // Persist
  // -------------------------------------------------------------------------
  const clientId = async (key: string) =>
    (await client.query<{ id: string }>(`SELECT id FROM api_clients WHERE key_prefix = $1`, [key.split('_').slice(0, 2).join('_')])).rows[0]?.id ?? null;
  const r2Client = await clientId(DEMO_API_KEYS.R2);
  const r6Client = await clientId(DEMO_API_KEYS.R6);
  /** RG-03: the room manager who validated a non-EDT booking. */
  const validatorOf = (p: Planned) => {
    const room = ctx.rooms[p.room];
    if (room.buildingCode === 'R') return 'rector';
    if (AMPHI_DEPT[p.room]) return HEAD[AMPHI_DEPT[p.room]];
    return room.departmentCode ? HEAD[room.departmentCode as 'INFO' | 'MATH'] : 'roomManager';
  };
  const ids: string[] = [];
  const r2Past: { ref: string; start: Date }[] = [];
  let r2Ref = 1000;
  let r6Ref = 1;
  for (const p of planned) {
    const createdAt = new Date(Math.min(p.start.getTime() - (2 + Math.floor(rng() * 8)) * 86400000, now.getTime() - 3600000));
    p.createdAt = createdAt;
    const isEdt = !!p.viaR2;
    // RG-09: every non-EDT booking is validated by the room manager (unless self-validated).
    if (!isEdt && !p.decidedBy && (p.status === 'confirmed' || p.status === 'refused')) {
      const validator = validatorOf(p);
      if (validator !== p.requester && !(p.requester === 'dean' && validator !== 'rector')) p.decidedBy = validator;
    }
    const decidedAt = p.decidedBy ? new Date(createdAt.getTime() + 6 * 3600000) : null;
    const flaggedTicket = p.key?.startsWith('flag:') ? p.key.slice(5) : null;
    const ended = p.end < now;
    // RG-11: holders declare the use of their past non-EDT bookings (some never do).
    const usage = !isEdt && p.status === 'confirmed' && ended ? (rng() < 0.6 ? 'used' : rng() < 0.6 ? 'not_used' : 'unknown') : 'unknown';
    const externalRef = isEdt ? `R2-EDT-2026-${r2Ref++}` : p.viaR6 ? `R6-MAN-${r6Ref++}` : null;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO bookings (room_id, requester_id, department_id, title, reason, booking_type, priority, status, headcount,
                             required_equipment, starts_at, ends_at, source, api_client_id, external_ref,
                             decided_by_id, decided_at, decision_note, cancelled_by_id, cancelled_at, cancellation_reason,
                             flagged_ticket_id, flagged_at, created_at, updated_at, is_edt, session_kind, usage_status, usage_declared_at)
       VALUES ($1, $2, COALESCE($24::uuid, (SELECT department_id FROM users WHERE id = $2)), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               $15, $16, $17, $18, $19, $20, $21, $22, $23, $23, $25, $26, $27, $28)
       RETURNING id`,
      [
        ctx.rooms[p.room].id,
        ctx.users[p.requester],
        p.title,
        p.reason,
        p.type,
        PRIORITY[p.type],
        p.status,
        p.headcount,
        p.equipment,
        p.start,
        p.end,
        isEdt || p.viaR6 ? 'api' : 'web',
        isEdt ? r2Client : p.viaR6 ? r6Client : null,
        externalRef,
        p.decidedBy ? ctx.users[p.decidedBy] : null,
        decidedAt,
        p.decisionNote ?? null,
        p.cancelledBy ? ctx.users[p.cancelledBy] : null,
        p.cancelledBy ? new Date(Math.min(createdAt.getTime() + 86400000, now.getTime() - 60000)) : null,
        p.cancelReason ?? null,
        flaggedTicket,
        flaggedTicket ? new Date(now.getTime() - 5 * 3600000) : null,
        createdAt,
        isEdt && p.dept ? ctx.departments[p.dept] : null,
        isEdt,
        p.sessionKind ?? null,
        usage,
        usage === 'unknown' ? null : new Date(p.end.getTime() + 3600000),
      ],
    );
    ids.push(rows[0].id);
    if (isEdt && ended && p.status === 'confirmed') r2Past.push({ ref: externalRef!, start: p.start });

    const initial: Status = p.status === 'pending_arbitration' ? 'pending_arbitration' : isEdt || !p.decidedBy ? (p.status === 'requested' ? 'requested' : 'confirmed') : 'requested';
    await client.query(
      `INSERT INTO booking_events (booking_id, actor_id, from_status, to_status, note, created_at) VALUES ($1, $2, NULL, $3, $4, $5)`,
      [
        rows[0].id,
        ctx.users[p.requester],
        initial,
        isEdt ? "Créée via l'API (R2) — séance EDT" : initial === 'requested' ? 'Demande soumise à la validation du gestionnaire de la salle (RG-09)' : null,
        createdAt,
      ],
    );
    if (p.status !== initial) {
      await client.query(
        `INSERT INTO booking_events (booking_id, actor_id, from_status, to_status, note, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          rows[0].id,
          ctx.users[p.cancelledBy ?? p.decidedBy ?? p.requester],
          initial,
          p.status,
          p.decisionNote ?? p.cancelReason ?? null,
          decidedAt ?? new Date(createdAt.getTime() + 3600000),
        ],
      );
    }
    if (p.decidedBy && (p.status === 'confirmed' || p.status === 'refused')) {
      await client.query(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, reason, before_state, after_state, created_at)
         VALUES ($1, $2, 'booking', $3, $4, '{"status":"requested"}', $5, $6)`,
        [ctx.users[p.decidedBy], p.status === 'confirmed' ? 'booking.approved' : 'booking.refused', rows[0].id, p.decisionNote ?? null, JSON.stringify({ status: p.status }), decidedAt],
      );
    }
    if (flaggedTicket) {
      // M7 « Salle indisponible, réservation ou séance touchée » → demandeur + chef de département.
      await client.query(
        `INSERT INTO notifications (user_id, type, title, body, link, data, created_at)
         SELECT u.id, 'booking_affected_by_maintenance', $2, $3, $4, $5, now() - interval '5 hours'
           FROM users u WHERE u.id = $1 OR (u.role = 'department_head' AND u.department_id = (SELECT department_id FROM bookings WHERE id = $6))`,
        [
          ctx.users[p.requester],
          `Salle ${p.room} indisponible`,
          `Une intervention de maintenance est planifiée pendant « ${p.title} ». Des salles de remplacement sont proposées.`,
          `/bookings/${rows[0].id}`,
          JSON.stringify({ bookingId: rows[0].id, ticketId: flaggedTicket }),
          rows[0].id,
        ],
      );
    }
  }

  for (const a of arbitrations) {
    const incomingId = ids[planned.indexOf(a.incoming)];
    const conflict = planned[a.conflictIndex];
    const conflictId = ids[a.conflictIndex];
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO arbitrations (room_id, incoming_booking_id, reason, created_at) VALUES ($1, $2, $3, $4) RETURNING id`,
      [
        ctx.rooms[a.incoming.room].id,
        incomingId,
        `Demande « Examens » (priorité ${PRIORITY[a.incoming.type]}) en conflit avec « ${conflict.title} » (priorité ${PRIORITY[conflict.type]}). Aucune réservation existante n'est modifiée sans décision de l'arbitre (RG-08).`,
        a.incoming.createdAt,
      ],
    );
    await client.query('INSERT INTO arbitration_conflicts (arbitration_id, booking_id) VALUES ($1, $2)', [rows[0].id, conflictId]);
    // M7: between two departments → both heads + N2; otherwise the room manager (RG-03).
    await client.query(
      `WITH d AS (SELECT array_remove(ARRAY[(SELECT department_id FROM bookings WHERE id = $2), (SELECT department_id FROM bookings WHERE id = $6)], NULL) AS ids,
                         $1::uuid AS room_id)
       INSERT INTO notifications (user_id, type, title, body, link, data)
       SELECT u.id, CASE WHEN (SELECT count(DISTINCT x) FROM d, unnest(d.ids) x) > 1 THEN 'arbitration_required' ELSE 'booking_requested' END, $3, $4, $5, $7
         FROM users u, d
        WHERE ((SELECT count(DISTINCT x) FROM d, unnest(d.ids) x) > 1 AND (u.role = 'faculty_head' OR (u.role = 'department_head' AND u.department_id = ANY(d.ids))))
           OR ((SELECT count(DISTINCT x) FROM d, unnest(d.ids) x) <= 1 AND u.role = 'department_head' AND u.department_id = ANY(d.ids))`,
      [
        ctx.rooms[a.incoming.room].id,
        incomingId,
        `Arbitrage requis — ${a.incoming.room}`,
        `« ${a.incoming.title} » chevauche « ${conflict.title} ».`,
        `/bookings/arbitration?focus=${rows[0].id}`,
        conflictId,
        JSON.stringify({ arbitrationId: rows[0].id, bookingId: incomingId }),
      ],
    );
  }

  // RG-11 — R2 call file of the kit: every past R2 session has its call opened except 20 of them.
  r2Past.sort((x, y) => x.start.getTime() - y.start.getTime());
  const withoutCall = new Set(r2Past.filter((_, i) => i % 5 !== 0).slice(0, 20).map((r) => r.ref));
  const csv = [
    'reference_seance;ouverture_appel',
    ...r2Past.filter((r) => !withoutCall.has(r.ref)).map((r) => `${r.ref};${new Date(r.start.getTime() + 7 * 60000).toISOString()}`),
  ].join('\n');
  const calls = await importR2Calls(client, csv);
  ctx.r2Stats = { pastSessions: r2Past.length, withCall: calls.recorded, withoutCall: r2Past.length - calls.recorded };
};
