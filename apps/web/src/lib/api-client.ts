import type { ApiErrorBody, LoginResponse, PaginationMeta } from '@r13/shared';

/**
 * Typed fetch wrapper for the R13 API (same origin, proxied by Next.js).
 *
 * - The access token lives in memory only (never in localStorage).
 * - On 401, the client transparently rotates the HttpOnly refresh cookie once
 *   (single-flight across concurrent requests) and replays the request.
 */
export const API_BASE = '/api/v1';

let accessToken: string | null = null;
let refreshInFlight: Promise<LoginResponse | null> | null = null;
let unauthorizedHandler: (() => void) | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
  tokenListeners.forEach((l) => l(token));
}

export function onAccessTokenChange(listener: (token: string | null) => void): () => void {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Field errors returned by Zod validation (`details: [{ path, message }]`). */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    return Object.fromEntries(
      (this.details as { path?: string; message?: string }[])
        .filter((d) => d.path)
        .map((d) => [d.path as string, d.message ?? '']),
    );
  }
}

/** Rotates the refresh cookie and stores the new access token. Single-flight. */
export function refreshSession(): Promise<LoginResponse | null> {
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) return null;
        const body = (await res.json()) as { data: LoginResponse };
        setAccessToken(body.data.accessToken);
        return body.data;
      })
      .catch(() => null)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

type QueryValue = string | number | boolean | null | undefined | (string | number)[];

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  query?: Record<string, QueryValue>;
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
}

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(','));
    } else params.set(key, String(value));
  }
  const qs = params.toString();
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`;
}

async function send(path: string, opts: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let body: BodyInit | undefined;
  if (opts.formData) body = opts.formData;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  return fetch(buildUrl(path, opts.query), {
    method: opts.method ?? 'GET',
    headers,
    body,
    credentials: 'same-origin',
    signal: opts.signal,
  });
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<{ data: T; meta?: PaginationMeta & Record<string, unknown> }> {
  let res: Response;
  try {
    res = await send(path, opts);
    if (res.status === 401 && !path.startsWith('/auth/')) {
      const refreshed = await refreshSession();
      if (refreshed) res = await send(path, opts);
      else unauthorizedHandler?.();
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', 'Serveur injoignable. Vérifiez votre connexion.');
  }
  if (res.status === 204) return { data: undefined as T };
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const err = (json as ApiErrorBody).error;
    throw new ApiError(res.status, err?.code ?? 'INTERNAL_ERROR', err?.message ?? 'Erreur inattendue', err?.details);
  }
  return json as { data: T; meta?: PaginationMeta & Record<string, unknown> };
}

/**
 * Authenticated download of a binary export (PDF / CSV, M8): fetches with the bearer token
 * (refreshing it once on 401) and saves the file under the name sent by the API.
 */
export async function downloadFile(path: string, query?: RequestOptions['query'], fallbackName = 'export'): Promise<void> {
  let res = await send(path, { query });
  if (res.status === 401) {
    if (await refreshSession()) res = await send(path, { query });
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new ApiError(res.status, json.error?.code ?? 'INTERNAL_ERROR', json.error?.message ?? 'Export impossible', json.error?.details);
  }
  const disposition = res.headers.get('content-disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const api = {
  get: <T>(path: string, query?: RequestOptions['query'], signal?: AbortSignal) =>
    apiRequest<T>(path, { query, signal }).then((r) => r.data),
  list: <T>(path: string, query?: RequestOptions['query'], signal?: AbortSignal) =>
    apiRequest<T[]>(path, { query, signal }) as Promise<{ data: T[]; meta: PaginationMeta & Record<string, unknown> }>,
  post: <T>(path: string, body?: unknown) => apiRequest<T>(path, { method: 'POST', body: body ?? {} }).then((r) => r.data),
  patch: <T>(path: string, body?: unknown) => apiRequest<T>(path, { method: 'PATCH', body: body ?? {} }).then((r) => r.data),
  put: <T>(path: string, body?: unknown) => apiRequest<T>(path, { method: 'PUT', body }).then((r) => r.data),
  upload: <T>(path: string, formData: FormData) => apiRequest<T>(path, { method: 'POST', formData }).then((r) => r.data),
  delete: <T>(path: string) => apiRequest<T>(path, { method: 'DELETE' }).then((r) => r.data),
};
