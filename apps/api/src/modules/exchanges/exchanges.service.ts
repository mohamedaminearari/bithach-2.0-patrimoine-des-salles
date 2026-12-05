import type { DepartmentExchange, ExchangeCreateInput, ExchangeListQuery, ExchangeResponseInput, PaginationMeta } from '@r13/shared';
import { pool, withTransaction } from '../../config/database';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import { notify } from '../notifications/notifications.service';
import * as repo from './exchanges.repository';

/** Scope comes exclusively from the authenticated principal, never from the request. */
function scopeFor(user: RequestUser): repo.ExchangeScope {
  if (user.role === 'department_head') {
    if (!user.departmentId) throw AppError.forbidden('Aucun département rattaché à votre compte');
    return { departmentId: user.departmentId };
  }
  if (user.role === 'faculty_head') {
    if (!user.facultyId) throw AppError.forbidden('Aucune faculté rattachée à votre compte');
    return { facultyId: user.facultyId };
  }
  throw AppError.forbidden();
}

export async function list(
  user: RequestUser,
  query: ExchangeListQuery,
): Promise<{ rows: DepartmentExchange[]; meta: PaginationMeta }> {
  const { rows, total } = await repo.list(pool, scopeFor(user), query);
  return { rows, meta: paginationMeta(query.page, query.pageSize, total) };
}

export async function create(
  user: RequestUser,
  input: ExchangeCreateInput,
  ipAddress: string | null,
): Promise<DepartmentExchange> {
  if (!user.departmentId) throw AppError.forbidden('Aucun département rattaché à votre compte');
  const department = await repo.departmentContext(pool, user.departmentId);
  if (!department) throw AppError.notFound('Département');

  const description = input.hasIssue ? (input.description ?? '').trim() : null;

  return withTransaction(async (tx) => {
    const exchange = await repo.insert(tx.client, {
      departmentId: department.departmentId,
      facultyId: department.facultyId,
      authorId: user.id,
      hasIssue: input.hasIssue,
      description,
    });

    await writeAudit(tx.client, {
      actorId: user.id,
      actorLabel: `${user.firstName} ${user.lastName}`,
      action: 'department_exchange.submitted',
      entityType: 'department_exchange',
      entityId: exchange.id,
      details: {
        departmentId: department.departmentId,
        facultyId: department.facultyId,
        hasIssue: input.hasIssue,
        status: exchange.status,
      },
      ipAddress,
    });

    const facultyHeads = await repo.facultyHeadIds(tx.client, department.facultyId);
    await notify(tx, facultyHeads, {
      type: 'department_exchange_submitted',
      title: input.hasIssue ? 'Nouveau point transmis par un département' : 'Confirmation transmise par un département',
      body: input.hasIssue
        ? `${department.departmentName} a transmis un point à la faculté.`
        : `${department.departmentName} a confirmé qu’il n’y avait rien à signaler.`,
      link: '/exchanges',
      data: { exchangeId: exchange.id, departmentId: department.departmentId },
    });

    return exchange;
  });
}

export async function respond(
  user: RequestUser,
  id: string,
  input: ExchangeResponseInput,
  ipAddress: string | null,
): Promise<DepartmentExchange> {
  if (!user.facultyId) throw AppError.forbidden('Aucune faculté rattachée à votre compte');

  return withTransaction(async (tx) => {
    const existing = await repo.findById(tx.client, id, { facultyId: user.facultyId });
    if (!existing) throw AppError.notFound('Échange');

    const exchange = await repo.setResponse(tx.client, id, input.response, user.id);

    await writeAudit(tx.client, {
      actorId: user.id,
      actorLabel: `${user.firstName} ${user.lastName}`,
      action: 'department_exchange.answered',
      entityType: 'department_exchange',
      entityId: id,
      details: { departmentId: exchange.departmentId, facultyId: exchange.facultyId },
      before: { status: existing.status, response: existing.response },
      after: { status: exchange.status, response: exchange.response },
      ipAddress,
    });

    await notify(tx, [exchange.author.id], {
      type: 'department_exchange_answered',
      title: 'Réponse de la faculté',
      body: `La faculté a répondu au point transmis par ${exchange.departmentName}.`,
      link: '/exchanges',
      data: { exchangeId: id, departmentId: exchange.departmentId },
    });

    return exchange;
  });
}
