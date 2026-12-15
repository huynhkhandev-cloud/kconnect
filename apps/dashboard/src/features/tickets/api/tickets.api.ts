import type {
  AttachmentResponse,
  BulkTicketsRequest,
  BulkTicketsResponse,
  CannedResponseDto,
  CategoryResponse,
  ContactDataExportResponse,
  ContactDetailResponse,
  ContactErasureResponse,
  ContactResponse,
  CreateSavedViewRequest,
  CustomFieldDefinitionResponse,
  NotificationResponse,
  SavedViewResponse,
  SendMessageRequest,
  TagResponse,
  TeamResponse,
  TicketActivityResponse,
  TicketCountsResponse,
  TicketMessageResponse,
  TicketPriority,
  TicketResponse,
  TicketStatus,
  TicketSuggestionResponse,
  UnreadCountResponse,
  UserResponse,
} from '@kconnect/shared';
import { apiClient, ApiClientError } from '@/lib/http/api.client';
import { getAccessToken } from '@/lib/http/auth-token.store';

export type InboxViewKey = 'mine' | 'unassigned' | 'team' | 'all';

export const TICKETS_QUERY_KEY = ['tickets'] as const;
export const TICKET_COUNTS_QUERY_KEY = ['ticket-counts'] as const;
export const NOTIFICATIONS_QUERY_KEY = ['notifications'] as const;
export const UNREAD_NOTIFICATIONS_QUERY_KEY = ['notifications-unread-count'] as const;
export const CANNED_RESPONSES_QUERY_KEY = ['canned-responses'] as const;

export function listTickets(params: {
  view?: InboxViewKey;
  status?: string;
  priority?: string;
  category_id?: string;
  tag_ids?: string;
  q?: string;
  limit?: number;
  cursor?: string;
}): Promise<TicketResponse[]> {
  const qs = new URLSearchParams();
  if (params.view) qs.set('view', params.view);
  if (params.status) qs.set('status', params.status);
  if (params.priority) qs.set('priority', params.priority);
  if (params.category_id) qs.set('category_id', params.category_id);
  if (params.tag_ids) qs.set('tag_ids', params.tag_ids);
  if (params.q?.trim()) qs.set('q', params.q.trim());
  qs.set('limit', String(params.limit ?? 50));
  if (params.cursor) qs.set('cursor', params.cursor);
  return apiClient.request<TicketResponse[]>(`/tickets?${qs.toString()}`);
}

export function listCategories(): Promise<CategoryResponse[]> {
  return apiClient.request<CategoryResponse[]>('/categories');
}

export function listTags(): Promise<TagResponse[]> {
  return apiClient.request<TagResponse[]>('/tags');
}

export function listTicketCustomFields(): Promise<CustomFieldDefinitionResponse[]> {
  return apiClient.request<CustomFieldDefinitionResponse[]>('/custom-fields?entity=ticket');
}

export function getTicketCounts(): Promise<TicketCountsResponse> {
  return apiClient.request<TicketCountsResponse>('/tickets/counts');
}

export function getTicketById(ticketId: string): Promise<TicketResponse> {
  return apiClient.request<TicketResponse>(`/tickets/${ticketId}`);
}

