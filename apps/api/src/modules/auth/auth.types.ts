import type { AuthUser } from '@r13/shared';

export interface ClientMeta {
  userAgent: string | null;
  ipAddress: string | null;
}

export interface IssuedSession {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: AuthUser;
}
