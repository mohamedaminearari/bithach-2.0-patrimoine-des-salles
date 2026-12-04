import { Router, type Request, type Response } from 'express';
import {
  contractCreateSchema,
  contractListQuerySchema,
  contractUpdateSchema,
  costSummaryQuerySchema,
  expenseCreateSchema,
  PROPERTY_MANAGER_ROLES,
  taskCompleteSchema,
  taskListQuerySchema,
  taskSkipSchema,
  taskTicketSchema,
  type ContractCreateInput,
  type ContractListQuery,
  type ContractUpdateInput,
  type CostSummaryQuery,
  type ExpenseCreateInput,
  type TaskCompleteInput,
  type TaskListQuery,
  type TaskTicketInput,
} from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './contracts.service';

/** `/maintenance-contracts`: preventive contracts, schedule, expenses and cost history (building-level roles). */
export const contractsRouter = Router();
contractsRouter.use(authenticate, humanOnly, authorize(...PROPERTY_MANAGER_ROLES));

const id = (req: Request) => validatedParams<{ id: string }>(req).id;

// Static paths first (before /:id).
contractsRouter.get('/', validate({ query: contractListQuerySchema }), async (req: Request, res: Response) => {
  ok(res, await service.listContracts(currentUser(req), validatedQuery<ContractListQuery>(req)));
});
contractsRouter.post('/', validate({ body: contractCreateSchema }), async (req: Request, res: Response) => {
  created(res, await service.createContract(currentUser(req), validatedBody<ContractCreateInput>(req), clientIp(req)));
});
contractsRouter.get('/tasks', validate({ query: taskListQuerySchema }), async (req: Request, res: Response) => {
  ok(res, await service.listTasks(currentUser(req), validatedQuery<TaskListQuery>(req)));
});
contractsRouter.post('/tasks/:id/ticket', validate({ params: idParam, body: taskTicketSchema }), async (req: Request, res: Response) => {
  ok(res, await service.createTaskTicket(currentUser(req), id(req), validatedBody<TaskTicketInput>(req), clientIp(req)));
});
contractsRouter.post('/tasks/:id/complete', validate({ params: idParam, body: taskCompleteSchema }), async (req: Request, res: Response) => {
  ok(res, await service.completeTask(currentUser(req), id(req), validatedBody<TaskCompleteInput>(req), clientIp(req)));
});
contractsRouter.post('/tasks/:id/skip', validate({ params: idParam, body: taskSkipSchema }), async (req: Request, res: Response) => {
  ok(res, await service.skipTask(currentUser(req), id(req), validatedBody<{ notes: string }>(req).notes, clientIp(req)));
});
contractsRouter.get('/costs', validate({ query: costSummaryQuerySchema }), async (req: Request, res: Response) => {
  ok(res, await service.costSummary(currentUser(req), validatedQuery<CostSummaryQuery>(req)));
});
contractsRouter.post('/expenses', validate({ body: expenseCreateSchema }), async (req: Request, res: Response) => {
  created(res, await service.createExpense(currentUser(req), validatedBody<ExpenseCreateInput>(req), clientIp(req)));
});

contractsRouter.get('/:id', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getContract(currentUser(req), id(req)));
});
contractsRouter.patch('/:id', validate({ params: idParam, body: contractUpdateSchema }), async (req: Request, res: Response) => {
  ok(res, await service.updateContract(currentUser(req), id(req), validatedBody<ContractUpdateInput>(req), clientIp(req)));
});
contractsRouter.post('/:id/schedule', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.regenerateSchedule(currentUser(req), id(req), clientIp(req)));
});
