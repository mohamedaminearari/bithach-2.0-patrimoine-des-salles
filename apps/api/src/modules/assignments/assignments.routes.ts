import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ASSIGNMENT_VIEWER_ROLES,
  assignmentListQuerySchema,
  assignmentPlanCreateSchema,
  assignmentPublishSchema,
  roomAssignmentUpdateSchema,
  type AssignmentPlanCreateInput,
  type RoomAssignmentUpdateInput,
} from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './assignments.service';

const roomParams = z.object({ id: z.uuid(), roomId: z.uuid() });

/** `/assignments` — M2 semester room assignment (matrix « Attribution »: A1, A2, N4 have no access). */
export const assignmentsRouter = Router();
assignmentsRouter.use(authenticate, humanOnly, authorize(...ASSIGNMENT_VIEWER_ROLES));

assignmentsRouter.get('/plans', validate({ query: assignmentListQuerySchema }), async (req: Request, res: Response) => {
  ok(res, await service.listPlans(currentUser(req), validatedQuery<{ semesterId?: string; facultyId?: string }>(req)));
});
assignmentsRouter.post('/plans', validate({ body: assignmentPlanCreateSchema }), async (req: Request, res: Response) => {
  created(res, await service.createPlan(currentUser(req), validatedBody<AssignmentPlanCreateInput>(req), clientIp(req)));
});
assignmentsRouter.get('/semesters/:id/previous', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.suggestedCopySource(validatedParams<{ id: string }>(req).id));
});
assignmentsRouter.get('/plans/:id', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getPlan(currentUser(req), validatedParams<{ id: string }>(req).id));
});
assignmentsRouter.put(
  '/plans/:id/rooms/:roomId',
  validate({ params: roomParams, body: roomAssignmentUpdateSchema }),
  async (req: Request, res: Response) => {
    const { id, roomId } = validatedParams<{ id: string; roomId: string }>(req);
    ok(res, await service.updateAssignment(currentUser(req), id, roomId, validatedBody<RoomAssignmentUpdateInput>(req), clientIp(req)));
  },
);
assignmentsRouter.post('/plans/:id/publish', validate({ params: idParam, body: assignmentPublishSchema }), async (req: Request, res: Response) => {
  ok(res, await service.publishPlan(currentUser(req), validatedParams<{ id: string }>(req).id, validatedBody<{ note?: string }>(req).note, clientIp(req)));
});
