import { Router } from 'express';
import { notificationListQuerySchema } from '@r13/shared';
import { authenticate } from '../../middleware/authenticate';
import { idParam, validate } from '../../middleware/validate';
import * as controller from './notifications.controller';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);
notificationsRouter.get('/', validate({ query: notificationListQuerySchema }), controller.list);
notificationsRouter.get('/unread-count', controller.unreadCount);
notificationsRouter.post('/read-all', controller.markAllRead);
notificationsRouter.patch('/:id/read', validate({ params: idParam }), controller.markRead);
