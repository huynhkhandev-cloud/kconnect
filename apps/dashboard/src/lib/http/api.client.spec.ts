import { ApiClientError, createApiClient } from './api.client';

function makeJsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('NFR-UX-001 / T0.8.3 api-client envelope, silent refresh queueing, and reuse logout', () => {
  it('notifies the upgrade prompt without swallowing a 402 response', async () => {
    const onPaymentRequired = jest.fn();
    const client = createApiClient({
      apiBaseUrl: 'https://api.test',
      fetchImpl: async () =>
        makeJsonResponse(402, {
          success: false,
          data: null,
          error: { code: 'feature_not_in_plan', message: 'Upgrade required' },
          meta: {},
        }),
    });
    client.setOnPaymentRequired(onPaymentRequired);
    await expect(client.request('/reports')).rejects.toMatchObject({ status: 402 });
    expect(onPaymentRequired).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'feature_not_in_plan' }),
    );
  });

  it('parses success envelope and maps error envelopes to ApiClientError', async () => {
    const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>();
    fetchMock
      .mockResolvedValueOnce(
        makeJsonResponse(200, {
          success: true,
          data: { status: 'ok' },
          error: null,
          meta: { request_id: 'req-1' },
        }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse(400, {
          success: false,
          data: null,
          error: {
            code: 'validation_failed',
            message: 'Invalid request',
            details: [{ field: 'email', issue: 'invalid email' }],
          },
          meta: { request_id: 'req-2' },
        }),
      );

    const client = createApiClient({
      apiBaseUrl: 'http://api.test/api/v1',
      fetchImpl: fetchMock as unknown as typeof fetch,
      getToken: () => 'access-1',
      setToken: () => undefined,
      getCsrfToken: () => 'csrf-1',
    });

    await expect(client.request('/health')).resolves.toEqual({ status: 'ok' });

    await expect(client.request('/users', { method: 'POST', body: {} })).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 400,
      code: 'validation_failed',
      requestId: 'req-2',
      details: [{ field: 'email', issue: 'invalid email' }],
    });
  });

  it('does not replay a pending write when another tab switches the session workspace', async () => {
    const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>();
    fetchMock
      .mockResolvedValueOnce(
        makeJsonResponse(401, {
          success: false,
          data: null,
          error: { code: 'token_expired', message: 'Expired' },
          meta: {},
        }),
      )
      .mockResolvedValueOnce(
        makeJsonResponse(200, {
          success: true,
          data: { access_token: 'next', user: { id: 'same-user', active_workspace_id: 'beta' } },
          error: null,
          meta: {},
        }),
      );
    const onSessionInvalidated = jest.fn();
    const client = createApiClient({
      apiBaseUrl: 'https://api.test',
      getToken: () => 'old',
      setToken: jest.fn(),
      getSessionUser: () => ({ id: 'same-user', active_workspace_id: 'alpha' }),
      fetchImpl: fetchMock as unknown as typeof fetch,
      onSessionInvalidated,
    });
    await expect(client.request('/tickets', { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'session_changed',
    });
    expect(onSessionInvalidated).toHaveBeenCalledWith('session_changed');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('queues concurrent requests during a single silent refresh on token_expired and replays them', async () => {
    let token: string | null = 'expired-access-token';
    let refreshCalls = 0;

    const fetchMock = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (target.endsWith('/api/auth/refresh')) {
        refreshCalls += 1;
        expect(headers['x-csrf-token']).toBe('csrf-token-123');
        // Delay slightly so all 3 concurrent requests join the same in-flight refresh
        await new Promise((resolve) => setTimeout(resolve, 25));
        return makeJsonResponse(200, {
          success: true,
          data: {
            access_token: 'fresh-access-token',
            expires_in: 900,
            user: { id: 'u1', email: 'a@b.c', full_name: 'A', role: 'agent' },
          },
          error: null,
          meta: { request_id: 'req-refresh' },
        });
      }

      if (headers.Authorization === 'Bearer expired-access-token') {
        return makeJsonResponse(401, {
          success: false,
          data: null,
          error: { code: 'token_expired', message: 'Access token has expired' },
          meta: { request_id: 'req-exp' },
        });
      }

      if (headers.Authorization === 'Bearer fresh-access-token') {
        return makeJsonResponse(200, {
          success: true,
          data: { ok: true, path: target },
          error: null,
          meta: { request_id: 'req-ok' },
        });
      }

      return makeJsonResponse(401, {
        success: false,
        data: null,
        error: { code: 'unauthenticated', message: 'Missing token' },
        meta: {},
      });
    });

    const client = createApiClient({
      apiBaseUrl: 'http://api.test/api/v1',
      fetchImpl: fetchMock as unknown as typeof fetch,
      getToken: () => token,
      setToken: (next) => {
        token = next;
      },
      getCsrfToken: () => 'csrf-token-123',
    });

    const results = await Promise.all([
      client.request<{ ok: boolean; path: string }>('/tickets'),
      client.request<{ ok: boolean; path: string }>('/contacts'),
      client.request<{ ok: boolean; path: string }>('/auth/me'),
    ]);

    expect(refreshCalls).toBe(1);
    expect(token).toBe('fresh-access-token');
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
  });

  it('clears token and triggers session invalidation logout on refresh_token_reused', async () => {
    let token: string | null = 'expired-token';
    const invalidatedReasons: string[] = [];

    const fetchMock = jest.fn(async (url: RequestInfo | URL) => {
      if (String(url).endsWith('/api/auth/refresh')) {
        return makeJsonResponse(401, {
          success: false,
          data: null,
          error: {
            code: 'refresh_token_reused',
            message: 'Refresh token reuse detected; session family revoked',
          },
          meta: { request_id: 'req-reuse' },
        });
      }

      return makeJsonResponse(401, {
        success: false,
        data: null,
        error: { code: 'token_expired', message: 'Access token has expired' },
        meta: { request_id: 'req-exp' },
      });
    });

    const client = createApiClient({
      apiBaseUrl: 'http://api.test/api/v1',
      fetchImpl: fetchMock as unknown as typeof fetch,
      getToken: () => token,
      setToken: (next) => {
        token = next;
      },
      getCsrfToken: () => 'csrf-xyz',
      onSessionInvalidated: (reason) => {
        invalidatedReasons.push(reason);
      },
    });

    await expect(client.request('/auth/me')).rejects.toBeInstanceOf(ApiClientError);
    expect(token).toBeNull();
    expect(invalidatedReasons).toEqual(['refresh_token_reused']);
  });
});
