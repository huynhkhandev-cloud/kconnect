import {
  type FeatureDto,
  type PlanDto,
  type EntitlementValue,
  type UsageSummaryResponse,
  type WorkspaceStatus,
} from '@kconnect/shared';
import { apiClient } from '@/lib/http/api.client';
import { saveFile } from './admin.api';

export type Filters = { q: string; plan_code: string; status: string };
export const defaults: Filters = { q: '', plan_code: '', status: '' };
export interface Workspace {
  id: string;
  name: string;
  slug: string;
  owner_user_id: string;
  status: WorkspaceStatus;
  created_at: string;
  last_login_at: string | null;
  purge_after: string | null;
  suspended_reason?: string | null;
  archived_at: string | null;
}
export interface WorkspaceRow extends Workspace {
  owner_email: string | null;
  plan_code: string | null;
  usage_percent: number;
}
type AuditEntry = { created_at: string; action: string };
export type WorkspaceData = {
  workspace: Workspace;
  members: Array<{
    user_id: string;
    name: string | null;
    email: string | null;
    role: string;
    status: string;
  }>;
  usage: UsageSummaryResponse;
  subscription: {
    interval: string;
    trial_ends_at: string | null;
    overrides: Record<string, EntitlementValue>;
    override_expires_at: string | null;
  } | null;
  channels: Array<{ name: string; type: string; is_active: boolean }>;
  teams: Array<{ name: string; is_active: boolean }>;
  invoices: Array<{
    id: string;
    number: string;
    status: string;
    total: number;
    created_at: string;
  }>;
  tenant_audit: AuditEntry[];
  platform_audit: AuditEntry[];
};
export type WorkspacePage = { items: WorkspaceRow[]; page: number; total: number; limit: number };
export type Archive = {
  id: string;
  status: 'queued' | 'running' | 'ready' | 'failed';
  expires_at: string | null;
};
export const scope = '/admin/workspaces/';
export function loadPlans({ signal }: { signal: AbortSignal }) {
  return apiClient.request<PlanDto[]>('/admin/plans', { signal });
}
export function loadFeatures({ signal }: { signal: AbortSignal }) {
  return apiClient.request<FeatureDto[]>('/admin/features', { signal });
}
export function loadWorkspaces(
  filters: Filters,
  page: number,
  limit: number,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  for (const [name, value] of Object.entries(filters))
    if (value.trim()) query.set(name, value.trim());
  return apiClient.request<WorkspacePage>('/admin/workspaces?' + query.toString(), { signal });
}

function csvCell(value: string | number | null) {
  const raw = String(value ?? '');
  const text = /^\s*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + text.replaceAll('"', '""') + '"';
}
export async function exportWorkspaces(filters: Filters) {
  const lines = [
    'workspace_id,name,slug,owner_email,plan,status,created_at,last_login_at,peak_meter_percent',
  ];
  const seen = new Set<string>();
  for (let page = 1; ; page++) {
    const { items, total, limit } = await loadWorkspaces(filters, page, 100);
    for (const ws of items) {
      if (seen.has(ws.id)) continue;
      seen.add(ws.id);
      lines.push(
        [
          ws.id,
          ws.name,
          ws.slug,
          ws.owner_email,
          ws.plan_code,
          ws.status,
          ws.created_at,
          ws.last_login_at,
          ws.usage_percent,
        ]
          .map(csvCell)
          .join(','),
      );
    }
    if (!items.length || limit * page >= total) break;
  }
  saveFile(
    new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
    'workspaces.csv',
  );
}
