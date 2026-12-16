import type { PlanDto, FeatureDto, AddOnPackDto, EntitlementValue } from '@kconnect/shared';
import { apiClient, ApiClientError } from '@/lib/http/api.client';

export type Entitlements = Record<string, EntitlementValue>;
export type CatalogPlan = PlanDto & {
  version_history: { version: number; saved_at: string; entitlements: Entitlements }[];
};
export type CatalogEdit =
  | { op: 'newPlan' | 'newFeature' | 'newPack' }
  | { op: 'editPlan' | 'newPrice' | 'publish' | 'archivePlan'; plan: CatalogPlan }
  | { op: 'editPack'; pack: AddOnPackDto }
  | { op: 'editFeature'; feature: FeatureDto };
export type Editor = CatalogEdit | { op: 'migrate'; plan: CatalogPlan };
export type MigrationResult = {
  target_version: number;
  preview_hash: string;
  affected_count: number;
  migrated_count: number;
  workspaces: {
    workspace_id: string;
    current_plan_version: number;
    target_plan_version: number;
    exceeded_gauges: { feature: string; current: number; new_limit: number }[];
  }[];
};

export async function loadCatalog({ signal }: { signal: AbortSignal }) {
  const [plans, features, packs] = await Promise.all([
    apiClient.request<CatalogPlan[]>('/admin/plans', { signal }),
    apiClient.request<FeatureDto[]>('/admin/features', { signal }),
    apiClient.request<AddOnPackDto[]>('/admin/add-on-packs', { signal }),
  ]);
  return { plans, features, packs };
}
export type CatalogData = Awaited<ReturnType<typeof loadCatalog>>;

export function changeCatalog<T>(
  path: string,
  method: 'POST' | 'PUT',
  body: Record<string, unknown>,
  key: string,
) {
  return apiClient.request<T>('/admin/' + path, {
    method,
    body,
    headers: { 'Idempotency-Key': key },
  });
}
export function issuesFor(error: unknown, fallback: string) {
  if (!(error instanceof ApiClientError)) return [fallback];
  if (!Array.isArray(error.details) || !error.details.length) return [error.message];
  return error.details.map((row) =>
    row.field && row.field !== 'plan' ? row.field + ' · ' + row.issue : row.issue,
  );
}

export function changes(before: Entitlements, after: Entitlements) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .sort();
}
