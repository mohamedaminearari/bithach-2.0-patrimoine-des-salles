import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, PNG_BYTES, resetDatabase, type Fixture } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await resetDatabase();
});

const YEAR = new Date().getUTCFullYear();

describe('property registry hierarchy', () => {
  it('links University → Campus → Building → Floor → Room without duplicating rooms', async () => {
    const rector = await as(fx.users.rector.email);
    const campus = await rector.post('/api/v1/property/campuses', { code: 'SIDI-AMAR', name: 'Campus de Sidi Amar', city: 'Annaba', latitude: 36.8133, longitude: 7.7172 });
    expect(campus.status).toBe(201);
    expect(campus.body.data).toMatchObject({ code: 'SIDI-AMAR', universityName: 'Université Badji Mokhtar — Annaba', buildingCount: 0 });
    expect((await rector.post('/api/v1/property/campuses', { code: 'SIDI-AMAR', name: 'Doublon' })).status).toBe(409);

    const ats = await as(fx.users.ats.email);
    const patched = await ats.patch(`/api/v1/property/buildings/${fx.buildings.a}`, { campusId: campus.body.data.id, constructionYear: 1998, grossAreaM2: 5400 });
    expect(patched.status).toBe(200);
    expect(patched.body.data.building).toMatchObject({ constructionYear: 1998, grossAreaM2: 5400, campus: { code: 'SIDI-AMAR' } });

    const tree = (await ats.get('/api/v1/property/tree')).body.data;
    expect(tree.universities).toHaveLength(1);
    const sidiAmar = tree.universities[0].campuses[0];
    expect(sidiAmar.buildings.map((b: { code: string }) => b.code)).toEqual(['A']);
    expect(tree.unassigned.map((b: { code: string }) => b.code)).toEqual(['B', 'R']); // R = rectorate building (central rooms)
    // SA-01 / RG-01: université → faculté / rectorat → bâtiment.
    const owners = Object.fromEntries(tree.owners.map((o: { code: string | null; kind: string; buildings: { code: string }[] }) => [o.code ?? o.kind, o.buildings.map((x) => x.code)]));
    expect(owners).toEqual({ rectorate: ['R'], FST: ['A', 'B'], FDR: [] });
    expect(sidiAmar.buildings[0].owner).toMatchObject({ kind: 'faculty', code: 'FST' });
    // Bloc A declares 2 levels; its 5 rooms sit on level 1.
    expect(sidiAmar.buildings[0].floors).toEqual([
      { level: 0, label: null, roomCount: 0 },
      { level: 1, label: null, roomCount: 5 },
    ]);

    const detail = (await ats.get(`/api/v1/property/buildings/${fx.buildings.a}`)).body.data;
    expect(detail.canManage).toBe(true);
    const level1 = detail.floors.find((f: { level: number }) => f.level === 1);
    expect(level1.rooms.map((r: { id: string }) => r.id)).toContain(fx.rooms.td1);
    expect(level1.totalCapacity).toBe(40 + 40 + 45 + 200 + 20);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM rooms WHERE building_id = $1`, [fx.buildings.a]);
    expect(level1.rooms.length).toBe(rows[0].n);

    const floor = await ats.put(`/api/v1/property/buildings/${fx.buildings.a}/floors/1`, { label: '1er étage — aile nord', areaM2: 820 });
    expect(floor.status).toBe(200);
    expect(floor.body.data.floors.find((f: { level: number }) => f.level === 1)).toMatchObject({ label: '1er étage — aile nord', areaM2: 820 });
  });

  it('enforces RBAC on registry edits', async () => {
    const ats = await as(fx.users.ats.email);
    expect((await ats.post('/api/v1/property/campuses', { code: 'X', name: 'Campus X' })).status).toBe(403);
    const atsB = await as(fx.users.atsB.email);
    expect((await atsB.patch(`/api/v1/property/buildings/${fx.buildings.a}`, { constructionYear: 2001 })).status).toBe(403);
    expect((await atsB.patch(`/api/v1/property/buildings/${fx.buildings.b}`, { constructionYear: 2001 })).status).toBe(200);
    const teacher = await as(fx.users.teacher.email);
    expect((await teacher.patch(`/api/v1/property/buildings/${fx.buildings.b}`, { constructionYear: 2001 })).status).toBe(403);
    const detail = (await teacher.get(`/api/v1/property/buildings/${fx.buildings.b}`)).body.data;
    expect(detail.canManage).toBe(false);
    // Rooms exist on level 1: the building cannot be reduced below 2 levels.
    expect((await atsB.patch(`/api/v1/property/buildings/${fx.buildings.b}`, { floors: 1 })).status).toBe(400);
  });

  it('stores plans in object storage, flags illustrative ones and hides them from students', async () => {
    const ats = await as(fx.users.ats.email);
    const upload = await ats
      .raw()
      .post(`/api/v1/property/buildings/${fx.buildings.a}/documents`)
      .set('Authorization', `Bearer ${ats.token}`)
      .field('title', 'Plan du 1er étage')
      .field('kind', 'floor_plan')
      .field('floorLevel', '1')
      .field('isIllustrative', 'true')
      .attach('file', PNG_BYTES, { filename: 'plan.png', contentType: 'image/png' });
    expect(upload.status).toBe(201);
    expect(upload.body.data).toMatchObject({ kind: 'floor_plan', floorLevel: 1, isIllustrative: true, mimeType: 'image/png' });

    const detail = (await ats.get(`/api/v1/property/buildings/${fx.buildings.a}`)).body.data;
    expect(detail.documents).toHaveLength(1);
    expect(detail.floors.find((f: { level: number }) => f.level === 1).documentCount).toBe(1);

    const url = await ats.get(`/api/v1/property/documents/${upload.body.data.id}/url`);
    expect(url.status).toBe(200);
    expect(url.body.data.url).toContain(`/api/v1/property/documents/${upload.body.data.id}/download`);
    const download = await ats.raw().get(new URL(url.body.data.url).pathname + new URL(url.body.data.url).search);
    expect(download.status).toBe(200);
    expect(Buffer.from(download.body).equals(PNG_BYTES)).toBe(true);

    const student = await as(fx.users.student.email);
    expect((await student.get(`/api/v1/property/documents/${upload.body.data.id}/url`)).status).toBe(403);
    expect((await student.get(`/api/v1/property/buildings/${fx.buildings.a}`)).body.data.documents).toEqual([]);

    // A renamed non-image is rejected (signature check of the existing upload pipeline).
    const fake = await ats
      .raw()
      .post(`/api/v1/property/buildings/${fx.buildings.a}/documents`)
      .set('Authorization', `Bearer ${ats.token}`)
      .field('title', 'Faux plan')
      .attach('file', Buffer.from('MZ not really a png file at all'), { filename: 'plan.png', contentType: 'image/png' });
    expect(fake.status).toBe(415);

    const atsB = await as(fx.users.atsB.email);
    expect((await atsB.raw().delete(`/api/v1/property/documents/${upload.body.data.id}`).set('Authorization', `Bearer ${atsB.token}`)).status).toBe(403);
    expect((await ats.raw().delete(`/api/v1/property/documents/${upload.body.data.id}`).set('Authorization', `Bearer ${ats.token}`)).status).toBe(204);
  });
});

describe('annual condition assessments', () => {
  it('records an inspection with findings, links them to maintenance tickets and keeps the history', async () => {
    const ats = await as(fx.users.ats.email);
    const create = await ats.post(`/api/v1/property/buildings/${fx.buildings.a}/assessments`, {
      year: YEAR,
      inspectionDate: `${YEAR}-03-15`,
      inspectorId: fx.users.ats.id,
      inspectorName: 'Bureau de contrôle technique',
      overallRating: 'fair',
      summary: 'Toiture et réseau électrique à surveiller.',
    });
    expect(create.status).toBe(201);
    const assessment = create.body.data;
    expect(assessment).toMatchObject({ year: YEAR, status: 'draft', findingCount: 0, canEdit: true, previous: null });

    const duplicate = await ats.post(`/api/v1/property/buildings/${fx.buildings.a}/assessments`, {
      year: YEAR, inspectionDate: `${YEAR}-04-01`, inspectorName: 'Autre', overallRating: 'good',
    });
    expect(duplicate.status).toBe(409);
    const wrongYear = await ats.post(`/api/v1/property/buildings/${fx.buildings.a}/assessments`, {
      year: YEAR - 1, inspectionDate: `${YEAR}-01-10`, inspectorName: 'Autre', overallRating: 'good',
    });
    expect(wrongYear.status).toBe(400);

    const withFinding = await ats.post(`/api/v1/property/assessments/${assessment.id}/findings`, {
      roomId: fx.rooms.td1,
      category: 'electrical',
      rating: 'poor',
      risk: 'high',
      description: 'Prises murales arrachées côté fenêtre',
      recommendedAction: 'Remplacer les prises et vérifier le circuit',
      estimatedCost: 45000,
    });
    expect(withFinding.status).toBe(201);
    expect(withFinding.body.data).toMatchObject({ findingCount: 1, highRiskFindingCount: 1, estimatedCost: 45000 });
    const finding = withFinding.body.data.findings[0];
    expect(finding).toMatchObject({ floorLevel: 1, room: { code: 'A-101' }, ticket: null });

    // A room of another building is refused.
    const outside = await ats.post(`/api/v1/property/assessments/${assessment.id}/findings`, {
      roomId: fx.rooms.td4, rating: 'poor', description: 'Hors bâtiment',
    });
    expect(outside.status).toBe(400);

    // The finding becomes a regular maintenance ticket (no parallel ticket system).
    const ticket = await ats.post(`/api/v1/property/findings/${finding.id}/ticket`, {});
    expect(ticket.status).toBe(200);
    const linked = ticket.body.data.findings[0].ticket;
    expect(linked).toMatchObject({ status: 'reported' });
    const { rows } = await pool.query(`SELECT category, urgency, room_id FROM maintenance_tickets WHERE id = $1`, [linked.id]);
    expect(rows[0]).toMatchObject({ category: 'electrical', urgency: 'important', room_id: fx.rooms.td1 }); // risk « high » → urgency « important » (RG-12 scale)
    expect((await ats.post(`/api/v1/property/findings/${finding.id}/ticket`, {})).status).toBe(409);

    const completed = await ats.post(`/api/v1/property/assessments/${assessment.id}/complete`);
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe('completed');
    expect((await ats.patch(`/api/v1/property/assessments/${assessment.id}`, { overallRating: 'good' })).status).toBe(409);
    expect((await ats.post(`/api/v1/property/assessments/${assessment.id}/findings`, { rating: 'good', description: 'Trop tard' })).status).toBe(409);

    // Next year's assessment points to the previous one.
    await pool.query(
      `INSERT INTO building_assessments (building_id, year, inspection_date, inspector_name, overall_rating) VALUES ($1, $2, $3, 'Inspecteur', 'good')`,
      [fx.buildings.a, YEAR + 1, `${YEAR + 1}-02-01`],
    );
    const history = (await ats.get(`/api/v1/property/assessments?buildingId=${fx.buildings.a}`)).body.data;
    expect(history.map((a: { year: number }) => a.year)).toEqual([YEAR + 1, YEAR]);
    const next = (await ats.get(`/api/v1/property/assessments/${history[0].id}`)).body.data;
    expect(next.previous).toMatchObject({ year: YEAR, overallRating: 'fair' });
  });

  it('restricts assessments to managers with a scope on the building', async () => {
    const ats = await as(fx.users.ats.email);
    const create = await ats.post(`/api/v1/property/buildings/${fx.buildings.a}/assessments`, {
      year: YEAR, inspectionDate: `${YEAR}-05-02`, inspectorName: 'Inspecteur', overallRating: 'good',
    });
    const id = create.body.data.id;
    const teacher = await as(fx.users.teacher.email);
    expect((await teacher.get('/api/v1/property/assessments')).status).toBe(403);
    expect((await teacher.get(`/api/v1/property/assessments/${id}`)).status).toBe(403);
    const atsB = await as(fx.users.atsB.email);
    expect((await atsB.get(`/api/v1/property/assessments/${id}`)).status).toBe(403);
    expect((await atsB.post(`/api/v1/property/buildings/${fx.buildings.a}/assessments`, {
      year: YEAR + 1, inspectionDate: `${YEAR + 1}-05-02`, inspectorName: 'Inspecteur', overallRating: 'good',
    })).status).toBe(403);
    // Department head with rooms in Bloc A can read but not edit.
    const headInfo = await as(fx.users.headInfo.email);
    const read = await headInfo.get(`/api/v1/property/assessments/${id}`);
    expect(read.status).toBe(200);
    expect(read.body.data.canEdit).toBe(false);
    expect((await headInfo.patch(`/api/v1/property/assessments/${id}`, { overallRating: 'poor' })).status).toBe(403);
  });
});
