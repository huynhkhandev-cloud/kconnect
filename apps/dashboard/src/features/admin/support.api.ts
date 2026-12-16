import { apiClient, type ApiRequestOptions } from '@/lib/http/api.client';

export interface SupportSession {
  id: string;
  workspace_id: string;
  mode: 'read_only' | 'elevated';
  expires_at: string;
  access_token: string;
  version: number;
}

export type ActiveSupport = {
  session: SupportSession;
  workspaceName: string;
  reason: string;
  suspended: boolean;
};

export function supportRequest<T>(
  session: SupportSession,
  path: string,
  options: ApiRequestOptions = {},
) {
  // Never retry a tenant request with the staff member's ordinary session.
  return apiClient.request<T>(path, {
    ...options,
    skipAuth: true,
    headers: { Authorization: 'Bearer ' + session.access_token },
  });
}

export function startSupport(
  id: string,
  mode: SupportSession['mode'],
  reason: string,
  ticket: string,
  confirmed: boolean,
  key: string,
) {
  return apiClient.request<SupportSession>('/admin/workspaces/' + id + '/support-sessions', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: { reason, mode, ticket_ref: ticket || undefined, confirm_elevation: confirmed },
  });
}

export function extendSupport(active: ActiveSupport, key: string) {
  return apiClient.request<SupportSession>(
    '/admin/support-sessions/' + active.session.id + '/extend',
    {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: { reason: active.reason, confirm_elevation: active.session.mode === 'elevated' },
    },
  );
}

export function endSupport(active: ActiveSupport) {
  return apiClient.request('/admin/support-sessions/' + active.session.id, {
    method: 'DELETE',
    headers: { 'Idempotency-Key': 'end-' + active.session.id },
    body: { reason: active.reason },
  });
}
