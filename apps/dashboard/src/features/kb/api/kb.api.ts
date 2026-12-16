import type {
  KbArticleCreateInput,
  KbArticleDto,
  KbArticleUpdateInput,
  KbCategoryCreateInput,
  KbCategoryDto,
  KbPublicSuggestItem,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

export const KB_CATEGORIES_QUERY_KEY = ['kb-categories'] as const;
export const KB_ARTICLES_QUERY_KEY = ['kb-articles'] as const;

export function listKbCategories(): Promise<KbCategoryDto[]> {
  return apiClient.request<KbCategoryDto[]>('/kb/categories');
}

export function createKbCategory(payload: KbCategoryCreateInput): Promise<KbCategoryDto> {
  return apiClient.request<KbCategoryDto>('/kb/categories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteKbCategory(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/kb/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function listKbArticles(params?: {
  q?: string;
  status?: 'draft' | 'published';
  category_id?: string;
  limit?: number;
}): Promise<KbArticleDto[]> {
  const qs = new URLSearchParams();
  if (params?.q?.trim()) qs.set('q', params.q.trim());
  if (params?.status) qs.set('status', params.status);
  if (params?.category_id) qs.set('category_id', params.category_id);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiClient.request<KbArticleDto[]>(`/kb/articles${suffix}`);
}

export function createKbArticle(payload: KbArticleCreateInput): Promise<KbArticleDto> {
  return apiClient.request<KbArticleDto>('/kb/articles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateKbArticle(id: string, payload: KbArticleUpdateInput): Promise<KbArticleDto> {
  return apiClient.request<KbArticleDto>(`/kb/articles/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteKbArticle(id: string): Promise<{ deleted: true }> {
  return apiClient.request<{ deleted: true }>(`/kb/articles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function suggestPublicKb(q: string, limit = 5): Promise<KbPublicSuggestItem[]> {
  const qs = new URLSearchParams({ q: q.trim(), limit: String(limit) });
  return apiClient.request<KbPublicSuggestItem[]>(`/kb/public/suggest?${qs.toString()}`);
}

export function withHelpChannel(path: string, channelToken?: string) {
  if (!channelToken) return path;
  const separator = path.includes('?') ? '&' : '?';
  return path + separator + 'channel_token=' + encodeURIComponent(channelToken);
}

export function getPublicApiBaseUrl(): string {
  return (
    process.env.API_INTERNAL_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    'http://localhost:4000'
  )
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/, '');
}
