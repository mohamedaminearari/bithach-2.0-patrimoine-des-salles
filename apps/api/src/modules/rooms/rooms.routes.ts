import { Router } from 'express';
import { REGISTRY_EDITOR_ROLES } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import * as controller from './rooms.controller';
import { roomCreateSchema, roomEquipmentUpdateSchema, roomSearchQuerySchema, roomUpdateSchema } from './rooms.validation';

export const roomsRouter = Router();
roomsRouter.use(authenticate);

roomsRouter.get('/', validate({ query: roomSearchQuerySchema }), controller.search);
roomsRouter.post('/', authorize(...REGISTRY_EDITOR_ROLES), validate({ body: roomCreateSchema }), controller.create);
roomsRouter.get('/:id', validate({ params: idParam }), controller.getById);
roomsRouter.patch(
  '/:id',
  authorize(...REGISTRY_EDITOR_ROLES),
  validate({ params: idParam, body: roomUpdateSchema }),
  controller.update,
);
roomsRouter.get('/:id/equipment', validate({ params: idParam }), controller.getEquipment);
roomsRouter.put(
  '/:id/equipment',
  authorize(...REGISTRY_EDITOR_ROLES),
  validate({ params: idParam, body: roomEquipmentUpdateSchema }),
  controller.replaceEquipment,
);

export const equipmentRouter = Router();
equipmentRouter.use(authenticate);
equipmentRouter.get('/', controller.listEquipment);
