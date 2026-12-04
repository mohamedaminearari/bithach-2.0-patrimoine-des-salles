import {
  CONTRACT_EXPIRING_DAYS,
  CONTRACT_MAX_TASKS_PER_BUILDING,
  type ContractCreateInput,
  type ContractFrequency,
  type ContractState,
  type ContractUpdateInput,
  type CostEntry,
  type ExpenseCreateInput,
  type MaintenanceCategory,
  type MaintenanceContractListItem,
  type MaintenanceExpense,
  type PreventiveTask,
  type PreventiveTaskState,
} from '@r13/shared';
import { query, queryOne, type Queryable } from '../../config/database';
import { SqlParams, likePattern, whereClause } from '../../shared/utils/sql';

/** Displayed contract state, derived from the stored status and the dates. */
export const CONTRACT_STATE_SQL = (c = 'c') => `(CASE
  WHEN ${c}.status IN ('draft', 'suspended', 'terminated') THEN ${c}.status::text
  WHEN ${c}.starts_on > current_date THEN 'upcoming'
  WHEN ${c}.ends_on < current_date THEN 'expired'
  WHEN ${c}.ends_on <= current_date + ${CONTRACT_EXPIRING_DAYS} THEN 'expiring'
  ELSE 'active' END)`;

export const TASK_STATE_SQL = (t = 't') => `(CASE WHEN ${t}.status = 'planned' AND ${t}.due_on < current_date THEN 'overdue' ELSE ${t}.status::text END)`;

const FREQUENCY_INTERVAL: Record<ContractFrequency, string> = {
  weekly: '1 week',
  monthly: '1 month',
  quarterly: '3 months',
  semiannual: '6 months',
  annual: '1 year',
};

/**
 * Cost entries: recorded expenses, plus the approved quote of completed/accepted tickets that
 * have no recorded expense (each ticket is therefore counted once).
 */
const COST_ENTRIES_CTE = `cost_entries AS (
  SELECT e.id, 'expense'::text AS source, e.incurred_on AS date, e.amount::float AS amount, e.building_id, e.category,
         e.kind::text AS kind, e.description, e.contract_id, e.ticket_id
    FROM maintenance_expenses e
  UNION ALL
  SELECT t.id, 'ticket_quote', COALESCE(t.accepted_at, t.completed_at)::date, t.quote_amount::float, r.building_id, t.category,
         NULL, t.ticket_number || ' — ' || t.title,
         (SELECT pt.contract_id FROM preventive_tasks pt WHERE pt.ticket_id = t.id LIMIT 1), t.id
    FROM maintenance_tickets t JOIN rooms r ON r.id = t.room_id
   WHERE t.status IN ('completed', 'accepted') AND t.quote_approved IS TRUE AND t.quote_amount IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM maintenance_expenses x WHERE x.ticket_id = t.id)
)`;

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------
const CONTRACT_LIST_SELECT = `
  SELECT c.id, c.reference, c.title, c.provider_name AS "providerName", c.category, c.frequency,
         to_char(c.starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(c.ends_on, 'YYYY-MM-DD') AS "endsOn",
         c.annual_amount::float AS "annualAmount", c.status, ${CONTRACT_STATE_SQL('c')} AS state,
         COALESCE((SELECT json_agg(json_build_object('id', b.id, 'code', b.code, 'name', b.name) ORDER BY b.code)
                     FROM maintenance_contract_buildings cb JOIN buildings b ON b.id = cb.building_id WHERE cb.contract_id = c.id), '[]') AS buildings,
         (SELECT to_char(min(t.due_on), 'YYYY-MM-DD') FROM preventive_tasks t WHERE t.contract_id = c.id AND t.status = 'planned' AND t.due_on >= current_date) AS "nextDueOn",
         (SELECT count(*)::int FROM preventive_tasks t WHERE t.contract_id = c.id AND t.status = 'planned' AND t.due_on >= current_date) AS "plannedTasks",
         (SELECT count(*)::int FROM preventive_tasks t WHERE t.contract_id = c.id AND t.status = 'planned' AND t.due_on < current_date) AS "overdueTasks",
         (SELECT count(*)::int FROM preventive_tasks t WHERE t.contract_id = c.id AND t.status = 'done') AS "doneTasks",
         (SELECT COALESCE(sum(ce.amount), 0)::float FROM cost_entries ce WHERE ce.contract_id = c.id) AS "spentTotal"
    FROM maintenance_contracts c`;

