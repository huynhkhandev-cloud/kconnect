import { platformSummarySchema, platformLocationsSchema } from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';
import { getAccessToken } from '@/lib/http/auth-token.store';

export async function getSummary({ signal }: { signal: AbortSignal }) {
  if (!getAccessToken()) await apiClient.refreshSession();
  const data = await apiClient.request('/admin/dashboard/summary', { signal });
  return platformSummarySchema.parse(data);
}

export async function exportCsv(path: string, filename: string) {
  const file = await apiClient.download(path, 'text/csv');
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function findLocations(value: string) {
  const data = await apiClient.request('/admin/search?q=' + encodeURIComponent(value));
  return platformLocationsSchema.parse(data);
}
