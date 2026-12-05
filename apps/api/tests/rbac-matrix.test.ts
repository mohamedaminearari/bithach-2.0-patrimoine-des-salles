import { beforeAll, describe, expect, it } from 'vitest';
import { as, booking, resetDatabase, slot, type Fixture } from './helpers';

/**
 * CDC §5 access matrix, checked endpoint by endpoint for every human profile. « Allowed » means
 * the request passes the access gate (any status but 401/403 — an empty body then fails the
 * validation with 400, which proves the gate let it through without creating data).
 */
let fx: Fixture;

const ROLES = ['student', 'teacher', 'roomManager', 'maintManager', 'ats', 'headInfo', 'dean', 'rector', 'labDirector'] as const;
type Role = (typeof ROLES)[number];

interface Row {
  label: string;
  method: 'get' | 'post' | 'patch' | 'put';
  path: () => string;
  body?: () => object;
  allowed: Role[];
}

const range = () => {
  const s = slot(3, 8);
  return `from=${encodeURIComponent(s.startsAt)}&to=${encodeURIComponent(new Date(new Date(s.startsAt).getTime() + 7 * 86400_000).toISOString())}`;
};

const MATRIX: Row[] = [
  { label: 'Registre — consulter une salle (◎ tous)', method: 'get', path: () => `/api/v1/rooms/${fx.rooms.td1}`, allowed: [...ROLES] },
  { label: 'Registre — modifier une salle', method: 'patch', path: () => `/api/v1/rooms/${fx.rooms.td1}`, body: () => ({ description: 'Contrôle RBAC' }), allowed: ['roomManager', 'dean', 'rector'] },
  { label: 'Registre — créer une salle', method: 'post', path: () => '/api/v1/rooms', body: () => ({}), allowed: ['roomManager', 'dean', 'rector'] },
  { label: 'Inventaire — consulter (◎ tous)', method: 'get', path: () => '/api/v1/inventory/assets', allowed: [...ROLES] },
  { label: 'Inventaire — ajouter un bien', method: 'post', path: () => '/api/v1/inventory/assets', body: () => ({}), allowed: ['roomManager', 'dean', 'rector'] },
  {
    label: 'Réservation — demander (RG-09 : pas les étudiants)',
    method: 'post',
    path: () => '/api/v1/bookings',
    body: () => ({}),
    allowed: ['teacher', 'roomManager', 'maintManager', 'ats', 'headInfo', 'dean', 'rector', 'labDirector'],
  },
  { label: 'Disponibilités — consulter (◎ tous)', method: 'get', path: () => `/api/v1/availability?${range().replace('from', 'startsAt').replace('&to', '&endsAt')}`, allowed: [...ROLES] },
  { label: 'Attribution — consulter', method: 'get', path: () => '/api/v1/assignments/plans', allowed: ['roomManager', 'headInfo', 'dean', 'rector'] },
  { label: 'Attribution — préparer', method: 'post', path: () => '/api/v1/assignments/plans', body: () => ({}), allowed: ['roomManager', 'headInfo', 'dean', 'rector'] },
  { label: 'Attribution — publier (N2 / N3)', method: 'post', path: () => `/api/v1/assignments/plans/${fx.planId}/publish`, body: () => ({}), allowed: ['dean', 'rector'] },
  { label: 'Échanges — consulter (N1 / N2)', method: 'get', path: () => '/api/v1/exchanges', allowed: ['headInfo', 'dean'] },
  { label: 'Échanges — transmettre (N1)', method: 'post', path: () => '/api/v1/exchanges', body: () => ({}), allowed: ['headInfo'] },
  { label: 'Tableau de bord — faculté', method: 'get', path: () => `/api/v1/dashboards/faculty?${range()}`, allowed: ['roomManager', 'dean', 'rector'] },
  { label: 'Tableau de bord — département', method: 'get', path: () => `/api/v1/dashboards/department?${range()}&departmentId=${fx.departments.info}`, allowed: ['headInfo', 'dean', 'rector'] },
  { label: 'Tableau de bord — maintenance', method: 'get', path: () => '/api/v1/dashboards/maintenance', allowed: ['maintManager', 'ats', 'dean', 'rector'] },
  { label: 'Tableau de bord — rectorat', method: 'get', path: () => `/api/v1/dashboards/rectorate?${range()}`, allowed: ['rector'] },
  { label: 'Taux d’occupation (D-04)', method: 'get', path: () => `/api/v1/occupancy?${range()}`, allowed: ['roomManager', 'headInfo', 'dean', 'rector'] },
  { label: 'Calendrier universitaire — consulter (◎ tous)', method: 'get', path: () => '/api/v1/university/calendar', allowed: [...ROLES] },
  { label: 'Calendrier universitaire — importer', method: 'put', path: () => '/api/v1/admin/university-calendar', body: () => ({}), allowed: ['rector'] },
  { label: 'Dérogation au calendrier (N2 / N3)', method: 'post', path: () => '/api/v1/university/derogations', body: () => ({}), allowed: ['dean', 'rector'] },
  { label: 'Règles chiffrées — modifier', method: 'put', path: () => '/api/v1/admin/rule-settings', body: () => ({ bookingMinNoticeHours: 24 }), allowed: ['rector'] },
  { label: 'Horloge de démonstration', method: 'post', path: () => '/api/v1/admin/clock/advance', body: () => ({}), allowed: ['dean', 'rector'] },
  { label: 'Journal d’audit (RG-16)', method: 'get', path: () => '/api/v1/admin/audit-logs', allowed: ['dean', 'rector'] },
  { label: 'Comptes utilisateurs', method: 'get', path: () => '/api/v1/admin/users', allowed: ['dean', 'rector'] },
];

