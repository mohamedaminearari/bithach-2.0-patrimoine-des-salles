export const AUTH_COOKIES = {
  /** HttpOnly refresh token, only sent to the auth endpoints. */
  refresh: 'r13_rt',
  /** HttpOnly session hint used by the Next.js middleware to protect pages (carries no secret). */
  session: 'r13_session',
} as const;

export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export const API_KEY_HEADER = 'x-api-key';

/** Number of alternatives returned on conflicts. */
export const DEFAULT_ALTERNATIVES = 5;

/** Step used when suggesting alternative start times. */
export const SLOT_STEP_MINUTES = 30;
