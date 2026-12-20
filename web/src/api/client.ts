// Typed client for the local FastAPI backend. Paths are relative to /api/v1 on same origin.

import type {
  ApiErrorBody,
  CapabilitiesResponse,
  FieldError,
  HealthResponse,
} from './types';

export const API_BASE = '/api/v1';

export type ApiErrorKind = 'unreachable' | 'http' | 'invalid_response';

export interface AuthMeResponse {
  authenticated: boolean;
  require_auth?: boolean;
  is_loopback?: boolean;
  expired?: boolean;
  session_id?: string;
  project_id?: string;
  role?: string;
  csrf_token?: string;
  expires_at?: string;
}

let activeCsrfToken: string | null = null;
const authExpiredListeners = new Set<() => void>();

export function setCsrfToken(token: string | null): void {
  activeCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return activeCsrfToken;
}

export function onAuthExpired(listener: () => void): () => void {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly details: FieldError[];

  constructor(
    kind: ApiErrorKind,
    message: string,
    options: { status?: number; code?: string; details?: FieldError[] } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = options.status;
    this.code = options.code;
    this.details = options.details ?? [];
  }
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null || !('error' in value)) return false;
  const error = (value as { error: unknown }).error;
  return typeof error === 'object' && error !== null && 'message' in error;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = { Accept: 'application/json', ...extraHeaders };
  if (init.body !== undefined && !(init.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  if (activeCsrfToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    headers['X-CSRF-Token'] = activeCsrfToken;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: 'include',
      headers,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('unreachable', 'The local RURAL-SIGHT server is not reachable.');
  }

  const text = await response.text();
  let body: unknown = null;
  let parsed = true;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      parsed = false;
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/')) {
      for (const cb of authExpiredListeners) cb();
    }
    if (isErrorBody(body)) {
      throw new ApiError('http', body.error.message, {
        status: response.status,
        code: body.error.code,
        details: body.error.details ?? [],
      });
    }
    if (response.status >= 500 && (!parsed || body === null)) {
      throw new ApiError('unreachable', 'The local RURAL-SIGHT server is not reachable.', {
        status: response.status,
      });
    }
    throw new ApiError('http', `Request failed (HTTP ${response.status}).`, {
      status: response.status,
    });
  }
  if (!parsed) {
    throw new ApiError('invalid_response', 'The server returned an unexpected response.', {
      status: response.status,
    });
  }
  return body as T;
}

export const apiGet = <T>(path: string, signal?: AbortSignal): Promise<T> =>
  request<T>(path, signal ? { method: 'GET', signal } : { method: 'GET' });

export const apiPost = <T>(
  path: string,
  payload: unknown,
  opts?: { signal?: AbortSignal; requestId?: string },
): Promise<T> =>
  request<T>(
    path,
    { method: 'POST', body: JSON.stringify(payload), ...(opts?.signal ? { signal: opts.signal } : {}) },
    opts?.requestId ? { 'X-Request-Id': opts.requestId } : {},
  );

export const apiPatch = <T>(path: string, payload: unknown): Promise<T> =>
  request<T>(path, { method: 'PATCH', body: JSON.stringify(payload) });

export const apiPut = <T>(path: string, payload: unknown): Promise<T> =>
  request<T>(path, { method: 'PUT', body: JSON.stringify(payload) });

export const apiDelete = <T>(path: string): Promise<T> =>
  request<T>(path, { method: 'DELETE' });

export const apiUpload = <T>(
  path: string,
  formData: FormData,
  opts?: { requestId?: string; signal?: AbortSignal },
): Promise<T> =>
  request<T>(
    path,
    { method: 'POST', body: formData, ...(opts?.signal ? { signal: opts.signal } : {}) },
    opts?.requestId ? { 'X-Request-Id': opts.requestId } : {},
  );

export type HealthState = 'checking' | 'ok' | 'database_unavailable' | 'unreachable';

export async function checkHealth(): Promise<HealthState> {
  try {
    const health = await apiGet<HealthResponse>('/health');
    return health.status === 'ok' ? 'ok' : 'database_unavailable';
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'http' && error.status === 503) {
      return 'database_unavailable';
    }
    return 'unreachable';
  }
}

export const getCapabilities = (): Promise<CapabilitiesResponse> =>
  apiGet<CapabilitiesResponse>('/capabilities');

export const fetchAuthMe = (): Promise<AuthMeResponse> =>
  apiGet<AuthMeResponse>('/auth/me');

export const pairDevice = (code: string): Promise<{
  session_id: string;
  project_id: string;
  role: string;
  csrf_token: string;
  expires_at: string;
}> => apiPost('/auth/pair', { code });

export const logoutSession = (): Promise<{ logged_out: boolean }> =>
  apiPost('/auth/logout', {});