export function updateTicket(
  ticketId: string,
  payload: {
    subject?: string;
    priority?: TicketPriority;
    category_id?: string | null;
    tag_ids?: string[];
    custom_fields?: Record<string, unknown>;
    expected_version?: number;
  },
): Promise<TicketResponse> {
  return apiClient.request<TicketResponse>(`/tickets/${ticketId}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function changeTicketStatus(
  ticketId: string,
  status: TicketStatus,
  reason?: string,
): Promise<TicketResponse> {
  return apiClient.request<TicketResponse>(`/tickets/${ticketId}/status`, {
    method: 'POST',
    body: { status, ...(reason ? { reason } : {}) },
  });
}

export function claimTicket(ticketId: string): Promise<TicketResponse> {
  return apiClient.request<TicketResponse>(`/tickets/${ticketId}/claim`, {
    method: 'POST',
  });
}

export function assignTicket(ticketId: string, assigneeId: string | null): Promise<TicketResponse> {
  return apiClient.request<TicketResponse>(`/tickets/${ticketId}/assign`, {
    method: 'POST',
    body: { assignee_id: assigneeId },
  });
}

export function transferTicket(
  ticketId: string,
  payload: {
    team_id?: string | null;
    assignee_id?: string | null;
    note: string;
    expected_version?: number;
  },
): Promise<TicketResponse> {
  return apiClient.request<TicketResponse>(`/tickets/${ticketId}/transfer`, {
    method: 'POST',
    body: payload,
  });
}

export function listTicketMessages(
  ticketId: string,
  options?: { after_id?: string; limit?: number; signal?: AbortSignal },
): Promise<TicketMessageResponse[]> {
  const qs = new URLSearchParams();
  qs.set('limit', String(options?.limit ?? 100));
  if (options?.after_id) qs.set('after_id', options.after_id);
  return apiClient.request<TicketMessageResponse[]>(
    `/tickets/${ticketId}/messages?${qs.toString()}`,
    { signal: options?.signal },
  );
}

export function sendTicketMessage(
  ticketId: string,
  payload: SendMessageRequest,
): Promise<TicketMessageResponse> {
  return apiClient.request<TicketMessageResponse>(`/tickets/${ticketId}/messages`, {
    method: 'POST',
    body: payload,
  });
}

export function markTicketRead(ticketId: string, upToMessageId: string): Promise<void> {
  return apiClient.request<void>(`/tickets/${ticketId}/read`, {
    method: 'POST',
    body: { up_to_message_id: upToMessageId },
  });
}

export async function uploadAttachmentFile(file: File): Promise<AttachmentResponse> {
  const apiBase = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1').replace(
    /\/+$/,
    '',
  );
  const form = new FormData();
  form.append('file', file);
  const token = getAccessToken();

  const res = await fetch(`${apiBase}/files`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });

  const body = (await res.json()) as {
    success: boolean;
    data: AttachmentResponse | null;
    error: { code: string; message: string } | null;
  };
  if (!res.ok || !body.success || !body.data) {
    throw new ApiClientError({
      status: res.status,
      code: body.error?.code ?? 'internal_error',
      message: body.error?.message ?? 'Upload failed',
    });
  }
  return body.data;
}

export function getContactDetail(contactId: string): Promise<ContactDetailResponse> {
  return apiClient.request<ContactDetailResponse>(`/contacts/${contactId}`);
}

export function listContacts(q?: string): Promise<ContactResponse[]> {
  const qs = new URLSearchParams({ limit: '50' });
  if (q?.trim()) qs.set('q', q.trim());
  return apiClient.request<ContactResponse[]>(`/contacts?${qs.toString()}`);
}

export function updateContactNotes(
  contactId: string,
  payload: { name?: string | null; email?: string | null; phone?: string | null; notes?: string },
): Promise<ContactResponse> {
  return apiClient.request<ContactResponse>(`/contacts/${contactId}`, {
    method: 'PATCH',
    body: payload,
  });
}

export function listCannedResponses(q?: string): Promise<CannedResponseDto[]> {
  const qs = new URLSearchParams();
  if (q?.trim()) qs.set('q', q.trim());
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiClient.request<CannedResponseDto[]>(`/canned-responses${suffix}`);
}

export function listNotifications(): Promise<NotificationResponse[]> {
  return apiClient.request<NotificationResponse[]>('/notifications?limit=30');
}

export function getUnreadNotificationsCount(): Promise<UnreadCountResponse> {
  return apiClient.request<UnreadCountResponse>('/notifications/unread-count');
}

export function markNotificationsRead(payload: { ids?: string[]; all?: boolean }): Promise<{
  marked_count: number;
  unread_count: number;
}> {
  return apiClient.request('/notifications/read', {
    method: 'POST',
    body: payload,
  });
}

export function listTeamsForTransfer(): Promise<TeamResponse[]> {
  return apiClient.request<TeamResponse[]>('/teams');
}

export function listUsersForTransfer(): Promise<UserResponse[]> {
  return apiClient.request<UserResponse[]>('/users?limit=100');
}

export function listSavedViews(): Promise<SavedViewResponse[]> {
  return apiClient.request<SavedViewResponse[]>('/saved-views');
}

export function createSavedView(payload: CreateSavedViewRequest): Promise<SavedViewResponse> {
  return apiClient.request<SavedViewResponse>('/saved-views', {
    method: 'POST',
    body: payload,
  });
}

export function deleteSavedView(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/saved-views/${id}`, { method: 'DELETE' });
}

export function executeBulkTicketAction(payload: BulkTicketsRequest): Promise<BulkTicketsResponse> {
  return apiClient.request<BulkTicketsResponse>('/tickets/bulk', {
    method: 'POST',
    body: payload,
  });
}

export function mergeTicketInto(
  sourceTicketId: string,
  targetTicketId: string,
): Promise<TicketResponse> {
  return apiClient.request<TicketResponse>(`/tickets/${sourceTicketId}/merge`, {
    method: 'POST',
    body: { target_ticket_id: targetTicketId },
  });
}

export function setContactBlocked(contactId: string, isBlocked: boolean): Promise<ContactResponse> {
  return apiClient.request<ContactResponse>(`/contacts/${contactId}`, {
    method: 'PATCH',
    body: { is_blocked: isBlocked },
  });
}

export function exportContactData(contactId: string): Promise<ContactDataExportResponse> {
  return apiClient.request<ContactDataExportResponse>(`/contacts/${contactId}/export`, {
    method: 'POST',
  });
}

export function eraseContactPersonalData(contactId: string): Promise<ContactErasureResponse> {
  return apiClient.request<ContactErasureResponse>(`/contacts/${contactId}/personal-data`, {
    method: 'DELETE',
  });
}

export function getTicketSuggestion(ticketId: string): Promise<TicketSuggestionResponse | null> {
  return apiClient.request<TicketSuggestionResponse | null>(`/tickets/${ticketId}/suggestion`);
}

export function applyTicketSuggestion(ticketId: string): Promise<TicketSuggestionResponse> {
  return apiClient.request<TicketSuggestionResponse>(`/tickets/${ticketId}/suggestion/apply`, {
    method: 'POST',
  });
}

export function dismissTicketSuggestion(ticketId: string): Promise<TicketSuggestionResponse> {
  return apiClient.request<TicketSuggestionResponse>(`/tickets/${ticketId}/suggestion/dismiss`, {
    method: 'POST',
  });
}

export function listTicketActivities(ticketId: string): Promise<TicketActivityResponse[]> {
  return apiClient.request<TicketActivityResponse[]>(`/tickets/${ticketId}/activities`);
}
