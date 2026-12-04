import type { ExportFormat } from '@r13/shared';
import { pool, query, queryOne } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { roomScopeSql } from '../../shared/utils/access';
import { addDaysToDate, hhmm, localParts } from '../../shared/utils/time';
import { getPlan } from '../assignments/assignments.service';
import { roomCostSummary } from '../maintenance/maintenance.repository';
import { computeOccupancy, monthRange, weekRange } from '../occupancy/occupancy.service';
import { currentAssignment, findRoomById, getRoomEquipment } from '../rooms/rooms.repository';
import { describeHours, loadOpeningHours } from '../university/university.service';
import { fmtDate, fmtDateTime, hours, money, PdfReport, pct, toCsv } from './document';

export interface ExportFile {
  filename: string;
  contentType: string;
  body: Buffer;
}

const BOOKING_TYPE_FR: Record<string, string> = {
  class: 'Cours',
  exam: 'Examen',
  event: 'Manifestation',
  defense: 'Soutenance',
  meeting: 'Réunion',
  makeup: 'Rattrapage',
  free_use: 'Utilisation libre',
};
const ROOM_TYPE_FR: Record<string, string> = {
  lecture_hall: 'Amphithéâtre',
  tutorial_room: 'Salle de TD',
  teaching_lab: 'Salle de TP',
  laboratory: 'Laboratoire',
  meeting_room: 'Salle de réunion',
  videoconference_room: 'Salle de visioconférence',
  sports_facility: 'Installation sportive',
};
const STATUS_FR: Record<string, string> = {
  reported: 'Signalé', qualified: 'Qualifié', planned: 'Planifié', in_progress: 'En cours', completed: 'Terminé',
  accepted: 'Réceptionné', cancelled: 'Annulé', available: 'Disponible', maintenance: 'En maintenance', inactive: 'Inactive',
};
const CONDITION_FR: Record<string, string> = { new: 'Neuf', good: 'Bon', fair: 'Moyen', poor: 'Mauvais', out_of_service: 'Hors service' };
const WEEKDAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];

const slug = (s: string) => s.replace(/[^A-Za-z0-9-]+/g, '_');
const pdf = (filename: string, body: Buffer): ExportFile => ({ filename, contentType: 'application/pdf', body });
const csv = (filename: string, body: Buffer): ExportFile => ({ filename, contentType: 'text/csv; charset=utf-8', body });

