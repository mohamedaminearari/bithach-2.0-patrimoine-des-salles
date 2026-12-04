import type {
  ContractCreateInput,
  ContractListQuery,
  ContractUpdateInput,
  CostSummaryQuery,
  ExpenseCreateInput,
  MaintenanceContract,
  MaintenanceContractListItem,
  MaintenanceCostSummary,
  MaintenanceExpense,
  PreventiveTask,
  TaskCompleteInput,
  TaskListQuery,
  TaskTicketInput,
} from '@r13/shared';
import { pool, withTransaction } from '../../config/database';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { buildingScopeSql, canManageBuilding } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { reportFault } from '../maintenance/maintenance.service';
import { getRoomScope } from '../rooms/rooms.repository';
import * as repo from './contracts.repository';

const round2 = (n: number) => Math.round(n * 100) / 100;
const visible = (user: RequestUser) => (p: Parameters<typeof buildingScopeSql>[1]) => buildingScopeSql(user, p, 'b');

async function assertBuildingsInScope(user: RequestUser, buildingIds: string[]) {
  const unique = [...new Set(buildingIds)];
  const scopes = await repo.findBuildingScopes(pool, unique);
  if (scopes.length !== unique.length) throw AppError.badRequest('Bâtiment inconnu', [{ path: 'buildingIds', message: 'Bâtiment inconnu' }]);
  if (!scopes.every((b) => canManageBuilding(user, b))) throw AppError.forbidden('Certains bâtiments sont hors de votre périmètre');
  return unique;
}

async function loadContract(user: RequestUser, id: string) {
  const row = await repo.findContract(pool, id);
  if (!row) throw AppError.notFound('Contrat');
  const scopes = row.buildingScopes;
  if (!scopes.some((b) => canManageBuilding(user, b))) throw AppError.forbidden('Ce contrat est hors de votre périmètre');
  return { row, canManage: scopes.every((b) => canManageBuilding(user, b)) };
}

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------
export function listContracts(user: RequestUser, q: ContractListQuery): Promise<MaintenanceContractListItem[]> {
  return repo.listContracts(pool, { visibleSql: visible(user), states: q.state, buildingId: q.buildingId, q: q.q });
}

export async function getContract(user: RequestUser, id: string): Promise<MaintenanceContract> {
  const { row, canManage } = await loadContract(user, id);
  const [tasks, expenses, costByYear] = await Promise.all([
    repo.listTasks(pool, { visibleSql: () => 'TRUE', contractId: id, limit: 500 }),
    repo.listExpenses(pool, { contractId: id }),
    repo.contractCostByYear(pool, id),
  ]);
  const { buildingScopes: _s, ...contract } = row;
  return { ...contract, tasks, expenses, costByYear: costByYear.map((c) => ({ ...c, amount: round2(c.amount) })), canManage };
}

export async function createContract(user: RequestUser, input: ContractCreateInput, ip: string | null): Promise<MaintenanceContract> {
  const buildingIds = await assertBuildingsInScope(user, input.buildingIds);
  const id = await withTransaction(async (tx) => {
    const contractId = await repo.insertContract(tx.client, input, user.id);
    await repo.setContractBuildings(tx.client, contractId, buildingIds);
    const schedule = await repo.reconcileSchedule(tx.client, contractId);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance_contract.created',
      entityType: 'maintenance_contract',
      entityId: contractId,
      details: { reference: input.reference, buildings: buildingIds.length, generatedTasks: schedule.generated },
      ipAddress: ip,
    });
    return contractId;
  });
  return getContract(user, id);
}

export async function updateContract(user: RequestUser, id: string, input: ContractUpdateInput, ip: string | null): Promise<MaintenanceContract> {
  const { row, canManage } = await loadContract(user, id);
  if (!canManage) throw AppError.forbidden('Ce contrat couvre des bâtiments hors de votre périmètre');
  const startsOn = input.startsOn ?? row.startsOn;
  const endsOn = input.endsOn ?? row.endsOn;
  if (endsOn < startsOn) throw AppError.badRequest('La fin doit suivre le début', [{ path: 'endsOn', message: 'La fin doit suivre le début' }]);
  const buildingIds = input.buildingIds ? await assertBuildingsInScope(user, input.buildingIds) : null;
  await withTransaction(async (tx) => {
    const { buildingIds: _ignored, ...fields } = input;
    await repo.updateContract(tx.client, id, fields);
    if (buildingIds) await repo.setContractBuildings(tx.client, id, buildingIds);
    const schedule = await repo.reconcileSchedule(tx.client, id);
    await writeAudit(tx.client, {
      actorId: user.id,
      action: 'maintenance_contract.updated',
      entityType: 'maintenance_contract',
      entityId: id,
      details: { fields: Object.keys(input), ...schedule },
      ipAddress: ip,
    });
  });
  return getContract(user, id);
}

