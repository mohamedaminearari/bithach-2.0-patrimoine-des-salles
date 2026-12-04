import { Router, type Request, type Response } from 'express';
import {
  REGISTRY_EDITOR_ROLES,
  inventoryCreateSchema,
  inventoryListQuerySchema,
  inventoryMoveSchema,
  inventoryUpdateSchema,
  type InventoryCreateInput,
  type InventoryListQuery,
  type InventoryMoveInput,
  type InventoryUpdateInput,
} from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import { clientIp, created, currentUser, ok, validatedBody, validatedParams, validatedQuery } from '../../shared/utils/http';
import * as service from './inventory.service';

/** `/inventory` — RG-15 furniture inventory (read: everyone ◎; write: registry editors in scope). */
export const inventoryRouter = Router();
inventoryRouter.use(authenticate, humanOnly);
const editors = authorize(...REGISTRY_EDITOR_ROLES);

inventoryRouter.get('/assets', validate({ query: inventoryListQuerySchema }), async (req: Request, res: Response) => {
  const { rows, meta } = await service.listAssets(validatedQuery<InventoryListQuery>(req));
  ok(res, rows, meta);
});
inventoryRouter.post('/assets', editors, validate({ body: inventoryCreateSchema }), async (req: Request, res: Response) => {
  created(res, await service.createAsset(currentUser(req), validatedBody<InventoryCreateInput>(req), clientIp(req)));
});
inventoryRouter.get('/assets/:id', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.getAsset(currentUser(req), validatedParams<{ id: string }>(req).id));
});
inventoryRouter.patch('/assets/:id', editors, validate({ params: idParam, body: inventoryUpdateSchema }), async (req: Request, res: Response) => {
  ok(res, await service.updateAsset(currentUser(req), validatedParams<{ id: string }>(req).id, validatedBody<InventoryUpdateInput>(req), clientIp(req)));
});
inventoryRouter.post('/assets/:id/move', editors, validate({ params: idParam, body: inventoryMoveSchema }), async (req: Request, res: Response) => {
  ok(res, await service.moveAsset(currentUser(req), validatedParams<{ id: string }>(req).id, validatedBody<InventoryMoveInput>(req), clientIp(req)));
});
inventoryRouter.get('/rooms/:id/movements', validate({ params: idParam }), async (req: Request, res: Response) => {
  ok(res, await service.roomMovements(validatedParams<{ id: string }>(req).id));
});
