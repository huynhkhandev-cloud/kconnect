import type {
  AiAnswerLogDto,
  AiAnswerOutcome,
  AiSettingsResponse,
  ConnectHubRequest,
  CreateKnowledgeDocumentRequest,
  KnowledgeDocumentDto,
  KnowledgeDocumentSource,
  KnowledgeDocumentStatus,
  SuggestTicketReplyResponse,
  TestQueryRequest,
  TestQueryResponse,
  UpdateAiSettingsRequest,
  UpdateKnowledgeDocumentRequest,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

const apiRequest = <T>(path: string, init?: Parameters<typeof apiClient.request>[1]): Promise<T> =>
  apiClient.request<T>(path, init);

export const AI_SETTINGS_QUERY_KEY = ['ai-knowledge', 'settings'] as const;
export const AI_DOCS_QUERY_KEY = ['ai-knowledge', 'documents'] as const;
export const AI_ANSWERS_QUERY_KEY = ['ai-knowledge', 'answers'] as const;

export interface AiAnswerAnalyticsDto {
  total: number;
  sent: number;
  suggested: number;
  handoff: number;
  blocked: number;
  total_credits: number;
  avg_latency_ms: number;
}

export async function getAiSettings(): Promise<AiSettingsResponse> {
  return apiRequest<AiSettingsResponse>('/ai/settings');
}

export async function updateAiSettings(
  payload: UpdateAiSettingsRequest,
): Promise<AiSettingsResponse> {
  return apiRequest<AiSettingsResponse>('/ai/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function connectAiHub(payload: ConnectHubRequest): Promise<AiSettingsResponse> {
  return apiRequest<AiSettingsResponse>('/ai/hub/connect', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function provisionManagedAiHub(): Promise<AiSettingsResponse> {
  return apiRequest<AiSettingsResponse>('/ai/hub/provision-managed', {
    method: 'POST',
  });
}

export async function disconnectAiHub(): Promise<{
  disconnected: true;
  docs_marked_pending: number;
}> {
  return apiRequest<{ disconnected: true; docs_marked_pending: number }>('/ai/hub', {
    method: 'DELETE',
  });
}

export async function listKnowledgeDocuments(filter?: {
  status?: KnowledgeDocumentStatus;
  source?: KnowledgeDocumentSource;
}): Promise<{ items: KnowledgeDocumentDto[] }> {
  const qs = new URLSearchParams();
  if (filter?.status) qs.set('status', filter.status);
  if (filter?.source) qs.set('source', filter.source);
  const query = qs.toString();
  return apiRequest<{ items: KnowledgeDocumentDto[] }>(
    query ? `/ai/knowledge?${query}` : '/ai/knowledge',
  );
}

export async function createKnowledgeDocument(
  payload: CreateKnowledgeDocumentRequest,
): Promise<KnowledgeDocumentDto> {
  return apiRequest<KnowledgeDocumentDto>('/ai/knowledge', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function uploadKnowledgeDocument(
  file: File,
  meta?: {
    title?: string;
    source?: KnowledgeDocumentSource;
    language?: 'vi' | 'en';
    tags?: string;
  },
): Promise<KnowledgeDocumentDto> {
  const form = new FormData();
  form.append('file', file);
  if (meta?.title) form.append('title', meta.title);
  if (meta?.source) form.append('source', meta.source);
  if (meta?.language) form.append('language', meta.language);
  if (meta?.tags) form.append('tags', meta.tags);
  return apiRequest<KnowledgeDocumentDto>('/ai/knowledge/upload', {
    method: 'POST',
    body: form,
  });
}

export async function updateKnowledgeDocument(
  id: string,
  payload: UpdateKnowledgeDocumentRequest,
): Promise<KnowledgeDocumentDto> {
  return apiRequest<KnowledgeDocumentDto>(`/ai/knowledge/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deleteKnowledgeDocument(
  id: string,
): Promise<{ deleted: true; hub_deleted: boolean }> {
  return apiRequest<{ deleted: true; hub_deleted: boolean }>(`/ai/knowledge/${id}`, {
    method: 'DELETE',
  });
}

export async function syncKnowledgeDocument(id: string): Promise<KnowledgeDocumentDto> {
  return apiRequest<KnowledgeDocumentDto>(`/ai/knowledge/${id}/sync`, {
    method: 'POST',
  });
}

export async function syncAllKnowledgeDocuments(): Promise<{ synced: number; failed: number }> {
  return apiRequest<{ synced: number; failed: number }>('/ai/knowledge/sync-all', {
    method: 'POST',
  });
}

export async function runAiTestQuery(payload: TestQueryRequest): Promise<TestQueryResponse> {
  return apiRequest<TestQueryResponse>('/ai/knowledge/test-query', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listAiAnswers(filter?: {
  outcome?: AiAnswerOutcome;
  limit?: number;
}): Promise<{ items: AiAnswerLogDto[]; analytics: AiAnswerAnalyticsDto }> {
  const qs = new URLSearchParams();
  if (filter?.outcome) qs.set('outcome', filter.outcome);
  if (filter?.limit) qs.set('limit', String(filter.limit));
  const query = qs.toString();
  return apiRequest<{ items: AiAnswerLogDto[]; analytics: AiAnswerAnalyticsDto }>(
    query ? `/ai/answers?${query}` : '/ai/answers',
  );
}

export async function suggestTicketAiReply(ticketId: string): Promise<SuggestTicketReplyResponse> {
  return apiRequest<SuggestTicketReplyResponse>(`/tickets/${ticketId}/ai/suggest`, {
    method: 'POST',
  });
}
