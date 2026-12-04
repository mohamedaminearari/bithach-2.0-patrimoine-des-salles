/**
 * Importers for the hackathon kit files (`database/kit/`). Pure module (no environment access):
 * used by the demo seed, by `npm run kit:import` (database/kit-import.ts) and by the integration tests.
 *
 * - inventaire-mobilier.csv   numero_inventaire;designation;categorie;etat;date_entree;local;valeur_unitaire
 * - attribution-semestre-precedent.json   semester assignment of a faculty (rooms, departments, shared slots)
 * - appels-r2.csv             reference_seance;ouverture_appel  (R2 call-open file, RG-11)
 */
interface Db {
  query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

const toMinute = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};

/** Minimal `;`-separated CSV parser (quotes supported, BOM ignored). */
export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length);
  const split = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ';') {
        out.push(cur);
        cur = '';
      } else cur += ch;
    }
    out.push(cur);
    return out.map((v) => v.trim());
  };
  const [header, ...rows] = lines.map(split);
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

export interface InventoryImportResult {
  created: number;
  updated: number;
  unknownRooms: string[];
}

/** RG-15: assets keep their R7 MGx inventory number; an initial « entrée » movement is traced. */
export async function importInventory(db: Db, csv: string, actorId: string | null): Promise<InventoryImportResult> {
  const result: InventoryImportResult = { created: 0, updated: 0, unknownRooms: [] };
  const rooms = new Map((await db.query('SELECT id, code FROM rooms')).rows.map((r) => [r.code as string, r.id as string]));
  for (const row of parseCsv(csv)) {
    const roomId = rooms.get(row.local);
    if (!roomId) {
      result.unknownRooms.push(row.local);
      continue;
    }
    const existing = await db.query('SELECT id FROM inventory_assets WHERE inventory_number = $1', [row.numero_inventaire]);
    if (existing.rows.length) {
      await db.query(
        `UPDATE inventory_assets SET designation = $2, category = $3, condition = $4::asset_condition, unit_value = $5 WHERE inventory_number = $1`,
        [row.numero_inventaire, row.designation, row.categorie || 'mobilier', row.etat || 'good', row.valeur_unitaire ? Number(row.valeur_unitaire) : null],
      );
      result.updated += 1;
      continue;
    }
    const inserted = await db.query(
      `INSERT INTO inventory_assets (inventory_number, designation, category, condition, entry_date, room_id, unit_value)
       VALUES ($1, $2, $3, $4::asset_condition, $5, $6, $7) RETURNING id`,
      [row.numero_inventaire, row.designation, row.categorie || 'mobilier', row.etat || 'good', row.date_entree, roomId, row.valeur_unitaire ? Number(row.valeur_unitaire) : null],
    );
    await db.query(
      `INSERT INTO inventory_movements (asset_id, from_room_id, to_room_id, moved_at, moved_by_id, reason)
       VALUES ($1, NULL, $2, $3::date, $4, 'Entrée à l''inventaire (import R7 MGx)')`,
      [inserted.rows[0].id, roomId, row.date_entree, actorId],
    );
    result.created += 1;
  }
  return result;
}

export interface AssignmentFile {
  faculty: string;
  semester: string;
  status: 'draft' | 'published';
  publishedAt?: string;
  assignments: {
    room: string;
    mode: 'department' | 'faculty' | 'shared';
    department?: string;
    slots?: { department: string; weekday: number; start: string; end: string }[];
  }[];
}

/** Imports a semester assignment of a faculty (kit: previous semester to copy, AT-03). */
export async function importAssignment(db: Db, file: AssignmentFile, actorId: string | null): Promise<string> {
  const faculty = (await db.query('SELECT id FROM faculties WHERE code = $1', [file.faculty])).rows[0];
  const semester = (await db.query('SELECT id FROM semesters WHERE code = $1', [file.semester])).rows[0];
  if (!faculty || !semester) throw new Error(`Faculté ${file.faculty} ou semestre ${file.semester} inconnu`);
  const departments = new Map((await db.query('SELECT id, code FROM departments')).rows.map((d) => [d.code as string, d.id as string]));
  const rooms = new Map((await db.query('SELECT id, code FROM rooms')).rows.map((r) => [r.code as string, r.id as string]));
  const plan = await db.query(
    `INSERT INTO room_assignment_plans (faculty_id, semester_id, status, version, created_by_id, published_by_id, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (faculty_id, semester_id) DO UPDATE SET status = EXCLUDED.status
     RETURNING id`,
    [faculty.id, semester.id, file.status, file.status === 'published' ? 1 : 0, actorId, file.status === 'published' ? actorId : null, file.status === 'published' ? (file.publishedAt ?? new Date().toISOString()) : null],
  );
  const planId = plan.rows[0].id as string;
  await db.query('DELETE FROM room_assignments WHERE plan_id = $1', [planId]);
  for (const a of file.assignments) {
    const roomId = rooms.get(a.room);
    if (!roomId) throw new Error(`Salle ${a.room} inconnue`);
    const row = await db.query(
      `INSERT INTO room_assignments (plan_id, room_id, mode, department_id, updated_by_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [planId, roomId, a.mode, a.mode === 'department' ? departments.get(a.department ?? '') : null, actorId],
    );
    for (const s of a.slots ?? []) {
      await db.query(
        `INSERT INTO room_assignment_slots (assignment_id, department_id, weekday, start_minute, end_minute) VALUES ($1, $2, $3, $4, $5)`,
        [row.rows[0].id, departments.get(s.department), s.weekday, toMinute(s.start), toMinute(s.end)],
      );
    }
  }
  return planId;
}

export interface CallImportResult {
  recorded: number;
  duplicates: number;
  unknown: string[];
}

/** RG-11: R2 call-open file (reference of the session as sent to R13, opening time). */
export async function importR2Calls(db: Db, csv: string, apiClientCode = 'R2'): Promise<CallImportResult> {
  const client = (await db.query('SELECT id FROM api_clients WHERE code = $1', [apiClientCode])).rows[0];
  const result: CallImportResult = { recorded: 0, duplicates: 0, unknown: [] };
  for (const row of parseCsv(csv)) {
    const booking = (
      await db.query('SELECT id FROM bookings WHERE api_client_id = $1 AND external_ref = $2 AND is_edt', [client?.id ?? null, row.reference_seance])
    ).rows[0];
    if (!booking) {
      result.unknown.push(row.reference_seance);
      continue;
    }
    const res = await db.query(
      `INSERT INTO r2_call_events (booking_id, api_client_id, external_ref, opened_at, source) VALUES ($1, $2, $3, $4, 'file')
       ON CONFLICT (booking_id) DO NOTHING`,
      [booking.id, client.id, row.reference_seance, row.ouverture_appel],
    );
    if (res.rowCount) result.recorded += 1;
    else result.duplicates += 1;
  }
  return result;
}