// ---------------------------------------------------------------------------
// D-01 — room fact sheet: characteristics, equipment, inventory, maintenance history
// ---------------------------------------------------------------------------
export async function roomFactSheet(roomId: string): Promise<ExportFile> {
  const room = await findRoomById(pool, roomId);
  if (!room) throw AppError.notFound('Salle');
  const [equipment, assignment, hoursMap, assets, tickets, cost] = await Promise.all([
    getRoomEquipment(pool, roomId),
    currentAssignment(pool, roomId, env.APP_TIMEZONE),
    loadOpeningHours(pool, [room.buildingId]),
    query<{ inventoryNumber: string; designation: string; condition: string; entryDate: string }>(
      pool,
      `SELECT inventory_number AS "inventoryNumber", designation, condition, to_char(entry_date, 'YYYY-MM-DD') AS "entryDate"
         FROM inventory_assets WHERE room_id = $1 ORDER BY inventory_number`,
      [roomId],
    ),
    query<{ ticketNumber: string; title: string; urgency: string; status: string; createdAt: Date; acceptedAt: Date | null; cost: number | null }>(
      pool,
      `SELECT ticket_number AS "ticketNumber", title, urgency, status, created_at AS "createdAt", accepted_at AS "acceptedAt",
              COALESCE(final_cost, CASE WHEN quote_approved THEN quote_amount END)::float AS cost
         FROM maintenance_tickets WHERE room_id = $1 ORDER BY created_at DESC`,
      [roomId],
    ),
    roomCostSummary(pool, roomId),
  ]);
  const r = new PdfReport(`Fiche salle ${room.code} — ${room.name}`, `${room.buildingName} · ${room.owner.kind === 'rectorate' ? 'Salle centrale du rectorat' : room.owner.facultyName ?? ''}`);
  r.section('Caractéristiques').keyValues([
    ['Code', room.code],
    ['Type', ROOM_TYPE_FR[room.type] ?? room.type],
    ['Bâtiment / étage', `${room.buildingCode} — étage ${room.floor}`],
    ['Propriétaire (RG-01)', room.owner.kind === 'rectorate' ? 'Rectorat (salle centrale)' : `${room.owner.facultyName} (${room.owner.facultyCode})`],
    ['Capacité nominale', room.capacity],
    ['Capacité maximale', room.maxCapacity],
    ['Capacité en examen (RG-07)', `${room.examCapacity}${room.examCapacityOverride === null ? ' (par défaut)' : ''}`],
    ['Surface', room.areaM2 ? `${room.areaM2} m²` : '—'],
    ['Statut', STATUS_FR[room.status] ?? room.status],
    ['Horaires (RG-05)', describeHours(hoursMap.get(room.buildingId)!.days)],
    [
      'Attribution en cours',
      assignment
        ? `${assignment.semesterCode} — ${
            assignment.mode === 'department'
              ? assignment.departmentName
              : assignment.mode === 'shared'
                ? `partagée : ${assignment.slots.map((s) => `${s.departmentName} ${WEEKDAYS[s.weekday].slice(0, 3)}. ${s.start}–${s.end}`).join(' ; ')}`
                : 'gardée par la faculté'
          }`
        : 'Aucune attribution publiée',
    ],
  ]);
  r.section('Équipements').table(
    [{ header: 'Équipement', width: 3 }, { header: 'Quantité', width: 1, align: 'right' }],
    equipment.map((e) => [e.label, e.quantity]),
    'Aucun équipement',
  );
  r.section(`Inventaire du mobilier (${assets.length} bien(s))`).table(
    [{ header: 'N° inventaire (R7 MGx)', width: 2 }, { header: 'Désignation', width: 3 }, { header: 'État', width: 1 }, { header: 'Entrée', width: 1 }],
    assets.map((a) => [a.inventoryNumber, a.designation, CONDITION_FR[a.condition] ?? a.condition, a.entryDate]),
    'Aucun bien inventorié',
  );
  r.section(`Historique de maintenance — coût cumulé ${money(cost.totalCost)}`).table(
    [
      { header: 'Ticket', width: 1.4 },
      { header: 'Objet', width: 3 },
      { header: 'Urgence', width: 1 },
      { header: 'Statut', width: 1 },
      { header: 'Déclaré', width: 1.3 },
      { header: 'Coût', width: 1, align: 'right' },
    ],
    tickets.map((t) => [t.ticketNumber, t.title, t.urgency, STATUS_FR[t.status] ?? t.status, fmtDate(t.createdAt), money(t.cost)]),
    'Aucune intervention',
  );
  return pdf(`fiche-salle-${slug(room.code)}.pdf`, await r.toBuffer());
}

