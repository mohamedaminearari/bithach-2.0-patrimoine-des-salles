import type { DepartmentExchange, ExchangeListQuery } from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';

/**
 * `faculty_id` / `department_id` are snapshotted on the row, so the historical scope stays
 * stable even if the department is later attached to another faculty.
 */
const SELECT = `
  SELECT e.id,
         e.department_id AS "departmentId",
         d.name AS "departmentName",
         e.faculty_id AS "facultyId",
         f.name AS "facultyName",
         json_build_object('id', u.id, 'firstName', u.first_name, 'lastName', u.last_name) AS author,
         e.has_issue AS "hasIssue",
         e.description,
         e.response,
         e.status,
         e.submitted_at AS "submittedAt",
         e.responded_at AS "respondedAt",
         CASE WHEN r.id IS NULL THEN NULL
              ELSE json_build_object('id', r.id, 'firstName', r.first_name, 'lastName', r.last_name)
         END AS responder
    FROM department_exchanges e
    JOIN departments d ON d.id = e.department_id
    JOIN faculties f ON f.id = e.faculty_id
    JOIN users u ON u.id = e.author_id
    LEFT JOIN users r ON r.id = e.responded_by_id`;

export interface ExchangeScope {
  departmentId?: string;
  facultyId?: string;
}

type ListOptions = ExchangeScope & Pick<ExchangeListQuery, 'status' | 'q' | 'page' | 'pageSize'>;

function filters(scope: ExchangeScope, opts: { status?: string; q?: string }, params: unknown[]): string {
  const where: string[] = [];
  if (scope.departmentId) {
    params.push(scope.departmentId);
    where.push(`e.department_id = $${params.length}`);
  }
  if (scope.facultyId) {
    params.push(scope.facultyId);
    where.push(`e.faculty_id = $${params.length}`);
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`e.status = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    const n = params.length;
    where.push(
      `(d.name ILIKE $${n} OR u.first_name ILIKE $${n} OR u.last_name ILIKE $${n}
        OR concat_ws(' ', u.first_name, u.last_name) ILIKE $${n}
        OR e.description ILIKE $${n} OR e.response ILIKE $${n})`,
    );
  }
  return where.length ? `WHERE ${where.join(' AND ')}` : '';
}

export async function list(
  db: Queryable,
  scope: ExchangeScope,
  opts: ListOptions,
): Promise<{ rows: DepartmentExchange[]; total: number }> {
  const params: unknown[] = [];
  const where = filters(scope, opts, params);

  const count = await queryOne<{ total: number }>(
    db,
    `SELECT count(*) AS total
       FROM department_exchanges e
       JOIN departments d ON d.id = e.department_id
       JOIN users u ON u.id = e.author_id
       ${where}`,
    params,
  );

  const pageParams = [...params, opts.pageSize, (opts.page - 1) * opts.pageSize];
  const rows = await query<DepartmentExchange>(
    db,
    `${SELECT} ${where}
      ORDER BY e.submitted_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    pageParams,
  );

  return { rows, total: count?.total ?? 0 };
}

export async function findById(
  db: Queryable,
  id: string,
  scope: ExchangeScope,
): Promise<DepartmentExchange | null> {
  const params: unknown[] = [id];
  const where = filters(scope, {}, params);
  return queryOne<DepartmentExchange>(db, `${SELECT} WHERE e.id = $1 ${where.replace(/^WHERE /, 'AND ')}`, params);
}

export async function departmentContext(
  db: Queryable,
  departmentId: string,
): Promise<{ departmentId: string; departmentName: string; facultyId: string; facultyName: string } | null> {
  return queryOne(
    db,
    `SELECT d.id AS "departmentId", d.name AS "departmentName", d.faculty_id AS "facultyId", f.name AS "facultyName"
       FROM departments d
       JOIN faculties f ON f.id = d.faculty_id
      WHERE d.id = $1`,
    [departmentId],
  );
}

export async function facultyHeadIds(db: Queryable, facultyId: string): Promise<string[]> {
  const rows = await query<{ id: string }>(
    db,
    `SELECT id FROM users
      WHERE role = 'faculty_head' AND faculty_id = $1 AND is_active AND NOT is_service_account
      ORDER BY created_at`,
    [facultyId],
  );
  return rows.map((r) => r.id);
}

export async function insert(
  db: Queryable,
  input: {
    departmentId: string;
    facultyId: string;
    authorId: string;
    hasIssue: boolean;
    description: string | null;
  },
): Promise<DepartmentExchange> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO department_exchanges (department_id, faculty_id, author_id, has_issue, description)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [input.departmentId, input.facultyId, input.authorId, input.hasIssue, input.description],
  );
  if (!row) throw new Error('department exchange insert returned no row');
  const created = await findById(db, row.id, {});
  if (!created) throw new Error('department exchange not found after insert');
  return created;
}

export async function setResponse(
  db: Queryable,
  id: string,
  response: string,
  responderId: string,
): Promise<DepartmentExchange> {
  const row = await queryOne<{ id: string }>(
    db,
    `UPDATE department_exchanges
        SET response = $2, status = 'answered', responded_at = now(), responded_by_id = $3
      WHERE id = $1
      RETURNING id`,
    [id, response, responderId],
  );
  if (!row) throw new Error('department exchange update returned no row');
  const updated = await findById(db, id, {});
  if (!updated) throw new Error('department exchange not found after update');
  return updated;
}
