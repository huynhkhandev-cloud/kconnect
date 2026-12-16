import type { PlatformLocation, PlatformSummary } from '@kconnect/shared';

export const PLATFORM_INSIGHTS = Symbol('PLATFORM_INSIGHTS');
export type PlatformSnapshot = Omit<
  PlatformSummary,
  'environment' | 'platform_role' | 'api_error_rate'
>;

export interface WorkspaceActivity {
  channels: Array<{ name: string; type: string; is_active: boolean }>;
  teams: Array<{ name: string; is_active: boolean }>;
  audit: Array<{ action: string; created_at: Date }>;
}

export interface PlatformInsightsRepository {
  workspaceUsage(ids: string[], now: Date): Promise<Map<string, number>>;
  workspaceActivity(id: string): Promise<WorkspaceActivity>;
  snapshot(now: Date): Promise<PlatformSnapshot>;
  locate(query: string, billingOnly: boolean): Promise<PlatformLocation[]>;
}
