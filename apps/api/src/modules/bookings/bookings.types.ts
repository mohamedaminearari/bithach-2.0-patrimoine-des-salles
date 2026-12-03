import type { BookingCreateInput } from '@r13/shared';
import type { RequestApiClient } from '../../shared/types';

export interface BookingContext {
  source: 'web' | 'api';
  apiClient?: RequestApiClient | null;
  ip: string | null;
}

export type CreateBookingInput = BookingCreateInput & { externalRef?: string };

export type ArbitrationListStatus = 'pending' | 'resolved' | 'all';
