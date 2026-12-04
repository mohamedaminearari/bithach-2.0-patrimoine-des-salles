import type { BookingCreateInput, BookingOutcome } from '@r13/shared';
import type { Tx } from '../../config/database';
import type { RequestApiClient } from '../../shared/types';

export interface BookingContext {
  source: 'web' | 'api';
  apiClient?: RequestApiClient | null;
  ip: string | null;
  /**
   * Runs inside the booking transaction, after the booking row is inserted and before COMMIT.
   * Throwing rolls the booking back (used to link series occurrences atomically).
   */
  beforeCommit?: (tx: Tx, created: { id: string; outcome: BookingOutcome }) => Promise<void>;
  /**
   * Skips the per-booking "approval requested" notification to room managers
   * (semester series send one grouped notification instead).
   */
  suppressRequestNotification?: boolean;
  /** EDT department already resolved by the caller (series). */
  edtDepartmentId?: string | null;
}

export type CreateBookingInput = BookingCreateInput & { externalRef?: string; departmentId?: string; departmentCode?: string };

export type ArbitrationListStatus = 'pending' | 'resolved' | 'all';
