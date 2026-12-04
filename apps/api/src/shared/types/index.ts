import type { UserRole } from '@r13/shared';

/** Authenticated principal attached to every protected request (loaded from PostgreSQL, not trusted from the token). */
export interface RequestUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  departmentId: string | null;
  departmentName: string | null;
  facultyId: string | null;
  buildingIds: string[];
  isServiceAccount: boolean;
}

/** External module calling the availability API with an API key. */
export interface RequestApiClient {
  id: string;
  code: string;
  name: string;
  allowedBookingTypes: string[];
  /** Extra rights, e.g. `series:resolve` (N1). */
  scopes: string[];
  /** `edt` = timetable (R2), `events` = manifestations (R6). */
  channel: 'edt' | 'events' | 'other';
  /** Faculties the client may act for (empty = all). */
  allowedFacultyIds: string[];
}

export interface ValidatedRequestData {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: RequestUser;
      apiClient?: RequestApiClient;
      validated: ValidatedRequestData;
    }
  }
}

export {};
