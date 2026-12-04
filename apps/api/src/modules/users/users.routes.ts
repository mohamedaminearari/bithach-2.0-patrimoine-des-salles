import { Router } from 'express';
import { z } from 'zod';
import { adminUserListQuerySchema, auditLogQuerySchema, MAINTENANCE_SUPERVISOR_ROLES, userRoleUpdateSchema } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import * as controller from './users.controller';

export const usersRouter = Router();
usersRouter.use(authenticate);
usersRouter.get('/me/dashboard', controller.dashboard);
/** MA-02: the maintenance manager (or N2 / N3) assigns an agent to a ticket of the room. */
usersRouter.get(
  '/assignable',
  authorize(...MAINTENANCE_SUPERVISOR_ROLES),
  validate({ query: z.object({ roomId: z.uuid() }) }),
  controller.assignable,
);

/** Mounted under /admin. */
export const adminUsersRouter = Router();
adminUsersRouter.get('/users', authorize('rectorate', 'faculty_head'), validate({ query: adminUserListQuerySchema }), controller.list);
adminUsersRouter.patch(
  '/users/:id/role',
  authorize('rectorate'),
  validate({ params: idParam, body: userRoleUpdateSchema }),
  controller.updateRole,
);
adminUsersRouter.get('/audit-logs', authorize('rectorate', 'faculty_head'), validate({ query: auditLogQuerySchema }), controller.auditLogs);