// ---------------------------------------------------------------------------
// D-02 — weekly occupancy plan of a room (same rates as the R2 edition: shared engine)
// ---------------------------------------------------------------------------
export async function weeklyPlan(user: RequestUser, roomId: string, week?: string): Promise<ExportFile> {
  const room = await findRoomById(pool, roomId);
  if (!room) throw AppError.notFound('Salle');
  const { from, to, firstDay } = weekRange(week);
  const [occupancy, bookings] = await Promise.all([
    computeOccupancy(from, to, { roomId }),
    query<{ title: string; bookingType: string; status: string; startsAt: Date; endsAt: Date; isEdt: boolean; usageStatus: string; callOpened: boolean }>(
      pool,
      `SELECT bk.title, bk.booking_type AS "bookingType", bk.status, bk.starts_at AS "startsAt", bk.ends_at AS "endsAt", bk.is_edt AS "isEdt",
              bk.usage_status AS "usageStatus", EXISTS (SELECT 1 FROM r2_call_events ce WHERE ce.booking_id = bk.id) AS "callOpened"
         FROM bookings bk WHERE bk.room_id = $1 AND bk.status IN ('confirmed', 'requested', 'pending_arbitration')
          AND bk.period && tstzrange($2::timestamptz, $3::timestamptz, '[)') ORDER BY bk.starts_at`,
      [roomId, from, to],
    ),
  ]);
  void user;
  const r = new PdfReport(`Plan d'occupation — ${room.code}`, `Semaine du ${fmtDate(from)} au ${fmtDate(new Date(to.getTime() - 1))}`);
  const t = occupancy.totals;
  r.section('Taux de la semaine').keyValues([
    ['Heures ouvertes', hours(t.availableHours)],
    ['Heures réservées', hours(t.reservedHours)],
    ['Taux réservé', pct(t.reservedRate)],
    ['Heures réellement utilisées', hours(t.usedHours)],
    ['Taux réel (RG-11)', pct(t.actualRate)],
  ]);
  r.paragraph(occupancy.definition);
  for (let i = 0; i < 7; i++) {
    const day = addDaysToDate(firstDay, i);
    const list = bookings.filter((b) => localParts(b.startsAt, env.APP_TIMEZONE).date === day);
    r.section(`${WEEKDAYS[i]} ${day}`).table(
      [{ header: 'Horaire', width: 1.2 }, { header: 'Motif', width: 1.2 }, { header: 'Intitulé', width: 3 }, { header: 'Statut', width: 1 }, { header: 'Utilisation', width: 1.2 }],
      list.map((b) => [
        `${hhmm(localParts(b.startsAt, env.APP_TIMEZONE).minute)}–${hhmm(localParts(b.endsAt, env.APP_TIMEZONE).minute)}`,
        `${BOOKING_TYPE_FR[b.bookingType] ?? b.bookingType}${b.isEdt ? ' (EDT)' : ''}`,
        b.title,
        b.status === 'confirmed' ? 'Confirmée' : b.status === 'requested' ? 'Demandée' : 'En arbitrage',
        b.status !== 'confirmed' ? '' : b.isEdt ? (b.callOpened ? 'Appel ouvert' : new Date(b.startsAt) < new Date() ? 'Non utilisée' : '—') : b.usageStatus === 'used' ? 'Utilisée' : b.usageStatus === 'not_used' ? 'Non utilisée' : '—',
      ]),
      'Libre',
    );
  }
  return pdf(`plan-occupation-${slug(room.code)}-${firstDay}.pdf`, await r.toBuffer());
}

