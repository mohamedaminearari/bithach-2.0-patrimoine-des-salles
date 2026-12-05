/**
 * Demo data seeding.
 *
 *   npm run db:seed            → seeds only if the database has no users yet
 *   npm run db:seed -- --force → seeds even if data exists (may fail on unique constraints)
 *   npm run db:reset           → truncates every business table, then seeds
 *
 * Refuses to run when NODE_ENV=production: demo accounts share a public password.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { loadRootEnv, runMigrations } from '../migrate';
import { createRng, DEMO_PASSWORD, type SeedContext } from './context';
import { seedBuildings } from './buildings.seed';
import { seedUsers, DEMO_API_KEYS } from './users.seed';
import { seedExchanges } from './exchanges.seed';
import { seedRooms } from './rooms.seed';
import { seedMaintenance } from './maintenance.seed';
import { seedBookings } from './bookings.seed';
import { seedPropertyExtras } from './property.seed';
import { seedCalendar, seedInventory, seedPreviousAssignment, seedTimetableGrids } from './v2.seed';

const BUSINESS_TABLES = [
  'department_exchanges',
  'inventory_movements',
  'inventory_assets',
  'r2_call_events',
  'email_outbox',
  'calendar_derogations',
  'room_assignment_slots',
  'room_assignments',
  'room_assignment_plans',
  'semesters',
  'calendar_periods',
  'building_opening_hours',
  'department_timetable_slots',
  'booking_checkins',
  'booking_qr_tokens',
  'building_assessment_findings',
  'building_assessments',
  'property_documents',
  'building_floors',
  'maintenance_expenses',
  'preventive_tasks',
  'maintenance_contract_buildings',
  'maintenance_contracts',
  'campuses',
  'audit_logs',
  'booking_series_occurrences',
  'booking_series',
  'notifications',
  'attachments',
  'arbitration_conflicts',
  'arbitrations',
  'booking_events',
  'bookings',
  'room_blocks',
  'interventions',
  'maintenance_ticket_events',
  'maintenance_tickets',
  'api_clients',
  'refresh_tokens',
  'room_equipment',
  'rooms',
  'user_buildings',
  'users',
  'buildings',
  'departments',
  'faculties',
];

export async function seedDatabase(
  databaseUrl: string,
  options: { reset?: boolean; force?: boolean; log?: (m: string) => void } = {},
): Promise<boolean> {
  const log = options.log ?? ((m: string) => console.log(m));
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed demo data in production (NODE_ENV=production).');
  }
  await runMigrations(databaseUrl, log);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if (options.reset) {
      await client.query(`TRUNCATE ${BUSINESS_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
      await client.query(`ALTER SEQUENCE maintenance_ticket_seq RESTART WITH 1`);
      // CASCADE also empties tables referencing users (priority_rules.updated_by_id):
      // restore the reference data (idempotent migration).
      await client.query(readFileSync(path.resolve(__dirname, '../migrations/002_reference_data.sql'), 'utf8'));
      await client.query(readFileSync(path.resolve(__dirname, '../migrations/007_v2_reference_data.sql'), 'utf8'));
      await client.query('UPDATE app_clock SET offset_seconds = 0');
      log('✓ business tables truncated, reference data restored');
    } else if (!options.force) {
      const { rows } = await client.query<{ count: string }>('SELECT count(*) FROM users');
      if (Number(rows[0].count) > 0) {
        log('• database already contains data — skipping seed (use db:reset to start over)');
        return false;
      }
    }

    const ctx: SeedContext = {
      tz: process.env.APP_TIMEZONE || 'Africa/Algiers',
      facultyId: '',
      faculties: {},
      departments: {},
      buildings: {},
      users: {},
      rooms: {},
      roomUnavailable: {},
      rng: createRng(13013),
    };

    await client.query('BEGIN');
    await seedBuildings(client, ctx);
    await seedUsers(client, ctx);
    await seedExchanges(client, ctx);
    await seedRooms(client, ctx);
    await seedCalendar(client, ctx);
    await seedTimetableGrids(client, ctx);
    await seedPreviousAssignment(client, ctx);
    await seedInventory(client, ctx);
    await seedMaintenance(client, ctx);
    await seedBookings(client, ctx);
    await seedPropertyExtras(client, log);
    await client.query('COMMIT');

    const counts = await client.query<{ t: string; n: string }>(`
      SELECT 'faculties' t, count(*)::text n FROM faculties
      UNION ALL SELECT 'departments', count(*)::text FROM departments
      UNION ALL SELECT 'buildings', count(*)::text FROM buildings
      UNION ALL SELECT 'rooms', count(*)::text FROM rooms
      UNION ALL SELECT 'central rooms', count(*)::text FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE b.faculty_id IS NULL
      UNION ALL SELECT 'rooms en maintenance', count(*)::text FROM rooms WHERE status = 'maintenance'
      UNION ALL SELECT 'inventory assets', count(*)::text FROM inventory_assets
      UNION ALL SELECT 'bookings', count(*)::text FROM bookings
      UNION ALL SELECT 'R2 sessions', count(*)::text FROM bookings WHERE is_edt
      UNION ALL SELECT 'maintenance tickets', count(*)::text FROM maintenance_tickets
      UNION ALL SELECT 'overdue tickets', count(*)::text FROM maintenance_tickets WHERE escalation_level > 0
      UNION ALL SELECT 'calendar periods', count(*)::text FROM calendar_periods
      UNION ALL SELECT 'users', count(*)::text FROM users
      UNION ALL SELECT 'pending arbitrations', count(*)::text FROM arbitrations WHERE status = 'pending'`);
    log(`✓ demo data seeded: ${counts.rows.map((r) => `${r.n} ${r.t}`).join(', ')}`);
    if (ctx.r2Stats) {
      log(`  R2 call file: ${ctx.r2Stats.pastSessions} past sessions, ${ctx.r2Stats.withCall} with an opened call, ${ctx.r2Stats.withoutCall} without`);
    }
    log(`  demo password for every account: ${DEMO_PASSWORD}`);
    log(`  demo API keys: R2=${DEMO_API_KEYS.R2}  R6=${DEMO_API_KEYS.R6}  N1=${DEMO_API_KEYS.N1}`);
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

/**
 * Adds the property / contract demo data to an already seeded database (idempotent).
 * Used after upgrading an existing installation: `npm run db:seed:extras`.
 */
export async function seedExtras(databaseUrl: string, log: (m: string) => void = (m) => console.log(m)): Promise<boolean> {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production (NODE_ENV=production).');
  await runMigrations(databaseUrl, log);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN');
    const done = await seedPropertyExtras(client, log);
    await client.query('COMMIT');
    return done;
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
  const run = args.includes('--extras')
    ? seedExtras(url)
    : seedDatabase(url, { reset: args.includes('--reset'), force: args.includes('--force') });
  run
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
