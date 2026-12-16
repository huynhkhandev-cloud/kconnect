import type { ApiErrorDetails, AuthUserSummary } from '@kconnect/shared';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { clearAccessToken, getAccessToken, setAccessToken } from './auth-token.store';
import { CSRF_HEADER_NAME, readBrowserCsrfToken } from './csrf.util';

export interface ApiEnvelope<TData> {
  success: boolean;
  data: TData | null;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetails;
  } | null;
  meta: {
    request_id?: string;
    [key: string]: unknown;
  };
}

export interface BffAuthSessionResponse {
  access_token: string;
  expires_in: number;
  user: AuthUserSummary;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: ApiErrorDetails;
  readonly requestId?: string;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: ApiErrorDetails;
    requestId?: string;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  skipAuth?: boolean;
  signal?: AbortSignal;
}

export interface ApiClientConfig {
  apiBaseUrl: string;
  bffBaseUrl?: string;
  fetchImpl?: typeof fetch;
  getToken?: () => string | null;
  getSessionUser?: () => Pick<AuthUserSummary, 'id' | 'active_workspace_id'> | null;
  setToken?: (token: string | null) => void;
  getCsrfToken?: () => string | null;
  onSessionInvalidated?: (reason: string) => void;
}

export interface ApiClient {
  request<TData>(path: string, options?: ApiRequestOptions): Promise<TData>;
  requestBff<TData>(path: string, options?: ApiRequestOptions): Promise<TData>;
  download(path: string, accept: string): Promise<Blob>;
  refreshSession(): Promise<BffAuthSessionResponse>;
  setOnSessionInvalidated(handler: ((reason: string) => void) | null): void;
  setOnPaymentRequired(handler: ((error: ApiClientError) => void) | null): void;
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  const apiBase = config.apiBaseUrl.replace(/\/+$/, '');
  const bffBase = (config.bffBaseUrl ?? '').replace(/\/+$/, '');
  const fetchFn = config.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const readToken = config.getToken ?? getAccessToken;
  const writeToken = config.setToken ?? setAccessToken;
  const readCsrf = config.getCsrfToken ?? readBrowserCsrfToken;

  let onSessionInvalidated = config.onSessionInvalidated ?? null;
  let onPaymentRequired: ((error: ApiClientError) => void) | null = null;
  let inFlightRefresh: Promise<BffAuthSessionResponse> | null = null;

  async function parseEnvelope<TData>(res: Response): Promise<TData> {
    let payload: ApiEnvelope<TData> | null = null;
    try {
      payload = (await res.json()) as ApiEnvelope<TData>;
    } catch {
      throw new ApiClientError({
        status: res.status,
        code: res.ok ? 'internal_error' : 'service_unavailable',
        message: `Unexpected non-JSON response (${res.status})`,
      });
    }

    if (!res.ok || !payload.success || payload.error) {
      throw new ApiClientError({
        status: res.status,
        code: payload.error?.code ?? 'internal_error',
        message: payload.error?.message ?? 'Request failed',
        details: payload.error?.details,
        requestId: payload.meta?.request_id,
      });
    }

    return payload.data as TData;
  }

  async function requestBff<TData>(path: string, options: ApiRequestOptions = {}): Promise<TData> {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    };

    const csrf = readCsrf();
    if (csrf) {
      headers[CSRF_HEADER_NAME] = csrf;
    }

    const token = readToken();
    if (token && !options.skipAuth) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetchFn(`${bffBase}${normalizedPath}`, {
      method: options.method ?? 'POST',
      headers,
      credentials: 'same-origin',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });

    return parseEnvelope<TData>(res);
  }

  async function refreshSession(): Promise<BffAuthSessionResponse> {
    if (inFlightRefresh) {
      return inFlightRefresh;
    }

    inFlightRefresh = (async () => {
      try {
        const refreshed = await requestBff<BffAuthSessionResponse>('/api/auth/refresh', {
          method: 'POST',
          skipAuth: true,
        });
        const current = config.getSessionUser?.();
        if (
          current &&
          (current.id !== refreshed.user.id ||
            (current.active_workspace_id ?? null) !== (refreshed.user.active_workspace_id ?? null))
        ) {
          // A different tab may have rotated the shared cookie. Never replay a request
          // from the old workspace with the new workspace's credentials.
          throw new ApiClientError({
            status: 401,
            code: 'session_changed',
            message: 'Session workspace changed',
          });
        }
        writeToken(refreshed.access_token);
        return refreshed;
      } catch (err) {
        writeToken(null);
        const code = err instanceof ApiClientError ? err.code : 'unauthenticated';
        onSessionInvalidated?.(code);
        throw err;
      } finally {
        inFlightRefresh = null;
      }
    })();

    return inFlightRefresh;
  }

  async function executeApiRequest<TData>(
    path: string,
    options: ApiRequestOptions,
    allowRetry: boolean,
    downloadType?: string,
  ): Promise<TData> {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    };

    if (!options.skipAuth) {
      const token = readToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    const res = await fetchFn(`${apiBase}${normalizedPath}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });

    try {
      if (
        downloadType &&
        res.ok &&
        res.headers.get('content-type')?.split(';')[0] === downloadType
      ) {
        return (await res.blob()) as TData;
      }
      return await parseEnvelope<TData>(res);
    } catch (err) {
      if (
        allowRetry &&
        !options.skipAuth &&
        err instanceof ApiClientError &&
        err.status === 401 &&
        err.code === 'token_expired'
      ) {
        await refreshSession();
        return executeApiRequest<TData>(path, options, false, downloadType);
      }

      if (!options.skipAuth && err instanceof ApiClientError && err.status === 402) {
        onPaymentRequired?.(err);
      }

      if (err instanceof ApiClientError && err.code === 'refresh_token_reused') {
        writeToken(null);
        onSessionInvalidated?.('refresh_token_reused');
      }

      throw err;
    }
  }

  return {
    request<TData>(path: string, options: ApiRequestOptions = {}): Promise<TData> {
      return executeApiRequest<TData>(path, options, true);
    },
    requestBff,
    download(path, accept) {
      return executeApiRequest<Blob>(path, { headers: { Accept: accept } }, true, accept);
    },
    refreshSession,
    setOnSessionInvalidated(handler: ((reason: string) => void) | null): void {
      onSessionInvalidated = handler;
    },
    setOnPaymentRequired(handler) {
      onPaymentRequired = handler;
    },
  };
}

const DEFAULT_API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export const apiClient = createApiClient({
  apiBaseUrl: DEFAULT_API_BASE,
  getSessionUser: () => useAuthStore.getState().user,
  getToken: getAccessToken,
  setToken: (token) => {
    if (token === null) clearAccessToken();
    else setAccessToken(token);
  },
});
