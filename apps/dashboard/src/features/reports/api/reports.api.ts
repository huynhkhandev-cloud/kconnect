import type {
  ReportAgentsResponse,
  ReportCsatResponse,
  ReportOverviewResponse,
  ReportResponseTimesResponse,
  ReportSlaResponse,
  ReportType,
} from '@kconnect/shared';
import { apiClient, ApiClientError } from '@/lib/http/api.client';
import { getAccessToken } from '@/lib/http/auth-token.store';

export interface ReportFilterParams {
  from: string;
  to: string;
  team_id?: string;
  channel_id?: string;
}

function buildReportSearchParams(
  filters: ReportFilterParams,
  extra?: Record<string, string>,
): string {
  const params = new URLSearchParams();
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.team_id) params.set('team_id', filters.team_id);
  if (filters.channel_id) params.set('channel_id', filters.channel_id);
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      params.set(key, value);
    }
  }
  return params.toString();
}

export function getOverviewReport(filters: ReportFilterParams): Promise<ReportOverviewResponse> {
  return apiClient.request<ReportOverviewResponse>(
    `/reports/overview?${buildReportSearchParams(filters)}`,
  );
}

export function getResponseTimesReport(
  filters: ReportFilterParams,
): Promise<ReportResponseTimesResponse> {
  return apiClient.request<ReportResponseTimesResponse>(
    `/reports/response-times?${buildReportSearchParams(filters)}`,
  );
}

export function getSlaReport(filters: ReportFilterParams): Promise<ReportSlaResponse> {
  return apiClient.request<ReportSlaResponse>(`/reports/sla?${buildReportSearchParams(filters)}`);
}

export function getAgentsReport(filters: ReportFilterParams): Promise<ReportAgentsResponse> {
  return apiClient.request<ReportAgentsResponse>(
    `/reports/agents?${buildReportSearchParams(filters)}`,
  );
}

export function getCsatReport(filters: ReportFilterParams): Promise<ReportCsatResponse> {
  return apiClient.request<ReportCsatResponse>(`/reports/csat?${buildReportSearchParams(filters)}`);
}

export async function downloadReportCsv(
  report: ReportType,
  filters: ReportFilterParams,
): Promise<{ filename: string; content: string }> {
  const apiBase = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1').replace(
    /\/+$/,
    '',
  );
  const query = buildReportSearchParams(filters, { report, format: 'csv' });
  const token = getAccessToken();

  const headers: Record<string, string> = { Accept: 'text/csv' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${apiBase}/reports/export?${query}`, {
    method: 'GET',
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    throw new ApiClientError({
      status: res.status,
      code: res.status === 403 ? 'forbidden' : 'internal_error',
      message: `Unable to export ${report} CSV (${res.status})`,
    });
  }

  const content = await res.text();
  return {
    filename: `kconnect-${report}.csv`,
    content,
  };
}