// ---------------------------------------------------------------------------
// D-03 — inventory by room or by building (PDF / CSV)
// ---------------------------------------------------------------------------
export async function inventoryExport(format: ExportFormat, roomId?: string, buildingId?: string): Promise<ExportFile> {
  const target = roomId
    ? await queryOne<{ label: string; code: string }>(pool, `SELECT r.code || ' — ' || r.name AS label, r.code FROM rooms r WHERE r.id = $1`, [roomId])
    : await queryOne<{ label: string; code: string }>(pool, `SELECT b.code || ' — ' || b.name AS label, b.code FROM buildings b WHERE b.id = $1`, [buildingId]);
  if (!target) throw AppError.notFound(roomId ? 'Salle' : 'Bâtiment');
  const rows = await query<{ inventoryNumber: string; designation: string; category: string; condition: string; entryDate: string; roomCode: string; buildingCode: string; unitValue: number | null; moves: number }>(
    pool,
    `SELECT a.inventory_number AS "inventoryNumber", a.designation, a.category, a.condition, to_char(a.entry_date, 'YYYY-MM-DD') AS "entryDate",
            r.code AS "roomCode", b.code AS "buildingCode", a.unit_value::float AS "unitValue",
            (SELECT count(*)::int FROM inventory_movements m WHERE m.asset_id = a.id AND m.from_room_id IS NOT NULL) AS moves
       FROM inventory_assets a JOIN rooms r ON r.id = a.room_id JOIN buildings b ON b.id = r.building_id
      WHERE ${roomId ? 'a.room_id = $1' : 'r.building_id = $1'}
      ORDER BY b.code, r.code, a.inventory_number`,
    [roomId ?? buildingId],
  );
  const name = `inventaire-${roomId ? 'salle' : 'batiment'}-${slug(target.code)}`;
  if (format === 'csv') {
    return csv(
      `${name}.csv`,
      toCsv(
        ['numero_inventaire', 'designation', 'categorie', 'etat', 'date_entree', 'batiment', 'local', 'valeur_unitaire', 'deplacements'],
        rows.map((a) => [a.inventoryNumber, a.designation, a.category, CONDITION_FR[a.condition] ?? a.condition, a.entryDate, a.buildingCode, a.roomCode, a.unitValue, a.moves]),
      ),
    );
  }
  const r = new PdfReport(`Inventaire du mobilier — ${target.label}`, `${rows.length} bien(s)`);
  const byRoom = new Map<string, typeof rows>();
  for (const a of rows) byRoom.set(a.roomCode, [...(byRoom.get(a.roomCode) ?? []), a]);
  for (const [roomCode, list] of byRoom) {
    r.section(`Local ${roomCode} (${list.length})`).table(
      [{ header: 'N° inventaire', width: 2 }, { header: 'Désignation', width: 3 }, { header: 'Catégorie', width: 1.3 }, { header: 'État', width: 1 }, { header: 'Entrée', width: 1.1 }, { header: 'Dépl.', width: 0.6, align: 'right' }],
      list.map((a) => [a.inventoryNumber, a.designation, a.category, CONDITION_FR[a.condition] ?? a.condition, a.entryDate, a.moves]),
    );
  }
  if (!rows.length) r.paragraph('Aucun bien inventorié.');
  return pdf(`${name}.pdf`, await r.toBuffer());
}