export async function listContracts(
  db: Queryable,
  f: { visibleSql: (p: SqlParams) => string; states?: ContractState[]; buildingId?: string; q?: string },
): Promise<MaintenanceContractListItem[]> {
  const p = new SqlParams();
  const conds = [
    `EXISTS (SELECT 1 FROM maintenance_contract_buildings cb JOIN buildings b ON b.id = cb.building_id WHERE cb.contract_id = c.id AND ${f.visibleSql(p)})`,
  ];
  if (f.states?.length) conds.push(`${CONTRACT_STATE_SQL('c')} = ANY(${p.add(f.states)}::text[])`);
  if (f.buildingId) conds.push(`EXISTS (SELECT 1 FROM maintenance_contract_buildings cb WHERE cb.contract_id = c.id AND cb.building_id = ${p.add(f.buildingId)})`);
  if (f.q) {
    const like = p.add(likePattern(f.q));
    conds.push(`(c.reference ILIKE ${like} OR c.title ILIKE ${like} OR c.provider_name ILIKE ${like})`);
  }
  return query<MaintenanceContractListItem>(db, `WITH ${COST_ENTRIES_CTE} ${CONTRACT_LIST_SELECT} ${whereClause(conds)} ORDER BY c.ends_on, c.reference`, p.values);
}

export async function findContract(db: Queryable, id: string) {
  return queryOne<
    MaintenanceContractListItem & { providerContact: string | null; description: string | null; coveredAssets: string | null; buildingScopes: { id: string; facultyId: string | null }[] }
  >(
    db,
    `WITH ${COST_ENTRIES_CTE}
     SELECT x.*, c.provider_contact AS "providerContact", c.description, c.covered_assets AS "coveredAssets",
            COALESCE((SELECT json_agg(json_build_object('id', b.id, 'facultyId', b.faculty_id))
                        FROM maintenance_contract_buildings cb JOIN buildings b ON b.id = cb.building_id WHERE cb.contract_id = c.id), '[]') AS "buildingScopes"
       FROM (${CONTRACT_LIST_SELECT} WHERE c.id = $1) x JOIN maintenance_contracts c ON c.id = x.id`,
    [id],
  );
}

export async function insertContract(db: Queryable, input: ContractCreateInput, userId: string): Promise<string> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO maintenance_contracts (reference, title, provider_name, provider_contact, description, category, covered_assets,
                                        starts_on, ends_on, frequency, annual_amount, status, created_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [
      input.reference, input.title, input.providerName, input.providerContact, input.description, input.category, input.coveredAssets,
      input.startsOn, input.endsOn, input.frequency, input.annualAmount, input.status, userId,
    ],
  );
  return row!.id;
}

const CONTRACT_COLUMNS = {
  title: 'title',
  providerName: 'provider_name',
  providerContact: 'provider_contact',
  description: 'description',
  category: 'category',
  coveredAssets: 'covered_assets',
  startsOn: 'starts_on',
  endsOn: 'ends_on',
  frequency: 'frequency',
  annualAmount: 'annual_amount',
  status: 'status',
} as const;

export async function updateContract(db: Queryable, id: string, input: ContractUpdateInput): Promise<void> {
  const p = new SqlParams();
  const sets = (Object.keys(CONTRACT_COLUMNS) as (keyof typeof CONTRACT_COLUMNS)[])
    .filter((k) => input[k] !== undefined)
    .map((k) => `${CONTRACT_COLUMNS[k]} = ${p.add(input[k])}`);
  if (!sets.length) return;
  await query(db, `UPDATE maintenance_contracts SET ${sets.join(', ')} WHERE id = ${p.add(id)}`, p.values);
}

