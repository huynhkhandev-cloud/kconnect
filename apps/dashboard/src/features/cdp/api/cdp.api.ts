import type {
  CdpFieldDto,
  CreateCdpFieldRequest,
  CreateImportBatchRequest,
  CreateSegmentRequest,
  UpdateImportMappingRequest,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';

export const CDP_FIELDS_QUERY_KEY = ['cdp', 'fields'] as const;
export const CDP_IMPORTS_QUERY_KEY = ['cdp', 'imports'] as const;
export const CDP_CUSTOMERS_QUERY_KEY = ['cdp', 'customers'] as const;
export const CDP_SEGMENTS_QUERY_KEY = ['cdp', 'segments'] as const;

export interface CdpImportBatchSummary {
  id: string;
  filename: string;
  status: string;
  headers: string[];
  counters: {
    total_rows: number;
    valid: number;
    fixed_rule: number;
    fixed_ai: number;
    needs_review: number;
    gold_created: number;
    gold_updated: number;
  };
  createdAt: string;
}

export interface CdpCustomerSummary {
  id: string;
  status: string;
  attributes: Record<string, unknown>;
  tags: string[];
  createdAt: string;
}

export interface CdpSegmentSummary {
  id: string;
  name: string;
  mode: 'dynamic' | 'static';
  match: 'all' | 'any';
  lastCount: number;
}

export function listCdpFields(): Promise<{ items: CdpFieldDto[] }> {
  return apiClient.request('/cdp/fields');
}

export function createCdpField(payload: CreateCdpFieldRequest): Promise<CdpFieldDto> {
  return apiClient.request('/cdp/fields', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listCdpImports(): Promise<{ items: CdpImportBatchSummary[] }> {
  return apiClient.request('/cdp/imports');
}

export function createCdpImport(payload: CreateImportBatchRequest): Promise<{
  batch: CdpImportBatchSummary;
  suggested_mapping: Record<string, string | null>;
}> {
  return apiClient.request('/cdp/imports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateCdpImportMapping(
  batchId: string,
  payload: UpdateImportMappingRequest,
): Promise<CdpImportBatchSummary> {
  return apiClient.request(`/cdp/imports/${batchId}/mapping`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function runCdpImport(batchId: string): Promise<CdpImportBatchSummary> {
  return apiClient.request(`/cdp/imports/${batchId}/run`, { method: 'POST' });
}

export function rollbackCdpImport(
  batchId: string,
): Promise<{ rolled_back: true; gold_deleted: number }> {
  return apiClient.request(`/cdp/imports/${batchId}/rollback`, { method: 'POST' });
}

export function listCdpCustomers(): Promise<{ items: CdpCustomerSummary[] }> {
  return apiClient.request('/customers');
}

export function listCdpSegments(): Promise<{ items: CdpSegmentSummary[] }> {
  return apiClient.request('/segments');
}

export function createCdpSegment(payload: CreateSegmentRequest): Promise<CdpSegmentSummary> {
  return apiClient.request('/segments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