/** Regenerates the upcoming preventive tasks (idempotent). */
export async function regenerateSchedule(user: RequestUser, id: string, ip: string | null) {
  const { canManage } = await loadContract(user, id);
  if (!canManage) throw AppError.forbidden();
  const schedule = await withTransaction(async (tx) => {
    const result = await repo.reconcileSchedule(tx.client, id);
    await writeAudit(tx.client, { actorId: user.id, action: 'maintenance_contract.schedule', entityType: 'maintenance_contract', entityId: id, details: result, ipAddress: ip });
    return result;
  });
  return { ...schedule, contract: await getContract(user, id) };
}

// ---------------------------------------------------------------------------
// Preventive tasks
// ---------------------------------------------------------------------------
export function listTasks(user: RequestUser, q: TaskListQuery): Promise<PreventiveTask[]> {
  return repo.listTasks(pool, { visibleSql: visible(user), states: q.state, contractId: q.contractId, buildingId: q.buildingId, from: q.from, to: q.to, limit: q.limit });
}

async function loadTask(user: RequestUser, id: string) {
  const task = await repo.findTask(pool, id);
  if (!task) throw AppError.notFound('Tâche');
  if (!canManageBuilding(user, { id: task.buildingId, facultyId: task.buildingFacultyId })) throw AppError.forbidden('Tâche hors de votre périmètre');
  return task;
}

/** Turns a scheduled visit into a regular maintenance ticket (existing workflow). */
export async function createTaskTicket(user: RequestUser, id: string, input: TaskTicketInput, ip: string | null): Promise<PreventiveTask> {
  const task = await loadTask(user, id);
  if (task.status !== 'planned') throw AppError.conflict('Seule une tâche planifiée peut donner lieu à un ticket');
  if (task.ticketId) throw AppError.conflict('Un ticket existe déjà pour cette tâche');
  const room = await getRoomScope(pool, input.roomId);
  if (!room || room.buildingId !== task.buildingId) throw AppError.badRequest("La salle doit appartenir au bâtiment de la tâche", [{ path: 'roomId', message: 'Salle hors bâtiment' }]);
  const ticket = await reportFault(
    user,
    {
      roomId: room.id,
      title: `Maintenance préventive — ${task.contractTitle}`.slice(0, 160),
      description: input.description ?? `Visite préventive prévue le ${task.dueOn} au titre du contrat « ${task.contractTitle} ».`,
      urgency: input.urgency,
      category: task.contractCategory,
    },
    [],
    ip,
  );
  await repo.setTaskTicket(pool, id, ticket.id);
  return repo.taskById(pool, id);
}

export async function completeTask(user: RequestUser, id: string, input: TaskCompleteInput, ip: string | null): Promise<PreventiveTask> {
  await loadTask(user, id);
  await withTransaction(async (tx) => {
    const task = await repo.findTask(tx.client, id, true);
    if (!task || task.status !== 'planned') throw AppError.conflict('Cette tâche n’est plus planifiée');
    await repo.closeTask(tx.client, id, 'done', user.id, input.notes);
    if (input.amount !== null && input.amount !== undefined) {
      await repo.insertExpense(tx.client, {
        buildingId: task.buildingId,
        contractId: task.contractId,
        ticketId: task.ticketId,
        taskId: id,
        category: task.contractCategory,
        kind: 'intervention',
        amount: input.amount,
        incurredOn: input.incurredOn ?? new Date().toISOString().slice(0, 10),
        description: `Visite préventive du ${task.dueOn} — ${task.contractTitle}`.slice(0, 500),
        invoiceReference: input.invoiceReference ?? null,
        recordedById: user.id,
      });
    }
    await writeAudit(tx.client, { actorId: user.id, action: 'preventive_task.done', entityType: 'maintenance_contract', entityId: task.contractId, details: { taskId: id, amount: input.amount ?? null }, ipAddress: ip });
  });
  return repo.taskById(pool, id);
}