beforeAll(async () => {
  fx = await resetDatabase();
});

describe('access matrix (CDC §5)', () => {
  for (const row of MATRIX) {
    describe(row.label, () => {
      it.each(ROLES.map((r) => [r, row.allowed.includes(r)] as const))('%s → allowed: %s', async (role, allowed) => {
        const client = await as(fx.users[role].email);
        const req = row.method === 'get' ? client.get(row.path()) : client[row.method](row.path(), row.body?.() ?? {});
        const res = await req;
        expect(res.status).toBeLessThan(500);
        if (allowed) expect([401, 403]).not.toContain(res.status);
        else expect(res.status).toBe(403);
      });
    });
  }
});

describe('no cross-scope access by changing identifiers', () => {
  it('a room manager cannot edit a room of another faculty', async () => {
    const res = await (await as(fx.users.otherRoomManager.email)).patch(`/api/v1/rooms/${fx.rooms.td1}`, { description: 'x' });
    expect(res.status).toBe(403);
  });

  it('a dean cannot read the assignment plan of another faculty', async () => {
    expect((await (await as(fx.users.otherDean.email)).get(`/api/v1/assignments/plans/${fx.planId}`)).status).toBe(403);
  });

  it('the head of MATH cannot approve a booking of an INFO room (RG-03)', async () => {
    const req = await (await as(fx.users.teacher.email)).post('/api/v1/bookings', booking(fx.rooms.td1, slot(5, 9), { bookingType: 'meeting', headcount: 10 }));
    expect(req.status).toBe(202);
    const id = req.body.data.booking.id;
    expect((await (await as(fx.users.headMath.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(403);
    expect((await (await as(fx.users.otherDean.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(403);
    expect((await (await as(fx.users.headInfo.email)).post(`/api/v1/bookings/${id}/approve`, {})).status).toBe(200);
  });

  it('a dean cannot grant a derogation for a room of another faculty', async () => {
    const res = await (await as(fx.users.otherDean.email)).post('/api/v1/university/derogations', {
      onDate: new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10),
      roomId: fx.rooms.td1,
      reason: 'Tentative hors périmètre',
    });
    expect(res.status).toBe(403);
  });

  it('a maintenance agent cannot add inventory assets', async () => {
    const res = await (await as(fx.users.ats.email)).post('/api/v1/inventory/assets', {
      inventoryNumber: 'MGX-FST-2024-09999',
      designation: 'Armoire',
      entryDate: '2024-01-10',
      roomId: fx.rooms.td1,
    });
    expect(res.status).toBe(403);
  });
});
