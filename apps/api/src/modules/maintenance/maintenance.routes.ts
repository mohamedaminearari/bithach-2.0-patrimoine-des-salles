import { Router } from 'express';
import { MAINTENANCE_MANAGER_ROLES, MAX_ATTACHMENTS_PER_UPLOAD } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { authorize, humanOnly } from '../../middleware/authorize';
import { idParam, validate } from '../../middleware/validate';
import * as controller from './maintenance.controller';
import { attachmentUpload } from './maintenance.attachments';
import {
  maintenanceAcceptSchema,
  maintenanceCompleteSchema,
  maintenanceListQuerySchema,
  maintenancePlanSchema,
  maintenanceStartSchema,
  maintenanceTicketUpdateSchema,
  signedDownloadQuerySchema,
} from './maintenance.validation';

export const maintenanceRouter = Router();

// Signed, short-lived link (local storage fallback): the signature is the authorization.
maintenanceRouter.get(
  '/attachments/:id/download',
  validate({ params: idParam, query: signedDownloadQuerySchema }),
  controller.downloadLocal,
);

maintenanceRouter.use(authenticate, humanOnly);

const managers = authorize(...MAINTENANCE_MANAGER_ROLES);
const upload = attachmentUpload.array('photos', MAX_ATTACHMENTS_PER_UPLOAD);

maintenanceRouter.get('/tickets', validate({ query: maintenanceListQuerySchema }), controller.list);
maintenanceRouter.post('/tickets', upload, controller.create);
maintenanceRouter.get('/tickets/:id', validate({ params: idParam }), controller.getById);
maintenanceRouter.patch('/tickets/:id', validate({ params: idParam, body: maintenanceTicketUpdateSchema }), controller.update);
maintenanceRouter.post('/tickets/:id/attachments', validate({ params: idParam }), upload, controller.addAttachments);
maintenanceRouter.post('/tickets/:id/plan', managers, validate({ params: idParam, body: maintenancePlanSchema }), controller.plan);
maintenanceRouter.post('/tickets/:id/start', managers, validate({ params: idParam, body: maintenanceStartSchema }), controller.start);
maintenanceRouter.post(
  '/tickets/:id/complete',
  managers,
  validate({ params: idParam, body: maintenanceCompleteSchema }),
  controller.complete,
);
maintenanceRouter.post('/tickets/:id/accept', managers, validate({ params: idParam, body: maintenanceAcceptSchema }), controller.accept);
maintenanceRouter.get('/rooms/:id/history', validate({ params: idParam }), controller.roomHistory);
maintenanceRouter.get('/attachments/:id/url', validate({ params: idParam }), controller.attachmentUrl);
