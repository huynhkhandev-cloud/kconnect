import type {
  WidgetIdentityConfig,
  WidgetKbSuggestionItem,
  WidgetMessageItem,
  WidgetSessionData,
} from '../widget-global.types';

export class WidgetApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(params: { status: number; code: string; message: string }) {
    super(params.message);
    this.name = 'WidgetApiError';
    this.status = params.status;
    this.code = params.code;
  }
}

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  error?: { code?: string; message?: string } | null;
}

const DEFAULT_TIMEOUT_MS = 10_000;

export class WidgetApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private sessionToken: string | null = null;

  constructor(apiBaseUrl: string, fetchImpl?: typeof fetch) {
    this.baseUrl = apiBaseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl ?? ((...args) => fetch(...args));
  }

  setSessionToken(token: string | null): void {
    this.sessionToken = token;
  }

  getFileUrl(fileId: string): string {
    return `${this.baseUrl}/api/v1/files/${encodeURIComponent(fileId)}`;
  }

  async createSession(payload: {
    channel_token: string;
    visitor_id: string;
    identity?: WidgetIdentityConfig;
    page?: { url?: string; referrer?: string; title?: string };
    language?: string;
  }): Promise<WidgetSessionData> {
    return this.request<WidgetSessionData>('POST', '/api/v1/widget/sessions', payload, false);
  }

  async patchContact(payload: {
    name?: string;
    email?: string;
    phone?: string;
    attributes?: Record<string, unknown>;
    website?: string;
  }): Promise<void> {
    await this.request('PATCH', '/api/v1/widget/contact', payload, true);
  }

  async getCurrentTicket(params?: { after_id?: string; limit?: number }): Promise<{
    ticket: { id: string; code: string; status: string; unread_contact_count: number } | null;
    messages: WidgetMessageItem[];
  }> {
    const qs = new URLSearchParams();
    if (params?.after_id) qs.set('after_id', params.after_id);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request('GET', `/api/v1/widget/tickets/current${suffix}`, undefined, true);
  }

  async listMessagesAfter(afterId: string): Promise<WidgetMessageItem[]> {
    const qs = new URLSearchParams({ after_id: afterId, limit: '100' });
    return this.request<WidgetMessageItem[]>(
      'GET',
      `/api/v1/widget/tickets/current/messages?${qs.toString()}`,
      undefined,
      true,
    );
  }

  async sendMessage(payload: {
    content: string;
    attachment_ids?: string[];
    client_message_id: string;
    topic?: string;
    category_id?: string;
    custom_fields?: Record<string, unknown>;
    website?: string;
  }): Promise<{
    message: WidgetMessageItem;
    ticket: { id: string; code: string; status: string };
  }> {
    return this.request('POST', '/api/v1/widget/tickets/current/messages', payload, true);
  }

  async markRead(upToMessageId: string): Promise<{ marked_count: number; unread_count: number }> {
    return this.request(
      'POST',
      '/api/v1/widget/tickets/current/read',
      { up_to_message_id: upToMessageId },
      true,
    );
  }

  async submitOfflineMessage(payload: {
    name: string;
    email: string;
    message: string;
    website?: string;
  }): Promise<{ accepted: true; ticket: { id: string; code: string; status: string } | null }> {
    return this.request('POST', '/api/v1/widget/offline-messages', payload, true);
  }

  async validateProactiveTrigger(payload: {
    trigger_id: string;
    page_url: string;
  }): Promise<{ allowed: boolean; trigger_id: string; message: string | null; reason: string }> {
    return this.request('POST', '/api/v1/widget/proactive/validate', payload, true);
  }

  async submitCsat(payload: {
    ticket_id: string;
    rating: number;
    comment?: string;
  }): Promise<{ id: string; rating: number }> {
    return this.request('POST', '/api/v1/widget/csat', payload, true);
  }

  async suggestKbArticles(
    query: string,
    locale?: string,
    limit = 3,
    channelToken?: string,
  ): Promise<WidgetKbSuggestionItem[]> {
    const qs = new URLSearchParams({ q: query.trim(), limit: String(limit) });
    if (locale) qs.set('locale', locale);
    if (channelToken) qs.set('channel_token', channelToken);
    return this.request<WidgetKbSuggestionItem[]>(
      'GET',
      `/api/v1/kb/public/suggest?${qs.toString()}`,
      undefined,
      false,
      0,
    );
  }

  async uploadFile(file: File): Promise<{
    id: string;
    original_name: string;
    mime_type: string;
    size_bytes: number;
  }> {
    const form = new FormData();
    form.append('file', file);

    const headers: Record<string, string> = {};
    if (this.sessionToken) {
      headers['X-Widget-Session'] = this.sessionToken;
    }

    const res = await this.fetchWithTimeout(`${this.baseUrl}/api/v1/widget/files`, {
      method: 'POST',
      headers,
      body: form,
    });
    const body = (await res.json()) as ApiEnvelope<{
      id: string;
      original_name: string;
      mime_type: string;
      size_bytes: number;
    }>;
    if (!res.ok || !body.success) {
      throw new WidgetApiError({
        status: res.status,
        code: body.error?.code ?? 'internal_error',
        message: body.error?.message ?? 'Upload failed',
      });
    }
    return body.data;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    payload: unknown,
    requireAuth: boolean,
    retries = 1,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (requireAuth && this.sessionToken) {
      headers['X-Widget-Session'] = this.sessionToken;
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await this.fetchWithTimeout(`${this.baseUrl}${path}`, {
          method,
          headers,
          ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
        });

        const parsed = (await res.json().catch(() => ({
          success: false,
          data: null,
          error: { code: 'internal_error', message: res.statusText },
        }))) as ApiEnvelope<T>;

        if (res.ok && parsed.success) {
          return parsed.data;
        }

        const apiErr = new WidgetApiError({
          status: res.status,
          code: parsed.error?.code ?? 'internal_error',
          message: parsed.error?.message ?? 'Request failed',
        });

        // Retry only on 5xx server errors
        if (res.status >= 500 && attempt < retries) {
          lastError = apiErr;
          continue;
        }
        throw apiErr;
      } catch (err) {
        if (err instanceof WidgetApiError) {
          throw err;
        }
        lastError = err;
        if (attempt >= retries) {
          throw new WidgetApiError({
            status: 0,
            code: 'network_error',
            message: 'Network request failed',
          });
        }
      }
    }

    throw lastError;
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS) : null;
    try {
      return await this.fetchImpl(url, {
        ...init,
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
