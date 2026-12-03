import { Router } from 'express';
import { priorityRulesUpdateSchema } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { validate } from '../../middleware/validate';
import * as controller from './priorities.controller';

/** Read-only access for every authenticated user (the booking form needs the rules). */
export const priorityRulesRouter = Router();
priorityRulesRouter.use(authenticate);
priorityRulesRouter.get('/', controller.list);

/** Mounted under /admin/priority-rules. Rules are global: only the rectorate can change them. */
export const adminPriorityRulesRouter = Router();
adminPriorityRulesRouter.get('/', authorize('rectorate', 'faculty_head'), controller.list);
adminPriorityRulesRouter.put('/', authorize('rectorate'), validate({ body: priorityRulesUpdateSchema }), controller.replace);