// ---------------------------------------------------------------------------
// D-04 — monthly occupancy report: reserved vs actual rate per room, peak hours, underused rooms
// ---------------------------------------------------------------------------
export async function monthlyReport(user: RequestUser, format: ExportFormat, month: string, filters: { buildingId?: string; facultyId?: string }): Promise<ExportFile> {
  const { from, to } = monthRange(month);
  const occupancy = await computeOccupancy(from, to, { roomSql: (p) => roomScopeSql(user, p, 'r'), ...filters });
  const name = `rapport-occupation-${month}`;
  if (format === 'csv') {
    return csv(
      `${name}.csv`,
      toCsv(
        ['salle', 'nom', 'type', 'batiment', 'faculte', 'departement', 'heures_ouvertes', 'heures_reservees', 'taux_reserve', 'heures_utilisees', 'taux_reel', 'heures_inconnues', 'reservations', 'sous_utilisee'],
        occupancy.rooms.map((x) => [
          x.roomCode, x.roomName, ROOM_TYPE_FR[x.roomType] ?? x.roomType, x.buildingCode, x.facultyCode ?? 'Rectorat', x.departmentName ?? '',
          x.availableHours, x.reservedHours, x.reservedRate, x.usedHours, x.actualRate, x.unknownHours, x.bookingCount, x.underused ? 'oui' : 'non',
        ]),
      ),
    );
  }
  const r = new PdfReport(`Rapport mensuel d'occupation — ${month}`, `${occupancy.rooms.length} salle(s) dans votre périmètre`);
  const t = occupancy.totals;
  r.section('Synthèse').keyValues([
    ['Heures ouvertes', hours(t.availableHours)],
    ['Heures réservées', `${hours(t.reservedHours)} — taux réservé ${pct(t.reservedRate)}`],
    ['Heures réellement utilisées', `${hours(t.usedHours)} — taux réel ${pct(t.actualRate)}`],
    ['Réservations confirmées', t.bookingCount],
  ]);
  r.paragraph(occupancy.definition);
  r.section('Heures de pointe').table(
    [{ header: 'Heure', width: 1 }, { header: 'Heures réservées', width: 1, align: 'right' }],
    occupancy.peakHours.slice(0, 6).map((h) => [`${String(h.hour).padStart(2, '0')}h`, hours(h.reservedHours)]),
  );
  r.section('Taux par salle').table(
    [
      { header: 'Salle', width: 1.2 }, { header: 'Type', width: 1.6 }, { header: 'Ouvert', width: 1, align: 'right' },
      { header: 'Réservé', width: 1, align: 'right' }, { header: 'Taux rés.', width: 1, align: 'right' },
      { header: 'Utilisé', width: 1, align: 'right' }, { header: 'Taux réel', width: 1, align: 'right' },
    ],
    occupancy.rooms.map((x) => [x.roomCode, ROOM_TYPE_FR[x.roomType] ?? x.roomType, hours(x.availableHours), hours(x.reservedHours), pct(x.reservedRate), hours(x.usedHours), pct(x.actualRate)]),
  );
  const underused = occupancy.rooms.filter((x) => x.underused);
  r.section(`Salles sous-utilisées (taux réservé < ${pct(occupancy.underusedThreshold)})`).table(
    [{ header: 'Salle', width: 1 }, { header: 'Bâtiment', width: 1 }, { header: 'Taux réservé', width: 1, align: 'right' }, { header: 'Taux réel', width: 1, align: 'right' }],
    underused.map((x) => [x.roomCode, x.buildingCode, pct(x.reservedRate), pct(x.actualRate)]),
    'Aucune salle sous-utilisée',
  );
  return pdf(`${name}.pdf`, await r.toBuffer());
}

// ---------------------------------------------------------------------------
// D-05 — semester assignment table: one line per room, department or shared slots
// ---------------------------------------------------------------------------
export async function assignmentTable(user: RequestUser, planId: string, format: ExportFormat): Promise<ExportFile> {
  const plan = await getPlan(user, planId);
  const lines = plan.assignments.map((a) => [
    a.room.code,
    ROOM_TYPE_FR[a.room.type] ?? a.room.type,
    a.room.capacity,
    a.room.examCapacity,
    a.mode === 'department' ? a.departmentName ?? '' : a.mode === 'shared' ? 'Amphi partagé' : 'Gardée par la faculté',
    a.slots.map((s) => `${s.departmentCode} ${WEEKDAYS[s.weekday].slice(0, 3)}. ${s.start}-${s.end}`).join(' | '),
  ]);
  const name = `attribution-${slug(plan.faculty.code)}-${slug(plan.semester.code)}`;
  if (format === 'csv') {
    return csv(`${name}.csv`, toCsv(['salle', 'type', 'capacite', 'capacite_examen', 'attribution', 'creneaux_partages'], lines));
  }
  const r = new PdfReport(
    `Attribution des salles — ${plan.faculty.name}`,
    `${plan.semester.label} (${plan.semester.code}) — ${plan.status === 'published' ? `publiée le ${fmtDateTime(plan.publishedAt!)}, version ${plan.version}` : 'brouillon non publié'}`,
  );
  r.section(`${plan.assignments.length} salle(s)`).table(
    [{ header: 'Salle', width: 1.1 }, { header: 'Type', width: 1.5 }, { header: 'Cap.', width: 0.6, align: 'right' }, { header: 'Exam.', width: 0.6, align: 'right' }, { header: 'Attribution', width: 2 }, { header: 'Créneaux partagés', width: 3 }],
    lines,
  );
  return pdf(`${name}.pdf`, await r.toBuffer());
}