export async function skipTask(user: RequestUser, id: string, notes: string, ip: string | null): Promise<PreventiveTask> {
  await loadTask(user, id);
  await withTransaction(async (tx) => {
    const task = await repo.findTask(tx.client, id, true);
    if (!task || task.status !== 'planned') throw AppError.conflict('Cette tâche n’est plus planifiée');
    await repo.closeTask(tx.client, id, 'skipped', user.id, notes);
    await writeAudit(tx.client, { actorId: user.id, action: 'preventive_task.skipped', entityType: 'maintenance_contract', entityId: task.contractId, details: { taskId: id }, ipAddress: ip });
  });
  return repo.taskById(pool, id);
}

// ---------------------------------------------------------------------------
// Expenses & cost history
// ---------------------------------------------------------------------------
export async function createExpense(user: RequestUser, input: ExpenseCreateInput, ip: string | null): Promise<MaintenanceExpense> {
  await assertBuildingsInScope(user, [input.buildingId]);
  if (input.contractId && !(await repo.contractCoversBuilding(pool, input.contractId, input.buildingId))) {
    throw AppError.badRequest('Ce contrat ne couvre pas ce bâtiment', [{ path: 'contractId', message: 'Contrat hors bâtiment' }]);
  }
  if (input.ticketId) {
    const ticket = await repo.findTicketScope(pool, input.ticketId);
    if (!ticket || ticket.buildingId !== input.buildingId) {
      throw AppError.badRequest('Ce ticket concerne un autre bâtiment', [{ path: 'ticketId', message: 'Ticket hors bâtiment' }]);
    }
  }
  const id = await withTransaction(async (tx) => {
    const expenseId = await repo.insertExpense(tx.client, { ...input, recordedById: user.id });
    await writeAudit(tx.client, { actorId: user.id, action: 'maintenance_expense.created', entityType: 'building', entityId: input.buildingId, details: { expenseId, amount: input.amount }, ipAddress: ip });
    return expenseId;
  });
  return (await repo.listExpenses(pool, { id }))[0];
}

export async function costSummary(user: RequestUser, q: CostSummaryQuery): Promise<MaintenanceCostSummary> {
  const entries = await repo.costEntries(pool, { ...q, visibleSql: visible(user) });
  const sum = (xs: { amount: number }[]) => round2(xs.reduce((s, x) => s + x.amount, 0));
  const group = <K extends string>(key: (e: (typeof entries)[number]) => K | null) => {
    const m = new Map<K, typeof entries>();
    for (const e of entries) {
      const k = key(e);
      if (k !== null) m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  };

  const months: string[] = [];
  for (let d = new Date(`${q.from.slice(0, 7)}-01T00:00:00Z`); d.toISOString().slice(0, 10) <= q.to; d.setUTCMonth(d.getUTCMonth() + 1)) {
    months.push(d.toISOString().slice(0, 7));
  }
  const byMonth = group((e) => e.date.slice(0, 7));
  const byBuilding = group((e) => e.building.id);
  const byCategory = group((e) => e.category);
  const byContract = group((e) => e.contract?.id ?? null);

  return {
    from: q.from,
    to: q.to,
    total: sum(entries),
    expenseTotal: sum(entries.filter((e) => e.source === 'expense')),
    quoteBasedTotal: sum(entries.filter((e) => e.source === 'ticket_quote')),
    byMonth: months.map((month) => {
      const xs = byMonth.get(month) ?? [];
      return { month, expenses: sum(xs.filter((e) => e.source === 'expense')), quotes: sum(xs.filter((e) => e.source === 'ticket_quote')) };
    }),
    byBuilding: [...byBuilding.values()]
      .map((xs) => ({ buildingId: xs[0].building.id, code: xs[0].building.code, name: xs[0].building.name, amount: sum(xs) }))
      .sort((a, b) => b.amount - a.amount),
    byCategory: [...byCategory.entries()].map(([category, xs]) => ({ category, amount: sum(xs) })).sort((a, b) => b.amount - a.amount),
    byContract: [...byContract.entries()]
      .map(([contractId, xs]) => ({
        contractId,
        reference: xs[0].contract!.reference,
        title: xs[0].contractTitle ?? '',
        amount: sum(xs),
        annualAmount: xs[0].annualAmount ?? 0,
      }))
      .sort((a, b) => b.amount - a.amount),
    entries: entries.slice(0, 200).map(({ annualAmount: _a, contractTitle: _t, ...e }) => e),
  };
}
