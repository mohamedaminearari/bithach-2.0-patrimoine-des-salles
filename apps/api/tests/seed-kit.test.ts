import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { seedDatabase } from '../../../database/seeds';
import { DEMO_PASSWORD } from '../../../database/seeds/context';
import { DEMO_API_KEYS, DEMO_DOMAIN } from '../../../database/seeds/users.seed';
import { pool } from '../src/config/database';
import { invalidateSettingsCache } from '../src/modules/settings/settings.service';
import { clearTokens, getApp } from './helpers';

/**
 * The kit-shaped demo data (CDC §3 « Kit de données ») loaded by `npm run db:reset`, checked
 * against the characteristics the 12-minute demo relies on, plus the N-01 performance target
 * (search and availability under 300 ms on the full data set).
 */
const login = async (local: string) => {
  const res = await request(getApp()).post('/api/v1/auth/login').send({ email: `${local}@${DEMO_DOMAIN}`, password: DEMO_PASSWORD });
  expect(res.status).toBe(200);
  return res.body.data.accessToken as string;
};
const count = async (sql: string, params: unknown[] = []) => (await pool.query<{ n: number }>(sql, params)).rows[0].n;

beforeAll(async () => {
  clearTokens();
  await seedDatabase(process.env.DATABASE_URL!, { reset: true, log: () => undefined });
  invalidateSettingsCache();
}, 180_000);

describe('kit characteristics', () => {
  it('registry: 8 faculties, central rooms of the rectorate, exam capacities', async () => {
    expect(await count('SELECT count(*)::int AS n FROM faculties')).toBe(8);
    expect(await count(`SELECT count(*)::int AS n FROM rooms r JOIN buildings b ON b.id = r.building_id WHERE b.faculty_id IS NULL`)).toBe(2);
    expect(await count('SELECT count(*)::int AS n FROM rooms')).toBeGreaterThanOrEqual(40);
    expect(await count(`SELECT count(*)::int AS n FROM rooms WHERE effective_exam_capacity(exam_capacity, capacity) >= capacity`)).toBe(0);
    expect(await count('SELECT count(*)::int AS n FROM inventory_assets')).toBe(300);
    expect(await count(`SELECT count(*)::int AS n FROM inventory_assets WHERE inventory_number !~ '^MGX-[A-Z0-9]+-[0-9]{4}-[0-9]{5}$'`)).toBe(0);
    expect(await count(`SELECT count(DISTINCT asset_id)::int AS n FROM inventory_movements WHERE from_room_id IS NOT NULL`)).toBe(3);
  });

  it('calendar of the year and the published assignment of the previous semester', async () => {
    expect(await count(`SELECT count(*)::int AS n FROM calendar_periods WHERE kind = 'holiday'`)).toBeGreaterThan(0);
    expect(await count(`SELECT count(*)::int AS n FROM calendar_periods WHERE kind = 'ramadan'`)).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM room_assignment_plans WHERE status = 'published'`)).toBeGreaterThanOrEqual(1);
    expect(await count(`SELECT count(*)::int AS n FROM room_assignments WHERE mode = 'shared'`)).toBeGreaterThanOrEqual(1);
    expect(await count(`SELECT count(*)::int AS n FROM department_timetable_slots WHERE grid = 'ramadan'`)).toBeGreaterThan(0);
  });

  it('R2 history: 20 past sessions without an opened call (RG-11 demo)', async () => {
    const without = await count(
      `SELECT count(*)::int AS n FROM bookings b WHERE b.is_edt AND b.status = 'confirmed' AND b.ends_at < now()
          AND NOT EXISTS (SELECT 1 FROM r2_call_events e WHERE e.booking_id = b.id)`,
    );
    expect(without).toBe(20);
  });

  it('maintenance: an overdue ticket and a pending inter-department arbitration', async () => {
    expect(await count(`SELECT count(*)::int AS n FROM maintenance_tickets WHERE escalation_level > 0`)).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM arbitrations WHERE status = 'pending'`)).toBe(1);
  });

  it('demo accounts of every profile log in; service accounts cannot', async () => {
    for (const local of ['etudiant', 'enseignant', 'enseignant2', 'gestionnaire.salles', 'resp.maintenance', 'ats', 'chef.departement', 'chef.math', 'doyen', 'rectorat', 'directeur.labo']) {
      expect(await login(local)).toBeTruthy();
    }
    const svc = await request(getApp()).post('/api/v1/auth/login').send({ email: `svc.r2@${DEMO_DOMAIN}`, password: DEMO_PASSWORD });
    expect(svc.status).toBe(401);
  });

  it('a third breakdown of A-AMPHI1 triggers the recurrence alert (demo step)', async () => {
    const token = await login('enseignant');
    const room = await pool.query<{ id: string }>(`SELECT id FROM rooms WHERE code = 'A-AMPHI1'`);
    const res = await request(getApp())
      .post('/api/v1/maintenance/tickets')
      .set('Authorization', `Bearer ${token}`)
      .field('roomId', room.rows[0].id)
      .field('title', 'Sonorisation coupée')
      .field('description', 'Le micro ne fonctionne plus pendant le cours')
      .field('urgency', 'important')
      .field('category', 'audiovisual');
    expect(res.status).toBe(201);
    expect(res.body.data.isRecurrent).toBe(true);
  });
});

describe('N-01 — response time on the kit data', () => {
  const timed = async (fn: () => Promise<request.Response>) => {
    await fn(); // warm-up (connection pool, caches of the first call)
    const samples: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const t = performance.now();
      const res = await fn();
      samples.push(performance.now() - t);
      expect(res.status).toBe(200);
    }
    return samples.sort((a, b) => a - b)[2]; // median
  };

  it('room search with an availability window answers in under 300 ms', async () => {
    const token = await login('enseignant');
    const start = new Date(Date.now() + 3 * 86400_000);
    start.setUTCHours(9, 0, 0, 0);
    const end = new Date(start.getTime() + 90 * 60_000);
    const median = await timed(() =>
      request(getApp())
        .get(`/api/v1/rooms?availableFrom=${encodeURIComponent(start.toISOString())}&availableTo=${encodeURIComponent(end.toISOString())}&minCapacity=30&equipment=projector&pageSize=50`)
        .set('Authorization', `Bearer ${token}`),
    );
    expect(median).toBeLessThan(300);
  });

  it('AP-02 availability check of every room answers in under 300 ms', async () => {
    const rooms = await pool.query<{ id: string }>(`SELECT id FROM rooms ORDER BY code LIMIT 40`);
    const start = new Date(Date.now() + 4 * 86400_000);
    start.setUTCHours(8, 0, 0, 0);
    const slots = [0, 2, 4].map((h) => ({
      startsAt: new Date(start.getTime() + h * 3600_000).toISOString(),
      endsAt: new Date(start.getTime() + (h + 1.5) * 3600_000).toISOString(),
    }));
    const median = await timed(() =>
      request(getApp()).post('/api/v1/availability/check').set('X-API-Key', DEMO_API_KEYS.R2).send({ roomIds: rooms.rows.map((r) => r.id), slots }),
    );
    expect(median).toBeLessThan(300);
  });
});
