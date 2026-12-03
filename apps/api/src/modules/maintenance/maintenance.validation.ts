import { z } from 'zod';
export {
  maintenanceAcceptSchema,
  maintenanceCompleteSchema,
  maintenanceListQuerySchema,
  maintenancePlanSchema,
  maintenanceStartSchema,
  maintenanceTicketCreateSchema,
  maintenanceTicketUpdateSchema,
} from '@r13/shared';

export const signedDownloadQuerySchema = z.object({
  expires: z.coerce.number().int().positive(),
  sig: z.string().min(10).max(200),
});
