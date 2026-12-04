import type { CalendarImportInput } from '@r13/shared';
import { importCalendar } from '../../apps/api/src/modules/university/calendar.import';
import { importAssignment, importInventory, type AssignmentFile } from '../../apps/api/src/modules/kit/kit.import';
import { readKit, readKitText, type KitReferentiel, type SeedFn } from './context';

const minute = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};

/** RG-04: university calendar of the kit (semesters, holidays, vacations, exam periods, Ramadan). */
export const seedCalendar: SeedFn = async (client) => {
  const calendar = readKit<CalendarImportInput>('calendrier-universitaire.json');
  await importCalendar(client, { ...calendar, mode: calendar.mode ?? 'replace' }, 'kit');
};

/** Department timetables: normal grid and Ramadan grid (RG-04: EDT sessions follow the Ramadan grid). */
export const seedTimetableGrids: SeedFn = async (client, ctx) => {
  const kit = readKit<KitReferentiel>('referentiel.json');
  for (const departmentId of Object.values(ctx.departments)) {
    for (const grid of ['normal', 'ramadan'] as const) {
      let index = 1;
      for (const [start, end] of kit.timetableGrids[grid]) {
        await client.query(
          'INSERT INTO department_timetable_slots (department_id, grid, slot_index, start_minute, end_minute) VALUES ($1, $2, $3, $4, $5)',
          [departmentId, grid, index++, minute(start), minute(end)],
        );
      }
    }
  }
};

/**
 * AT-03: published assignment of the previous semester (kit), to be copied by the faculty for the
 * next semester during the demo (W1). Returns nothing: R2 sessions of the seed use this plan.
 */
export const seedPreviousAssignment: SeedFn = async (client, ctx) => {
  const file = readKit<AssignmentFile>('attribution-semestre-precedent.json');
  await importAssignment(client, file, ctx.users.dean);
  await client.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, reason, after_state, created_at)
     SELECT $1, 'assignment.published', 'room_assignment_plan', p.id, '{"source":"kit"}', 'Attribution du semestre publiée', '{"status":"published","version":1}', p.published_at
       FROM room_assignment_plans p WHERE p.faculty_id = $2`,
    [ctx.users.dean, ctx.facultyId],
  );
};

/** RG-15: 300 furniture assets of the kit (R7 MGx inventory numbers), each with its entry movement. */
export const seedInventory: SeedFn = async (client, ctx) => {
  const result = await importInventory(client, readKitText('inventaire-mobilier.csv'), ctx.users.roomManager);
  if (result.unknownRooms.length) throw new Error(`Inventaire : locaux inconnus ${result.unknownRooms.join(', ')}`);
  // A few historical moves so that the history is visible from the start.
  const moves: [string, string, string][] = [
    ['B-101', 'B-102', 'Réaménagement des salles de TD'],
    ['C-INFO1', 'C-INFO2', 'Remplacement d’un poste défectueux'],
    ['A-AMPHI3', 'A-AMPHI4', 'Prêt de matériel de sonorisation'],
  ];
  for (const [from, to, reason] of moves) {
    const asset = await client.query<{ id: string }>(
      `SELECT a.id FROM inventory_assets a JOIN rooms r ON r.id = a.room_id WHERE r.code = $1 ORDER BY a.inventory_number LIMIT 1`,
      [from],
    );
    if (!asset.rows[0]) continue;
    await client.query('UPDATE inventory_assets SET room_id = $2 WHERE id = $1', [asset.rows[0].id, ctx.rooms[to].id]);
    await client.query(
      `INSERT INTO inventory_movements (asset_id, from_room_id, to_room_id, moved_at, moved_by_id, reason)
       VALUES ($1, $2, $3, now() - interval '20 days', $4, $5)`,
      [asset.rows[0].id, ctx.rooms[from].id, ctx.rooms[to].id, ctx.users.roomManager, reason],
    );
  }
};
