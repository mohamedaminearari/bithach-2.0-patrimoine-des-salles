/**
 * Imports the hackathon kit files into an existing database (after `npm run db:migrate`).
 *
 *   npm run kit:import                       → files of database/kit/
 *   npm run kit:import -- --dir /path/to/kit → files of the official kit
 *
 * Every file is optional; those present are imported in one transaction (all or nothing):
 *   calendrier-universitaire.json         RG-04 university calendar (semesters, holidays, vacations, exams, Ramadan)
 *   inventaire-mobilier.csv               RG-15 furniture inventory (R7 MGx numbers, rooms by code)
 *   attribution-semestre-precedent.json   AT-03 semester assignment of a faculty
 *   appels-r2.csv                         RG-11 R2 call-open file (reference_seance;ouverture_appel)
 * Rooms, departments and faculties are matched by their codes: load the registry first (seed or M1).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { calendarImportSchema } from '@r13/shared';
import { importCalendar, validateCalendar } from '../apps/api/src/modules/university/calendar.import';
import { importAssignment, importInventory, importR2Calls, type AssignmentFile } from '../apps/api/src/modules/kit/kit.import';
import { loadRootEnv } from './migrate';

export async function importKit(databaseUrl: string, dir: string, log: (m: string) => void = (m) => console.log(m)): Promise<void> {
  const file = (name: string) => path.join(dir, name);
  const has = (name: string) => existsSync(file(name));
  const text = (name: string) => readFileSync(file(name), 'utf8');
  if (!['calendrier-universitaire.json', 'inventaire-mobilier.csv', 'attribution-semestre-precedent.json', 'appels-r2.csv'].some(has)) {
    throw new Error(`Aucun fichier du kit dans ${dir}`);
  }
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    if (has('calendrier-universitaire.json')) {
      const calendar = calendarImportSchema.parse(JSON.parse(text('calendrier-universitaire.json')));
      const errors = validateCalendar(calendar);
      if (errors.length) throw new Error(`Calendrier invalide : ${errors.join(' ; ')}`);
      const r = await importCalendar(client, calendar, 'import');
      log(`✓ calendrier : ${r.semesters} semestre(s), ${r.periods} période(s), ${r.removed} retirée(s)`);
    }
    if (has('inventaire-mobilier.csv')) {
      const r = await importInventory(client, text('inventaire-mobilier.csv'), null);
      log(`✓ inventaire : ${r.created} créé(s), ${r.updated} mis à jour${r.unknownRooms.length ? `, locaux inconnus : ${[...new Set(r.unknownRooms)].join(', ')}` : ''}`);
    }
    if (has('attribution-semestre-precedent.json')) {
      const planId = await importAssignment(client, JSON.parse(text('attribution-semestre-precedent.json')) as AssignmentFile, null);
      log(`✓ attribution importée (plan ${planId})`);
    }
    if (has('appels-r2.csv')) {
      const r = await importR2Calls(client, text('appels-r2.csv'));
      log(`✓ appels R2 : ${r.recorded} enregistré(s), ${r.duplicates} déjà connu(s), ${r.unknown.length} séance(s) inconnue(s)`);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  loadRootEnv();
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  const dirArg = args.indexOf('--dir');
  const dir = path.resolve(dirArg >= 0 && args[dirArg + 1] ? args[dirArg + 1] : path.join(__dirname, 'kit'));
  importKit(url, dir)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
