import { z } from 'zod';
export {
  alternativesQuerySchema,
  alternativesSearchSchema,
  bookingApproveSchema,
  bookingArbitrateSchema,
  bookingCancelSchema,
  bookingCreateSchema,
  bookingListQuerySchema,
  bookingRefuseSchema,
  bookingRelocateSchema,
} from '@r13/shared';

export const arbitrationListQuerySchema = z.object({
  status: z.enum(['pending', 'resolved', 'all']).default('pending'),
});
