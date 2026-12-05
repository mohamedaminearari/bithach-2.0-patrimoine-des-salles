import { beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/config/database';
import { as, resetDatabase, type Fixture } from './helpers';

/**
 * Department ↔ faculty exchange: the department head reports a point, the faculty head
 * answers, and each side only sees its own scope.
 */
let fx: Fixture;
let infoExchangeId: string;
let mathExchangeId: string;
const api = '/api/v1/exchanges';

beforeAll(async () => {
  fx = await resetDatabase();
});

describe('submission', () => {
  it('a department head reports an issue to the faculty', async () => {
    const res = await (await as(fx.users.headInfo.email)).post(api, {
      hasIssue: true,
      description: 'Le réseau du laboratoire est instable pendant les TP.',
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      departmentId: fx.departments.info,
      departmentName: 'Informatique',
      facultyId: fx.facultyId,
      hasIssue: true,
      status: 'pending',
      response: null,
    });
    expect(res.body.data.author).toMatchObject({ id: fx.users.headInfo.id, firstName: 'headInfo' });
    infoExchangeId = res.body.data.id;

    const notifications = await pool.query(
      `SELECT type FROM notifications WHERE user_id = $1 AND type = 'department_exchange_submitted'`,
      [fx.users.dean.id],
    );
    expect(notifications.rowCount).toBe(1);

    const audit = await pool.query(`SELECT action FROM audit_logs WHERE entity_id = $1`, [infoExchangeId]);
    expect(audit.rows.map((r) => r.action)).toContain('department_exchange.submitted');
  });

  it('requires a description when an issue is reported', async () => {
    const res = await (await as(fx.users.headInfo.email)).post(api, { hasIssue: true });
    expect(res.status).toBe(400);
  });

  it('stores no description when the department reports no issue', async () => {
    const res = await (await as(fx.users.headMath.email)).post(api, { hasIssue: false, description: 'ignored' });
    expect(res.status).toBe(201);
    expect(res.body.data.description).toBeNull();
    expect(res.body.data.status).toBe('pending');
    mathExchangeId = res.body.data.id;
  });

  it('only department heads may submit', async () => {
    expect((await (await as(fx.users.dean.email)).post(api, { hasIssue: false })).status).toBe(403);
    expect((await (await as(fx.users.teacher.email)).post(api, { hasIssue: false })).status).toBe(403);
    expect((await (await as(fx.users.student.email)).get(api)).status).toBe(403);
  });
});

describe('scope', () => {
  it('a department head only sees their own department', async () => {
    const res = await (await as(fx.users.headInfo.email)).get(api);
    expect(res.status).toBe(200);
    expect(res.body.data.map((e: { id: string }) => e.id)).toEqual([infoExchangeId]);
  });

  it('the faculty head sees every submission of their faculty', async () => {
    const res = await (await as(fx.users.dean.email)).get(api);
    expect(res.status).toBe(200);
    expect(new Set(res.body.data.map((e: { id: string }) => e.id))).toEqual(new Set([infoExchangeId, mathExchangeId]));
  });

  it('a dean of another faculty sees nothing and cannot answer', async () => {
    const list = await (await as(fx.users.otherDean.email)).get(api);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(0);

    const res = await (await as(fx.users.otherDean.email)).patch(`${api}/${infoExchangeId}/response`, { response: 'Hors périmètre' });
    expect(res.status).toBe(404);
  });
});

describe('faculty response', () => {
  it('the faculty head answers and the department head reads the response', async () => {
    const res = await (await as(fx.users.dean.email)).patch(`${api}/${infoExchangeId}/response`, {
      response: 'Une intervention est planifiée pour la semaine prochaine.',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('answered');
    expect(res.body.data.response).toBe('Une intervention est planifiée pour la semaine prochaine.');
    expect(res.body.data.responder).toMatchObject({ id: fx.users.dean.id });
    expect(res.body.data.respondedAt).toBeTruthy();

    const notifications = await pool.query(
      `SELECT type FROM notifications WHERE user_id = $1 AND type = 'department_exchange_answered'`,
      [fx.users.headInfo.id],
    );
    expect(notifications.rowCount).toBe(1);

    const audit = await pool.query(`SELECT action FROM audit_logs WHERE entity_id = $1`, [infoExchangeId]);
    expect(audit.rows.map((r) => r.action)).toContain('department_exchange.answered');

    const list = await (await as(fx.users.headInfo.email)).get(api);
    expect(list.body.data[0].response).toBe('Une intervention est planifiée pour la semaine prochaine.');
  });

  it('a department head cannot answer', async () => {
    const res = await (await as(fx.users.headInfo.email)).patch(`${api}/${infoExchangeId}/response`, { response: 'x' });
    expect(res.status).toBe(403);
  });

  it('the faculty head can update an answer and an empty response is refused', async () => {
    const empty = await (await as(fx.users.dean.email)).patch(`${api}/${mathExchangeId}/response`, { response: '   ' });
    expect(empty.status).toBe(400);

    const res = await (await as(fx.users.dean.email)).patch(`${api}/${mathExchangeId}/response`, {
      response: 'Merci pour votre retour.',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.response).toBe('Merci pour votre retour.');

    const update = await (await as(fx.users.dean.email)).patch(`${api}/${mathExchangeId}/response`, {
      response: 'Merci, aucune action requise.',
    });
    expect(update.status).toBe(200);
    expect(update.body.data.status).toBe('answered');
  });
});

describe('list filters', () => {
  it('filters by status and searches the department, author and text', async () => {
    const dean = await as(fx.users.dean.email);
    const answered = await dean.get(`${api}?status=answered`);
    expect(answered.body.data).toHaveLength(2);

    const pending = await dean.get(`${api}?status=pending`);
    expect(pending.body.data).toHaveLength(0);

    const byDepartment = await dean.get(`${api}?q=math`);
    expect(byDepartment.body.data).toHaveLength(1);
    expect(byDepartment.body.data[0].departmentName).toBe('Mathématiques');

    const byAuthor = await dean.get(`${api}?q=headInfo`);
    expect(byAuthor.body.data).toHaveLength(1);
    expect(byAuthor.body.data[0].id).toBe(infoExchangeId);

    const byText = await dean.get(`${api}?q=laboratoire`);
    expect(byText.body.data).toHaveLength(1);
    expect(byText.body.data[0].id).toBe(infoExchangeId);

    const paged = await dean.get(`${api}?page=1&pageSize=1`);
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.meta).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
  });
});