export async function setContractBuildings(db: Queryable, contractId: string, buildingIds: string[]): Promise<void> {
  await query(db, `DELETE FROM maintenance_contract_buildings WHERE contract_id = $1 AND NOT (building_id = ANY($2::uuid[]))`, [contractId, buildingIds]);
  await query(
    db,
    `INSERT INTO maintenance_contract_buildings (contract_id, building_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
    [contractId, buildingIds],
  );
}

export async function findBuildingScopes(db: Queryable, ids: string[]) {
  return query<{ id: string; facultyId: string | null }>(db, `SELECT id, faculty_id AS "facultyId" FROM buildings WHERE id = ANY($1::uuid[])`, [ids]);
}

// ---------------------------------------------------------------------------
// Preventive schedule
// ---------------------------------------------------------------------------
/**
 * Brings the planned tasks in line with the contract: planned tasks that are no longer covered
 * (other dates, removed building, contract not active) are cancelled, then missing upcoming dates
 * are generated (idempotent thanks to the unique (contract, building, due date) constraint).
 * Completed, skipped and past tasks are history and never touched.
 */
export async function reconcileSchedule(db: Queryable, contractId: string): Promise<{ generated: number; cancelled: number }> {
  const contract = await queryOne<{ status: string; frequency: ContractFrequency }>(
    db,
    `SELECT status, frequency FROM maintenance_contracts WHERE id = $1 FOR UPDATE`,
    [contractId],
  );
  if (!contract) return { generated: 0, cancelled: 0 };
  const step = FREQUENCY_INTERVAL[contract.frequency];
  const cancelled = await db.query(
    `UPDATE preventive_tasks t SET status = 'cancelled', notes = COALESCE(t.notes || E'\\n', '') || 'Annulée : hors échéancier du contrat'
       FROM maintenance_contracts c
      WHERE t.contract_id = c.id AND c.id = $1 AND t.status = 'planned' AND t.due_on >= current_date
        AND (c.status <> 'active'
             OR t.due_on < c.starts_on OR t.due_on > c.ends_on
             OR NOT EXISTS (SELECT 1 FROM maintenance_contract_buildings cb WHERE cb.contract_id = c.id AND cb.building_id = t.building_id)
             OR NOT EXISTS (SELECT 1 FROM generate_series(c.starts_on, t.due_on, $2::interval) g WHERE g::date = t.due_on))`,
    [contractId, step],
  );
  if (contract.status !== 'active') return { generated: 0, cancelled: cancelled.rowCount ?? 0 };
  const generated = await db.query(
    `INSERT INTO preventive_tasks (contract_id, building_id, due_on, title)
     SELECT c.id, cb.building_id, g.d, c.title || ' — ' || b.code
       FROM maintenance_contracts c
       JOIN maintenance_contract_buildings cb ON cb.contract_id = c.id
       JOIN buildings b ON b.id = cb.building_id
       CROSS JOIN LATERAL (
         SELECT d::date AS d FROM generate_series(c.starts_on, c.ends_on, $2::interval) AS d
          WHERE d::date >= current_date
          LIMIT ${CONTRACT_MAX_TASKS_PER_BUILDING}
       ) g
      WHERE c.id = $1
     -- A visit cancelled earlier (e.g. contract suspended) is planned again when it fits the schedule.
     ON CONFLICT (contract_id, building_id, due_on) DO UPDATE
        SET status = 'planned', notes = NULL
      WHERE preventive_tasks.status = 'cancelled' AND preventive_tasks.due_on >= current_date`,
    [contractId, step],
  );
  return { generated: generated.rowCount ?? 0, cancelled: cancelled.rowCount ?? 0 };
}

const TASK_SELECT = `
  SELECT t.id, json_build_object('id', c.id, 'reference', c.reference, 'title', c.title) AS contract,
         json_build_object('id', b.id, 'code', b.code, 'name', b.name) AS building,
         to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn", t.title, t.status, ${TASK_STATE_SQL('t')} AS state,
         CASE WHEN mt.id IS NULL THEN NULL ELSE json_build_object('id', mt.id, 'ticketNumber', mt.ticket_number, 'status', mt.status) END AS ticket,
         t.completed_at AS "completedAt", t.notes
    FROM preventive_tasks t
    JOIN maintenance_contracts c ON c.id = t.contract_id
    JOIN buildings b ON b.id = t.building_id
    LEFT JOIN maintenance_tickets mt ON mt.id = t.ticket_id`;

export async function listTasks(
  db: Queryable,
  f: { visibleSql: (p: SqlParams) => string; states?: PreventiveTaskState[]; contractId?: string; buildingId?: string; from?: string; to?: string; limit: number },
): Promise<PreventiveTask[]> {
  const p = new SqlParams();
  const conds = [f.visibleSql(p)];
  if (f.states?.length) conds.push(`${TASK_STATE_SQL('t')} = ANY(${p.add(f.states)}::text[])`);
  if (f.contractId) conds.push(`t.contract_id = ${p.add(f.contractId)}`);
  if (f.buildingId) conds.push(`t.building_id = ${p.add(f.buildingId)}`);
  if (f.from) conds.push(`t.due_on >= ${p.add(f.from)}::date`);
  if (f.to) conds.push(`t.due_on <= ${p.add(f.to)}::date`);
  return query<PreventiveTask>(db, `${TASK_SELECT} ${whereClause(conds)} ORDER BY t.due_on, b.code LIMIT ${p.add(f.limit)}`, p.values);
}

export async function findTask(db: Queryable, id: string, lock = false) {
  return queryOne<{
    id: string;
    contractId: string;
    contractTitle: string;
    contractCategory: MaintenanceCategory;
    buildingId: string;
    buildingFacultyId: string | null;
    status: string;
    ticketId: string | null;
    dueOn: string;
  }>(
    db,
    `SELECT t.id, t.contract_id AS "contractId", c.title AS "contractTitle", c.category AS "contractCategory",
            t.building_id AS "buildingId", b.faculty_id AS "buildingFacultyId", t.status, t.ticket_id AS "ticketId",
            to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn"
       FROM preventive_tasks t JOIN maintenance_contracts c ON c.id = t.contract_id JOIN buildings b ON b.id = t.building_id
      WHERE t.id = $1 ${lock ? 'FOR UPDATE OF t' : ''}`,
    [id],
  );
}

export async function taskById(db: Queryable, id: string): Promise<PreventiveTask> {
  return (await queryOne<PreventiveTask>(db, `${TASK_SELECT} WHERE t.id = $1`, [id]))!;
}

export async function setTaskTicket(db: Queryable, id: string, ticketId: string) {
  await query(db, `UPDATE preventive_tasks SET ticket_id = $2 WHERE id = $1`, [id, ticketId]);
}

export async function closeTask(db: Queryable, id: string, status: 'done' | 'skipped', userId: string, notes: string | null) {
  await query(
    db,
    `UPDATE preventive_tasks
        SET status = $2::preventive_task_status, completed_at = CASE WHEN $2 = 'done' THEN now() ELSE NULL END,
            completed_by_id = $3, notes = COALESCE($4, notes)
      WHERE id = $1`,
    [id, status, userId, notes],
  );
}

// ---------------------------------------------------------------------------
// Expenses & costs
// ---------------------------------------------------------------------------
export async function insertExpense(
  db: Queryable,
  e: ExpenseCreateInput & { taskId?: string | null; recordedById: string },
): Promise<string> {
  const row = await queryOne<{ id: string }>(
    db,
    `INSERT INTO maintenance_expenses (building_id, contract_id, ticket_id, task_id, category, kind, amount, incurred_on, description, invoice_reference, recorded_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [e.buildingId, e.contractId ?? null, e.ticketId ?? null, e.taskId ?? null, e.category, e.kind, e.amount, e.incurredOn, e.description, e.invoiceReference, e.recordedById],
  );
  return row!.id;
}

export async function listExpenses(db: Queryable, f: { contractId?: string; id?: string }): Promise<MaintenanceExpense[]> {
  const p = new SqlParams();
  const conds: string[] = [];
  if (f.contractId) conds.push(`e.contract_id = ${p.add(f.contractId)}`);
  if (f.id) conds.push(`e.id = ${p.add(f.id)}`);
  return query<MaintenanceExpense>(
    db,
    `SELECT e.id, json_build_object('id', b.id, 'code', b.code, 'name', b.name) AS building,
            CASE WHEN c.id IS NULL THEN NULL ELSE json_build_object('id', c.id, 'reference', c.reference) END AS contract,
            CASE WHEN t.id IS NULL THEN NULL ELSE json_build_object('id', t.id, 'ticketNumber', t.ticket_number) END AS ticket,
            e.task_id AS "taskId", e.category, e.kind, e.amount::float AS amount, to_char(e.incurred_on, 'YYYY-MM-DD') AS "incurredOn",
            e.description, e.invoice_reference AS "invoiceReference", e.created_at AS "createdAt",
            CASE WHEN u.id IS NULL THEN NULL ELSE json_build_object('firstName', u.first_name, 'lastName', u.last_name) END AS "recordedBy"
       FROM maintenance_expenses e
       JOIN buildings b ON b.id = e.building_id
       LEFT JOIN maintenance_contracts c ON c.id = e.contract_id
       LEFT JOIN maintenance_tickets t ON t.id = e.ticket_id
       LEFT JOIN users u ON u.id = e.recorded_by_id
      ${whereClause(conds)}
      ORDER BY e.incurred_on DESC, e.created_at DESC`,
    p.values,
  );
}

export async function findTicketScope(db: Queryable, ticketId: string) {
  return queryOne<{ id: string; buildingId: string }>(
    db,
    `SELECT t.id, r.building_id AS "buildingId" FROM maintenance_tickets t JOIN rooms r ON r.id = t.room_id WHERE t.id = $1`,
    [ticketId],
  );
}

export async function contractCoversBuilding(db: Queryable, contractId: string, buildingId: string): Promise<boolean> {
  const row = await queryOne(db, `SELECT 1 FROM maintenance_contract_buildings WHERE contract_id = $1 AND building_id = $2`, [contractId, buildingId]);
  return !!row;
}

export async function costEntries(
  db: Queryable,
  f: { from: string; to: string; buildingId?: string; contractId?: string; visibleSql: (p: SqlParams) => string },
): Promise<(CostEntry & { annualAmount: number | null; contractTitle: string | null })[]> {
  const p = new SqlParams();
  const conds = [`ce.date >= ${p.add(f.from)}::date`, `ce.date <= ${p.add(f.to)}::date`, f.visibleSql(p)];
  if (f.buildingId) conds.push(`ce.building_id = ${p.add(f.buildingId)}`);
  if (f.contractId) conds.push(`ce.contract_id = ${p.add(f.contractId)}`);
  return query(
    db,
    `WITH ${COST_ENTRIES_CTE}
     SELECT ce.id, ce.source, to_char(ce.date, 'YYYY-MM-DD') AS date, ce.amount, ce.category, ce.kind, ce.description,
            json_build_object('id', b.id, 'code', b.code, 'name', b.name) AS building,
            CASE WHEN c.id IS NULL THEN NULL ELSE json_build_object('id', c.id, 'reference', c.reference) END AS contract,
            CASE WHEN t.id IS NULL THEN NULL ELSE json_build_object('id', t.id, 'ticketNumber', t.ticket_number) END AS ticket,
            c.annual_amount::float AS "annualAmount", c.title AS "contractTitle"
       FROM cost_entries ce
       JOIN buildings b ON b.id = ce.building_id
       LEFT JOIN maintenance_contracts c ON c.id = ce.contract_id
       LEFT JOIN maintenance_tickets t ON t.id = ce.ticket_id
      ${whereClause(conds)}
      ORDER BY ce.date DESC, ce.id`,
    p.values,
  );
}

export async function contractCostByYear(db: Queryable, contractId: string) {
  return query<{ year: number; amount: number }>(
    db,
    `WITH ${COST_ENTRIES_CTE}
     SELECT extract(year FROM date)::int AS year, sum(amount)::float AS amount FROM cost_entries WHERE contract_id = $1 GROUP BY 1 ORDER BY 1`,
    [contractId],
  );
}
