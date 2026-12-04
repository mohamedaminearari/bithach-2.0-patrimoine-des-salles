import type { AdminUser, AuditLogEntry, DashboardSummary, PaginationMeta, UserRole, UserRoleUpdateInput } from '@r13/shared';
import { pool, withTransaction } from '../../config/database';
import { env } from '../../config/env';
import { AppError } from '../../shared/errors';
import type { RequestUser } from '../../shared/types';
import { bookingScopeSql, canSuperviseMaintenance, isManagerRole, roomScopeSql } from '../../shared/utils/access';
import { writeAudit } from '../../shared/utils/audit';
import { paginationMeta } from '../../shared/utils/http';
import { getRoomScope } from '../rooms/rooms.repository';
import * as dashboardRepo from './dashboard.repository';
import * as repo from './users.repository';

export async function listUsers(q: { q?: string; role?: UserRole[]; page: number; pageSize: number }): Promise<{ rows: AdminUser[]; meta: PaginationMeta }> {
  const { rows, total } = await repo.listUsers(pool, q);
  return { rows, meta: paginationMeta(q.page, q.pageSize, total) };
}

export async function updateRole(actor: RequestUser, id: string, input: UserRoleUpdateInput, ip: string | null): Promise<AdminUser> {
  if (actor.id === id) throw AppError.forbidden('Vous ne pouvez pas modifier votre propre rôle');
  await withTransaction(async (tx) => {
    const before = await repo.findAuthUserById(tx.client, id);
    if (!before) throw AppError.notFound('Utilisateur');
    if (before.isServiceAccount) throw AppError.forbidden('Compte de service non modifiable');
    await repo.updateUserRole(tx.client, id, input);
    if (input.buildingIds) await repo.setUserBuildings(tx.client, id, input.role === 'ats' ? input.buildingIds : []);
    await writeAudit(tx.client, {
      actorId: actor.id,
      action: 'user.role_updated',
      entityType: 'user',
      entityId: id,
      details: {
        before: { role: before.role, departmentId: before.departmentId, buildingIds: before.buildingIds },
        after: input,
      },
      ipAddress: ip,
    });
  });
  const updated = await repo.findAdminUserById(pool, id);
  if (!updated) throw AppError.notFound('Utilisateur');
  return updated;
}

export async function listAuditLogs(f: { entityType?: string; action?: string; actorId?: string; page: number; pageSize: number }): Promise<{ rows: AuditLogEntry[]; meta: PaginationMeta }> {
  const { rows, total } = await dashboardRepo.listAuditLogs(pool, f);
  return { rows, meta: paginationMeta(f.page, f.pageSize, total) };
}

export async function dashboard(user: RequestUser): Promise<DashboardSummary> {
  const hasScope = isManagerRole(user) || ['maintenance_manager', 'ats'].includes(user.role);
  const scope = hasScope ? (p: Parameters<typeof roomScopeSql>[1]) => roomScopeSql(user, p, 'r') : null;
  const bookingScope = isManagerRole(user) ? (p: Parameters<typeof roomScopeSql>[1]) => bookingScopeSql(user, p, 'r', 'bk') : null;
  const [rooms, bookings, maintenance, myUpcoming, today, activity] = await Promise.all([
    dashboardRepo.roomCounters(pool),
    dashboardRepo.bookingCounters(pool, user.id, scope, env.APP_TIMEZONE, bookingScope),
    dashboardRepo.maintenanceCounters(pool, user.id, scope),
    dashboardRepo.upcomingBookings(pool, user.id),
    scope ? dashboardRepo.todayBookings(pool, scope, env.APP_TIMEZONE) : Promise.resolve([]),
    dashboardRepo.recentActivity(pool, user.id, scope),
  ]);
  return {
    rooms: rooms ?? { total: 0, available: 0, maintenance: 0, inactive: 0 },
    bookings: bookings ?? { today: 0, pendingRequests: 0, pendingArbitrations: 0 },
    maintenance: maintenance ?? { open: 0, critical: 0, overdue: 0 },
    myUpcomingBookings: myUpcoming,
    todayBookings: today,
    recentActivity: activity,
    scoped: !!scope,
  };
}

export async function assignableAgents(user: RequestUser, roomId: string) {
  const room = await getRoomScope(pool, roomId);
  if (!room) throw AppError.notFound('Salle');
  if (!canSuperviseMaintenance(user, room)) throw AppError.forbidden();
  return repo.findAssignableAgents(pool, roomId);
}
