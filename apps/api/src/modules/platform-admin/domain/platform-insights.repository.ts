import type { PlatformLocation, PlatformSummary } from '@kconnect/shared';

export const PLATFORM_INSIGHTS = Symbol('PLATFORM_INSIGHTS');
export type PlatformSnapshot = Omit<
  PlatformSummary,
  'environment' | 'platform_role' | 'api_error_rate'
>;

export interface PlatformInsightsRepository {
  snapshot(now: Date): Promise<PlatformSnapshot>;
  locate(query: string, billingOnly: boolean): Promise<PlatformLocation[]>;
}
