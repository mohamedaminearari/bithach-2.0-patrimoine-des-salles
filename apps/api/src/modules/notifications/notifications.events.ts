import type { Notification } from '@r13/shared';
import { emitToUsers } from '../../realtime/socket-events';

export function emitNotifications(rows: (Notification & { userId: string })[]): void {
  for (const { userId, ...notification } of rows) {
    emitToUsers([userId], 'notification:new', notification);
  }
}
